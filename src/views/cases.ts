/** What the page for moderators and its forms share: its tabs, the way back to them, what is known about an author, and the log. */
import type { Access } from "../access.ts";
import { tr } from "../i18n.ts";
import type { Ctx, Form } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { warningTypes, type Standing } from "../moderation.ts";
import { fmt, plural } from "../util.ts";
import { pager, userLink, when } from "./layout.ts";

export const SHOWS = { "": "Everything", reports: "Reports", approval: "Approval", objections: "Objections", messages: "Messages", unanswered: "Unanswered", log: "Log" };
export type Show = keyof typeof SHOWS;
export const showOf = (s: string): Show => Object.hasOwn(SHOWS, s) ? s as Show : "";
/** The page for moderators, in the tab somebody came from. */
export const modAt = (show: string, item = "") => `/mod${showOf(show) && `?show=${showOf(show)}`}${item && `#${item.replace(":", "-")}`}`;
/** Takes the tab along in a form. */
export const showField = (c: Ctx) => { const show = c.path === "/mod" ? showOf(c.q("show")) : ""; return show && html`<input type="hidden" name="show" value="${show}">`; };

/** What helps to judge a case, without opening the profile. Earlier decisions are only for those who may see them there. */
export const standing = (c: Ctx, s?: Standing): Raw => !s ? html`` : html`<p class="byline"><span>Joined ${when(s.created_at)}</span><span>${plural(s.post_count, "post", "posts")}</span>${c.access.team("warn") && html`${
  s.points > 0 && html`<span class="tag bad">${plural(s.points, "warning point", "warning points")}</span>`}${s.removed > 0 && html`<span>${tr`${plural(s.removed, "post", "posts")} removed before`}</span>`}`}${s.banned && html`<span class="tag bad">Banned</span>`}</p>`;

/** A reason in one's own words, or a prepared one. `id` keeps the fields of several forms on a page apart.
    Without a warning only what comes with a text is of use. */
export function reasonFields(id: string, author: string, v: { type?: number; reason?: string } = {}, warning = false): Raw {
  const list = warningTypes().filter((t) => warning || t.text), prepared = list.some((t) => t.text);
  return html`${list.length > 0 && html`<div class="field"><label for="t-${id}">What happened</label><select id="t-${id}" name="type" data-templates><option value="" data-text="">Choose…</option>${list.map((t) =>
    html`<option value="${t.id}" data-text="${t.text}"${t.id === v.type && raw(" selected")}>${tr(t.title)}${warning && ` (${plural(t.points, "point", "points")})`}</option>`)}</select>${warning && html`<small>Points only count together with a warning.</small>`}</div>`}
    <div class="field"><label for="r-${id}">Reason</label><textarea id="r-${id}" name="reason" rows="3" maxlength="1000" aria-describedby="rh-${id}">${"\n"}${v.reason ?? ""}</textarea><small id="rh-${id}">${tr`${author} will read this and can object.`}${prepared && ` ${tr("If you leave it empty, the prepared text is sent.")}`}</small></div>`;
}
/** What was written there, or else the prepared text of what was chosen. */
export function reasonOf(f: Form): { type?: Row; reason: string } {
  const type = f.int("type") ? warningTypes().find((t) => t.id === f.int("type")) : undefined;
  return { type, reason: f.text("reason").slice(0, 1000) || type?.text || "" };
}

/** Actions are stored in English, some with a detail after a colon. */
export const logged = (action: string) => { const i = action.indexOf(": "); return i < 0 ? tr(action) : `${tr(action.slice(0, i))}: ${tr(action.slice(i + 2))}`; };
/** How actions begin that have no forum, but are the work of moderators. Everything else without one is the administration's. */
const ON_MEMBERS = ["Removed as spam", "Member banned", "Ban lifted", "Warning", "Objection accepted", "Objection rejected", "Report about a message closed", "Report about an event closed", "Report of illegal content", "Contact message answered", "Signature removed", "Name changed", "Badge given", "Badge taken away", "Event changed", "Event cancelled", "Event takes place after all", "Event deleted"], ON_NOTES = ["Note for the team saved", "Note for the team deleted", "Level changed"];
/** What of the log belongs to the work of this member. */
export const ownLog = (a: Access, ids: string) => { const kinds = a.team("warn") || a.team("ban") ? [...ON_MEMBERS, ...(a.team("notes") ? ON_NOTES : [])] : []; return `(l.forum_id IN ${ids}${kinds.length ? ` OR (l.forum_id IS NULL AND (${kinds.map((k) => `l.action LIKE '${k}%'`).join(" OR ")}))` : ""})`; };
/** The log with its search. `scope` is SQL, `fields` keeps the page in the address. */
export function logView(c: Ctx, scope: string, fields: Raw | "" = ""): Raw {
  const kinds = new Map(db.all(`SELECT DISTINCT l.action FROM mod_log l WHERE ${scope}`).map((l) => String(l.action).split(": ")[0]).map((k) => [k, tr(k)]).sort((a, b) => a[1].localeCompare(b[1])) as [string, string][]);
  const kind = kinds.has(c.q("kind")) ? c.q("kind") : "", day = /^\d{4}-\d{2}-\d{2}$/.test(c.q("day")) ? Date.parse(`${c.q("day")}T23:59:59.999`) : NaN;
  const q = c.q("q").slice(0, 60), like = `%${q.replace(/[\\%_]/g, "\\$&")}%`, from = `mod_log l JOIN users u ON u.id = l.user_id WHERE ${scope} AND (u.username LIKE ?1 ESCAPE '\\' OR l.action LIKE ?1 ESCAPE '\\' OR l.target LIKE ?1 ESCAPE '\\') AND (?2 = '' OR l.action = ?2 OR l.action LIKE ?3 ESCAPE '\\') AND l.created_at <= ?4`, given = [like, kind, `${kind.replace(/[\\%_]/g, "\\$&")}: %`, Number.isNaN(day) ? Number.MAX_SAFE_INTEGER : day] as const;
  const total: number = db.value(`SELECT COUNT(*) FROM ${from}`, ...given), list = db.all(`SELECT l.*, u.username FROM ${from} ORDER BY l.id DESC LIMIT 50 OFFSET ?5`, ...given, (c.page - 1) * 50);
  return html`<form class="panel form inline" action="${c.path}">${fields}<div class="field"><label for="f-q">Who, what or whom</label><input id="f-q" name="q" type="search" value="${q}"></div><div class="field"><label for="f-kind">Action</label><select id="f-kind" name="kind"><option value="">All</option>${[...kinds].map(([k, label]) => html`<option value="${k}"${k === kind && raw(" selected")}>${label}</option>`)}</select></div><div class="field"><label for="f-day">Up to this day</label><input id="f-day" name="day" type="date" value="${Number.isNaN(day) ? "" : c.q("day")}"></div><button class="btn">Search</button></form>
    ${list.length ? html`<div class="panel scroll"><table class="rows"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Whom or what</th></tr></thead><tbody>${list.map((l: Row) =>
      html`<tr><td>${when(l.created_at)}</td><td>${userLink(l.user_id, l.username)}</td><td>${logged(l.action)}</td><td>${l.link ? html`<a href="${l.link}">${tr(l.target)}</a>` : l.target}</td></tr>`)}</tbody></table></div>` : html`<p class="empty panel">No entries.</p>`}${pager(c, c.page, Math.ceil(total / 50))}`;
}
/** Long lists are worked off from the top. */
export const more = (shown: number, all: number) => all > shown && html`<p class="hint">${tr`These are the first ${fmt(shown)} of ${fmt(all)}. The next ones appear once some are decided.`}</p>`;
