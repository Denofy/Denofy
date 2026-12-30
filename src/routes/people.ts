import { byMember } from "../areas.ts";
import { lineOf } from "../mails.ts";
import { tr } from "../i18n.ts";
import { get, post, forbidden, notFound, HttpError, type Ctx } from "../http.ts";
import { block } from "../hooks.ts";
import { html, raw, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { type Access, type Team, idList } from "../access.ts";
import { symbol } from "../icons.ts";
import { isBanned, nameKey } from "../auth.ts";
import { Limiter, DAY, HOUR, MIN, fmt, fullDate, plural, shortDate, url } from "../util.ts";
import { avatar, botTag, editor, field, hue, icon, layout, mark, looks, pager, problem, select, tally, userLink, when, teamTag } from "../views/layout.ts";
import { inbox, isShow, latest } from "../views/inbox.ts";
import * as Bot from "../bot.ts";
import { settings } from "../settings.ts";
import { reactionButtons, whoReacted } from "../views/reactions.ts";
import * as F from "../forum.ts";
import * as M from "../moderation.ts";
import * as Bin from "../bin.ts";
import * as Msg from "../messages.ts";
import { dropDraft } from "../drafts.ts";
import { badgeView, fieldValue, openGroups, peopleTabs, watchMenu } from "./community.ts";
import * as C from "../community.ts";
import { levelsOf } from "../levels.ts";
import { memberTools } from "./tools.ts";
import { preparedField, withPrepared } from "./prepared.ts";
import { filesRefused } from "../posting.ts";
import { checkText, REFUSED } from "../rules.ts";
import * as W from "../who.ts";
import { coverView, formerly, levelFor, reactionsOf, solutionsOf } from "./members.ts";
import { plain, shorten } from "../seo.ts";
import { throughUs } from "../pictures.ts";
import { LEVELS, NEW, nextLevel, trustOf } from "../trust.ts";

/* ---------- All members ---------- */

const SORTS: Record<string, string> = { "": "Most posts", new: "Newest", active: "Recently active", name: "By name" };
const SHOWS: Record<string, string> = { "": "Everyone", online: "Online now", team: "Team" };
const PER_PAGE = 30, STRIP = 6, STAFF = "(g.is_staff = 1 OR g.areas <> '')";
const FROM = "FROM users u JOIN groups g ON g.id = u.group_id WHERE u.deleted_at IS NULL AND u.is_bot = 0";

/** A few people side by side, with one line about each. */
const strip = (title: string, href: string, list: Row[], line: (u: Row) => Raw) => list.length > 0 && html`<section class="panel box"><div class="section"><h2>${title}</h2><a href="${href}">Show all<span class="sr"> (${title})</span></a></div>
  <ul class="folk">${list.map((u) => html`<li>${avatar(u as any)}<p>${userLink(u.id, u.username)}<span>${line(u)}</span></p></li>`)}</ul></section>`;

get("/members", (c) => {
  const now = Date.now(), pick = (k: string, all: Record<string, string>) => Object.hasOwn(all, c.q(k)) ? c.q(k) : "";
  const sort = pick("sort", SORTS), show = pick("show", SHOWS), q = c.q("name").trim().slice(0, 40), key = nameKey(q).replace(/[\\%_]/g, "\\$&");
  const groups = openGroups(c), group = groups.find((g) => String(g.id) === c.q("group"));
  // Who hides the last visit is missing among those online and comes last in the order by activity, so neither says anything about them
  const seesVisit = W.seesOnlineSql(c.access), online = `(u.last_seen_at > ${now - 10 * MIN} AND ${seesVisit})`, visit = `CASE WHEN ${seesVisit} THEN u.last_seen_at ELSE 0 END`;
  const free = `(u.banned_at IS NULL OR (u.banned_until IS NOT NULL AND u.banned_until <= ${now}))`;
  const base = `${FROM}${c.access.team("ban") || c.access.team("private") ? "" : ` AND ${free}`}`;
  const where = `${base}${q ? " AND u.username_key LIKE ? ESCAPE '\\'" : ""}${show === "online" ? ` AND ${online}` : show === "team" ? ` AND ${STAFF}` : ""}${group
    ? ` AND ${W.seesProfileSql(c.access)} AND EXISTS (SELECT 1 FROM user_groups x WHERE x.user_id = u.id AND x.group_id = ${Number(group.id)})` : ""}`, values = q ? [`%${key}%`] : [];
  const order = { "": "u.post_count DESC, u.id", new: "u.id DESC", active: `${visit} DESC, u.post_count DESC, u.id`, name: "u.username_key" }[sort];
  const first = q ? `CASE WHEN u.username_key LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, ` : ""; // names that begin with it
  const narrowed = !!(q || show || group), everyone: number = db.value(`SELECT COUNT(*) ${base}`), total: number = narrowed ? db.value(`SELECT COUNT(*) ${where}`, ...values) : everyone;
  const list = db.all(`SELECT u.*, g.name group_name, CASE WHEN ${STAFF} THEN 1 ELSE 0 END staff, CASE WHEN ${online} THEN 1 ELSE 0 END online, CASE WHEN ${seesVisit} THEN 1 ELSE 0 END sees_visit, CASE WHEN ${W.seesProfileSql(c.access)} THEN 1 ELSE 0 END sees_profile
     ${where} ORDER BY ${first}${order} LIMIT ${PER_PAGE} OFFSET ?`, ...values, ...(q ? [`${key}%`] : []), (c.page - 1) * PER_PAGE);
  const ranks = C.ranks(), levels = levelsOf(list.filter((u) => u.sees_profile).map((u) => ({ id: u.id, post_count: u.post_count })));

  const at = (change: Record<string, string>) => { const p = new URLSearchParams(Object.entries({ name: q, sort, show, group: group ? String(group.id) : "", ...change }).filter(([, v]) => v)); return `/members${p.size ? `?${p}` : ""}`; };
  const here = (yes: boolean) => yes && raw(' aria-current="page"');
  const hidden = Object.entries({ sort, show, group: group ? String(group.id) : "" }).filter(([, v]) => v).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`);

  const start = !narrowed && !sort && c.page === 1;
  const team = !start ? [] : db.all(`SELECT u.id, u.username, u.avatar_at, u.group_id, g.name group_name ${FROM} AND ${free} AND ${STAFF} ORDER BY g.is_admin DESC, g.is_staff DESC, u.username_key LIMIT ${STRIP}`);
  const fresh = !start ? [] : db.all(`SELECT u.id, u.username, u.avatar_at, u.created_at ${FROM} AND ${free} AND u.held = 0 AND NOT ${STAFF} AND u.created_at > ? ORDER BY u.id DESC LIMIT ${STRIP}`, now - 30 * DAY);

  looks.ahead([...list, ...team, ...fresh].map((u) => u.id));
  const card = (u: Row) => {
    const title = u.title || C.rankFor(ranks, u.post_count), level = levels.get(u.id);
    return html`<li><span class="face">${avatar(u as any, "l")}${!!u.online && html`<span class="here" title="Online now"><span class="sr">Online now</span></span>`}</span>
      <div><p class="name">${userLink(u.id, u.username)}${!!u.staff && teamTag(u.group_id, u.group_name)}${isBanned(u) && html`<span class="tag bad">Banned</span>`}</p>${title && html`<p class="utitle">${title}</p>`}
        <p class="byline"><span>${plural(u.post_count, "post", "posts")}</span>${level && html`<span>Level ${fmt(level.level)}</span>`}${sort === "active" && u.sees_visit ? html`<span>Last seen: ${when(u.last_seen_at)}</span>` : html`<span>Joined ${shortDate(u.created_at)}</span>`}${!!u.sees_profile && u.location && html`<span>${symbol("map")}${u.location}</span>`}</p></div></li>`;
  };
  return c.html(layout(c, { title: tr("Members"), body: html`<div class="counted"><h1>Members</h1><p class="hint">${plural(everyone, "member", "members")}</p></div>${peopleTabs(c)}
    <div class="seek"><form action="/members" role="search" aria-label="Members">${hidden}<label class="sr" for="f-name">Name</label><input id="f-name" name="name" type="search" value="${q}" maxlength="40" placeholder="${tr("Find a member")}" autocomplete="off"><button class="btn" aria-label="Search">${icon("search")}</button></form>
      <nav class="tabs" aria-label="Order">${Object.entries(SORTS).map(([k, l]) => html`<a href="${at({ sort: k })}"${here(k === sort)}>${tr(l)}</a>`)}</nav></div>
    <nav class="chips" aria-label="Filters">${Object.entries(SHOWS).map(([k, l]) => html`<a href="${at({ show: k, group: "" })}"${here(k === show && !group)}>${tr(l)}</a>`)}${groups.map((g) => html`<a href="${at({ show: "", group: String(g.id) })}"${here(g === group)}>${g.name}</a>`)}</nav>
    ${(team.length > 0 || fresh.length > 0) && html`<div class="meet">${strip(tr("Team"), at({ show: "team" }), team, (u) => teamTag(u.group_id, u.group_name))}${strip(tr("New here"), at({ sort: "new" }), fresh, (u) => when(u.created_at))}</div><h2>All members</h2>`}
    ${narrowed && list.length > 0 && html`<p class="hint found">${tr`${fmt(total)} found`}${q && html` · <a href="${at({ name: "" })}">Clear search</a>`}</p>`}
    ${list.length ? html`<ul class="people crew">${list.map(card)}</ul>` : html`<div class="empty panel"><p>${q ? tr`Nobody found for “${q}”.` : tr("Nobody found.")}</p>${narrowed && html`<p><a class="btn quiet" href="/members">Show all members</a></p>`}</div>`}
    ${pager(c, c.page, Math.ceil(total / PER_PAGE))}` }));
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
  const gone = c.access.forums("remove").length ? { topic: Bin.count(c.access, "topic", u.id), post: Bin.count(c.access, "post", u.id) } : { topic: 0, post: 0 };
  const history = c.access.team("warn") ? db.all("SELECT * FROM decisions WHERE user_id = ? ORDER BY id DESC LIMIT 20", u.id) : [];
  const reach = !!c.user && c.user.id !== u.id && (!u.is_staff || c.access.isAdmin), may = (r: Team) => reach && c.access.team(r);
  const title = u.title || C.rankFor(C.ranks(), u.post_count), values = all ? C.valuesFor(c.access, [u.id]).get(u.id) ?? [] : [], groups = all ? C.groupsOf(u.id) : [];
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
        <div><h1>${u.username}${u.is_bot === 1 && html` ${botTag()}`}</h1><p>${title}${u.is_staff ? html` ${teamTag(u.group_id, u.group_name)}` : ""}${groups.map((g) => html` <span class="tag">${g.name}</span>`)}${banned && html` <span class="tag bad">Banned</span>`}</p>
          <p class="byline">${all && u.location && html`<span>${symbol("map")}${u.location}</span>`}<span>${symbol("calendar")}<span>Joined ${shortDate(u.created_at)}</span></span>${online && html`<span>${icon("eye")}<span>Last seen: ${when(u.last_seen_at)}</span></span>`}${by && html`<span>${icon("people")}<span>Invited by ${userLink(by.id, by.username)}</span></span>`}</p>${formerly(c, u)}</div>
        <div class="row">${c.user && !mine && html`${!blocked && c.access.fine("message") && W.mayWrite(c.access, u) && html`<a class="btn" href="/messages/new?to=${encodeURIComponent(u.username)}">Send message</a>`}${!blocked && watchMenu(c, "member", u.id, u.username)}
          ${(blocked || !u.is_staff) && html`<form method="post" action="/member/${u.id}/block"><button class="btn quiet" name="on" value="${blocked ? 0 : 1}">${blocked ? tr("Unblock") : tr("Block")}</button></form>`}`}
          ${blogs.map((n) => html`<a class="btn quiet" href="${url("forum", n.id, n.title)}?by=${u.id}">${symbol(n.icon || "book")}${n.title}</a>`)}
          ${mine && html`<a class="btn quiet" href="/account">Edit profile</a>`}</div></div>
      ${levelFor(u, all)}<dl class="stats"><div><dt>Posts</dt><dd>${fmt(u.post_count)}</dd></div>${all && html`<div><dt>Topics</dt><dd>${fmt(started)}</dd></div><div><dt>Reactions</dt><dd>${fmt(reactionsOf(u.id))}</dd></div><div><dt>Solutions</dt><dd>${fmt(solutionsOf(u.id))}</dd></div>`}</dl></div>
    ${c.access.team("private") && !mine && (u.see_profile !== "all" || u.see_online !== "all") && html`<p class="note">You see more here than others because you're in the team. This member shows ${u.see_profile === "all" ? tr("the last visit") : u.see_online === "all" ? tr("the details") : tr("the details and the last visit")} only to some people.</p>`}
    ${block("member.top", c, { member: u })}
    <div class="member">${beside.length > 0 && html`<div class="infos">${beside}</div>`}<div class="flow">
    ${!all && html`<p class="empty panel">${tr`${u.username} shows more only to some people.`}</p>`}
    ${all && html`<section class="panel box"><div class="section"><h2>Recent posts</h2>${recent.length > 0 && html`<a href="/search?author=${encodeURIComponent(u.username)}&amp;sort=new">Show all<span class="sr"> ${tr("Posts")}</span></a>`}</div>${recent.length ? html`<ul class="hits">${recent.map((p) => { const n = c.access.nodes.get(p.forum_id)!, text = words(p); return html`<li><h3><a href="/post/${p.id}">${p.title}</a></h3>
      ${text && html`<p>${text}</p>`}<p class="byline"><a class="in ${hue(n.id)}" href="${url("forum", n.id, n.title)}">${symbol(n.icon || "chat")}${n.title}</a><span>${p.started ? html`<span>Started ${when(p.created_at)}</span>` : html`<span>Replied ${when(p.created_at)}</span>`}</span>${p.liked > 0 && html`<span>${icon("react")}${plural(p.liked, "reaction", "reactions")}</span>`}${!!p.solved && html`<span class="tag good">${icon("check")}Solution</span>`}</p></li>`; })}</ul>` : html`<p class="hint">No posts yet.</p>`}</section>`}
    ${(["warn", "ban", "spam", "notes"] as const).some(may) && html`<section><h2>Moderation</h2>
      ${(gone.topic > 0 || gone.post > 0) && html`<p><a href="/mod/bin?member=${u.id}${!gone.topic && "&show=post"}">${tr`In the bin: ${plural(gone.topic, "topic", "topics")}, ${plural(gone.post, "post", "posts")}`}</a></p>`}
      ${may("warn") && html`<p>${plural(M.activePoints(u.id), "warning point", "warning points")}. <a href="/member/${u.id}/warn">Warn ${u.username}</a></p>`}
      ${may("warn") && history.length > 0 && html`<div class="panel scroll"><table><tbody>${history.map((d) => html`<tr><td>${when(d.created_at)}</td><td>${({ warning: tr`Warning, ${plural(d.points, "point", "points")}`, ban: tr("Ban"), post: tr("Post removed"), topic: tr("Topic removed"), reply: tr("Replies stopped in a topic") } as Record<string, string>)[d.kind]}${d.withdrawn_at && html` <span class="tag">Withdrawn</span>`}</td><td>${d.reason}</td><td>${d.kind === "warning" && !d.withdrawn_at && html`<form method="post" action="/member/${u.id}/warning/${d.id}/withdraw" data-confirm="Withdraw this warning? Its points no longer count, and a ban that followed from it ends."><button class="act">Withdraw<span class="sr"> ${when(d.created_at)}</span></button></form>`}</td></tr>`)}</tbody></table></div>`}
      ${!may("ban") ? "" : banned ? html`<form method="post" action="/member/${u.id}/unban" class="panel form">
        <p>Banned ${u.banned_until ? tr`until ${shortDate(u.banned_until)}` : tr("permanently")}.${u.ban_reason && tr` Reason: ${u.ban_reason}`}</p><button class="btn">Lift ban</button></form>`
      : html`<form method="post" action="/member/${u.id}/ban" class="panel form inline" data-confirm="Ban ${u.username}?">
        <div class="field"><label for="f-days">Duration</label><select id="f-days" name="days"><option value="1">1 day</option><option value="7">1 week</option><option value="30">30 days</option><option value="0">Permanent</option></select></div>
        ${field({ label: tr("Reason"), name: "reason", hint: tr("Shown when they try to log in."), attrs: 'required maxlength="200"' })}<button class="btn danger">Ban</button></form>`}
      ${may("spam") && !banned && !u.is_staff && (M.looksNew(u) || c.access.isAdmin) && html`<form method="post" action="/member/${u.id}/spam" class="panel form" data-confirm="Remove all posts by ${u.username} and ban the account?"><p>A spammer? This removes all their posts, topics and unanswered messages and bans the account.</p><button class="btn danger">Remove as spam</button></form>`}${may("notes") && memberTools(c, u)}</section>`}
    ${block("member.bottom", c, { member: u })}</div></div>` }));
});

/* ---------- Notifications ---------- */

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
const members = (id: number) => db.all("SELECT u.id, u.username, u.avatar_at, u.is_bot FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = ? ORDER BY u.username_key", id);

const TALKS = 50;
get("/messages", (c) => {
  const u = c.need(), q = c.q("q").trim().slice(0, 100), size = 20, found = q ? Msg.find(u.id, q, size, (c.page - 1) * size) : undefined;
  if (found && c.page > 1 && !found.hits.length) throw notFound();
  const only = found && (c.page > 1 ? [] : found.titles);
  const list = only && !only.length ? [] : db.all(
    `SELECT c.*, m.last_read_id, x.user_id, x.created_at, a.username, a.avatar_at,
       (SELECT COUNT(*) FROM messages y WHERE y.conversation_id = c.id AND y.id > m.last_read_id) new_count
     FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id JOIN messages x ON x.id = c.last_message_id JOIN users a ON a.id = x.user_id
     WHERE m.user_id = ? AND ${F.LISTED}${only ? ` AND c.id IN ${idList(only)}` : ""} ORDER BY c.last_message_id DESC LIMIT ? OFFSET ?`, u.id, found ? 100 : TALKS, found ? 0 : (c.page - 1) * TALKS);
  if (!found && c.page > 1 && !list.length) throw notFound();
  const all: number = found ? 0 : db.value(`SELECT COUNT(*) FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id WHERE m.user_id = ? AND ${F.LISTED}`, u.id);
  return c.html(layout(c, { title: tr("Messages"), narrow: true, body: html`<div class="head"><h1>Messages</h1>${c.access.fine("message") && html`<a class="btn" href="/messages/new">New message</a>`}</div>
    ${(q || list.length > 0) && html`<form class="slim" action="/messages" role="search" aria-label="Search in your messages"><label class="sr" for="f-q">Search in your messages</label><input id="f-q" name="q" type="search" value="${q}" maxlength="100" placeholder="${tr("Search in your messages")}"><button class="btn quiet">Search</button>${q && html` <a class="btn quiet" href="/messages">All messages</a>`}</form>`}
    ${found && !found.total && !found.titles.length ? html`<p class="empty panel">Nothing found.</p>` : found ? html`${list.length > 0 && html`<h2>Subjects</h2>`}` : ""}
    ${list.length ? html`<ul class="people one panel">${list.map((m) => html`<li${m.new_count > 0 && raw(' class="fresh"')}>${avatar({ id: m.user_id, username: m.username, avatar_at: m.avatar_at })}
      <p><a href="/messages/${m.id}"><b>${m.title}</b></a>${tally(m.new_count)}<span>${members(m.id).filter((x) => x.id !== u.id).map((x) => x.is_bot ? tr`${x.username} (bot)` : x.username).join(", ")}, ${when(m.created_at)}</span></p></li>`)}</ul>`
    : !found && html`<div class="empty panel">${icon("mail")}<p>No messages yet.</p></div>`}
    ${found && found.hits.length > 0 && html`<h2>${plural(found.total, "message", "messages")}</h2><ul class="hits panel">${found.hits.map((h) => html`<li><h3><a href="/message/${h.id}">${h.title}</a></h3><p>${mark(h.snippet)}</p><p class="hint">${h.username}, ${when(h.created_at)}</p></li>`)}</ul>`}
    ${found ? pager(c, c.page, Math.ceil(found.total / size)) : pager(c, c.page, Math.ceil(all / TALKS))}` }));
});

const newPage = (c: Ctx, v: { to?: string; title?: string; body?: string }, error = ""): Raw => (c.noFiles = !c.access.fine("attach"), layout(c, { title: tr("New message"), narrow: true, body: html`<h1>New message</h1>${problem(error)}
  <form method="post" action="/messages/new" class="panel form">${field({ label: tr("To"), name: "to", value: v.to, hint: tr("Separate several names with commas, ten at most."), attrs: "required" })}
    ${field({ label: tr("Subject"), name: "title", value: v.title, attrs: 'required minlength="3" maxlength="120"' })}${preparedField(c)}${editor(v.body, "new-message")}<button class="btn">Send message</button></form>` }));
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
  const filled = withPrepared(c, f, v.body);
  if (filled !== undefined) return c.html(newPage(c, { ...v, body: filled }));
  const { ids, error: who } = recipients(c, v.to);
  const error = who || (ids.length > Msg.MOST ? "Ten recipients at most." : F.checkTitle(v.title) || F.checkBody(v.body) || F.checkPictures(v.body) || refused(c, `${v.title} ${v.body}`) || filesRefused(c.access, v.body));
  if (error) return c.html(newPage(c, v, error), 422);
  pmThrottle(c);
  dropDraft(u.id, "new-message"); c.arrived("new-message");
  return c.redirect(`/messages/${F.startConversation(u.id, ids, v.title, v.body)}`);
});

function conversation(c: Ctx): Row {
  const u = c.need();
  const x = db.get("SELECT c.*, m.since_id FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = ? WHERE c.id = ?", u.id, c.id);
  if (!x) throw notFound("This conversation doesn't exist.");
  return x;
}
const MESSAGES = "SELECT m.*, u.username, u.avatar_at FROM messages m JOIN users u ON u.id = m.user_id WHERE conversation_id = ? AND m.id >= ?";
/** What is shown counts as read. */
function messagesView(c: Ctx, x: Row, list: Row[], atEnd: boolean): Raw {
  db.run("UPDATE conversation_members SET last_read_id = GREATEST(last_read_id, ?) WHERE conversation_id = ? AND user_id = ?", list.at(-1)?.id ?? 0, x.id, c.user!.id);
  const reactions = Msg.reactionsTo(list.map((m) => m.id)), mayReact = !c.access.mustConfirm, added = Msg.addedWith(x.id);
  // Only among members who show it themselves. It stands below the last message each of them has read
  const readers = c.user!.show_read ? db.all("SELECT u.id, u.username, m.last_read_id FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = ? AND u.show_read = 1 AND u.id <> ? ORDER BY u.username_key", x.id, c.user!.id) : [];
  const readTo = (i: number) => readers.filter((r) => r.last_read_id >= list[i].id && !(list[i + 1]?.id <= r.last_read_id) && (i < list.length - 1 || atEnd) && list[i].user_id !== r.id).map((r) => r.username);
  return html`${list.map((m, i) => html`${m.added ? html`<p class="hint msg-note" id="m${m.id}">${added.has(m.id) ? tr`${m.username} added ${added.get(m.id)!.map((a) => a.username).join(", ")}` : tr`${m.username} added somebody who is no longer here`}, ${when(m.created_at)}</p>` : html`<article class="msg${m.user_id === c.user!.id ? " own" : ""}" id="m${m.id}">${avatar({ id: m.user_id, username: m.username, avatar_at: m.avatar_at })}
      <div class="panel"><p class="hint">${userLink(m.user_id, m.username)}, ${when(m.created_at)}${m.edited_at && !m.deleted_at && html`, <span title="${fullDate(m.edited_at)}">edited</span>`}</p>${m.deleted_at ? html`<p class="hint">This message was deleted.</p>` : html`<div class="prose">${raw(m.html)}</div>
      <div class="msg-acts">${m.user_id !== c.user!.id ? html`<a class="act" href="/message/${m.id}/report">Report</a>` : html`${Msg.mayChange(c.access, m) && html`<a class="act" href="/message/${m.id}/edit">Edit</a>`}<form method="post" action="/message/${m.id}/delete" data-confirm="Delete this message for everybody? This can't be undone."><button class="act">Delete</button></form>`}</div>${(m.user_id !== c.user!.id || reactions.has(m.id)) && reactionButtons({ at: `/message/${m.id}`, id: `m${m.id}`, list: reactions.get(m.id) ?? [], me: c.user!.id, can: m.user_id !== c.user!.id && mayReact })}`}</div></article>`}${readTo(i).length > 0 && html`<p class="hint read-to">${icon("eye")} ${tr`Read by ${readTo(i).join(", ")}`}</p>`}`)}`;
}
const conversationPage = (c: Ctx, x: Row, draft = "", error = "", add?: { names: string; error: string }) => {
  const total: number = db.value("SELECT COUNT(*) FROM messages WHERE conversation_id = ? AND id >= ?", x.id, x.since_id);
  const pages = Math.max(1, Math.ceil(total / 30));
  const page = Math.min(c.q("page") ? c.page : pages, pages);
  const list = db.all(`${MESSAGES} ORDER BY m.id LIMIT 30 OFFSET ?`, x.id, x.since_id, (page - 1) * 30);
  const talk = Bot.isTalk(x.id, c.user!.id), people = members(x.id), left = db.all("SELECT u.username FROM conversation_left l JOIN users u ON u.id = l.user_id WHERE l.conversation_id = ? ORDER BY l.left_at", x.id);
  const pageLink = (n: number, l: string) => html`<a href="?page=${n}">${l}</a>`;
  c.noFiles = !c.access.fine("attach");
  return layout(c, { title: x.title, narrow: true, body: html`<p class="up-link"><a href="/messages">All messages</a></p><h1>${x.title}</h1>
    <p class="hint">Participants: ${people.map((m, i) => html`${i > 0 && ", "}${userLink(m.id, m.username)}`)}${left.length > 0 && html`. No longer part of it: ${left.map((m) => m.username).join(", ")}`}</p>
    ${pages > 1 && html`<nav class="pager" aria-label="Pages">${page > 1 && pageLink(page - 1, tr("Older"))}${page < pages && pageLink(page + 1, tr("Newer"))}</nav>`}
    ${x.since_id > 0 && page === 1 && html`<p class="hint">You were added later. What was written before stays with the others.</p>`}
    <div${page === pages && settings().liveMessages === "1" && html` data-talk="${x.id}" role="log" aria-label="${x.title}"`}>${messagesView(c, x, list, page === pages)}</div>
    ${talk && settings().botTour === "1" && !talk.tour && html`<form method="post" action="/messages/${x.id}/tour"><button class="btn quiet">${tr("Start the tour")}</button></form>`}
    ${problem(error)}${people.length > 1 || !left.length ? html`<form method="post" action="/messages/${x.id}" class="panel form">${preparedField(c)}${editor(draft, `message-${x.id}`, tr("Your message"))}<button class="btn">Send message</button></form>` : html`<p class="empty panel">Everyone else has left this conversation.</p>`}
    ${mayAdd(c, x) && html`<details class="panel more-people" id="add"${add && raw(" open")}><summary>Add people</summary>${problem(add?.error ?? "")}<form method="post" action="/messages/${x.id}/add">${field({ label: tr("Names"), name: "names", value: add?.names, hint: tr("Separate several names with commas. They only see what is written from now on, and everybody sees that you added them."), attrs: "required" })}<button class="btn">Add</button></form></details>`}
    <form method="post" action="/messages/${x.id}/leave" data-confirm="Leave this conversation? You won't be able to read it any more."><button class="btn quiet">Leave conversation</button> <span class="hint">You can't read it any more then and get no new messages. The others keep what you wrote.</span></form>` });
};
get("/messages/:id", (c) => c.html(conversationPage(c, conversation(c))));
/** Messages that came while the page was open. Also gives those from before again, because the signs of reading move. */
get("/api/messages/:id", (c) => {
  const x = conversation(c), list = db.all(`${MESSAGES} ORDER BY m.id LIMIT 100`, x.id, Math.max(x.since_id, c.num("from")));
  return c.json({ html: throughUs(messagesView(c, x, list, list.length < 100).s) });
});
post("/messages/:id", async (c) => {
  const x = conversation(c), f = await c.form(), body = f.text("body"), filled = withPrepared(c, f, body);
  if (filled !== undefined) return c.html(conversationPage(c, x, filled));
  const error = messageProblem(c, x, body);
  if (error) return c.html(conversationPage(c, x, body, error), 422);
  pmThrottle(c);
  dropDraft(c.user!.id, `message-${x.id}`); c.arrived(`message-${x.id}`);
  return c.redirect(`/messages/${x.id}#m${F.addMessage(x.id, c.user!.id, body)}`);
});
post("/messages/:id/tour", (c) => {
  const x = conversation(c), b = Bot.bot();
  if (!b || !Bot.isTalk(x.id, c.user!.id) || settings().botTour !== "1") throw notFound();
  pmThrottle(c);
  Bot.startTour(b, c.user!);
  return c.redirect(`/messages/${x.id}#m${db.value("SELECT last_message_id FROM conversations WHERE id = ?", x.id)}`);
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
post("/message/:id/react", async (c) => {
  const u = c.needConfirmed(), m = oneMessage(c), type = (await c.form()).str("type");
  if (m.user_id === u.id) throw forbidden("You can't react to your own message.");
  const old = db.value("SELECT type FROM message_reactions WHERE message_id = ? AND user_id = ?", m.id, u.id);
  if (!F.isReaction(type) && type !== old) throw new HttpError(400, "Unknown reaction.");
  if (type !== old && F.blockedBy(m.user_id).has(u.id)) throw forbidden();
  Msg.reactTo(m, u, type);
  return c.redirect(linkTo(u.id, m));
});
get("/message/:id/reactions", (c) => { const m = oneMessage(c); return c.html(layout(c, { title: tr("Who reacted"), narrow: true, body: html`<h1>Who reacted</h1><p class="up-link"><a href="${linkTo(c.user!.id, m)}">Back to the message</a></p>${whoReacted(Msg.reactionsTo([m.id]).get(m.id) ?? [])}` })); });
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
  const error = messageProblem(c, { id: m.conversation_id }, body, m.body ?? "");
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
  dropDraft(c.user!.id, `change-${m.id}`); c.arrived(`change-${m.id}`);
  return c.redirect(linkTo(c.user!.id, m));
});
post("/message/:id/delete", (c) => {
  const m = ownMessage(c), back = linkTo(c.user!.id, m);
  Msg.deleteMessage(m);
  dropDraft(c.user!.id, `change-${m.id}`); c.arrived(`change-${m.id}`);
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
function messageProblem(c: Ctx, x: Row, body: string, before = ""): string {
  const others = members(x.id).filter((m) => m.id !== c.user!.id);
  if (!others.length && db.get("SELECT 1 FROM conversation_left WHERE conversation_id = ?", x.id)) return "Everyone else has left this conversation.";
  // Whoever wrote here before wants an answer, whatever their settings say. A block still counts.
  const [other] = others, talks = () => !!db.get("SELECT 1 FROM messages WHERE conversation_id = ? AND user_id = ? LIMIT 1", x.id, other.id);
  const blocker = others.length === 1 && (F.blockedBy(other.id).has(c.user!.id) ? other.username : !talks() && refusing(c.access, [other.id]));
  return blocker ? tr`${blocker} doesn't accept messages from you.` : F.checkBody(body) || F.checkPictures(body, before) || refused(c, body) || filesRefused(c.access, body);
}
/** The same for the API. Returns the number of the new message. */
export function sendTo(c: Ctx, x: Row, body: string): number {
  c.needConfirmed();
  const error = messageProblem(c, x, body);
  if (error) throw new HttpError(422, error);
  pmThrottle(c);
  return F.addMessage(x.id, c.user!.id, body);
}
