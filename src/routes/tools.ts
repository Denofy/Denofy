/** Tools for the team: many topics at once, splitting and merging, wiki posts, cases, notes, rules, announcements. */
import { tr, trPairs } from "../i18n.ts";
import { HttpError, forbidden, get, notFound, post, safePath, type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { idList, type Mod } from "../access.ts";
import { db, type Row } from "../db.ts";
import * as F from "../forum.ts";
import * as M from "../moderation.ts";
import * as T from "../team.ts";
import * as R from "../rules.ts";
import * as A from "../announcements.ts";
import { mergePosts } from "../bin.ts";
import { LEVELS, NEW, REGULAR, nextLevel, trustOf } from "../trust.ts";
import { fmt, fullDate, plural, shortDate, url } from "../util.ts";
import { field, layout, pager, problem, select, urgency, when } from "../views/layout.ts";
import { adder, adminPage } from "../views/admin.ts";
import { crumbs, mayChange, mayEdit, postOr404, postUrl, readTime, timeField, topicOr404 } from "./forums.ts";
import { modAt, showField } from "../views/cases.ts";
import { target } from "./moderation.ts";

/* ---------- Many topics at once ---------- */

const need = (c: Ctx, right: Mod, forumId: number) => { if (!c.access.can(right, forumId)) throw forbidden(); };
/** What can be done with many topics, and the right it takes. */
const BULK: Record<string, Mod> = { lock: "lock", unlock: "lock", pin: "pin", unpin: "pin", move: "move", label: "solve", merge: "move", delete: "remove" };
export const mayBulk = (c: Ctx, forumId: number) => Object.values(BULK).some((r) => c.access.can(r, forumId));

post("/mod/topics", async (c) => {
  const me = c.need();
  const f = await c.form(), action = f.str("action"), right = Object.hasOwn(BULK, action) ? BULK[action] : undefined;
  const back = safePath(f.str("back"));
  const list = [...new Set(f.ints("topic"))].slice(0, 200).map((id) => db.get("SELECT * FROM topics WHERE id = ? AND merged_into IS NULL", id)).filter((t): t is Row => !!t && c.access.sees(t) && (right ? c.access.can(right, t.forum_id) : mayBulk(c, t.forum_id)));
  if (!list.length) throw new HttpError(422, "Choose at least one topic.");
  const reason = f.text("reason").slice(0, 1000), to = f.int("forum");
  const set = (sql: string, what: string) => (t: Row) => { db.run(`UPDATE topics SET ${sql} WHERE id = ?`, t.id); log(t, what); };
  const log = (t: Row, what: string) => F.logAction(me.id, `Topic ${what}`, t.title, url("topic", t.id, t.title), t.forum_id);
  const each: Record<string, (t: Row) => void> = {
    lock: set("locked = 1, lock_at = NULL, lock_days = 0, lock_by = NULL", "locked"), unlock: set("locked = 0", "unlocked"), pin: set("pinned = 1", "pinned"), unpin: set("pinned = 0", "unpinned"),
    move: (t) => { if (t.forum_id !== to) { F.moveTopic(t, to); log(t, "moved"); } },
    label: (t) => { F.setLabels(t.id, f.int("label") ? [f.int("label"), ...F.labelsOf(t.id).map((l) => l.id)] : []); log(t, "labelled"); },
    delete: (t) => { if (!t.deleted_at || t.pending) M.removeTopic(t, me.id, reason); },
    merge: () => { /* below */ },
  };
  if (!Object.hasOwn(each, action)) throw new HttpError(422, "Choose what to do.");
  if (action === "move") need(c, "move", to);
  if (action === "move" && !f.has("reveal") && list.some((t) => F.reveals(t, { forum_id: to }))) throw new HttpError(422, F.REVEALS);
  if (action === "delete" && !reason) throw new HttpError(422, "Give a reason. The authors will read it.");
  if (action === "merge") {
    const [first, ...rest] = list.sort((a, b) => a.first_post_id - b.first_post_id);
    if (!rest.length || list.some((t) => t.deleted_at)) throw new HttpError(422, "Choose two or more topics that aren't removed.");
    if (!f.has("reveal") && rest.some((t) => F.reveals(t, first))) throw new HttpError(422, F.REVEALS);
    db.tx(() => {
      for (const t of rest) { F.mergeTopics(t, db.get("SELECT * FROM topics WHERE id = ?", first.id)!); F.logAction(me.id, "Topics merged", `${t.title} into ${first.title}`, url("topic", first.id, first.title), first.forum_id); }
    });
    return c.redirect(url("topic", first.id, first.title), tr`${plural(list.length, "topic", "topics")} merged.`);
  }
  db.tx(() => list.forEach(each[action]));
  return c.redirect(back, tr`Done for ${plural(list.length, "topic", "topics")}.`);
});

/** The bar below a list of topics with checkboxes. */
const revealed = (isPrivate: boolean) => isPrivate && html`<label class="check"><input type="checkbox" name="reveal"> When moving or merging: others may read private topics at the new place</label>`;
export function bulkBar(c: Ctx, forumId: number, back: string, isPrivate = false): Raw {
  const may = (r: Mod) => c.access.can(r, forumId), labels = may("solve") ? F.labels() : [];
  return html`<input type="hidden" name="back" value="${back}"><section class="panel form bulk"><h2>With the chosen topics</h2><div class="inline">
    ${select(tr("Action"), "action", ([["", tr("Choose…")], ["lock", tr("Lock")], ["unlock", tr("Unlock")], ["pin", tr("Pin")], ["unpin", tr("Unpin")], ["move", tr("Move to forum")], ...(labels.length ? [["label", tr("Add label")]] : []), ["merge", tr("Merge into the oldest")], ["delete", tr("Remove")]] as [string, string][]).filter(([k]) => !k || may(BULK[k])), "")}
    ${may("move") && select(tr("Forum, for moving"), "forum", c.access.forums("move").map((id): [number, string] => [id, c.access.nodes.get(id)!.title]), "")}
    ${labels.length > 0 && select(tr("Label"), "label", [["", tr("Remove all labels")], ...labels.map((l): [number, string] => [l.id, l.name])], "")}</div>
    ${may("remove") && field({ label: tr("Reason, for removing"), name: "reason", hint: tr("The authors will read this and can object."), attrs: 'maxlength="1000"' })}
    ${may("move") && revealed(isPrivate)}<div class="row"><button class="btn">Go</button><a class="btn quiet" href="${back}">Cancel</a></div></section>`;
}

/* ---------- Splitting and merging ---------- */

const isPrivate = (c: Ctx, t: Row) => !!c.access.nodes.get(t.forum_id)?.private_topics;
function modTopic(c: Ctx, ...rights: Mod[]): Row {
  c.need();
  const t = topicOr404(c, c.id);
  if (!rights.some((r) => c.access.can(r, t.forum_id))) throw forbidden();
  if (t.deleted_at) throw new HttpError(409, "This topic is removed. Restore it first.");
  return t;
}
/** Accepts the number of a topic or its address. */
function findTopic(c: Ctx, text: string, not: number): Row | string {
  const id = Number(/^\d{1,15}$/.exec(text)?.[0] ?? /\/topic\/(\d{1,15})/.exec(text)?.[1]);
  const t = id ? db.get("SELECT * FROM topics WHERE id = ? AND deleted_at IS NULL", id) : undefined;
  if (!t || !c.access.can("move", t.forum_id) || !c.access.sees(t)) return "Enter the address of a topic that you moderate.";
  return t.id === not ? "Choose a different topic." : t;
}

const PER_PAGE = 100;
function splitPage(c: Ctx, t: Row, error = "", v: { title?: string; to?: string; forum?: number; posts?: number[] } = {}) {
  const may = (r: Mod) => c.access.can(r, t.forum_id), total: number = db.value("SELECT COUNT(*) FROM posts WHERE topic_id = ? AND deleted_at IS NULL AND id <> ?", t.id, t.first_post_id);
  const one = (p: Row, note: Raw | false = false) => html`<li><label class="check"><input type="checkbox" name="post" value="${p.id}"${v.posts?.includes(p.id) && raw(" checked")}>
      <span><b>${p.username}</b>, ${when(p.created_at)}${note}<br>${p.body.slice(0, 200)}${p.body.length > 200 && "…"}</span></label></li>`;
  const opening = c.page === 1 && db.get("SELECT p.id, p.body, p.created_at, u.username FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?", t.first_post_id);
  const list = db.all("SELECT p.id, p.body, p.created_at, u.username FROM posts p JOIN users u ON u.id = p.user_id WHERE p.topic_id = ? AND p.deleted_at IS NULL AND p.id <> ? ORDER BY p.id LIMIT ? OFFSET ?", t.id, t.first_post_id, PER_PAGE, (c.page - 1) * PER_PAGE);
  return layout(c, { title: tr("Choose posts"), crumbs: [...crumbs(c, c.access.nodes.get(t.forum_id)), [url("topic", t.id, t.title), t.title]], body: html`<h1>Choose posts</h1>${problem(error)}
    ${list.length ? html`<form method="post" action="/topic/${t.id}/posts"><h2 class="sr">Posts</h2><ul class="panel hits">${opening && one(opening, html` <small>First post, stays in this topic: only for merging</small>`)}${list.map((p) => one(p))}</ul>${pager(c, c.page, Math.ceil(total / PER_PAGE))}
      ${may("move") && html`${isPrivate(c, t) && html`<section class="panel form">${revealed(true)}</section>`}<section class="panel form"><h2>Move to a new topic</h2>${field({ label: tr("Title"), name: "title", value: v.title, attrs: 'maxlength="120"' })}
        ${select(tr("Forum"), "forum", c.access.forums("move").map((id): [number, string] => [id, c.access.nodes.get(id)!.title]), v.forum ?? t.forum_id)}<button class="btn" name="action" value="new">Move to a new topic</button></section>
      <section class="panel form"><h2>Move to an existing topic</h2>${field({ label: tr("Address of the topic"), name: "to", value: v.to, hint: tr("Posts are sorted by the time they were written.") })}<button class="btn" name="action" value="existing">Move there</button></section>
      <section class="panel form"><h2>Merge into one post</h2><p>The oldest of the chosen posts stays and gets the texts of the others below its own. All must be by the same author. The others go to the bin.</p><button class="btn" name="action" value="merge">Merge the posts</button></section>`}
      ${may("remove") && html`<section class="panel form"><h2>Remove</h2>${field({ label: tr("Reason"), name: "reason", hint: tr("The authors will read this and can object."), attrs: 'maxlength="1000"' })}<button class="btn danger" name="action" value="delete">Remove the posts</button></section>`}</form>`
    : html`<p class="empty panel">This topic has no replies.</p>`}` });
}
get("/topic/:id/posts", (c) => c.html(splitPage(c, modTopic(c, "move", "remove"))));
post("/topic/:id/posts", async (c) => {
  const t = modTopic(c, "move", "remove"), me = c.user!;
  const f = await c.form();
  need(c, f.str("action") === "delete" ? "remove" : "move", t.forum_id);
  const v = { title: f.str("title", 400), to: f.str("to", 400), forum: f.int("forum"), posts: f.ints("post").slice(0, 500) };
  const fail = (e: string) => c.html(splitPage(c, t, e, v), 422);
  if (f.str("action") === "merge") {
    const first: number = db.value(`SELECT MIN(id) FROM posts WHERE topic_id = ? AND deleted_at IS NULL AND id IN ${idList(v.posts)}`, t.id) ?? 0, problem = mergePosts(t, v.posts, me.id);
    if (problem) return fail(problem);
    F.logAction(me.id, "Posts merged", `${t.title} (${v.posts.length})`, `/post/${first}`, t.forum_id);
    return c.redirect(`/post/${first}`, "The posts are one now. The earlier version is in its history.");
  }
  const chosen = v.posts.map((id) => db.get("SELECT * FROM posts WHERE id = ? AND topic_id = ? AND deleted_at IS NULL AND id <> ?", id, t.id, t.first_post_id)).filter((p): p is Row => !!p);
  if (!chosen.length) return fail("Choose at least one post.");
  if (f.str("action") === "delete") {
    const reason = f.str("reason", 1000);
    if (!reason) return fail("Give a reason. The authors will read it.");
    db.tx(() => { for (const p of chosen) M.removePost(p, db.get("SELECT * FROM topics WHERE id = ?", t.id)!, me.id, reason); });
    return c.redirect(url("topic", t.id, t.title), tr`${plural(chosen.length, "post", "posts")} removed.`);
  }
  let to: Row | { title: string; forumId: number };
  if (f.str("action") === "existing") {
    const x = findTopic(c, v.to, t.id);
    if (typeof x === "string") return fail(x);
    to = x;
  } else {
    const e = F.checkTitle(v.title);
    if (e) return fail(e);
    need(c, "move", v.forum);
    to = { title: v.title, forumId: v.forum };
  }
  if (!f.has("reveal") && F.reveals(t, "forumId" in to ? { forum_id: to.forumId } : to)) return fail(F.REVEALS);
  const id = F.movePosts(t, chosen.map((p) => p.id), to);
  const now = db.get("SELECT * FROM topics WHERE id = ?", id)!;
  F.logAction(me.id, "Posts moved", `${t.title} → ${now.title} (${chosen.length})`, url("topic", id, now.title), t.forum_id);
  return c.redirect(url("topic", id, now.title), tr`${plural(chosen.length, "post", "posts")} moved here.`);
});

const mergePage = (c: Ctx, t: Row, error = "", to = "") => layout(c, { title: tr("Merge topics"), narrow: true, body: html`<h1>Merge topics</h1>${problem(error)}
  <p>All posts from <b>${t.title}</b> go into another topic, sorted by the time they were written. This address will lead there. Merging can't be undone, but you can choose posts and move them out again.</p>
  <form method="post" class="panel form">${field({ label: tr("Address of the topic that stays"), name: "to", value: to, attrs: "required" })}${revealed(isPrivate(c, t))}<div class="row"><button class="btn">Merge</button><a class="btn quiet" href="${url("topic", t.id, t.title)}">Cancel</a></div></form>` });
get("/topic/:id/merge", (c) => c.html(mergePage(c, modTopic(c, "move"))));
post("/topic/:id/merge", async (c) => {
  const t = modTopic(c, "move");
  const f = await c.form(), text = f.str("to", 400), to = findTopic(c, text, t.id);
  if (typeof to === "string") return c.html(mergePage(c, t, to, text), 422);
  if (!f.has("reveal") && F.reveals(t, to)) return c.html(mergePage(c, t, F.REVEALS, text), 422);
  F.mergeTopics(t, to);
  F.logAction(c.user!.id, "Topics merged", `${t.title} into ${to.title}`, url("topic", to.id, to.title), to.forum_id);
  return c.redirect(url("topic", to.id, to.title), "Topics merged.");
});

/* ---------- Wiki posts ---------- */

export const mayMakeWiki = (c: Ctx, p: Row, t: Row) => mayChange(c, p, t) && trustOf(c.user!) >= REGULAR;
post("/post/:id/wiki", (c) => {
  const me = c.need();
  const { p, t } = postOr404(c);
  if (!mayMakeWiki(c, p, t)) throw forbidden();
  db.run("UPDATE posts SET wiki = 1 - wiki WHERE id = ?", p.id);
  if (p.user_id !== me.id) F.logAction(me.id, p.wiki ? "Wiki post closed" : "Post opened as a wiki", t.title, `/post/${p.id}`, t.forum_id);
  return c.redirect(postUrl(c, p, t), p.wiki ? "Only the author and moderators can change this post now." : "Regular members can improve this post now. Every version is kept.");
});
post("/post/:id/version/:rev", (c) => {
  const me = c.need();
  const { p, t } = postOr404(c);
  const r = db.get("SELECT * FROM revisions WHERE id = ? AND post_id = ?", Number(c.params.rev) || 0, p.id);
  if (!mayEdit(c, p, t) || !r) throw forbidden();
  F.editPost(p, t, me.id, r.body);
  if (p.user_id !== me.id && !p.wiki) F.logAction(me.id, "Earlier version restored", t.title, `/post/${p.id}`, t.forum_id);
  return c.redirect(postUrl(c, p, t), "The earlier version is back.");
});

/* ---------- Cases ---------- */

/** Who looks after a case, and what the team says about it. */
export function teamBox(c: Ctx, item: string): Raw {
  const h = T.holder(item), list = T.comments(item), id = item.replace(":", "-");
  const mine = h?.user_id === c.user!.id;
  return html`<div class="team-box" id="${id}"><form method="post" action="/mod/team">${showField(c)}<input type="hidden" name="item" value="${item}">
      ${h ? html`<span><b>${mine ? tr("You look after this") : tr`${h.username} looks after this`}</b>, ${when(h.taken_at)}</span> ${(mine || c.access.isAdmin) && html`<button class="btn quiet small" name="action" value="release">Let go</button>`}`
        : html`<button class="btn quiet small" name="action" value="take">I'll look after this</button>`}</form>
    <details${list.length > 0 && raw(" open")}><summary>Discuss in the team${list.length > 0 && ` (${list.length})`}</summary>${list.map((x) => html`<p class="pre"><b>${x.username}</b> <small>${when(x.created_at)}</small><br>${x.text}</p>`)}
      <form method="post" action="/mod/team">${showField(c)}<input type="hidden" name="item" value="${item}"><label for="t-${id}">Comment, only visible to the team</label><textarea id="t-${id}" name="text" rows="2" maxlength="2000" required></textarea><button class="btn quiet small" name="action" value="comment">Add comment</button></form></details></div>`;
}
post("/mod/team", async (c) => {
  const me = c.need();
  const f = await c.form();
  const item = f.str("item", 40), back = modAt(f.str("show"), item);
  if (!c.access.moderatesAny || !T.mayHandle(c.access, item)) throw notFound("This case doesn't exist or is already closed.");
  const action = f.str("action");
  if (action === "take") return c.redirect(back, T.take(item, me.id) ? "" : "Someone else was faster.");
  if (action === "release") { if (T.holder(item)?.user_id === me.id || c.access.isAdmin) T.release(item); return c.redirect(back); }
  const text = f.text("text").slice(0, 2000);
  if (!text) throw new HttpError(422, "Write a comment first.");
  T.comment(item, me.id, text);
  return c.redirect(back);
});
export function workloadView(c: Ctx): Raw | false {
  const list = c.access.isStaff ? T.workload() : [];
  return list.length > 1 && html`<h2>In the team</h2><div class="panel scroll"><table><thead><tr><th>Who</th><th>Actions in 30 days</th><th>Looks after</th></tr></thead><tbody>${list.map((u) => html`<tr><td>${u.username}</td><td>${fmt(u.done)}</td><td>${plural(u.taken, "case", "cases")}</td></tr>`)}</tbody></table></div>`;
}

/* ---------- Members: notes and levels ---------- */

export function memberTools(c: Ctx, u: Row): Raw {
  const list = T.notes(u.id), level = trustOf(u);
  return html`<h3>Notes for the team</h3><p class="hint">${u.username} doesn't see them here, but they are part of the data ${u.username} can download.</p>
    ${list.map((n) => html`<div class="panel form note-row"><p class="pre">${n.text}</p><p class="hint">${n.username}, ${when(n.created_at)}</p>${(n.by_id === c.user!.id || c.access.isAdmin) && html`<form method="post" action="/member/${u.id}/note/${n.id}/delete" data-confirm="Delete this note?"><button class="btn quiet small">Delete</button></form>`}</div>`)}
    <form method="post" action="/member/${u.id}/note" class="panel form"><div class="field"><label for="f-note">New note</label><textarea id="f-note" name="text" rows="2" maxlength="2000" required></textarea></div><button class="btn quiet">Save note</button></form>
    <h3>Level</h3><p><b>${tr(LEVELS[level])}</b>${u.trust_fixed === null ? tr(", calculated from activity") : tr(", set by the team")}. ${u.trust_fixed === null && nextLevel(u)}</p>
    <form method="post" action="/member/${u.id}/level" class="panel form inline">${select(tr("Set level"), "level", [["", tr("Calculate from activity")], ...LEVELS.map((l, i): [number, string] => [i, tr(l)])], u.trust_fixed ?? "")}<button class="btn quiet">Save level</button></form>
    ${u.signature && c.access.team("warn") && html`<h3>Signature</h3><p class="pre">${u.signature}</p><form method="post" action="/member/${u.id}/signature/remove" data-confirm="Remove the signature of ${u.username}?"><button class="btn quiet small">Remove signature</button></form>`}
    ${!!u.held && html`<p class="note">The sign-up looked like a program, or the address or connection was found in a spam database. Posts are reviewed until a moderator approves one.</p>`}`;
}
const home = (u: Row) => url("member", u.id, u.username);
post("/member/:id/signature/remove", (c) => {
  const u = target(c, "warn");
  db.run("UPDATE users SET signature = '' WHERE id = ?", u.id);
  F.logAction(c.user!.id, "Signature removed", u.username, home(u));
  return c.redirect(home(u), "Signature removed.");
});
post("/member/:id/note", async (c) => {
  const u = target(c, "notes"), text = (await c.form()).text("text").slice(0, 2000);
  if (!text) throw new HttpError(422, "Write a note first.");
  T.addNote(u.id, c.user!.id, text);
  F.logAction(c.user!.id, "Note for the team saved", u.username, home(u));
  return c.redirect(home(u), "Note saved.");
});
post("/member/:id/note/:note/delete", (c) => {
  const u = target(c, "notes"), n = db.get("SELECT * FROM member_notes WHERE id = ? AND user_id = ?", Number(c.params.note) || 0, u.id);
  if (!n || (n.by_id !== c.user!.id && !c.access.isAdmin)) throw notFound();
  db.run("DELETE FROM member_notes WHERE id = ?", n.id);
  F.logAction(c.user!.id, "Note for the team deleted", u.username, home(u));
  return c.redirect(home(u), "Note deleted.");
});
post("/member/:id/level", async (c) => {
  const u = target(c, "notes"), v = (await c.form()).str("level");
  const level = v === "" ? null : Math.min(Math.max(NEW, Number(v) || 0), REGULAR);
  db.run("UPDATE users SET trust_fixed = ? WHERE id = ?", level, u.id);
  F.logAction(c.user!.id, "Level changed", `${u.username}: ${level === null ? "calculated" : LEVELS[level]}`, home(u));
  return c.redirect(home(u), "Level saved.");
});

/* ---------- Admin: rules ---------- */

const kinds = Object.keys(R.KINDS) as R.Kind[];
const rulesPage = (c: Ctx, error = "", v: { kind?: string; pattern?: string } = {}) => {
  const list = db.all("SELECT * FROM rules ORDER BY kind, pattern");
  return adminPage(c, tr("Rules"), html`${problem(error)}<p>Rules don't apply to the team. “Review” doesn't hold back regular members.</p>
    ${kinds.map((k) => { const mine = list.filter((r) => r.kind === k), x = R.KINDS[k]; return html`<section><h2>${tr(x.label)}</h2>
      ${mine.length > 0 && html`<div class="panel scroll"><table><thead><tr><th>Applies to</th><th>What happens</th><th>Matches</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${mine.map((r) => html`<tr><td><code>${r.pattern}</code></td><td>${tr(x.actions[r.action])}</td><td>${fmt(r.hits)}</td>
        <td><form method="post" action="/admin/rules/${r.id}/delete"><button class="act bad">Delete<span class="sr"> ${r.pattern}</span></button></form></td></tr>`)}</tbody></table></div>`}
      ${adder(tr("Add rules"), v.kind === k, html`<form method="post" action="/admin/rules" class="panel form"><input type="hidden" name="kind" value="${k}"><div class="field"><label for="f-${k}">Add, one per line</label><textarea id="f-${k}" name="pattern" rows="2" maxlength="20000" required aria-describedby="h-${k}">${"\n"}${v.kind === k ? v.pattern : ""}</textarea><small id="h-${k}">${tr(x.hint)}</small></div>
        <fieldset class="row"><legend>What happens</legend>${trPairs(Object.entries(x.actions)).map(([a, l], i) => html`<label class="check"><input type="radio" name="action" value="${a}"${i === 0 && raw(" checked")}> ${l}</label>`)}</fieldset><button class="btn">Add</button></form>`)}</section>`; })}`);
};
get("/admin/rules", (c) => { c.needAdmin(); return c.html(rulesPage(c)); });
post("/admin/rules", async (c) => {
  const me = c.needAdmin();
  const f = await c.form();
  const kind = f.str("kind") as R.Kind, action = f.str("action"), text = f.text("pattern").slice(0, 20_000);
  if (!kinds.includes(kind) || !Object.hasOwn(R.KINDS[kind].actions, action)) throw new HttpError(422, "Choose what happens.");
  const lines = [...new Set(text.split("\n").map((l) => l.trim()).filter(Boolean))].slice(0, 1000), good: string[] = [];
  for (const l of lines) {
    const r = R.parse(kind, l);
    if (!r.pattern) return c.html(rulesPage(c, `“${l.slice(0, 80)}”: ${r.error}`, { kind, pattern: text }), 422);
    if (action === "block" && R.matches(r.pattern, c.ip)) return c.html(rulesPage(c, tr`“${r.pattern}” contains your own connection. You would lock yourself out.`, { kind, pattern: text }), 422);
    good.push(r.pattern);
  }
  if (!good.length) return c.html(rulesPage(c, "Enter at least one line."), 422);
  db.tx(() => { for (const p of good) db.run("INSERT INTO rules (kind, pattern, action, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (kind, pattern) DO UPDATE SET action = excluded.action", kind, p, action, Date.now()); });
  R.changed();
  F.logAction(me.id, "Rules added", `${R.KINDS[kind].label}: ${good.slice(0, 5).join(", ")}${good.length > 5 ? "…" : ""}`, "/admin/rules");
  return c.redirect("/admin/rules", tr`${plural(good.length, "rule", "rules")} saved.`);
});
post("/admin/rules/:id/delete", (c) => {
  const me = c.needAdmin(), r = db.get("SELECT * FROM rules WHERE id = ?", c.id);
  if (!r) throw notFound();
  db.run("DELETE FROM rules WHERE id = ?", r.id);
  R.changed();
  F.logAction(me.id, "Rule deleted", r.pattern, "/admin/rules");
  return c.redirect("/admin/rules", "Rule deleted.");
});

/* ---------- Announcements ---------- */

const announcePage = (c: Ctx, error = "", text = "") => adminPage(c, tr("Announcements"), html`${problem(error)}
  ${adder(tr("New announcement"), error || !A.all().length, html`<form method="post" class="panel form"><p>Appears at the top of every page until someone closes it. The three newest are shown.</p>
    <div class="field"><label for="f-text">Text</label><textarea id="f-text" name="text" rows="3" maxlength="1000" required aria-describedby="h-text">${"\n"}${text}</textarea><small id="h-text">You can use Markdown, for example for links.</small></div>
    ${select(tr("Who sees it"), "members", [["0", tr("Everyone")], ["1", tr("Only members who are logged in")]], "0")}
    <fieldset class="pick"><legend>Only for these groups. Without a choice, it is for everyone above</legend>${db.all("SELECT id, name FROM groups ORDER BY id").map((g) => html`<label><input type="checkbox" name="group" value="${g.id}"> ${tr(g.name)}</label>`)}</fieldset>
    ${select(tr("Where"), "place", trPairs(Object.entries(A.PLACES)), "")}${select(tr("Look"), "tone", trPairs(Object.entries(A.TONES)), "")}
    ${timeField(undefined, tr("Leave empty to show it right away."))}${select(tr("How long"), "days", [[1, plural(1, "day", "days")], [7, plural(7, "day", "days")], [30, plural(30, "day", "days")], [0, tr("Until I delete it")]], 7)}<button class="btn">Publish</button></form>`)}
  ${A.all().map((a) => html`<article class="panel form"><div class="note announce${a.tone && ` ${a.tone}`}"><div class="prose">${urgency(a.tone)}${raw(a.html)}</div></div><p class="hint">${a.starts_at > Date.now() && html`<b>${tr`Starts ${fullDate(a.starts_at)}`}</b>, `}${a.place && `${tr(A.PLACES[a.place as "home"])}, `}${A.groupsOf(a).length ? A.groupsOf(a).map((id) => tr(db.value("SELECT name FROM groups WHERE id = ?", id) ?? "–")).join(", ") : a.members_only ? tr("Members only") : tr("Everyone")}, ${a.ends_at ? (a.ends_at < Date.now() ? tr`ended ${shortDate(a.ends_at)}` : tr`until ${shortDate(a.ends_at)}`) : tr("no end")}</p>
    <form method="post" action="/admin/announcements/${a.id}/delete" data-confirm="Delete this announcement?"><button class="act bad">Delete</button></form></article>`)}`);
get("/admin/announcements", (c) => { c.needAdmin(); return c.html(announcePage(c)); });
post("/admin/announcements", async (c) => {
  const me = c.needAdmin();
  const f = await c.form(), text = f.text("text").slice(0, 1000);
  if (!text) return c.html(announcePage(c, "Write a text first."), 422);
  const from = f.str("at") ? readTime(f) : undefined;
  if (Number.isNaN(from)) return c.html(announcePage(c, "Choose a date and a time.", text), 422);
  A.add({ text, members: f.str("members") === "1", days: Math.min(Math.max(0, f.int("days")), 365), tone: f.str("tone"), place: f.str("place"), groups: f.ints("group").filter((id) => db.get("SELECT 1 FROM groups WHERE id = ?", id)), from });
  F.logAction(me.id, "Announcement published", text.slice(0, 100), "/admin/announcements");
  return c.redirect("/admin/announcements", "Published.");
});
post("/admin/announcements/:id/delete", (c) => {
  const me = c.needAdmin(), a = db.get("SELECT * FROM announcements WHERE id = ?", c.id);
  if (!a) throw notFound();
  db.run("DELETE FROM announcements WHERE id = ?", a.id);
  F.logAction(me.id, "Announcement deleted", a.text.slice(0, 100), "/admin/announcements");
  return c.redirect("/admin/announcements", "Deleted.");
});
post("/announcement/:id/close", async (c) => {
  const back = safePath((await c.form()).str("back", 1000));
  if (!db.get("SELECT 1 FROM announcements WHERE id = ?", c.id)) return c.redirect(back);
  if (c.user) db.run("INSERT OR IGNORE INTO announcements_seen VALUES (?, ?)", c.user.id, c.id);
  else c.setCookie("closed", [...c.cookie("closed").split(".").filter((x) => /^\d{1,9}$/.test(x)).slice(-9), c.id].join("."), 90 * 86400);
  return c.redirect(back);
});
