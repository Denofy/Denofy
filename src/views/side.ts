/** What stands beside the forums on the first page. Administrators choose the parts and their order. */
import { block } from "../hooks.ts";
import { html, type Raw } from "../html.ts";
import type { Ctx } from "../http.ts";
import { tr } from "../i18n.ts";
import { db } from "../db.ts";
import { icon } from "../icons.ts";
import * as F from "../forum.ts";
import { nextEvents } from "../routes/calendar.ts";
import { settings } from "../settings.ts";
import { layoutOf } from "../style.ts";
import { theme } from "../themes.ts";
import { MIN, fmt, shortDate } from "../util.ts";
import { seesOnlineSql } from "../who.ts";
import { avatar, themeOf, userLink, when } from "./layout.ts";

export const PARTS: Record<string, string> = { latest: "Latest posts", events: "Next events", community: "Our community", team: "Team online", online: "Online now", newest: "New members" };
/** The chosen parts in their order. */
export const chosenParts = (s: { homeSide: string } = settings()) => s.homeSide.split(",").filter((k) => Object.hasOwn(PARTS, k));

const people = (staff: boolean, c: Ctx) => db.all(`SELECT u.id, u.username, u.avatar_at, g.name group_name FROM users u JOIN groups g ON g.id = u.group_id WHERE u.last_seen_at > ? AND g.is_staff = ? AND ${seesOnlineSql(c.access)} ORDER BY u.last_seen_at DESC LIMIT 40`, Date.now() - 10 * MIN, staff ? 1 : 0);
/** Those the forum welcomes: nobody who is held, banned or gone. */
const newest = (count: number) => db.all("SELECT id, username, avatar_at, created_at FROM users WHERE deleted_at IS NULL AND banned_at IS NULL AND held = 0 ORDER BY id DESC LIMIT ?", count);

function community(c: Ctx): Raw {
  const s = settings(), sum = (what: string) => [...c.access.nodes.values()].filter((n) => c.access.can("view", n.id) && !n.private_topics).reduce((a, n) => a + n[what], 0);
  const members: number = db.value("SELECT COUNT(*) FROM users WHERE deleted_at IS NULL"), [last] = newest(1), most = Number(s.onlineMost);
  return html`<section class="panel box"><h2>Our community</h2><dl class="totals">${([["people", tr("Members"), members], ["forums", tr("Topics"), sum("topic_count")], ["replies", tr("Posts"), sum("post_count")]] as const).map(([sign, label, n]) => html`<div>${icon(sign)}<dt>${label}</dt><dd>${fmt(n)}</dd></div>`)}</dl>
    <p class="hint">${last && html`Newest member: ${userLink(last.id, last.username)}`}${most > 1 && html`<br>${tr`Most members at once: ${fmt(most)}, ${shortDate(Number(s.onlineMostAt))}`}`}</p></section>`;
}
const parts: Record<string, (c: Ctx) => Raw | false> = {
  latest: (c) => {
    const list = F.topicList(c.access, F.wantedTopics(c.access), "t.last_post_id DESC", 6);
    return list.length > 0 && html`<section class="panel box"><div class="section"><h2>Latest posts</h2><a href="/new">Show all</a></div><ul class="brief">${list.map((t) => html`<li>${avatar({ id: t.last_user_id, username: t.last_username, avatar_at: t.last_avatar_at }, "s")}<p><a href="/post/${t.last_post_id}">${t.title}</a><span>${t.last_username}, ${when(t.last_post_at)}</span></p></li>`)}</ul></section>`;
  },
  events: (c) => nextEvents(c, 4),
  community,
  team: (c) => {
    const team = people(true, c);
    return team.length > 0 && html`<section class="panel box"><h2>Team online</h2><ul class="brief">${team.map((u) => html`<li>${avatar(u as any, "s")}<p>${userLink(u.id, u.username)}<span class="rank">${tr(u.group_name)}</span></p></li>`)}</ul></section>`;
  },
  online: (c) => {
    const online = people(false, c), team = chosenParts().includes("team") ? [] : people(true, c), all = [...team, ...online];
    return html`<section class="panel box"><h2>Online now</h2><p class="online">${all.length ? all.map((u, i) => html`${i > 0 && ", "}${userLink(u.id, u.username)}`) : tr(chosenParts().includes("team") && people(true, c).length ? "Nobody else is logged in" : "Nobody is logged in")}</p></section>`;
  },
  newest: () => {
    const list = newest(5);
    return list.length > 0 && html`<section class="panel box"><div class="section"><h2>New members</h2><a href="/members?sort=new">Show all</a></div><ul class="brief">${list.map((u) => html`<li>${avatar(u as any, "s")}<p>${userLink(u.id, u.username)}<span class="rank">${when(u.created_at)}</span></p></li>`)}</ul></section>`;
  },
};
/** The column itself. Empty if there is nothing to show, then the forums take the whole width. */
export function homeSide(c: Ctx): Raw {
  const own = html`${block("home.aside", c, {})}${layoutOf(theme(themeOf(c))) === "top" && block("side", c, {})}`;
  const all = chosenParts().map((k) => parts[k](c)).filter((x): x is Raw => !!x && !!x.s.trim());
  return all.length || own.s.trim() ? html`<aside aria-label="${tr("Latest activity")}">${all}${own}</aside>` : html``;
}
