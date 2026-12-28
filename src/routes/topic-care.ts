/** Notes on a topic that only the team sees, and locking it later. */
import { tr } from "../i18n.ts";
import { forbidden, get, HttpError, notFound, post, type Ctx } from "../http.ts";
import { html, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { logAction } from "../forum.ts";
import { addNote, locksAt, notesOf, QUIET, setLock } from "../topic-care.ts";
import { fullDate, plural, url } from "../util.ts";
import { icon, layout, problem, select, when } from "../views/layout.ts";
import { crumbs, inTime, NOT_THEN, readTime, timeField, topicOr404 } from "./forums.ts";

const back = (t: Row) => url("topic", t.id, t.title);
const trail = (c: Ctx, t: Row): [string, string][] => [...crumbs(c, c.access.nodes.get(t.forum_id)), [back(t), t.title]];

/* ---------- Notes ---------- */

const noted = (c: Ctx): Row => { c.need(); const t = topicOr404(c, c.id); if (!c.access.moderates(t.forum_id)) throw forbidden(); return t; };
get("/topic/:id/notes", (c) => {
  const t = noted(c), list = notesOf(t.id);
  return c.html(layout(c, { title: tr("Notes for the team"), narrow: true, crumbs: trail(c, t), body: html`<h1>Notes for the team</h1><p>Only moderators of this forum see them. The members in the topic don't learn about them.</p>
    ${list.map((n) => html`<div class="panel form note-row"><p class="pre">${n.text}</p><p class="hint">${n.username}, ${when(n.created_at)}</p>${(n.user_id === c.user!.id || c.access.isAdmin) && html`<form method="post" action="/topic/${t.id}/notes/${n.id}/delete" data-confirm="Delete this note?"><button class="btn quiet small">Delete</button></form>`}</div>`)}
    <form method="post" class="panel form"><div class="field"><label for="f-note">New note</label><textarea id="f-note" name="text" rows="3" maxlength="2000" required></textarea></div><div class="row"><button class="btn">Save note</button><a class="btn quiet" href="${back(t)}">Back to the topic</a></div></form>` }));
});
post("/topic/:id/notes", async (c) => {
  const t = noted(c), text = (await c.form()).text("text").slice(0, 2000);
  if (!text) throw new HttpError(422, "Write a note first.");
  addNote(t.id, c.user!.id, text);
  return c.redirect(back(t), "Note saved.");
});
post("/topic/:id/notes/:note/delete", (c) => {
  const t = noted(c), n = db.get("SELECT * FROM topic_notes WHERE id = ? AND topic_id = ?", Number(c.params.note) || 0, t.id);
  if (!n || (n.user_id !== c.user!.id && !c.access.isAdmin)) throw notFound();
  db.run("DELETE FROM topic_notes WHERE id = ?", n.id);
  return c.redirect(`/topic/${t.id}/notes`, "Note deleted.");
});

/* ---------- Locking later ---------- */

const locking = (c: Ctx): Row => { c.need(); const t = topicOr404(c, c.id); if (!c.access.can("lock", t.forum_id)) throw forbidden(); return t; };
const lockPage = (c: Ctx, t: Row, v: { at?: number; days: number }, error = "") => layout(c, { title: tr("Lock later"), narrow: true, crumbs: trail(c, t), body: html`<h1>Lock later</h1>${problem(error)}
  <p>The topic locks itself at this time, or when nobody has replied for a while, whatever comes first. Whoever unlocks it afterwards keeps it open.</p>
  <form method="post" class="panel form">${timeField(v.at, "", tr("Lock at (UTC)"))}${select(tr("After this time without a reply"), "days", [[0, tr("Never")], ...QUIET.map((d): [number, string] => [d, plural(d, "day", "days")])], v.days)}
    <div class="row"><button class="btn">Save</button>${!!t.lock_by && html`<button class="btn quiet" name="off" value="1">Don't lock by itself</button>`}<a class="btn quiet" href="${back(t)}">Cancel</a></div></form>` });
get("/topic/:id/lock-later", (c) => { const t = locking(c); return c.html(lockPage(c, t, { at: t.lock_at ?? undefined, days: t.lock_days })); });
post("/topic/:id/lock-later", async (c) => {
  const t = locking(c), f = await c.form(), off = f.has("off"), at = !off && f.str("at") ? readTime(f) : null, days = off ? 0 : f.int("days");
  const error = at !== null && !inTime(at) ? NOT_THEN : days && !QUIET.includes(days) ? "Choose for how long." : "";
  if (error) return c.html(lockPage(c, t, { at: at || undefined, days }, error), 422);
  setLock(t.id, c.user!.id, at, days);
  logAction(c.user!.id, at || days ? "Topic will lock itself" : "Topic no longer locks itself", t.title, back(t), t.forum_id);
  return c.redirect(back(t), at || days ? "Saved. The topic will lock itself." : "Saved. The topic stays open.");
});

/** For the team, above the posts. */
export function careNote(c: Ctx, t: Row): Raw | false {
  if (!c.access.moderates(t.forum_id)) return false;
  const list = notesOf(t.id), at = locksAt(t);
  return html`${at > 0 && html`<p class="note">${icon("lock")} ${t.lock_at === at ? tr`This topic locks itself on ${fullDate(at)}.` : tr`This topic locks itself on ${fullDate(at)} if nobody replies until then.`}${c.access.can("lock", t.forum_id) && html` <a href="/topic/${t.id}/lock-later">Change</a>`}</p>`}
    ${list.length > 0 && html`<section class="note team-note" aria-label="${tr("Notes for the team")}"><p>${icon("shield")} <b>Notes for the team</b> <a href="/topic/${t.id}/notes">Add or delete</a></p>${list.slice(-3).map((n) => html`<p class="pre"><b>${n.username}</b> <small>${when(n.created_at)}</small><br>${n.text}</p>`)}</section>`}`;
}
