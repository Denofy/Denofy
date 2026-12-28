/** Reporting private messages and events, and what the team sees of that. */
import { tr } from "../i18n.ts";
import { HttpError, get, notFound, post, type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import * as F from "../forum.ts";
import * as Rep from "../reports.ts";
import { HOUR, Limiter } from "../util.ts";
import { layout, problem, userLink, when } from "../views/layout.ts";
import { modAt, showField } from "../views/cases.ts";
import { teamBox } from "./tools.ts";

const limit = new Limiter(20, HOUR);
/** The form for a report. `shown` is what the team will see. */
export const reportForm = (c: Ctx, title: string, shown: Raw, back: string, error = ""): Raw => layout(c, { title, narrow: true, body: html`<h1>${title}</h1>${problem(error)}
  <p>The moderators will see this, your name and your reason, and nothing else:</p>${shown}
  <form method="post" class="panel form"><div class="field"><label for="f-reason">What is wrong with it?</label><textarea id="f-reason" name="reason" rows="4" maxlength="1000" required></textarea></div>
    <div class="row"><button class="btn">Report</button><a class="btn quiet" href="${back}">Cancel</a></div></form>` });
/** Takes a report from its form. Returns an error message or an empty string. */
export async function takeReport(c: Ctx, kind: Rep.Kind, ref: number, authorId: number): Promise<string> {
  const u = c.needConfirmed(), reason = (await c.form()).text("reason").slice(0, 1000), key = String(u.id);
  if (!reason) return "Briefly describe what this is about.";
  if (limit.blocked(key)) throw new HttpError(429, "Too many reports. Try again later.");
  limit.hit(key);
  Rep.report(kind, ref, u.id, authorId, reason);
  return "";
}

/* ---------- Private messages ---------- */

/** A message somebody else wrote in a conversation this member is part of. */
function message(c: Ctx): Row {
  const u = c.need();
  const m = db.get("SELECT m.*, w.username FROM messages m JOIN conversation_members x ON x.conversation_id = m.conversation_id AND x.user_id = ?1 JOIN users w ON w.id = m.user_id WHERE m.id = ?2 AND m.user_id <> ?1", u.id, c.id);
  if (!m) throw notFound("This message doesn't exist.");
  return m;
}
const view = (m: Row) => html`<div class="panel form"><p class="hint">${userLink(m.user_id, m.username)}, ${when(m.created_at)}</p><div class="prose">${raw(m.html)}</div></div>`;
const messageForm = (c: Ctx, m: Row, error = "") => reportForm(c, tr("Report a message"), view(m), `/messages/${m.conversation_id}#m${m.id}`, error);
get("/message/:id/report", (c) => c.html(messageForm(c, message(c))));
post("/message/:id/report", async (c) => {
  const m = message(c), error = await takeReport(c, "message", m.id, m.user_id);
  return error ? c.html(messageForm(c, m, error), 422) : c.redirect(`/messages/${m.conversation_id}#m${m.id}`, "Thanks, the moderators will take a look.");
});

/* ---------- For the team ---------- */

/** Everything reported about one message or event. `author` says what is known about who wrote it. */
export const otherCard = (c: Ctx, all: Row[], author: Raw): Raw => { const r = all[0]; return html`<article class="panel form report"><h3>${r.kind === "message" ? tr`Message by ${r.author}` : tr`Event by ${r.author}`}</h3>
  ${all.map((x) => html`<p><b>${x.reporter}</b> reports: ${x.reason}</p>`)}
  ${r.kind === "message" ? html`<blockquote class="prose">${r.html ? raw(r.html) : tr("The message doesn't exist any more.")}</blockquote><p class="hint">You see only this message. The rest of the conversation stays private.</p>` : html`<p><a href="/event/${r.ref}">Look at the event</a></p>`}
  <p class="hint">Written by ${userLink(r.author_id, r.author)}, reported ${when(r.created_at)}.</p>${author}${teamBox(c, `other:${r.id}`)}
  <div class="row">${c.access.team("warn") && html`<a class="btn quiet" href="/member/${r.author_id}/warn">Warn ${r.author}</a>`}<form method="post" action="/mod/other/${r.id}">${showField(c)}<button class="btn" name="action" value="acted">Close: we took action</button> <button class="btn quiet" name="action" value="kept">Close: nothing wrong</button></form></div></article>`; };
post("/mod/other/:id", async (c) => {
  const me = c.needTeam("cases"), r = Rep.find(c.access, c.id);
  if (!r) throw notFound("This case doesn't exist or is already closed.");
  const f = await c.form();
  Rep.close(r, me.id, f.str("action") === "acted", db.value("SELECT username FROM users WHERE id = ?", r.author_id));
  if (r.kind === "message") F.forgetConversations();
  return c.redirect(modAt(f.str("show")), "Report closed.");
});
