/** What widgets show, and the pages that have them. Which ones there are is decided by the administrators, see widgets.ts. */
import { logError } from "../errors.ts";
import { block, widgetTypes, type WidgetType } from "../hooks.ts";
import { html, raw, type Raw } from "../html.ts";
import type { Ctx } from "../http.ts";
import { tr } from "../i18n.ts";
import { db, type Row } from "../db.ts";
import { icon, symbol } from "../icons.ts";
import * as F from "../forum.ts";
import { nextEvents } from "../routes/calendar.ts";
import { settings } from "../settings.ts";
import { layoutOf } from "../style.ts";
import { theme } from "../themes.ts";
import { MIN, fmt, plural, shortDate, url } from "../util.ts";
import { seesOnlineSql } from "../who.ts";
import * as W from "../widgets.ts";
import { avatar, groupSign, looks, ownLinks, themeOf, userLink, when } from "./layout.ts";

const people = (staff: boolean, c: Ctx) => db.all(`SELECT u.id, u.username, u.avatar_at, u.group_id, g.name group_name FROM users u JOIN groups g ON g.id = u.group_id WHERE u.last_seen_at > ? AND g.is_staff = ? AND ${seesOnlineSql(c.access)} ORDER BY u.last_seen_at DESC LIMIT 40`, Date.now() - 10 * MIN, staff ? 1 : 0);
/** Those the forum welcomes: nobody who is held, banned or gone. */
const newest = (count: number) => db.all("SELECT id, username, avatar_at, created_at FROM users WHERE deleted_at IS NULL AND is_bot = 0 AND banned_at IS NULL AND held = 0 ORDER BY id DESC LIMIT ?", count);

function community(c: Ctx): Raw {
  const s = settings(), sum = (what: string) => [...c.access.nodes.values()].filter((n) => c.access.can("view", n.id) && !n.private_topics).reduce((a, n) => a + n[what], 0);
  const members: number = db.value("SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND is_bot = 0"), [last] = newest(1), most = Number(s.onlineMost);
  return html`<dl class="totals">${([["people", tr("Members"), members], ["forums", tr("Topics"), sum("topic_count")], ["replies", tr("Posts"), sum("post_count")]] as const).map(([sign, label, n]) => html`<div>${icon(sign)}<dt>${label}</dt><dd>${fmt(n)}</dd></div>`)}</dl>
    <p class="hint">${last && html`Newest member: ${userLink(last.id, last.username)}`}${most > 1 && html`<br>${tr`Most members at once: ${fmt(most)}, ${shortDate(Number(s.onlineMostAt))}`}`}</p>`;
}
const line = (who: Row, href: string, title: string, at: number) => html`<li>${avatar(who as any, "s")}<p><a href="${href}">${title}</a><span>${who.username}, ${when(at)}</span></p></li>`;
const latestLine = (t: Row) => line({ id: t.last_user_id, username: t.last_username, avatar_at: t.last_avatar_at }, `/post/${t.last_post_id}`, t.title, t.last_post_at);
const topicLine = (t: Row) => line({ id: t.user_id, username: t.username, avatar_at: t.avatar_at }, url("topic", t.id, t.title), t.title, t.created_at);
const similarLine = (t: Row) => html`<li>${avatar({ id: t.user_id, username: t.username, avatar_at: t.avatar_at } as any, "s")}<p><a href="${url("topic", t.id, t.title)}">${t.title}</a><span>${!!t.solution_id && html`<span class="tag good">Solved</span> `}${plural(t.reply_count, "reply", "replies")}, ${when(t.last_post_at)}</span></p></li>`;
const brief = (lines: Raw[]): Raw | false => lines.length > 0 && html`<ul class="brief">${lines}</ul>`;
/** One forum, or everything this visitor wants to see. A forum they may not see shows nothing. */
const inForum = (c: Ctx, forum: string) => `${F.wantedTopics(c.access)}${Number(forum) ? ` AND t.forum_id = ${Math.trunc(Number(forum))}` : ""}`;

const count = (value: string) => ({ name: "count", label: "How many", type: "number" as const, value, min: 1, max: 20 });
const from = { name: "forum", label: "From", type: "forum" as const, none: "All forums and areas" };
const KINDS: [string, string][] = [["new", "New topics"], ["replies", "Topics with the most replies"], ["open", "Topics without a reply"]];
const own: Record<string, WidgetType> = {
  latest: { label: "Latest posts", description: "Topics with the newest replies.", more: "/new", settings: [count("6"), from],
    show: (c, option) => brief(F.topicList(c.access, inForum(c, option("forum")), "t.last_post_id DESC", Number(option("count"))).map(latestLine)) },
  topics: { label: "Topics", description: "New topics, those with the most replies, or those without one.", settings: [{ name: "kind", label: "Which", type: "choice", value: "new", choices: KINDS }, count("5"), from],
    heading: (option) => KINDS.find(([k]) => k === option("kind"))![1],
    show: (c, option) => {
      const kind = option("kind"), open = kind === "open" ? ` AND ${F.ALONE} AND t.locked = 0` : "";
      return brief(F.topicList(c.access, inForum(c, option("forum")) + open, kind === "replies" ? "t.reply_count DESC, t.id DESC" : "t.id DESC", Number(option("count"))).map(topicLine));
    } },
  trending: { label: "Trending topics", description: "Where most is going on right now.", settings: [count("5"), { name: "days", label: "Of the last days", type: "number", value: "7", min: 1, max: 90, hint: "Counts how many different people wrote or reacted. The fresher, the more it counts." }, from],
    show: (c, option) => brief(F.trending(c.access, inForum(c, option("forum")), Number(option("days")), Number(option("count")))
      .map((t) => html`<li>${avatar({ id: t.last_user_id, username: t.last_username, avatar_at: t.last_avatar_at } as any, "s")}<p><a href="${url("topic", t.id, t.title)}">${t.title}</a><span>${plural(t.people, "person", "people")}, ${when(t.last_post_at)}</span></p></li>`)) },
  highlights: { label: "Highlights", description: "What moved most people lately.", more: "/highlights", settings: [count("5"), { name: "days", label: "Of the last days", type: "number", value: "30", min: 1, max: 365 }],
    show: (c, option) => brief(F.highlights(c.access, Number(option("days")), Number(option("count"))).map(topicLine)) },
  similar: { label: "Similar topics", description: "Topics whose titles are about the same as the one being read.", pages: ["topics"], place: "below", settings: [count("5")],
    show: (c, option, _, topic) => topic && brief(F.similarTo(c.access, topic, Number(option("count"))).map(similarLine)) },
  events: { label: "Next events", description: "From the calendar, if it is on.", more: "/calendar", settings: [count("4")], show: (c, option) => nextEvents(c, Number(option("count"))) },
  community: { label: "Our community", description: "How many members, topics and posts there are.", settings: [], show: community },
  team: { label: "Team online", description: "Who of the team is here.", settings: [], show: (c) => brief(people(true, c).map((u) => html`<li>${avatar(u as any, "s")}<p>${userLink(u.id, u.username)}<span class="rank">${groupSign(u.group_id)}${tr(u.group_name)}</span></p></li>`)) },
  online: { label: "Online now", description: "Who is here. Without the team if “Team online” is on the same page.", settings: [], show: (c, _, others) => {
    const online = people(false, c), staff = people(true, c), apart = others.includes("team"), shown = [...(apart ? [] : staff), ...online];
    looks.ahead(shown.map((u) => u.id));
    return html`<p class="online">${shown.length ? shown.map((u, i) => html`${i > 0 && ", "}${userLink(u.id, u.username)}`) : tr(apart && staff.length ? "Nobody else is logged in" : "Nobody is logged in")}</p>`;
  } },
  newest: { label: "New members", description: "Who joined last.", more: "/members?sort=new", settings: [count("5")], show: (_, option) => brief(newest(Number(option("count"))).map((u) => html`<li>${avatar(u as any, "s")}<p>${userLink(u.id, u.username)}<span class="rank">${when(u.created_at)}</span></p></li>`)) },
  text: { label: "Text", description: "Your own words, for example a greeting for guests.", settings: [{ name: "text", label: "Text", type: "long", max: 5000, hint: "You can use Markdown." }], heading: () => "",
    show: (_, option) => option("text").trim() && html`<div class="prose">${raw(F.render(option("text")).html)}</div>` },
  links: { label: "Links", description: "A short list, for example to your wiki or Discord.", settings: [{ name: "lines", label: "Links, one per line", type: "long", max: 2000, hint: "Name, address and, if you like, a symbol, with vertical lines between them. Example: Rules | /rules | scroll" }],
    problem: (option) => { const bad = option("lines").split("\n").find((l) => l.trim() && !ownLinks(l).length); return bad ? tr`This line doesn't work: “${bad.trim()}”. Nothing was saved.` : ""; },
    show: (_, option) => { const list = ownLinks(option("lines")); return list.length > 0 && html`<ul class="link-list">${list.map((l) => html`<li><a href="${l.href}">${l.sign ? symbol(l.sign) : icon(l.icon)}<span>${l.label}</span></a></li>`)}</ul>`; } },
};
/** Every kind of widget there is right now: those of the forum and those of extensions. */
export const types = (): Map<string, WidgetType> => new Map([...Object.entries(own), ...widgetTypes]);
export const optionOf = (t: WidgetType, values: Record<string, string>) => (name: string): string => values[name] ?? t.settings.find((s) => s.name === name)?.value ?? "";
/** What stands above a widget without a heading of its own. Empty for texts. */
export const headingOf = (t: WidgetType, values: Record<string, string>): string => tr(t.heading?.(optionOf(t, values)) ?? t.label);

function draw(c: Ctx, w: W.Widget, t: WidgetType, others: string[], topic?: Row): Raw {
  try {
    const body = t.show(c, optionOf(t, w.values), others, topic), title = w.title || headingOf(t, w.values);
    if (!body || !body.s.trim()) return html``;
    return html`<section class="panel box widget">${title && (t.more ? html`<div class="section"><h2>${title}</h2><a href="${t.more}">Show all</a></div>` : html`<h2>${title}</h2>`)}${body}</section>`;
  } catch (e) { logError(`Widget ${w.type}`, e); return html``; }
}
/** Puts the widgets around the content of a page. Without any, the content takes the whole width. `alone` = the page has a column of its own already, so those at the sides go below. */
export function around(c: Ctx, page: W.PageKind, body: Raw, alone = false, topic?: Row): Raw {
  const known = types(), list = W.all().filter((w) => w.on && w.pages.includes(page) && known.has(w.type) && W.sees(c.access, w)), names = list.map((w) => w.type);
  const at = (...places: W.Place[]) => html`${list.filter((w) => places.includes(w.place)).map((w) => draw(c, w, known.get(w.type)!, names, topic))}`, some = (x: Raw) => !!x.s.trim();
  const extensions = page === "home" ? html`${block("home.aside", c, {})}${layoutOf(theme(themeOf(c))) === "top" && block("side", c, {})}` : html``;
  const top = at("top"), left = alone ? html`` : at("left"), side = html`${!alone && at("side")}${extensions}`, below = alone ? at("left", "side", "below") : at("below"), more = tr("More from the forum");
  // The content comes first for everyone who doesn't see the columns, and on phones
  return html`${some(top) && html`<aside class="widgets first" aria-label="${tr("Above the content")}">${top}</aside>`}${some(side) || some(left) ? html`<div class="split${some(left) && (some(side) ? " both" : " start")}"><div>${body}</div>${some(side) && html`<aside aria-label="${more}">${side}</aside>`}${some(left) && html`<aside class="at-left" aria-label="${some(side) ? tr("Left of the content") : more}">${left}</aside>`}</div>` : body}${some(below) && html`<aside class="widgets" aria-label="${some(side) || some(left) ? tr("Below the content") : more}">${below}</aside>`}`;
}
