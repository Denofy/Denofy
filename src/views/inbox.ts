/** The list of notifications: on its page, and in the small window behind the bell. */
import { icon, symbol } from "../icons.ts";
import { tr } from "../i18n.ts";
import type { Ctx } from "../http.ts";
import { db, type Row } from "../db.ts";
import { html, raw, type Raw } from "../html.ts";
import { plain, shorten } from "../seo.ts";
import * as F from "../forum.ts";
import * as M from "../moderation.ts";
import { dayOf, type Day } from "../util.ts";
import { avatar, when } from "./layout.ts";

export const SHOW = { all: "All", unread: "Unread", mentions: "Mentions" } as const;
export type Show = keyof typeof SHOW;
export const isShow = (s: string): s is Show => Object.hasOwn(SHOW, s);

interface Entry { at: number; fresh: boolean; sign: Raw; text: Raw; href?: string; more?: string; tag?: Raw; remove?: string; name: string }

const NOTICE: Record<string, (who: string, title: string) => Raw> = {
  topic: (who, title) => html`${who} started <b>${title}</b>`, mention: (who, title) => html`${who} mentioned you in <b>${title}</b>`, reply: (who, title) => html`${who} replied in <b>${title}</b>`,
  reaction: (who, title) => html`${who} reacted to your post in <b>${title}</b>`, solution: (who, title) => html`${who} marked your reply as the solution in <b>${title}</b>`, solved: (who, title) => html`${who} marked a solution in <b>${title}</b>`,
};
/** Several reactions to one post are one entry. `names` starts with the latest. */
const reacted = (names: string[], title: string): Raw => names.length === 1 ? NOTICE.reaction(names[0], title)
  : names.length === 2 ? html`${names[0]} and ${names[1]} reacted to your post in <b>${title}</b>` : html`${names[0]} and ${names.length - 1} others reacted to your post in <b>${title}</b>`;

const SIGN: Record<string, () => Raw | string> = {
  topic: () => icon("plus"), mention: () => icon("at"), reply: () => icon("replies"), reaction: () => symbol("heart"), solution: () => icon("check"), solved: () => icon("check"), version: () => symbol("download"),
  badge: () => symbol("medal"), reminder: () => symbol("calendar"), decision: () => icon("shield"), name: () => icon("draft"), report: () => icon("shield"), waiting: () => icon("eye"),
};
/** A sign in the colour of its kind. */
const plate = (kind: string) => html`<span class="plate k-${Object.hasOwn(SIGN, kind) ? kind : "other"}" aria-hidden="true">${(SIGN[kind] ?? (() => icon("bell")))()}</span>`;
const face = (n: Row, kind: string) => html`<span class="who">${avatar({ id: n.actor_id, username: n.username, avatar_at: n.avatar_at })}${plate(kind)}</span>`;

function fromMembers(c: Ctx, show: Show): Entry[] {
  const seen = new Map<number, { entry: Entry; names: string[] }>(), list: Entry[] = [], blocked = F.blockedBy(c.user!.id);
  for (const n of F.notices(c.access, 60, show)) {
    const same = n.type === "reaction" && seen.get(n.post_id);
    if (same) {
      if (!same.names.includes(n.username)) same.names.push(n.username);
      same.entry.text = reacted(same.names, n.title); same.entry.fresh ||= !n.read_at;
      continue;
    }
    const entry: Entry = { at: n.created_at, fresh: !n.read_at, href: `/notification/${n.id}`, remove: `/notification/${n.id}/remove`, name: n.title, sign: face(n, n.version ? "version" : n.type),
      text: n.version ? html`${n.username} published version ${n.version} of <b>${n.title}</b>` : NOTICE[n.type](n.username, n.title),
      more: blocked.has(n.actor_id) && n.type !== "reaction" ? "" : shorten(plain(n.html).replace(/ (?=[.,;:!?)])/g, ""), 140) };
    if (n.type === "reaction") seen.set(n.post_id, { entry, names: [n.username] });
    list.push(entry);
  }
  return list;
}

/** Everything that happened, newest first. */
export function entries(c: Ctx, show: Show = "all"): Entry[] {
  const list = fromMembers(c, show), id = c.user!.id;
  if (show === "mentions") return list;
  const only = (column: string) => show === "unread" ? ` AND ${column} IS NULL` : "";
  for (const a of db.all(`SELECT * FROM alerts WHERE user_id = ? AND hidden = 0${only("read_at")} ORDER BY id DESC LIMIT 30`, id))
    list.push({ at: a.created_at, fresh: !a.read_at, href: `/alert/${a.id}`, remove: `/alert/${a.id}/remove`, name: a.text, sign: plate(a.kind), text: html`${a.text}` });
  for (const d of db.all(`SELECT * FROM decisions WHERE user_id = ?${only("read_at")} ORDER BY id DESC LIMIT 20`, id))
    list.push({ at: d.created_at, fresh: !d.read_at, href: `/decision/${d.id}`, name: M.what(d), sign: plate("decision"), text: html`<b>${M.what(d)}</b>`, more: shorten(d.reason, 140),
      tag: html`${d.withdrawn_at && html`<span class="tag good">Withdrawn</span>`}${d.answered_at && html`<span class="tag">Answered</span>`}` });
  for (const r of db.all(`SELECT r.*, CASE WHEN ${c.access.topics} THEN t.title END title FROM reports r JOIN posts p ON p.id = r.post_id JOIN topics t ON t.id = p.topic_id WHERE r.user_id = ? AND r.outcome <> ''${only("r.seen_at")} ORDER BY r.handled_at DESC LIMIT 10`, id))
    list.push({ at: r.handled_at, fresh: !r.seen_at, name: "", sign: plate("report"), text: html`<b>${r.outcome === "removed" ? tr("The post you reported was removed") : tr("We looked at your report and left the post online")}</b>`, more: [r.title, r.note].filter(Boolean).join(": ") });
  return list.sort((a, b) => b.at - a.at);
}

/** Takes one entry out of the list. With a finger, the row can also be pushed aside, see public/app.js. */
const away = (e: Entry, show: Show) => html`<form method="post" action="${e.remove}" data-away="li">${show !== "all" && html`<input type="hidden" name="show" value="${show}">`}<button class="act" title="${tr("Remove")}" aria-label="${tr("Remove")}: ${e.name}">${icon("close")}</button></form>`;
const row = (e: Entry, show?: Show) => html`<li${e.fresh && raw(' class="unseen"')}>${e.sign}<div>${e.fresh && html`<span class="sr">Unread</span>`}<p>${e.href ? html`<a href="${e.href}">${e.text}</a>` : e.text}</p>${e.more && html`<p class="more-text">${e.more}</p>`}<p class="at">${when(e.at)}${e.tag}</p></div>${show && e.remove && away(e, show)}</li>`;

const DAYS: Record<Day, string> = { today: "Today", yesterday: "Yesterday", week: "This week", earlier: "Earlier" };
const nothing = (show: Show) => html`<div class="empty panel">${icon(show === "unread" ? "check" : "bell")}<p>${show === "unread" ? tr("You have read everything.") : show === "mentions" ? tr("Nobody has mentioned you yet.") : tr("Nothing yet. Replies, mentions and reactions will show up here.")}</p></div>`;
const readAll = (show: Show) => html`<form method="post" action="/notifications/read" data-live="#inbox"><input type="hidden" name="show" value="${show}"><button class="btn quiet">Mark all as read</button></form>`;

/** The whole page. Browsers replace #inbox when something changes. */
export function inbox(c: Ctx, show: Show): Raw {
  const list = entries(c, show), unread = F.unreadNotices(c.access), days = Map.groupBy(list, (e) => dayOf(e.at));
  const waiting = show !== "all" ? [] : db.all(`SELECT p.id, p.pending, t.pending topic_pending, t.title FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.user_id = ? AND (p.pending > 0 OR (t.pending > 0 AND t.first_post_id = p.id)) AND ${c.access.topics} ORDER BY p.id DESC LIMIT 20`, c.user!.id);
  return html`<div id="inbox"><div class="head"><h1>Notifications</h1><div class="row">${unread > 0 && readAll(show)}<a class="ico" href="/account/notifications" title="${tr("Settings")}" aria-label="${tr("Settings")}">${icon("gear")}</a></div></div>
    <nav class="sift" aria-label="${tr("Filter")}">${(Object.keys(SHOW) as Show[]).map((k) => html`<a href="/notifications${k !== "all" && `?show=${k}`}"${k === show && raw(' aria-current="page"')}>${tr(SHOW[k])}${k === "unread" && html`<b data-count="notices"${!unread && raw(" hidden")}>${unread}</b>`}</a>`)}</nav>
    ${waiting.length > 0 && html`<section><h2>Waiting for a moderator</h2><ul class="inbox panel">${waiting.map((w) => html`<li>${plate("waiting")}<div><p><a href="/post/${w.id}"><b>${w.title}</b></a></p><p class="more-text">${Math.max(w.pending, w.topic_pending) === 2 ? tr("Hidden after several reports until a moderator has decided") : tr("Will appear once a moderator has approved it")}</p></div></li>`)}</ul></section>`}
    ${list.length ? [...days].map(([day, some]) => html`<section><h2>${tr(DAYS[day])}</h2><ul class="inbox panel">${some.map((e) => row(e, show))}</ul></section>`) : nothing(show)}</div>`;
}

/** What opens at the bell. */
export function latest(c: Ctx): Raw {
  const list = entries(c).slice(0, 8);
  return html`<div class="tray-head"><h2>Notifications</h2><a class="ico" href="/account/notifications" title="${tr("Settings")}" aria-label="${tr("Settings")}">${icon("gear")}</a></div>
    ${list.length ? html`<ul class="inbox">${list.map((e) => row(e))}</ul>` : nothing("all")}<div class="tray-foot">${F.unreadNotices(c.access) > 0 && html`<form method="post" action="/notifications/read"><button>Mark all as read</button></form>`}<a href="/notifications">Show all</a></div>`;
}
