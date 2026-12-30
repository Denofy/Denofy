/** The bin: what moderators removed, with who, when and why. Bringing it back, or deleting it for good. */
import { tr } from "../i18n.ts";
import { HttpError, forbidden, get, post, type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { FULL } from "../admin-menu.ts";
import * as B from "../bin.ts";
import { db, type Row } from "../db.ts";
import * as F from "../forum.ts";
import * as M from "../moderation.ts";
import { settings } from "../settings.ts";
import { fmt, plural, url } from "../util.ts";
import { layout, pager, userLink, when } from "../views/layout.ts";

const PER_PAGE = 30, MOST = 200;
const addressOf = (kind: B.Kind, author: number) => { const p = new URLSearchParams({ ...(kind === "post" ? { show: "post" } : {}), ...(author ? { member: String(author) } : {}) }); return `/mod/bin${p.size ? `?${p}` : ""}`; };
const authorOf = (s: string) => /^\d{1,15}$/.test(s) ? Number(s) : 0;
const kindOf = (s: string): B.Kind => s === "post" ? "post" : "topic";
const link = (kind: B.Kind, x: Row) => kind === "topic" ? url("topic", x.id, x.title) : `/post/${x.id}`;
const need = (c: Ctx) => { const u = c.need(); if (!c.access.forums("remove").length && !c.access.moderatesAny) throw forbidden(); return u; };
/** Deleting for good asks administrators for their password again, like everything in the administration. */
const mayErase = (c: Ctx, forumId: number) => c.access.can("erase", forumId);

get("/mod/bin", (c) => {
  need(c);
  const who = authorOf(c.q("member")), author = who ? db.get("SELECT id, username FROM users WHERE id = ?", who) : undefined, size = who ? MOST : PER_PAGE;
  const kind = kindOf(c.q("show")), counts = { topic: B.count(c.access, "topic", who), post: B.count(c.access, "post", who) }, days = Number(settings().binDays);
  const list = B.list(c.access, kind, size, (c.page - 1) * size, who), tab = (k: B.Kind, label: string) => html`<a href="${addressOf(k, who)}"${k === kind && raw(' aria-current="page"')}>${label} (${fmt(counts[k])})</a>`;
  return c.html(layout(c, { title: tr("Bin"), crumbs: [["/mod", tr("Moderation")]], body: html`<h1>Bin</h1>
    <p>What was removed from the forums you moderate. Members don't see any of it.${days > 0 && html` Everything is deleted for good after ${plural(days, "day", "days")}.`}</p>
    ${author && html`<p class="note">${tr`Only what ${author.username} wrote.`} <a href="${addressOf(kind, 0)}">Show everything</a></p>`}
    <nav class="tabs" aria-label="What to show">${tab("topic", tr("Topics"))}${tab("post", tr("Posts"))}</nav>
    ${list.length ? html`<form method="post" action="/mod/bin"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="member" value="${who}"><ul class="panel hits bin">${list.map((x) => html`<li><label class="check"><input type="checkbox" name="id" value="${x.id}">
      <span><a href="${link(kind, x)}">${x.title}</a><br><span class="bin-text">${String(x.body).slice(0, 200)}</span></span></label>
      <p class="hint">${tr`Written by ${x.author} in ${x.forum}.`} ${x.by_name ? html`Removed by ${userLink(x.deleted_by, x.by_name)}, ${when(x.deleted_at)}.` : html`Removed ${when(x.deleted_at)}.`} ${kind === "topic" && x.reply_count > 0 && tr`With ${plural(x.reply_count, "reply", "replies")}.`}
        ${x.reason && html`<br>Reason: ${x.reason}`}${!!x.objected && html`<br><b>The author objects.</b> <a href="/mod">Answer first</a>`}</p></li>`)}</ul>
      ${pager(c, c.page, Math.ceil(counts[kind] / size))}
      <div class="row"><button type="button" class="btn quiet" data-choose hidden>Choose all</button><button class="btn" name="action" value="restore">Restore</button>${list.some((x) => mayErase(c, x.forum_id)) && html`<button class="btn danger" name="action" value="erase">Delete for good</button>`}</div></form>`
    : html`<p class="empty panel">The bin is empty.</p>`}` }));
});

const surePage = (c: Ctx, kind: B.Kind, list: Row[], who: number): Raw => layout(c, { title: tr("Delete for good"), narrow: true, body: html`<h1>Delete for good</h1>
  <p>Texts, earlier versions, files, reactions and votes disappear from the database. Nobody can bring them back, except from a backup. Decisions and their reasons stay.</p>
  <form method="post" action="/mod/bin" class="panel form"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="member" value="${who}"><input type="hidden" name="action" value="erase"><input type="hidden" name="sure" value="1">
    <ul>${list.map((x) => html`<li><input type="hidden" name="id" value="${x.id}">${x.title}${kind === "topic" && x.reply_count > 0 && ` (${plural(x.reply_count, "reply", "replies")})`}</li>`)}</ul>
    <div class="row"><button class="btn danger">Delete for good</button><a class="btn quiet" href="${addressOf(kind, who)}">Cancel</a></div></form>` });

post("/mod/bin", async (c) => {
  const me = need(c), f = await c.form(), kind = kindOf(f.str("kind")), action = f.str("action"), who = authorOf(f.str("member"));
  if (action === "erase" && c.access.isAdmin) c.needAdmin([FULL]);
  const list = [...new Set(f.ints("id"))].slice(0, MOST).map((id) => B.find(c.access, kind, id)).filter((x): x is Row => !!x), back = addressOf(kind, who);
  if (!list.length) throw new HttpError(422, "Choose at least one entry.");
  if (action === "erase") {
    if (list.some((x) => !mayErase(c, x.forum_id))) throw forbidden();
    if (list.some((x) => x.objected)) throw new HttpError(422, "Somebody objects to one of these decisions. Answer that first.");
    if (!f.has("sure")) return c.html(surePage(c, kind, list, who));
    db.tx(() => { for (const x of list) { B.erase(kind, x.id); F.logAction(me.id, kind === "topic" ? "Topic deleted for good" : "Post deleted for good", x.title, "", x.forum_id); } });
    return c.redirect(back, tr`${plural(list.length, "entry", "entries")} deleted for good.`);
  }
  if (action !== "restore") throw new HttpError(422, "Choose what to do.");
  db.tx(() => {
    for (const x of list) {
      if (kind === "topic") F.setTopicDeleted(x, false); else F.setPostDeleted(x, db.get("SELECT * FROM topics WHERE id = ?", x.topic_id)!, me.id, false);
      M.restored(kind, x.id);
      F.logAction(me.id, kind === "topic" ? "Topic restored" : "Post restored", x.title, link(kind, x), x.forum_id);
    }
  });
  return c.redirect(back, tr`${plural(list.length, "entry", "entries")} restored.`);
});
