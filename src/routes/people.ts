import { byMember } from "../areas.ts";
import { lineOf } from "../mails.ts";
import { tr } from "../i18n.ts";
import { get, post, forbidden, notFound, HttpError, type Ctx } from "../http.ts";
import { block } from "../hooks.ts";
import { html, raw, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { type Access, type Team, idList } from "../access.ts";
import { symbol } from "../icons.ts";
import { isBanned } from "../auth.ts";
import { Limiter, HOUR, MIN, fmt, fullDate, plural, shortDate, url } from "../util.ts";
import { avatar, editor, field, hue, icon, layout, mark, pager, problem, select, tally, topicRows, userLink, when, teamTag } from "../views/layout.ts";
import { inbox, isShow, latest } from "../views/inbox.ts";
import * as F from "../forum.ts";
import * as M from "../moderation.ts";
import * as Msg from "../messages.ts";
import { dropDraft } from "../drafts.ts";
import { attachedTo } from "./attached.ts";
import { caseList } from "./public.ts";
import { badgeView, fieldValue, peopleTabs, watchMenu } from "./community.ts";
import * as C from "../community.ts";
import { otherReports } from "./reports.ts";
import { memberTools, teamBox, workloadView } from "./tools.ts";
import { filesRefused } from "../posting.ts";
import { checkText, REFUSED } from "../rules.ts";
import * as W from "../who.ts";
import { coverView, formerly, levelFor, reactionsOf, solutionsOf } from "./members.ts";
import { plain, shorten } from "../seo.ts";
import { LEVELS, NEW, nextLevel, trustOf } from "../trust.ts";

const SORTS: Record<string, [label: string, sql: string]> = { "": ["Most posts", "u.post_count DESC, u.id"], new: ["Newest", "u.id DESC"], name: ["By name", "u.username_key"] };
get("/members", (c) => {
  const sort = Object.hasOwn(SORTS, c.q("sort")) ? c.q("sort") : "";
  const q = c.q("name").slice(0, 40);
  const like = `%${q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  const total: number = db.value("SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND username_key LIKE ? ESCAPE '\\'", like);
  const list = db.all(
    `SELECT u.*, g.name group_name, g.is_staff FROM users u JOIN groups g ON g.id = u.group_id
     WHERE u.deleted_at IS NULL AND username_key LIKE ? ESCAPE '\\' ORDER BY ${SORTS[sort][1]} LIMIT 30 OFFSET ?`, like, (c.page - 1) * 30);
  return c.html(layout(c, { title: tr("Members"), body: html`<h1>Members</h1>${peopleTabs(c)}
    <form class="panel form inline">${field({ label: tr("Name"), name: "name", type: "search", value: q })}${select(tr("Order"), "sort", Object.entries(SORTS).map(([k, [label]]): [string, string] => [k, tr(label)]), sort)}<button class="btn">Search</button></form>
    ${list.length ? html`<ul class="people panel">${list.map((u) => html`<li>${avatar(u as any)}<p>${userLink(u.id, u.username)}${u.is_staff ? html` ${teamTag(u.group_id, u.group_name)}` : ""}
      <span>${plural(u.post_count, "post", "posts")}, joined ${shortDate(u.created_at)}</span></p></li>`)}</ul>` : html`<p class="empty panel">Nobody found.</p>`}
    ${pager(c, c.page, Math.ceil(total / 30))}` }));
});

get("/member/:id", (c) => {
  const u = db.get("SELECT u.*, g.name group_name, (g.is_staff = 1 OR g.areas <> '') is_staff FROM users u JOIN groups g ON g.id = u.group_id WHERE u.id = ?", c.id);
  if (!u) throw notFound("This member doesn't exist.");
  if (u.deleted_at) throw notFound("This account was deleted.");
  const all = W.seesProfile(c.access, u), online = W.seesOnline(c.access, u), mine = c.user?.id === u.id;
  const recent = !all ? [] : db.all(
    `SELECT p.id, p.html, p.created_at, t.title, t.forum_id, CASE WHEN t.first_post_id = p.id THEN 1 ELSE 0 END started, CASE WHEN t.solution_id = p.id THEN 1 ELSE 0 END solved, (SELECT COUNT(*) FROM reactions r WHERE r.post_id = p.id) liked
     FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.user_id = ? AND p.deleted_at IS NULL AND ${F.visibleTopics(c.access)} ORDER BY p.id DESC LIMIT 10`, u.id);
  const banned = isBanned(u);
  const blocked = c.user ? !!db.get("SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?", c.user.id, u.id) : false;
  const history = c.access.team("warn") ? db.all("SELECT * FROM decisions WHERE user_id = ? ORDER BY id DESC LIMIT 20", u.id) : [];
  const reach = !!c.user && c.user.id !== u.id && (!u.is_staff || c.access.isAdmin), may = (r: Team) => reach && c.access.team(r);
  const title = u.title || C.rankFor(C.ranks(), u.post_count), values = C.valuesFor(c.access, u.id), groups = all ? C.groupsOf(u.id) : [];
  const blogs = [...c.access.nodes.values()].filter((n) => byMember(n.kind) && c.access.can("view", n.id) && db.get(`SELECT 1 FROM topics t WHERE t.forum_id = ? AND t.user_id = ? AND ${F.visibleTopics(c.access)} LIMIT 1`, n.id, u.id));
  const by = c.access.team("private") && u.invited_by && db.get("SELECT id, username FROM users WHERE id = ?", u.invited_by);
  const started: number = all ? db.value(`SELECT COUNT(*) FROM topics t INDEXED BY topics_own WHERE t.user_id = ? AND t.forum_id IN ${idList(c.access.forums())} AND ${F.visibleTopics(c.access)}`, u.id) : 0;
  const words = (p: Row) => shorten(plain(p.html).replace(/ (?=[.,;:!?)])/g, ""), 220);
  const beside = [
    u.bio && all && html`<section class="panel box"><h2>About me</h2><div class="prose">${raw(F.render(u.bio).html)}</div></section>`,
    values.length > 0 && html`<section class="panel box"><h2>Profile</h2><dl class="facts">${values.map((f) => html`<div><dt>${f.title}</dt><dd>${fieldValue(f)}</dd></div>`)}</dl></section>`,
    all && badgeView(c, u),
    mine && !u.is_staff && html`<section class="panel box"><h2>Your trust level: ${tr(LEVELS[trustOf(u)])}</h2><p>${nextLevel(u) || tr("You can improve wiki posts, and your reports count when posts are hidden automatically.")}</p></section>`,
  ].filter(Boolean);
  return c.html(layout(c, { title: u.username, body: html`
    <div class="profile panel">${coverView(u, all)}
      <div class="whois"><span class="face">${avatar(u as any, "xl")}${online && u.last_seen_at > Date.now() - 10 * MIN && html`<span class="here" title="Online now"><span class="sr">Online now</span></span>`}</span>
        <div><h1>${u.username}</h1><p>${title}${u.is_staff ? html` ${teamTag(u.group_id, u.group_name)}` : ""}${groups.map((g) => html` <span class="tag">${g.name}</span>`)}${banned && html` <span class="tag bad">Banned</span>`}</p>
          <p class="byline">${all && u.location && html`<span>${symbol("map")}${u.location}</span>`}<span>${symbol("calendar")}<span>Joined ${shortDate(u.created_at)}</span></span>${online && html`<span>${icon("eye")}<span>Last seen: ${when(u.last_seen_at)}</span></span>`}${by && html`<span>${icon("people")}<span>Invited by ${userLink(by.id, by.username)}</span></span>`}</p>${formerly(c, u)}</div>
        <div class="row">${c.user && !mine && html`${c.access.fine("message") && W.mayWrite(c.access, u) && html`<a class="btn" href="/messages/new?to=${encodeURIComponent(u.username)}">Send message</a>`}${watchMenu(c, "member", u.id, u.username)}
          ${(blocked || !u.is_staff) && html`<form method="post" action="/member/${u.id}/block"><button class="btn quiet" name="on" value="${blocked ? 0 : 1}">${blocked ? tr("Unblock") : tr("Block")}</button></form>`}`}
          ${blogs.map((n) => html`<a class="btn quiet" href="${url("forum", n.id, n.title)}?by=${u.id}">${symbol(n.icon || "book")}${n.title}</a>`)}
          ${mine && html`<a class="btn quiet" href="/account">Edit profile</a>`}</div></div>
      ${levelFor(u, all)}<dl class="stats"><div><dt>Posts</dt><dd>${fmt(u.post_count)}</dd></div>${all && html`<div><dt>Topics</dt><dd>${fmt(started)}</dd></div><div><dt>Reactions</dt><dd>${fmt(reactionsOf(u.id))}</dd></div><div><dt>Solutions</dt><dd>${fmt(solutionsOf(u.id))}</dd></div>`}</dl></div>
    ${c.access.team("private") && !mine && (u.see_profile !== "all" || u.see_online !== "all") && html`<p class="note">You see more here than others because you're in the team. This member shows ${u.see_profile === "all" ? tr("the last visit") : u.see_online === "all" ? tr("the details") : tr("the details and the last visit")} only to some people.</p>`}
    <div class="member">${beside.length > 0 && html`<div class="infos">${beside}</div>`}<div class="flow">
    ${!all && html`<p class="empty panel">${tr`${u.username} shows more only to some people.`}</p>`}
    ${all && html`<section class="panel box"><div class="section"><h2>Recent posts</h2>${recent.length > 0 && html`<a href="/search?author=${encodeURIComponent(u.username)}&amp;sort=new">Show all<span class="sr"> ${tr("Posts")}</span></a>`}</div>${recent.length ? html`<ul class="hits">${recent.map((p) => { const n = c.access.nodes.get(p.forum_id)!, text = words(p); return html`<li><h3><a href="/post/${p.id}">${p.title}</a></h3>
      ${text && html`<p>${text}</p>`}<p class="byline"><a class="in ${hue(n.id)}" href="${url("forum", n.id, n.title)}">${symbol(n.icon || "chat")}${n.title}</a><span>${p.started ? html`<span>Started ${when(p.created_at)}</span>` : html`<span>Replied ${when(p.created_at)}</span>`}</span>${p.liked > 0 && html`<span>${icon("react")}${plural(p.liked, "reaction", "reactions")}</span>`}${!!p.solved && html`<span class="tag good">${icon("check")}Solution</span>`}</p></li>`; })}</ul>` : html`<p class="hint">No posts yet.</p>`}</section>`}
    ${(["warn", "ban", "spam", "notes"] as const).some(may) && html`<section><h2>Moderation</h2>
      ${may("warn") && html`<p>${plural(M.activePoints(u.id), "warning point", "warning points")}. <a href="/member/${u.id}/warn">Warn ${u.username}</a></p>`}
      ${may("warn") && history.length > 0 && html`<div class="panel scroll"><table><tbody>${history.map((d) => html`<tr><td>${when(d.created_at)}</td><td>${({ warning: tr`Warning, ${plural(d.points, "point", "points")}`, ban: tr("Ban"), post: tr("Post removed"), topic: tr("Topic removed"), reply: tr("Replies stopped in a topic") } as Record<string, string>)[d.kind]}${d.withdrawn_at && html` <span class="tag">Withdrawn</span>`}</td><td>${d.reason}</td></tr>`)}</tbody></table></div>`}
      ${!may("ban") ? "" : banned ? html`<form method="post" action="/member/${u.id}/unban" class="panel form">
        <p>Banned ${u.banned_until ? tr`until ${shortDate(u.banned_until)}` : tr("permanently")}.${u.ban_reason && tr` Reason: ${u.ban_reason}`}</p><button class="btn">Lift ban</button></form>`
      : html`<form method="post" action="/member/${u.id}/ban" class="panel form inline" data-confirm="Ban ${u.username}?">
        <div class="field"><label for="f-days">Duration</label><select id="f-days" name="days"><option value="1">1 day</option><option value="7">1 week</option><option value="30">30 days</option><option value="0">Permanent</option></select></div>
        ${field({ label: tr("Reason"), name: "reason", hint: tr("Shown when they try to log in."), attrs: 'required maxlength="200"' })}<button class="btn danger">Ban</button></form>`}
      ${may("spam") && !banned && !u.is_staff && (M.looksNew(u) || c.access.isAdmin) && html`<form method="post" action="/member/${u.id}/spam" class="panel form" data-confirm="Remove all posts by ${u.username} and ban the account?"><p>A spammer? This removes all their posts, topics and unanswered messages and bans the account.</p><button class="btn danger">Remove as spam</button></form>`}${may("notes") && memberTools(c, u)}</section>`}
    ${block("member.bottom", c, { member: u })}</div></div>` }));
});

/* ---------- Notifications ---------- */

/** Actions are stored in English, some with a detail after a colon. */
export const logged = (action: string) => { const i = action.indexOf(": "); return i < 0 ? tr(action) : `${tr(action.slice(0, i))}: ${tr(action.slice(i + 2))}`; };
/** Back to the part of the list somebody was looking at. */
const inboxAt = (show: string) => isShow(show) && show !== "all" ? `/notifications?show=${show}` : "/notifications";
get("/notifications", (c) => {
  c.need();
  const show = c.q("show");
  return c.html(layout(c, { title: tr("Notifications"), narrow: true, body: inbox(c, isShow(show) ? show : "all") }));
});
/** For the window that opens at the bell. */
get("/api/inbox", (c) => { c.need(); return c.json({ html: latest(c).s }); });
get("/notification/:id", (c) => {
  const u = c.need();
  const n = db.get("SELECT * FROM notifications WHERE id = ? AND user_id = ?", c.id, u.id);
  if (!n) throw notFound();
  db.run("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?", Date.now(), n.id);
  return c.redirect(`/post/${n.post_id}`);
});
get("/alert/:id", (c) => {
  const u = c.need(), a = db.get("SELECT * FROM alerts WHERE id = ? AND user_id = ?", c.id, u.id);
  if (!a) throw notFound();
  db.run("UPDATE alerts SET read_at = COALESCE(read_at, ?) WHERE id = ?", Date.now(), a.id);
  return c.redirect(a.link);
});
post("/notification/:id/remove", async (c) => {
  const u = c.need(), n = db.get("SELECT * FROM notifications WHERE id = ? AND user_id = ?", c.id, u.id);
  // Reactions to one post are one entry
  if (n?.type === "reaction") db.run("DELETE FROM notifications WHERE user_id = ? AND type = 'reaction' AND post_id = ?", u.id, n.post_id);
  else if (n) db.run("DELETE FROM notifications WHERE id = ?", n.id);
  return c.redirect(inboxAt((await c.form()).str("show")));
});
post("/alert/:id/remove", async (c) => {
  db.run("DELETE FROM alerts WHERE id = ? AND user_id = ?", c.id, c.need().id);
  return c.redirect(inboxAt((await c.form()).str("show")));
});
/** The newest thing nobody has looked at, for a message from the browser. */
get("/api/news", (c) => {
  c.need();
  const [x, ...more] = F.newsToPush(c.access);
  const title = !x ? tr("Something new on the forum") : x.source === "notice" ? lineOf(x) : x.source === "decision" ? M.what(x) : x.source === "message" ? tr`${x.username} sent you a message: ${x.title}` : x.title;
  return c.json({ title, url: x ? `/${x.source === "message" ? "messages" : x.source === "notice" ? "notification" : x.source}/${x.id}` : "/notifications", body: more.length ? tr`and ${more.length} more` : "" });
});
post("/notifications/read", async (c) => {
  const u = c.need();
  for (const table of ["notifications", "decisions", "alerts"]) db.run(`UPDATE ${table} SET read_at = ? WHERE user_id = ? AND read_at IS NULL${table === "decisions" ? "" : " AND hidden = 0"}`, Date.now(), u.id);
  db.run("UPDATE reports SET seen_at = ? WHERE user_id = ? AND outcome <> '' AND seen_at IS NULL", Date.now(), u.id);
  return c.redirect(inboxAt((await c.form()).str("show")));
});

/* ---------- Private messages ---------- */

const pmLimit = new Limiter(30, HOUR), pmLimitNew = new Limiter(10, HOUR);
const refused = (c: Ctx, text: string) => !c.access.team("fast") && checkText(text) === "refuse" ? REFUSED : "";
/** The name of a recipient who has blocked the sender or only takes messages from others, if any. */
const refusing = (a: Access, to: number[]) => to.map((id) => db.get("SELECT id, username, may_write FROM users WHERE id = ?", id)!).find((u) => F.blockedBy(u.id).has(a.user!.id) || !W.mayWrite(a, u))?.username as string | undefined;
function pmThrottle(c: Ctx) {
  c.needConfirmed();
  if (c.access.team("fast")) return;
  const key = String(c.user!.id);
  const limit = trustOf(c.user!) === NEW ? pmLimitNew : pmLimit;
  if (limit.blocked(key)) throw new HttpError(429, "You've sent a lot of messages in the last hour. Try again later.");
  limit.hit(key);
}
const members = (id: number) => db.all("SELECT u.id, u.username, u.avatar_at FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = ? ORDER BY u.username_key", id);

get("/messages", (c) => {
  const u = c.need(), q = c.q("q").trim().slice(0, 100), size = 20, found = q ? Msg.find(u.id, q, size, (c.page - 1) * size) : undefined;
  if (found && c.page > 1 && !found.hits.length) throw notFound();
  const only = found && (c.page > 1 ? [] : found.titles);
  const list = only && !only.length ? [] : db.all(
    `SELECT c.*, m.last_read_id, x.user_id, x.created_at, a.username, a.avatar_at,
       (SELECT COUNT(*) FROM messages y WHERE y.conversation_id = c.id AND y.id > m.last_read_id) new_count
     FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id JOIN messages x ON x.id = c.last_message_id JOIN users a ON a.id = x.user_id
     WHERE m.user_id = ? AND ${F.LISTED}${only ? ` AND c.id IN ${idList(only)}` : ""} ORDER BY c.last_message_id DESC LIMIT 100`, u.id);
  return c.html(layout(c, { title: tr("Messages"), narrow: true, body: html`<div class="head"><h1>Messages</h1>${c.access.fine("message") && html`<a class="btn" href="/messages/new">New message</a>`}</div>
    ${(q || list.length > 0) && html`<form class="panel form inline" action="/messages">${field({ label: tr("Search in your messages"), name: "q", type: "search", value: q, attrs: 'maxlength="100"' })}<button class="btn">Search</button>${q && html` <a class="btn quiet" href="/messages">All messages</a>`}</form>`}
    ${found && !found.total && !found.titles.length ? html`<p class="empty panel">Nothing found.</p>` : found ? html`${list.length > 0 && html`<h2>Subjects</h2>`}` : ""}
    ${list.length ? html`<ul class="people one panel">${list.map((m) => html`<li${m.new_count > 0 && raw(' class="fresh"')}>${avatar({ id: m.user_id, username: m.username, avatar_at: m.avatar_at })}
      <p><a href="/messages/${m.id}"><b>${m.title}</b></a>${tally(m.new_count)}<span>${members(m.id).filter((x) => x.id !== u.id).map((x) => x.username).join(", ")}, ${when(m.created_at)}</span></p></li>`)}</ul>`
    : !found && html`<p class="empty panel">No messages yet.</p>`}
    ${found && found.hits.length > 0 && html`<h2>${plural(found.total, "message", "messages")}</h2><ul class="hits panel">${found.hits.map((h) => html`<li><h3><a href="/message/${h.id}">${h.title}</a></h3><p>${mark(h.snippet)}</p><p class="hint">${h.username}, ${when(h.created_at)}</p></li>`)}</ul>`}
    ${found && pager(c, c.page, Math.ceil(found.total / size))}` }));
});

const newPage = (c: Ctx, v: { to?: string; title?: string; body?: string }, error = ""): Raw => (c.noFiles = !c.access.fine("attach"), layout(c, { title: tr("New message"), narrow: true, body: html`<h1>New message</h1>${problem(error)}
  <form method="post" action="/messages/new" class="panel form">${field({ label: tr("To"), name: "to", value: v.to, hint: tr("Separate several names with commas, ten at most."), attrs: "required" })}
    ${field({ label: tr("Subject"), name: "title", value: v.title, attrs: 'required minlength="3" maxlength="120"' })}${editor(v.body, "new-message")}<button class="btn">Send message</button></form>` }));
/** Members named in a field, separated by commas, and what is wrong with them. */
function recipients(c: Ctx, text: string): { ids: number[]; error: string } {
  const found = [...new Set(text.split(",").map((s) => s.trim().replace(/^@/, "")).filter(Boolean))].map((n) => [n, F.lookupUser(n)] as const);
  const missing = found.filter(([, x]) => !x).map(([n]) => n), ids = [...new Set(found.flatMap(([, x]) => (x && x.id !== c.user!.id ? [Number(x.id)] : [])))], refuses = refusing(c.access, ids);
  return { ids, error: missing.length ? tr`No member named ${missing.join(", ")}.` : !ids.length ? "Enter at least one other member." : refuses ? tr`${refuses} doesn't accept messages from you.` : "" };
}
const needMessages = (c: Ctx) => { const u = c.need(); if (!c.access.fine("message")) throw forbidden("You can answer messages, but not start new conversations."); return u; };
get("/messages/new", (c) => { needMessages(c); return c.html(newPage(c, { to: c.q("to").slice(0, 60) })); });
post("/messages/new", async (c) => {
  const u = needMessages(c);
  const f = await c.form();
  const v = { to: f.str("to", 400), title: f.str("title", 400), body: f.text("body") };
  const { ids, error: who } = recipients(c, v.to);
  const error = who || (ids.length > Msg.MOST ? "Ten recipients at most." : F.checkTitle(v.title) || F.checkBody(v.body) || refused(c, `${v.title} ${v.body}`) || filesRefused(c.access, v.body));
  if (error) return c.html(newPage(c, v, error), 422);
  pmThrottle(c);
  dropDraft(u.id, "new-message");
  return c.redirect(`/messages/${F.startConversation(u.id, ids, v.title, v.body)}`);
});

function conversation(c: Ctx): Row {
  const u = c.need();
  const x = db.get("SELECT c.*, m.since_id FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = ? WHERE c.id = ?", u.id, c.id);
  if (!x) throw notFound("This conversation doesn't exist.");
  return x;
}
const conversationPage = (c: Ctx, x: Row, draft = "", error = "", add?: { names: string; error: string }) => {
  const total: number = db.value("SELECT COUNT(*) FROM messages WHERE conversation_id = ? AND id >= ?", x.id, x.since_id);
  const pages = Math.max(1, Math.ceil(total / 30));
  const page = Math.min(c.q("page") ? c.page : pages, pages);
  const list = db.all("SELECT m.*, u.username, u.avatar_at FROM messages m JOIN users u ON u.id = m.user_id WHERE conversation_id = ? AND m.id >= ? ORDER BY m.id LIMIT 30 OFFSET ?", x.id, x.since_id, (page - 1) * 30), added = Msg.addedWith(x.id);
  db.run("UPDATE conversation_members SET last_read_id = GREATEST(last_read_id, ?) WHERE conversation_id = ? AND user_id = ?", list.at(-1)?.id ?? 0, x.id, c.user!.id);
  const people = members(x.id), left = db.all("SELECT u.username FROM conversation_left l JOIN users u ON u.id = l.user_id WHERE l.conversation_id = ? ORDER BY l.left_at", x.id);
  const pageLink = (n: number, l: string) => html`<a href="?page=${n}">${l}</a>`;
  c.noFiles = !c.access.fine("attach");
  return layout(c, { title: x.title, narrow: true, body: html`<p class="up-link"><a href="/messages">All messages</a></p><h1>${x.title}</h1>
    <p class="hint">Participants: ${people.map((m, i) => html`${i > 0 && ", "}${userLink(m.id, m.username)}`)}${left.length > 0 && html`. No longer part of it: ${left.map((m) => m.username).join(", ")}`}</p>
    ${pages > 1 && html`<nav class="pager" aria-label="Pages">${page > 1 && pageLink(page - 1, tr("Older"))}${page < pages && pageLink(page + 1, tr("Newer"))}</nav>`}
    ${x.since_id > 0 && page === 1 && html`<p class="hint">You were added later. What was written before stays with the others.</p>`}
    ${list.map((m) => m.added ? html`<p class="hint msg-note" id="m${m.id}">${added.has(m.id) ? tr`${m.username} added ${added.get(m.id)!.map((a) => a.username).join(", ")}` : tr`${m.username} added somebody who is no longer here`}, ${when(m.created_at)}</p>` : html`<article class="msg${m.user_id === c.user!.id ? " own" : ""}" id="m${m.id}">${avatar({ id: m.user_id, username: m.username, avatar_at: m.avatar_at })}
      <div class="panel"><p class="hint">${userLink(m.user_id, m.username)}, ${when(m.created_at)}${m.edited_at && !m.deleted_at && html`, <span title="${fullDate(m.edited_at)}">edited</span>`}</p>${m.deleted_at ? html`<p class="hint">This message was deleted.</p>` : html`<div class="prose">${raw(m.html)}</div>
      <div class="msg-acts">${m.user_id !== c.user!.id ? html`<a class="act" href="/message/${m.id}/report">Report</a>` : html`${Msg.mayChange(c.access, m) && html`<a class="act" href="/message/${m.id}/edit">Edit</a>`}<form method="post" action="/message/${m.id}/delete" data-confirm="Delete this message for everybody? This can't be undone."><button class="act">Delete</button></form>`}</div>`}</div></article>`)}
    ${problem(error)}${people.length > 1 || !left.length ? html`<form method="post" action="/messages/${x.id}" class="panel form">${editor(draft, `message-${x.id}`, tr("Your message"))}<button class="btn">Send message</button></form>` : html`<p class="empty panel">Everyone else has left this conversation.</p>`}
    ${mayAdd(c, x) && html`<details class="panel more-people" id="add"${add && raw(" open")}><summary>Add people</summary>${problem(add?.error ?? "")}<form method="post" action="/messages/${x.id}/add">${field({ label: tr("Names"), name: "names", value: add?.names, hint: tr("Separate several names with commas. They only see what is written from now on, and everybody sees that you added them."), attrs: "required" })}<button class="btn">Add</button></form></details>`}
    <form method="post" action="/messages/${x.id}/leave" data-confirm="Leave this conversation? You won't be able to read it any more."><button class="btn quiet">Leave conversation</button> <span class="hint">You can't read it any more then and get no new messages. The others keep what you wrote.</span></form>` });
};
get("/messages/:id", (c) => c.html(conversationPage(c, conversation(c))));
post("/messages/:id", async (c) => {
  const x = conversation(c);
  const body = (await c.form()).text("body");
  const error = messageProblem(c, x, body);
  if (error) return c.html(conversationPage(c, x, body, error), 422);
  pmThrottle(c);
  dropDraft(c.user!.id, `message-${x.id}`);
  return c.redirect(`/messages/${x.id}#m${F.addMessage(x.id, c.user!.id, body)}`);
});
/** The one who started a conversation decides who is part of it. */
const mayAdd = (c: Ctx, x: Row) => c.access.fine("message") && Msg.starterOf(x.id) === c.user!.id && members(x.id).length <= Msg.MOST;
post("/messages/:id/add", async (c) => {
  const x = conversation(c);
  if (!mayAdd(c, x)) throw forbidden("Only the member who started this conversation can add people, up to ten.");
  const names = (await c.form()).str("names", 400), { ids, error: who } = recipients(c, names), error = who || Msg.whyNotAdd(x.id, c.user!.id, ids);
  if (error) return c.html(conversationPage(c, x, "", "", { names, error }), 422);
  pmThrottle(c);
  return c.redirect(`/messages/${x.id}#m${Msg.addPeople(x.id, c.user!.id, ids)}`);
});

/** Leads to a message, on whatever page of its conversation it is. */
const linkTo = (userId: number, m: Row) => `/messages/${m.conversation_id}?page=${Math.ceil(Msg.placeOf(userId, m) / 30)}#m${m.id}`;
function oneMessage(c: Ctx): Row {
  const m = Msg.messageFor(c.need().id, c.id);
  if (!m) throw notFound("This message doesn't exist.");
  return m;
}
get("/message/:id", (c) => { const m = oneMessage(c); return c.redirect(linkTo(c.user!.id, m)); });
/** One's own. Messages of others are treated as if they weren't there. */
function ownMessage(c: Ctx): Row {
  const m = oneMessage(c);
  if (m.user_id !== c.user!.id) throw notFound("This message doesn't exist.");
  return m;
}
function changeable(c: Ctx): Row {
  const m = ownMessage(c);
  if (!Msg.mayChange(c.access, m)) throw forbidden("This message can't be changed any more.");
  return m;
}
/** Changes a message by the rules for new ones. Returns an error message or an empty string. */
function change(c: Ctx, m: Row, body: string): string {
  c.needConfirmed();
  const error = messageProblem(c, { id: m.conversation_id }, body);
  if (error) return error;
  pmThrottle(c);
  Msg.changeMessage(m, body);
  return "";
}
const changePage = (c: Ctx, m: Row, body: string, error = "") => (c.noFiles = !c.access.fine("attach"), layout(c, { title: tr("Edit message"), narrow: true, body: html`<h1>Edit message</h1>${problem(error)}
  <form method="post" action="/message/${m.id}/edit" class="panel form">${editor(body, `change-${m.id}`, tr("Your message"))}<p class="hint">Everybody in the conversation sees that the message was changed.</p>
    <div class="row"><button class="btn">Save changes</button><a class="btn quiet" href="${linkTo(c.user!.id, m)}">Cancel</a></div></form>` }));
get("/message/:id/edit", (c) => { const m = changeable(c); return c.html(changePage(c, m, m.body)); });
post("/message/:id/edit", async (c) => {
  const m = changeable(c), body = (await c.form()).text("body"), error = change(c, m, body);
  if (error) return c.html(changePage(c, m, body, error), 422);
  dropDraft(c.user!.id, `change-${m.id}`);
  return c.redirect(linkTo(c.user!.id, m));
});
post("/message/:id/delete", (c) => {
  const m = ownMessage(c), back = linkTo(c.user!.id, m);
  Msg.deleteMessage(m);
  dropDraft(c.user!.id, `change-${m.id}`);
  return c.redirect(back, "Message deleted.");
});
/** The same for the API. */
export function changeFor(c: Ctx, body: string) { const error = change(c, changeable(c), body); if (error) throw new HttpError(422, error); }
export const deleteFor = (c: Ctx) => Msg.deleteMessage(ownMessage(c));

post("/messages/:id/leave", (c) => {
  const x = conversation(c);
  F.leaveConversation(x.id, c.user!.id);
  return c.redirect("/messages", tr`You left “${x.title}”.`);
});
function messageProblem(c: Ctx, x: Row, body: string): string {
  const others = members(x.id).filter((m) => m.id !== c.user!.id);
  if (!others.length && db.get("SELECT 1 FROM conversation_left WHERE conversation_id = ?", x.id)) return "Everyone else has left this conversation.";
  // Whoever wrote here before wants an answer, whatever their settings say. A block still counts.
  const [other] = others, talks = () => !!db.get("SELECT 1 FROM messages WHERE conversation_id = ? AND user_id = ? LIMIT 1", x.id, other.id);
  const blocker = others.length === 1 && (F.blockedBy(other.id).has(c.user!.id) ? other.username : !talks() && refusing(c.access, [other.id]));
  return blocker ? tr`${blocker} doesn't accept messages from you.` : F.checkBody(body) || refused(c, body) || filesRefused(c.access, body);
}
/** The same for the API. Returns the number of the new message. */
export function sendTo(c: Ctx, x: Row, body: string): number {
  c.needConfirmed();
  const error = messageProblem(c, x, body);
  if (error) throw new HttpError(422, error);
  pmThrottle(c);
  return F.addMessage(x.id, c.user!.id, body);
}

/* ---------- Moderation ---------- */

get("/mod", (c) => {
  c.need();
  if (!c.access.moderatesAny) throw forbidden();
  const mine = idList(c.access.moderated);
  const cases = [...Map.groupBy(M.openReports(c.access), (r) => r.post_id).values()], waiting = M.waitingPosts(c.access), lonely = F.lonely(c.access), objections = M.objections(c.access);
  const log = db.all(`SELECT l.*, u.username FROM mod_log l JOIN users u ON u.id = l.user_id WHERE l.forum_id IN ${mine} ${c.access.team("warn") || c.access.team("ban") ? "OR l.forum_id IS NULL" : ""} ORDER BY l.id DESC LIMIT 50`);
  return c.html(layout(c, { title: tr("Moderation"), body: html`<div class="head"><h1>Moderation</h1>${c.access.forums("remove").length > 0 && html`<a class="btn quiet" href="/mod/bin">Bin</a>`}</div>
    ${caseList(c)}
    ${objections.length > 0 && html`<h2>Objections</h2>${objections.map((d) => html`<article class="panel form report"><h3>${userLink(d.user_id, d.username)}: ${({ warning: tr("Warning"), ban: tr("Ban"), post: tr("Post removed"), topic: tr("Topic removed"), reply: tr("Replies stopped in a topic") } as Record<string, string>)[d.kind]}</h3>
      <p class="hint">Decided by ${d.by_name}, ${when(d.created_at)}. Reason: ${d.reason}</p>${d.body && html`<blockquote>${d.body.slice(0, 400)}</blockquote>`}<p class="pre">${d.objection}</p>${teamBox(c, `objection:${d.id}`)}
      <form method="post" action="/mod/objection/${d.id}"><div class="field"><label for="a-${d.id}">Answer to the member</label><textarea id="a-${d.id}" name="answer" rows="3" maxlength="3000" required></textarea></div>
        <div class="row"><button class="btn" name="action" value="withdraw">Withdraw the decision</button><button class="btn quiet" name="action" value="keep">Keep the decision</button></div></form></article>`)}`}
    ${otherReports(c)}
    ${waiting.length > 0 && html`<h2>Awaiting approval</h2>${waiting.map((w) => html`<article class="panel form report"><h3><a href="/post/${w.id}">${w.title}</a></h3>
      <p class="hint">${userLink(w.user_id, w.username)}, ${when(w.created_at)}</p><div class="prose">${raw(w.html)}</div>${attachedTo(c, w.id)}${teamBox(c, `post:${w.id}`)}
      <div class="row">${w.topic_pending ? html`<form method="post" action="/topic/${w.topic_id}/moderate"><button class="btn" name="action" value="restore">Approve</button></form><a class="btn quiet" href="/topic/${w.topic_id}/remove">Reject</a>`
        : html`<form method="post" action="/post/${w.id}/restore"><button class="btn">Approve</button></form><a class="btn quiet" href="/post/${w.id}/remove">Reject</a>`}</div></article>`)}`}
    ${lonely.length > 0 && html`<h2>First topics without a reply</h2><p>These people are new here, and nobody has answered them for 12 hours.</p>${topicRows(lonely, "", true)}`}
    <h2>Open reports</h2>
    ${cases.length ? cases.map((all) => { const r = all[0]; return html`<article class="panel form report"><h3><a href="/post/${r.post_id}">${r.title}</a></h3>
      ${all.map((x) => html`<p><b>${x.reporter}</b> reports: ${x.reason}</p>`)}${r.body && html`<blockquote>${r.body.slice(0, 400)}</blockquote>`}${attachedTo(c, r.post_id)}
      <p class="hint">Written by ${userLink(r.author_id, r.author)}, reported ${when(r.created_at)}.${!!r.hidden && tr(" Hidden until you decide, because several regular members reported it.")}</p>${teamBox(c, `report:${r.id}`)}
      <form method="post" action="/mod/report/${r.id}"><div class="field"><label for="n-${r.id}">Note to ${all.length > 1 ? tr("everyone who reported it") : r.reporter} (optional)</label><input id="n-${r.id}" name="note" maxlength="300"></div><button class="btn">Leave the post online</button></form>
      <div class="row">${c.access.can("remove", r.forum_id) && html`<a class="btn quiet" href="/post/${r.post_id}/remove">Remove post</a>`}${c.access.team("warn") && html`<a class="btn quiet" href="/member/${r.author_id}/warn?post=${r.post_id}">Warn ${r.author}</a>`}</div></article>`; }) : html`<p class="empty panel">All done.</p>`}
    ${workloadView(c)}<h2>Log</h2>${log.length ? html`<div class="panel scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Target</th></tr></thead><tbody>${log.map((l) => html`<tr>
      <td>${when(l.created_at)}</td><td>${l.username}</td><td>${logged(l.action)}</td><td>${l.link ? html`<a href="${l.link}">${tr(l.target)}</a>` : l.target}</td></tr>`)}</tbody></table></div>` : html`<p class="empty panel">No entries yet.</p>`}` }));
});
post("/mod/report/:id", async (c) => {
  const u = c.need();
  const r = db.get("SELECT r.*, t.title, t.forum_id, p.topic_id FROM reports r JOIN posts p ON p.id = r.post_id JOIN topics t ON t.id = p.topic_id WHERE r.id = ?", c.id);
  if (!r || !c.access.can("approve", r.forum_id)) throw notFound("This report doesn't exist.");
  if (r.handled_at) return c.redirect("/mod", "Someone else was faster. This report is already closed.");
  M.keepPost(db.get("SELECT * FROM posts WHERE id = ?", r.post_id)!, db.get("SELECT * FROM topics WHERE id = ?", r.topic_id)!, u.id, (await c.form()).str("note", 300));
  return c.redirect("/mod", tr`Report closed. ${db.value("SELECT username FROM users WHERE id = ?", r.user_id)} will be told.`);
});
