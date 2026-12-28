/** What the page for moderators and its forms share: its tabs, the way back to them, what is known about an author, and the log. */
import type { Access } from "../access.ts";
import { tr } from "../i18n.ts";
import type { Ctx } from "../http.ts";
import { html, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import type { Standing } from "../moderation.ts";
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

/** Actions are stored in English, some with a detail after a colon. */
export const logged = (action: string) => { const i = action.indexOf(": "); return i < 0 ? tr(action) : `${tr(action.slice(0, i))}: ${tr(action.slice(i + 2))}`; };
/** What of the log belongs to the work of this member. */
export const ownLog = (a: Access, ids: string) => `(l.forum_id IN ${ids}${a.team("warn") || a.team("ban") ? " OR l.forum_id IS NULL" : ""})`;
/** The log with its search. `scope` is SQL, `fields` keeps the page in the address. */
export function logView(c: Ctx, scope: string, fields: Raw | "" = ""): Raw {
  const q = c.q("q").slice(0, 60), like = `%${q.replace(/[\\%_]/g, "\\$&")}%`, from = `mod_log l JOIN users u ON u.id = l.user_id WHERE ${scope} AND (u.username LIKE ?1 ESCAPE '\\' OR l.action LIKE ?1 ESCAPE '\\' OR l.target LIKE ?1 ESCAPE '\\')`;
  const total: number = db.value(`SELECT COUNT(*) FROM ${from}`, like), list = db.all(`SELECT l.*, u.username FROM ${from} ORDER BY l.id DESC LIMIT 50 OFFSET ?2`, like, (c.page - 1) * 50);
  return html`<form class="panel form inline" action="${c.path}">${fields}<div class="field"><label for="f-q">Who, what or whom</label><input id="f-q" name="q" type="search" value="${q}"></div><button class="btn">Search</button></form>
    ${list.length ? html`<div class="panel scroll"><table class="rows"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Whom or what</th></tr></thead><tbody>${list.map((l: Row) =>
      html`<tr><td>${when(l.created_at)}</td><td>${userLink(l.user_id, l.username)}</td><td>${logged(l.action)}</td><td>${l.link ? html`<a href="${l.link}">${tr(l.target)}</a>` : l.target}</td></tr>`)}</tbody></table></div>` : html`<p class="empty panel">No entries.</p>`}${pager(c, c.page, Math.ceil(total / 50))}`;
}
/** Long lists are worked off from the top. */
export const more = (shown: number, all: number) => all > shown && html`<p class="hint">${tr`These are the first ${fmt(shown)} of ${fmt(all)}. The next ones appear once some are decided.`}</p>`;
