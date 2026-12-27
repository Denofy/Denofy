import { get, type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { tr } from "../i18n.ts";
import { DAY, HOUR, MIN, fmt, plural, shortDate, url } from "../util.ts";
import { adminPage } from "./admin.ts";
import * as S from "../stats.ts";
import { db } from "../db.ts";
import { VERSION, mailEnabled } from "../config.ts";
import { settings } from "../settings.ts";
import { areasAt, areasFor, menu, type Area } from "../admin-menu.ts";
import { openCases } from "../moderation.ts";
import { logged } from "./people.ts";
import { avatar, field, icon, pager, userLink, when } from "../views/layout.ts";
import { symbol } from "../icons.ts";

const cache = new Map<string, { at: number; stats: S.Stats }>();
const stats = (range: string): S.Stats => {
  let hit = cache.get(range);
  // Counting takes a moment in very large forums
  if (!hit || Date.now() - hit.at > (hit.stats.posts.reduce((a, b) => a + b, 0) > 20_000 ? 10 * MIN : 0)) cache.set(range, hit = { at: Date.now(), stats: S.read(range) });
  return hit.stats;
};
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const percent = (part: number, all: number) => all ? `${Math.round(part / all * 100)} %` : "–";
const long = (ms: number | null) => ms === null ? "–" : ms < HOUR ? plural(Math.max(1, Math.round(ms / MIN)), "minute", "minutes") : ms < 2 * DAY ? plural(Math.round(ms / HOUR), "hour", "hours") : plural(Math.round(ms / DAY), "day", "days");

const span = (e: number[], i: number) => e[i + 1] - e[i] < 2 * DAY ? shortDate(e[i]) : `${shortDate(e[i])} – ${shortDate(new Date(e[i + 1]).setHours(-12))}`;
/** One row of bars. The numbers are in the table below, too. */
export function bars(title: string, e: number[], list: number[], head: string, note = ""): Raw {
  const max = Math.max(1, ...list), n = list.length, round = (n / 15).toFixed(1); // the drawing is stretched, so that corners look the same with few and many bars
  return html`<figure class="panel chart" data-chart><figcaption><h3>${title}</h3><p><b>${head}</b> <span data-readout>${note}</span></p></figcaption>
    <svg viewBox="0 0 ${n * 10} 100" preserveAspectRatio="none" aria-hidden="true">${list.map((v, i) => { const h = v ? Math.max(2, v / max * 100) : 0; return html`<g data-tip="${span(e, i)}: ${fmt(v)}"><rect class="hit" x="${i * 10}" y="0" width="10" height="100"/><rect x="${i * 10 + 1}" y="${(100 - h).toFixed(1)}" width="8" height="${h.toFixed(1)}" rx="${round}" ry="${Math.min(3, h / 2).toFixed(1)}"/></g>`; })}</svg>
    <p class="axis" aria-hidden="true"><span>${shortDate(e[0])}</span><span>${tr`Highest: ${fmt(Math.max(0, ...list))}`}</span><span>${tr("today")}</span></p></figure>`;
}
/** The way of a number in the last weeks, as a soft line without scale. The exact numbers are in the statistics. */
function trend(list: number[]): Raw | false {
  if (!list.some(Boolean)) return false;
  const max = Math.max(...list), step = 100 / Math.max(1, list.length - 1), at = list.map((v, i) => [i * step, 30 - v / max * 26]), n = (x: number) => x.toFixed(1);
  const line = at.map(([x, y], i) => i ? `C${n(x - step / 2)} ${n(at[i - 1][1])} ${n(x - step / 2)} ${n(y)} ${n(x)} ${n(y)}` : `M${n(x)} ${n(y)}`).join("");
  return html`<svg class="trend" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><path class="below" d="${line}V32H0Z"/><path d="${line}"/></svg>`;
}
export const change = (now: number, before: number): string => !before ? "" : now === before ? tr("as many as before") : now > before ? tr`${Math.round((now - before) / before * 100)} % more than before` : tr`${Math.round((before - now) / before * 100)} % fewer than before`;

get("/admin/stats", (c: Ctx) => {
  c.needAdmin();
  const ranges = [["30", tr("30 days")], ["90", tr("13 weeks")], ["365", tr("12 months")]];
  const range = ranges.some(([k]) => k === c.q("range")) ? c.q("range") : "30", s = stats(range), e = s.edges;
  const columns: [string, number[]][] = [[tr("Posts"), s.posts], [tr("Topics"), s.topics], [tr("Reactions"), s.reactions], [tr("New members"), s.members], [tr("Active members per day"), s.active], [tr("Pages for members"), s.views], [tr("Pages for guests"), s.guestViews]];
  const measured = s.since ? tr`counted since ${shortDate(new Date(`${s.since}T12:00`).getTime())}` : tr("counted from now on"), days = s.active.filter(Boolean);
  return c.html(adminPage(c, "Statistics", html`<nav class="tabs" aria-label="Period">${ranges.map(([k, l]) => html`<a href="?range=${k}"${k === range && raw(' aria-current="page"')}>${l}</a>`)}</nav>
    <h2>Does the community help each other?</h2>
    <dl class="figures">${([[tr("Topics with a reply within a day"), percent(s.answered, s.asked), tr`${fmt(s.answered)} of ${fmt(s.asked)}`], [tr("Usual wait for the first reply"), long(s.wait), tr("half of them are faster")],
      [tr("New members who wrote something"), percent(s.wrote, s.joined), tr`${fmt(s.wrote)} of ${fmt(s.joined)}`], [tr("New members who came back after a week"), percent(s.stayed, s.week), tr`${fmt(s.stayed)} of ${fmt(s.week)}`]] as [string, string, string][])
      .map(([l, v, more]) => html`<div class="panel"><dt>${l}</dt><dd>${v}</dd><dd class="hint">${more}</dd></div>`)}</dl>
    <h2>Activity</h2>
    <div class="charts">${bars(tr("Posts"), e, s.posts, fmt(sum(s.posts)), change(sum(s.posts), s.before.posts))}${bars(tr("Topics"), e, s.topics, fmt(sum(s.topics)), change(sum(s.topics), s.before.topics))}
      ${bars(tr("New members"), e, s.members, fmt(sum(s.members)), change(sum(s.members), s.before.members))}${bars(tr("Active members per day"), e, s.active, fmt(days.length ? Math.round(sum(days) / days.length) : 0), measured)}
      ${bars(tr("Pages for members"), e, s.views, fmt(sum(s.views)), measured)}${bars(tr("Pages for guests"), e, s.guestViews, fmt(sum(s.guestViews)), measured)}</div>
    <details class="numbers"><summary>All numbers as a table</summary><div class="panel scroll"><table><thead><tr><th>Period</th>${columns.map(([l]) => html`<th>${l}</th>`)}</tr></thead><tbody>${e.slice(1).map((_, i) => html`<tr><td>${span(e, i)}</td>${columns.map(([, v]) => html`<td>${fmt(v[i])}</td>`)}</tr>`)}</tbody></table></div></details>
    ${s.forums.length > 0 && html`<h2>Forums</h2><div class="panel scroll"><table><thead><tr><th>Forum</th><th>New topics</th><th>New posts</th></tr></thead><tbody>${s.forums.map((f) => html`<tr><td><a href="${url("forum", f.id, f.title)}">${f.title}</a></td><td>${fmt(f.topics)}</td><td>${fmt(f.posts)}</td></tr>`)}</tbody></table></div>`}
    <p class="hint">Nobody is tracked for this. Page views and active members are stored only as totals per day, without names, addresses, browsers or pages. Known programs aren't counted as guests, but some call themselves browsers.</p>`));
});

/** The first page of the administration: how the forum is doing, what waits, and where everything is. */
get("/admin", (c: Ctx) => {
  // Limited administrators start with the first page they may open.
  if (c.user && !c.access.paused && c.access.areas.size && !c.access.areas.has("general")) return c.redirect(menu().flatMap((g) => g.pages.filter((p) => c.access.mayAdmin(areasFor(g, p))))[0].href);
  c.needAdmin();
  const s = settings(), st = stats("30"), week = Date.now() - 7 * DAY, one = (sql: string, ...args: (string | number)[]): number => db.value(sql, ...args);
  const cards: [string, number, string, string, number[]][] = [
    [tr("Members"), one("SELECT COUNT(*) FROM users WHERE deleted_at IS NULL"), tr`${fmt(one("SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND created_at > ?", week))} new in 7 days`, "people", st.members],
    [tr("Topics"), one("SELECT COUNT(*) FROM topics WHERE deleted_at IS NULL"), tr`${fmt(one("SELECT COUNT(*) FROM topics WHERE deleted_at IS NULL AND created_at > ?", week))} new in 7 days`, "forums", st.topics],
    [tr("Posts"), one("SELECT COUNT(*) FROM posts INDEXED BY posts_light WHERE deleted_at IS NULL"), tr`${fmt(one("SELECT COUNT(*) FROM posts INDEXED BY posts_light WHERE deleted_at IS NULL AND created_at > ?", week))} new in 7 days`, "replies", st.posts],
    [tr("Online now"), one("SELECT COUNT(*) FROM users WHERE last_seen_at > ?", Date.now() - 10 * MIN), tr`${fmt(one("SELECT COUNT(*) FROM users WHERE last_seen_at > ?", Date.now() - DAY))} members in 24 hours`, "news", st.active]];
  const cases = openCases(c.access), queue = mailEnabled ? one("SELECT COUNT(*) FROM mail_queue") : 0, lost = mailEnabled ? one("SELECT COUNT(*) FROM users WHERE mail_refused > 0 AND deleted_at IS NULL") : 0;
  const todo: [string, string, boolean][] = ([
    [s.guide === "open", "/admin/start", tr("Continue with the first steps"), false],
    [s.maintenance === "1", "/admin/system", tr("Maintenance mode is on. Only administrators see the forum."), true],
    [cases > 0, "/mod", tr`${plural(cases, "case waits", "cases wait")} for the moderators`, false],
    [!mailEnabled, c.access.isAdmin ? "/admin/mail" : "/admin/settings#mail", tr("No mail server is set up, so nobody can reset a password by email."), true],
    [queue > 20, "/admin/settings#mail", tr`${plural(queue, "email", "emails")} waiting to be sent`, false],
    [lost > 0, "/admin/members?state=refused", tr`Email doesn't reach ${plural(lost, "member", "members")}`, false],
  ] as [boolean, string, string, boolean][]).filter((x) => x[0]).map(([, href, text, bad]) => [href, text, bad]);
  const doors = ([["/admin/forums/new?type=forum", tr("New forum"), "chat"], ["/admin/announcements", tr("Announcements"), "megaphone"], ["/admin/members", tr("Find a member"), "help"], ["/admin/style", tr("Change the look"), "palette"], ["/admin/settings", tr("All settings"), "wrench"]] as [string, string, string][])
    .filter(([href]) => c.access.mayAdmin(areasAt(href.split("?")[0]) as Area[]));
  const fresh = db.all("SELECT u.id, u.username, u.avatar_at, u.created_at, g.name group_name FROM users u JOIN groups g ON g.id = u.group_id WHERE u.deleted_at IS NULL ORDER BY u.id DESC LIMIT 4");
  const log = db.all("SELECT l.action, l.target, l.link, l.created_at, u.id user_id, u.username FROM mod_log l JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 5");
  return c.html(adminPage(c, "Overview", html`
    <ul class="kpis">${cards.map(([l, n, more, sign, way]) => html`<li class="panel"><p><span>${icon(sign)}${l}</span><b data-roll>${fmt(n)}</b><small>${more}</small></p>${trend(way)}</li>`)}</ul>
    <div class="duo"><section class="panel box todo"><h2>Waiting for you</h2>${todo.length ? html`<ul>${todo.map(([href, text, bad]) => html`<li${bad && raw(' class="bad"')}><a href="${href}">${text}</a></li>`)}</ul>` : html`<p class="hint done">${icon("check")}<span>Nothing. Everything is taken care of.</span></p>`}</section>
      ${doors.length > 0 && html`<nav class="panel box" aria-labelledby="often"><h2 id="often">Often needed</h2><div class="doorway">${doors.map(([href, label, sign]) => html`<a href="${href}">${symbol(sign)}${label}</a>`)}</div></nav>`}</div>
    <div class="duo wide">${bars(tr("Posts"), st.edges, st.posts, fmt(sum(st.posts)), change(sum(st.posts), st.before.posts))}
      <section class="panel box"><h2>Newest members</h2><ul class="brief">${fresh.map((u) => html`<li>${avatar(u as any, "s")}<p>${userLink(u.id, u.username)}<span>${tr(u.group_name)}, ${when(u.created_at)}</span></p></li>`)}</ul></section></div>
    <p class="more-link"><a href="/admin/stats">All statistics</a></p>
    ${log.length > 0 && html`<section class="panel box"><h2>Latest actions of the team</h2><ul class="brief plainlist">${log.map((l) => html`<li><p><b>${l.username}</b>: ${logged(l.action)} ${l.link ? html`<a href="${l.link}">${tr(l.target)}</a>` : l.target}<span>${when(l.created_at)}</span></p></li>`)}</ul></section>`}
    <p class="hint">Denofy ${VERSION}</p>`));
});

/** What the team did, which emails wait, and what went wrong. */
get("/admin/log", (c: Ctx) => {
  c.needAdmin();
  const part = ["logins", "mail", "errors"].includes(c.q("part")) ? c.q("part") : "", q = c.q("q").slice(0, 60), like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const tabs = html`<nav class="tabs" aria-label="Logs">${([["", tr("Actions of the team")], ["logins", tr("Failed logins")], ["mail", tr("Emails that wait")], ["errors", tr("Errors")]] as [string, string][]).map(([k, l]) => html`<a href="/admin/log${k && `?part=${k}`}"${k === part && raw(' aria-current="page"')}>${l}</a>`)}</nav>`;
  if (part === "logins") {
    const total: number = db.value("SELECT COUNT(*) FROM failed_logins");
    const list = db.all("SELECT f.*, u.username FROM failed_logins f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.id DESC LIMIT 50 OFFSET ?", (c.page - 1) * 50);
    const often = db.all("SELECT u.id, u.username, COUNT(*) n FROM failed_logins f JOIN users u ON u.id = f.user_id WHERE f.created_at > ? GROUP BY u.id HAVING COUNT(*) > 4 ORDER BY n DESC LIMIT 10", Date.now() - DAY);
    return c.html(adminPage(c, "Logs", html`${tabs}${often.length > 0 && html`<div class="note bad"><p><b>Many attempts within a day:</b></p><ul>${often.map((u) => html`<li>${userLink(u.id, u.username)}, ${plural(u.n, "attempt", "attempts")}</li>`)}</ul></div>`}
      ${list.length ? html`<div class="panel scroll"><table class="rows"><thead><tr><th>When</th><th>Account</th><th>What was wrong</th><th>Browser</th></tr></thead><tbody>${list.map((f) =>
      html`<tr><td>${when(f.created_at)}</td><td>${f.user_id ? userLink(f.user_id, f.username) : html`<span class="hint">No such account</span>`}</td><td>${f.step === "code" ? tr("Code of the two-factor login") : tr("Password")}</td><td>${f.device}</td></tr>`)}</tbody></table></div>` : html`<p class="empty panel">Nobody failed to log in lately.</p>`}
      ${pager(c, c.page, Math.ceil(total / 50))}<p class="hint">Kept for 30 days, without IP addresses. Names that don't exist here aren't written down, because they can be mistyped passwords.</p>`));
  }
  if (part === "mail") {
    const list = db.all("SELECT recipient, attempts, next_at FROM mail_queue ORDER BY id LIMIT 200");
    return c.html(adminPage(c, "Logs", html`${tabs}${!mailEnabled && html`<p class="note">No mail server is set up, so nothing is sent.</p>`}${list.length ? html`<div class="panel scroll"><table class="rows"><thead><tr><th>To</th><th class="end">Tries</th><th>Next try</th></tr></thead><tbody>${list.map((m) =>
      html`<tr><td>${m.recipient}</td><td class="end">${fmt(m.attempts)}</td><td>${when(m.next_at)}</td></tr>`)}</tbody></table></div>` : html`<p class="empty panel">No email waits. Sent ones aren't kept, and subjects aren't shown, because they can name private things.</p>`}`));
  }
  if (part === "errors") {
    const list = db.all("SELECT * FROM errors ORDER BY last_at DESC LIMIT 50");
    return c.html(adminPage(c, "Logs", html`${tabs}${list.length ? html`<div class="panel scroll"><table class="rows"><thead><tr><th>Where</th><th>What</th><th class="end">How often</th><th>Last time</th></tr></thead><tbody>${list.map((e) =>
      html`<tr><td>${e.place}</td><td class="long">${String(e.message).slice(0, 300)}</td><td class="end">${fmt(e.count)}</td><td>${when(e.last_at)}</td></tr>`)}</tbody></table></div><p class="hint">The details are under <a href="/admin/system">System</a>.</p>` : html`<p class="empty panel">Nothing went wrong lately.</p>`}`));
  }
  const where = "(u.username LIKE ?1 ESCAPE '\\' OR l.action LIKE ?1 ESCAPE '\\' OR l.target LIKE ?1 ESCAPE '\\')", total: number = db.value(`SELECT COUNT(*) FROM mod_log l JOIN users u ON u.id = l.user_id WHERE ${where}`, like);
  const list = db.all(`SELECT l.*, u.username FROM mod_log l JOIN users u ON u.id = l.user_id WHERE ${where} ORDER BY l.id DESC LIMIT 50 OFFSET ?2`, like, (c.page - 1) * 50);
  return c.html(adminPage(c, "Logs", html`${tabs}<form class="panel form inline" action="/admin/log">${field({ label: tr("Who, what or whom"), name: "q", type: "search", value: q })}<button class="btn">Search</button></form>
    ${list.length ? html`<div class="panel scroll"><table class="rows"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Whom or what</th></tr></thead><tbody>${list.map((l) =>
      html`<tr><td>${when(l.created_at)}</td><td>${userLink(l.user_id, l.username)}</td><td>${logged(l.action)}</td><td>${l.link ? html`<a href="${l.link}">${tr(l.target)}</a>` : l.target}</td></tr>`)}</tbody></table></div>` : html`<p class="empty panel">No entries.</p>`}${pager(c, c.page, Math.ceil(total / 50))}`));
});
