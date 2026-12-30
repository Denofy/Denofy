import { throughUs } from "../pictures.ts";
import { counted, tr } from "../i18n.ts";
import { get, post, forbidden, notFound, HttpError, lines, Redirect, type Ctx, type Form } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { idList, MEMBER, type Mod } from "../access.ts";
import { nobodyIn } from "../admin-rights.ts";
import { db, DbError, type Row } from "../db.ts";
import { config } from "../config.ts";
import { guestKey } from "../guard.ts";
import { nameKey, needsSetup } from "../auth.ts";
import { settings } from "../settings.ts";
import { Limiter, MIN, fmt, fullDate, plural, sha256, shortDate, url } from "../util.ts";
import { avatar, editor, field, goneTag, feedLink, forumSign, hang, hue, icon, labelTag, forumsAt, layout, looks, mark, pager, problem, select, topicRows, userLink, when, type Crumb, teamTag } from "../views/layout.ts";
import * as F from "../forum.ts";
import * as A from "../areas.ts";
import { areaList, around, blogHead, comments, extraFields, facts, filterForm, filterOf, readExtras, readingTime, type Extras } from "./areas.ts";
import { albums, attachedFields, attachedTags, attachedView, downloadBox, onlyBy, pictureFor, rateField, readAttached, readStars, sortTabs, starsField } from "./attached.ts";
import * as X from "../attached.ts";
import { modAt, reasonFields, reasonOf } from "../views/cases.ts";
import * as M from "../moderation.ts";
import { signatureOf, signaturesOn } from "../signature.ts";
import * as P from "../posting.ts";
import * as G from "../guest-texts.ts";
import { bestFirst, byDate, orderTabs, voteButton } from "./answers.ts";
import { questionFields } from "./questions.ts";
import { stopNote } from "./stops.ts";
import { careNote } from "./topic-care.ts";
import { lockNow } from "../topic-care.ts";
import { preparedField, withPrepared } from "./prepared.ts";
import { bulkBar, mayBulk, mayMakeWiki } from "./tools.ts";
import { isNewcomer, support, watchMenu, welcome } from "./community.ts";
import * as C from "../community.ts";
import { block, emit } from "../hooks.ts";
import { symbol } from "../icons.ts";
import { asset } from "../style.ts";
import { draft as draftOf, dropDraft, oneScheduled, schedule, scheduleReply } from "../drafts.ts";
import { ofPost } from "../files.ts";
import { MAX_ANSWER, sentFor } from "../questions.ts";
import { stopped as stopFor, stopText } from "../stops.ts";
import { seesOnlineSql, seesProfile } from "../who.ts";
import { levelsOf, levelsOn, type Level } from "../levels.ts";
import { levelView } from "./members.ts";
import { around as widgets } from "../views/widgets.ts";
import { reactionButtons, whoReacted } from "../views/reactions.ts";
import { filteredTopics, sameList, topicFilter, topicFilterForm } from "./filter.ts";
import { below } from "../forum-tree.ts";
import { guest, pictureOf, plain, shorten, topicMeta } from "../seo.ts";

export const throttle = (c: Ctx) => P.throttle(c.access);

export function crumbs(c: Ctx, node: Row | undefined, self = true): Crumb[] {
  const out: Crumb[] = [];
  for (let n = self ? node : c.access.nodes.get(node?.parent_id); n; n = c.access.nodes.get(n.parent_id)) {
    if (n.type === "forum") out.unshift([url("forum", n.id, n.title), n.title]);
  }
  return out;
}

function forumRow(c: Ctx, n: Row, unread: Set<number>, last: Map<number, Row>): Raw {
  const kids = [...c.access.nodes.values()].filter((k) => k.parent_id === n.id && c.access.can("view", k.id));
  const t = last.get(n.last_topic_id);
  const fresh = unread.has(n.id) || below(c.access.nodes, n.id).some((k) => unread.has(k.id) && c.access.can("view", k.id));
  return html`<li class="forum ${hue(n.id)}${fresh ? " fresh" : ""}">${forumSign(n)}
    <div class="what"><h3><a href="${url("forum", n.id, n.title)}">${n.title}</a>${fresh && html`<span class="new">new</span>`}</h3>
      ${n.description && html`<p>${n.description}</p>`}
      ${kids.length > 0 && html`<p class="kids">${kids.map((k) => html`<a href="${url("forum", k.id, k.title)}">${symbol(k.icon || "chat")}${k.title}</a>`)}</p>`}</div>
    <p class="num"><span><b>${fmt(n.topic_count)}</b> ${n.kind === "articles" ? counted(n.topic_count, "article", "articles") : n.kind ? counted(n.topic_count, "entry", "entries") : counted(n.topic_count, "topic", "topics")}</span> ${n.kind ? html`<span><b>${fmt(n.post_count - n.topic_count)}</b> ${counted(n.post_count - n.topic_count, "comment", "comments")}</span>` : html`<span><b>${fmt(n.post_count)}</b> ${counted(n.post_count, "post", "posts")}</span>`}</p>
    ${t ? html`<div class="recent">${avatar({ id: t.last_user_id, username: t.username, avatar_at: t.avatar_at }, "s")}
      <p><a href="/post/${t.last_post_id}">${t.title}</a><span>${t.username}, ${when(t.last_post_at)}</span></p></div>` : html`<p class="recent quiet">Nothing posted yet</p>`}</li>`;
}
function forumRows(c: Ctx, nodes: Row[], unread: Set<number>): Raw {
  const last = new Map<number, Row>();
  for (const n of nodes) {
    const t = n.last_topic_id && db.get("SELECT t.*, u.username, u.avatar_at FROM topics t JOIN users u ON u.id = t.last_user_id WHERE t.id = ?", n.last_topic_id);
    if (t) last.set(t.id, t);
  }
  return html`<ul class="forums">${nodes.map((n) => forumRow(c, n, unread, last))}</ul>`;
}

/** The latest topics of one forum with their first picture. */
export function newsTiles(c: Ctx, forum: number, count: number): Raw {
  if (!forum || !c.access.can("view", forum)) return html``;
  const list = F.topicList(c.access, `${F.visibleTopics(c.access)} AND t.forum_id = ${forum}`, "t.pinned DESC, t.id DESC", count);
  if (!list.length) return html``;
  return html`<section class="news"><ul class="tiles">${list.map((t) => {
    const markup: string = db.value("SELECT html FROM posts WHERE id = ? AND deleted_at IS NULL", t.first_post_id) ?? "", picture = pictureFor(t.first_post_id, markup);
    return html`<li${!picture && raw(' class="words"')}>${picture && html`<img src="${picture}" alt="" loading="lazy">`}<div><h3><a href="${url("topic", t.id, t.title)}">${t.title}</a></h3>${!picture && html`<p class="start">${t.summary || shorten(plain(markup).replace(/ (?=[.,;:!?)])/g, ""), 300)}</p>`}<p>${t.username}, ${when(t.created_at)}</p></div></li>`; })}</ul></section>`;
}

/** The first page shows only the newest piece of news, in a flat row. Pinned ones don't come first, or they would hide it for good. The others are a click away in their forum. */
function latestNews(c: Ctx, forum: number): Raw {
  if (!forum || !c.access.can("view", forum)) return html``;
  const [t] = F.topicList(c.access, `${F.visibleTopics(c.access)} AND t.forum_id = ${forum}`, "t.id DESC", 1), n = c.access.nodes.get(forum)!;
  if (!t) return html``;
  const markup: string = db.value("SELECT html FROM posts WHERE id = ? AND deleted_at IS NULL", t.first_post_id) ?? "", picture = pictureFor(t.first_post_id, markup), start = t.summary || shorten(plain(markup).replace(/ (?=[.,;:!?)])/g, ""), 200);
  return html`<section class="news"><div class="section"><h2>${n.title}</h2><a href="${url("forum", n.id, n.title)}">Show all</a></div><div class="panel latest">${picture && html`<img src="${picture}" alt="" loading="lazy">`}<div><h3><a href="${url("topic", t.id, t.title)}">${t.title}</a></h3>${start && html`<p class="start">${start}</p>`}<p>${t.username}, ${when(t.created_at)}</p></div></div></section>`;
}

/** All forums this visitor can see, by category. */
export function forumOverview(c: Ctx): Raw {
  const all = [...c.access.nodes.values()], unread = F.unreadForums(c.access);
  const visible = (parent: number | null) => all.filter((n) => n.parent_id === parent && n.type === "forum" && c.access.can("view", n.id));
  const sections = all.filter((n) => n.type === "category").map((n) => ({ n, forums: visible(n.id) })).filter((x) => x.forums.length), top = visible(null);
  // Magazine, gallery and the like are in the menu already, so the forums come first
  const loose = top.filter((n) => !n.menu), areas = top.filter((n) => n.menu);
  // Which ones are folded up is up to the reader. The script keeps it in a cookie, so nothing jumps when the page loads
  const folded = c.cookie("folded").split("."), part = (key: string, title: string, list: Row[]) => html`<details class="block part" data-fold="${key}"${!folded.includes(key) && raw(" open")}><summary class="cap"><h2>${title}</h2>${list.some((n) => unread.has(n.id)) && html`<span class="tally" title="${tr("New posts")}"><span class="sr">New posts</span></span>`}</summary>${forumRows(c, list, unread)}</details>`;
  return html`${loose.length > 0 && part("loose", tr("Forums"), loose)}
      ${sections.map(({ n, forums }) => part(String(n.id), n.title, forums))}
      ${areas.length > 0 && part("more", tr("More to discover"), areas)}
      ${!top.length && !sections.length && html`<p class="empty panel">There are no forums here yet.${c.access.areas.has("forums") && html` <a href="/admin/forums">Create the first forum</a>`}</p>`}`;
}
/** The first page of the site, or /forums if an own page is there. */
export function home(c: Ctx) {
  if (needsSetup()) return c.redirect("/setup");
  const s = settings();
  const banner = asset("banner");
  return c.html(layout(c, { title: s.name, meta: { description: tr(s.tagline), feed: { href: "/feed", title: tr("New topics") },
    data: [{ "@context": "https://schema.org", "@type": "WebSite", name: s.name, url: config.siteUrl + "/" }] }, body: html`
    <div class="intro${banner ? " hero" : ""}">${banner && html`<img src="${banner}" alt="">`}<div><h1>${tr(s.tagline) || s.name}</h1>${s.bannerText && html`<p>${s.bannerText}</p>`}</div>${c.user ? c.access.forums("topic").length > 0 && html`<a class="btn" href="/new-topic">${icon("plus")}New topic</a>` : s.registration === "1" && html`<a class="btn" href="/register">Join in</a>`}</div>${welcome(c)}${block("home.top", c, {})}
    ${widgets(c, "home", html`${latestNews(c, Number(s.newsForum))}
      ${forumOverview(c)}${block("home.bottom", c, {})}`)}` }));
}

get("/new", (c) => {
  const where = F.wantedTopics(c.access) + (c.user ? ` AND ${F.unreadWhere(c.user.id)}` : "");
  const total: number = db.value(`SELECT COUNT(*) FROM topics t WHERE ${where}`);
  const pages = Math.max(1, Math.ceil(total / config.topicsPerPage));
  const list = F.topicList(c.access, where, "t.last_post_id DESC", config.topicsPerPage, (c.page - 1) * config.topicsPerPage);
  const title = c.user ? tr("New for you") : tr("Latest");
  return c.html(layout(c, { title, body: html`<div class="head"><h1>${title}</h1>
    ${c.user && total > 0 && html`<form method="post" action="/new/read"><button class="btn quiet">Mark all as read</button></form>`}</div>
    <h2 class="sr">Topics</h2>${topicRows(list, c.user ? tr("You're all caught up.") : tr("No topics yet."), true)}${pager(c, c.page, pages)}` }));
});
post("/new/read", (c) => {
  const u = c.need();
  db.run("UPDATE users SET read_all_id = (SELECT COALESCE(MAX(id), 0) FROM posts) WHERE id = ?", u.id);
  return c.redirect("/new");
});

function forumOr404(c: Ctx, id = c.id): Row {
  if (!c.access.can("view", id)) throw notFound("This forum doesn't exist, or you're not allowed to see it.");
  return c.access.nodes.get(id)!;
}

get("/forum/:id", (c) => {
  const n = forumOr404(c);
  const mod = mayBulk(c, n.id), w = A.words(n.kind), fields = n.kind === "data" ? A.fieldsOf(n.id) : [], filter = filterOf(c, fields), by = A.byMember(n.kind) ? filter.by : 0;
  const picked = A.filterSql(fields, n.kind === "data" ? { ...filter, by: 0 } : { q: "", by, is: {}, sort: "" }), only = n.kind ? undefined : topicFilter(c), narrowed = !!picked.where || !!only?.on || (!!n.kind && !!filter.sort);
  const alone = c.access.ownOnly(n.id); // sees only own topics
  const labels = F.labels().filter((l) => db.get(`SELECT 1 FROM topics t JOIN topic_labels x ON x.topic_id = t.id WHERE t.forum_id = ? AND x.label_id = ?${alone ? ` AND ${c.access.topics}` : ""} LIMIT 1`, n.id, l.id));
  const label = labels.find((l) => l.id === Number(c.q("label")));
  const choose = mod && c.q("select") === "1";
  const where = `t.forum_id = ${n.id} AND t.merged_into IS NULL${c.access.seesRemoved(n.id) ? "" : " AND t.deleted_at IS NULL"}${alone ? ` AND ${c.access.topics}` : ""}${label ? ` AND EXISTS (SELECT 1 FROM topic_labels x WHERE x.topic_id = t.id AND x.label_id = ${Number(label.id)})` : ""}${picked.where}${only?.where ?? ""}`, values = [...picked.values, ...(only?.values ?? [])];
  const total: number = db.value(`SELECT COUNT(*) FROM topics t WHERE ${where}`, ...values);
  const pages = Math.max(1, Math.ceil(total / config.topicsPerPage));
  const votes = !!n.voting && !only?.order && c.q("sort") === "votes", here = (change: Record<string, string>) => sameList(c, only ?? { on: false, where: "", values: [], order: "", chosen: {}, problem: "" }, change);
  const sorted = (v: boolean) => here({ sort: v ? "votes" : "", order: "" });
  const list = only?.on ? filteredTopics(c, where, values, only.order || (votes ? "t.pinned DESC, t.vote_count DESC, t.last_post_id DESC" : "t.pinned DESC, t.last_post_id DESC")) : F.topicList(c.access, where, n.kind ? X.orderOf(n.kind, filter.sort) || A.orderSql(fields, filter.sort) : votes ? "t.pinned DESC, t.vote_count DESC, t.last_post_id DESC" : "t.pinned DESC, t.last_post_id DESC", config.topicsPerPage, (c.page - 1) * config.topicsPerPage, picked.values);
  const kids = [...c.access.nodes.values()].filter((k) => k.parent_id === n.id && c.access.can("view", k.id));
  // Whoever has just written something looks for it here
  if (c.user && c.page === 1 && !narrowed && !label && !choose && !c.access.seesRemoved(n.id)) list.unshift(...F.topicList(c.access, `t.forum_id = ${n.id} AND t.user_id = ${Number(c.user.id)} AND t.pending = 1`, "t.id DESC", 10));
  const open = guest().seesAll(n.id);
  return c.html(layout(c, { title: n.title, crumbs: crumbs(c, n, false),
    meta: { canonical: url("forum", n.id, n.title), description: shorten(n.description) || tr`Topics in ${n.title}`, hide: !open || !!label || votes || narrowed, ...(open ? { feed: { href: `/forum/${n.id}/feed`, title: tr`New topics in ${n.title}` } } : {}) }, body: widgets(c, "forums", html`
    <div class="head tone ${hue(n.id)}">${forumSign(n)}<div><h1>${n.title}</h1>${n.description && html`<p>${n.description}</p>`}</div>
      <div class="row">${(c.access.can("topic", n.id) || (!c.user && nobodyIn({ id: MEMBER }).can("topic", n.id))) && html`<a class="btn" href="/new-topic?forum=${n.id}">${icon("plus")}${w.fresh}</a>`}${mod && !choose && total > 0 && html`<a class="btn quiet" href="${here({ select: "1", page: c.page > 1 ? String(c.page) : "" })}">${w.choose}</a>`}${watchMenu(c, "forum", n.id, n.title)}</div></div>
    ${!!n.private_topics && html`<p class="note">${icon("lock")} ${!alone ? tr("Topics here are private: members see only their own.") : c.user ? tr("Topics here are private: only you and the team see what you write.") : tr("Topics here are private. Log in to see your own.")}</p>`}
    ${block("forum.top", c, { forum: n })}${kids.length > 0 && html`<section class="block"><h2 class="cap">Subforums</h2>${forumRows(c, kids, F.unreadForums(c.access))}</section>`}
    ${n.kind === "blogs" ? blogHead(c, n, by) : A.needsFiles(n.kind) && onlyBy(n, by)}${total > 1 && !choose && sortTabs(n.kind, filter.sort, (s) => here({ sort: s, order: "" }))}${n.kind === "data" && (total > 3 || narrowed) && !choose && filterForm(c, n, fields, filter)}
    ${only && (total > 3 || narrowed) && !choose && topicFilterForm(c, n, only, label?.id ?? 0, votes)}
    ${labels.length > 0 && html`<nav class="labels" aria-label="Filter by label">${label && html`<a href="${here({ label: "" })}">All</a>`}${labels.map((l) => html`<a href="${here({ label: String(l.id) })}"${l.id === label?.id && raw(' aria-current="true"')}>${labelTag(l.name, l.color)}</a>`)}${label && watchMenu(c, "label", label.id, label.name)}</nav>`}
    ${!!n.voting && n.kind !== "data" && n.kind !== "downloads" && html`<nav class="tabs" aria-label="Order"><a href="${sorted(false)}"${!votes && raw(' aria-current="page"')}>${n.kind ? tr("Newest") : tr("Latest activity")}</a><a href="${sorted(true)}"${votes && raw(' aria-current="page"')}>Most votes</a></nav>`}
    <h2 class="sr">${w.list}</h2>${choose ? html`<form method="post" action="/mod/topics">${topicRows(list, w.none, false, true)}${bulkBar(c, n.id, url("forum", n.id, n.title), !!n.private_topics)}</form>` : n.kind && list.length ? areaList(n, list, fields, c.page === 1 && !narrowed && !label) : topicRows(list, narrowed ? only?.problem || tr("Nothing fits. Try it with less.") : c.access.can("topic", n.id) ? w.first : w.none)}${pager(c, c.page, pages)}${block("forum.bottom", c, { forum: n })}${open && feedLink(`/forum/${n.id}/feed`, w.feed)}`) }));
});

const labelSelect = (chosen: number[] = []) => {
  const all = F.labels();
  return all.length ? html`<fieldset class="pick"><legend>Labels <small class="opt">(up to ${F.MAX_LABELS})</small></legend><input type="hidden" name="labels" value="1">${all.map((l) =>
    html`<label><input type="checkbox" name="label" value="${l.id}"${chosen.includes(l.id) && raw(" checked")}> ${labelTag(l.name, l.color)}</label>`)}</fieldset>` : html``;
};

interface Draft { forum: number; title?: string; body?: string; labels?: number[]; question?: string; options?: string; multi?: boolean; most?: number; change?: boolean; names?: boolean; later?: boolean; days?: number; answers?: string[]; at?: number; scheduled?: number; summary?: string; values?: A.Values; attached?: X.Attached }
const inputTime = (t: number) => new Date(t).toISOString().slice(0, 16);
export const topicForm = (c: Ctx, v: Draft, error = "") => {
  const options = c.access.forums("topic").map((id): [number, string] => [id, crumbs(c, c.access.nodes.get(id)).map((x) => x[1]).join(" / ")]);
  if (!options.length) throw forbidden("You currently can't start topics in any forum.");
  // Only a forum from the list: the name and the questions of others are nobody's business
  const chosen = options.some(([id]) => id === v.forum) ? c.access.nodes.get(v.forum) : undefined;
  const forum = chosen ?? c.access.nodes.get((options.find(([id]) => !c.access.nodes.get(id)!.kind) ?? options[0])[0])!, w = A.words(forum.kind);
  const questions = v.scheduled && oneScheduled(c.user!.id, v.scheduled)?.forum_id === forum.id ? [] : P.questionsOf(forum);
  c.noFiles = !c.access.fine("attach", forum.id);
  return layout(c, { title: w.fresh, crumbs: crumbs(c, chosen), body: html`<h1>${v.scheduled ? tr("Scheduled topic") : w.fresh}</h1>${problem(error)}
    <form method="post" action="/new-topic" class="panel form" data-topic-form>${v.scheduled && html`<input type="hidden" name="scheduled" value="${v.scheduled}">`}${select(tr("Forum"), "forum", options, forum.id)}
      ${!!forum.private_topics && html`<p class="note">${icon("lock")} Topics here are private: only you and the team see what you write.</p>`}${forum.hint && html`<p class="note pre">${forum.hint}</p>`}
      ${field({ label: forum.kind === "data" ? tr("Name") : tr("Title"), name: "title", value: v.title, attrs: 'required minlength="3" maxlength="120" autocomplete="off"' })}<div class="similar" role="status" hidden></div>
      ${extraFields(forum, v)}${A.needsFiles(forum.kind) && attachedFields(c, forum.kind, v.attached)}${labelSelect(v.labels)}${questionFields(questions, v.answers)}
      ${preparedField(c)}${editor(v.body, v.scheduled ? "" : "new-topic", forum.kind === "gallery" ? tr("Text (optional)") : undefined, "body", true, forum.kind !== "gallery")}
      ${c.access.fine("poll", forum.id) && html`<details class="poll-form"${(v.question || v.options) && raw(" open")}><summary>Add a poll</summary>
        ${field({ label: tr("Question"), name: "question", value: v.question, attrs: 'maxlength="150" autocomplete="off"' })}
        <div class="field"><label for="f-options">Answers, one per line</label><textarea id="f-options" name="options" rows="4">${"\n"}${v.options ?? ""}</textarea></div>
        ${select(tr("Runs for"), "days", [[0, tr("No end date")], ...[3, 7, 30].map((n): [number, string] => [n, plural(n, "day", "days")])], v.days ?? 0)}
        <label class="check"><input type="checkbox" name="multi"${v.multi && raw(" checked")}> Allow several answers</label>${field({ label: tr("At most this many answers"), name: "most", type: "number", value: v.most || "", hint: tr("Only if several are allowed. Empty means all of them."), attrs: 'min="2" max="12"' })}
        <label class="check"><input type="checkbox" name="change"${v.change && raw(" checked")}> Votes can be changed until the end</label><label class="check"><input type="checkbox" name="names"${v.names && raw(" checked")}> Everyone can see who voted for what</label><label class="check"><input type="checkbox" name="later"${v.later && raw(" checked")}> Show results only after voting, or at the end</label></details>`}
        ${c.access.forums("schedule").length > 0 && html`<details class="poll-form"${v.at && raw(" open")}><summary>Publish later</summary>${timeField(v.at, tr("Only in forums you moderate. You'll find the topic under “Drafts” until then."))}</details>`}
      <button class="btn">${w.send}</button></form>` });
};
/** The browser sends local time and its distance from UTC in minutes. */
export const readTime = (f: Form): number => Date.parse(f.str("at") + "Z") + Math.max(-900, Math.min(900, f.int("tz"))) * MIN || NaN;
export const inTime = (at: number) => at > Date.now() && at < Date.now() + 366 * 86400_000;
export const NOT_THEN = "Choose a time in the next twelve months.";
export const timeField = (at: number | undefined, hint = "", label = tr("Publish at (UTC)")) => html`${field({ label, name: "at", type: "datetime-local", value: at ? inputTime(at) : "", hint })}<input type="hidden" name="tz" value="0">`;
get("/new-topic", (c) => { c.need(); return c.html(topicForm(c, { forum: c.num("forum") })); });
post("/new-topic", async (c) => {
  const u = c.need();
  const f = await c.form();
  const v = { forum: f.int("forum"), title: f.str("title", 400), body: f.text("body"), labels: f.ints("label"), question: f.str("question", 150),
    options: f.text("options").slice(0, 3000), multi: f.has("multi"), most: Math.max(0, f.int("most")), change: f.has("change"), names: f.has("names"), later: f.has("later"), days: Math.min(Math.max(0, f.int("days")), 365),
    answers: [] as string[], scheduled: f.int("scheduled") || undefined, at: undefined as number | undefined };
  const planned = v.scheduled ? oneScheduled(u.id, v.scheduled) : undefined;
  if (v.scheduled && (!planned || planned.topic_id)) throw new HttpError(409, "This topic is no longer waiting. It was published or deleted in the meantime.");
  const forum = c.access.nodes.get(v.forum), more = readExtras(forum, f), all = { ...v, summary: more.summary, values: more.values, attached: readAttached(forum?.kind ?? "", f) };
  // Its answers are in the text already, unless it moves to a forum that asks for others
  const questions = planned?.forum_id === v.forum ? [] : P.questionsOf(forum);
  all.answers = v.answers = questions.map((q, i) => sentFor(q, f.all(`a${i}`).map((s) => lines(s))).slice(0, MAX_ANSWER(q)));
  const body = P.withAnswers(questions, v.answers, v.body);
  if (f.str("at")) v.at = readTime(f);
  const options = [...new Set(v.options.split("\n").map((o) => o.trim().slice(0, 120)).filter(Boolean))];
  const poll = v.question || options.length ? { question: v.question, options, multi: v.multi, days: v.days, most: v.most, change: v.change, names: v.names, later: v.later } : undefined;
  if (!c.access.can("topic", v.forum)) throw forbidden("You can't start topics in this forum.");
  const filled = withPrepared(c, f, v.body);
  if (filled !== undefined) return c.html(topicForm(c, { ...all, body: filled, at: v.at || undefined }));
  const error = ((forum?.kind === "data" && !f.has("extras")) || (A.needsFiles(forum?.kind) && !f.has("attached")) ? "This area asks for a few more things. Fill them in below." : P.topicProblem(c.access, { ...all, options, poll }, body, questions) || more.error)
    || (v.at !== undefined && !inTime(v.at) ? NOT_THEN : "");
  if (Number.isNaN(v.at)) v.at = undefined;
  if (error) return c.html(topicForm(c, { ...all, at: v.at }, error), 422);
  const before = v.at === undefined && F.sentAlready(u.id, body, { forumId: v.forum, title: v.title });
  if (before) return c.redirect(url("topic", before.topic_id, v.title));
  throttle(c);
  if (v.at && !c.access.can("schedule", v.forum)) throw forbidden("You can only schedule topics in forums you moderate.");
  if (v.scheduled) db.run("DELETE FROM scheduled WHERE id = ? AND user_id = ?", v.scheduled, u.id);
  else { dropDraft(u.id, "new-topic"); c.arrived("new-topic"); }
  if (v.at) {
    schedule(u.id, v.forum, v.title, body, { labelIds: v.labels, poll, summary: more.summary, values: more.values, attached: all.attached }, v.at);
    return c.redirect("/drafts", "The topic will be published at the time you chose.");
  }
  const pending = F.needsApproval(c.access, v.forum, P.allText({ ...all, options }, body));
  const id = F.createTopic(v.forum, u.id, v.title, body, { labelIds: v.labels, poll, pending, summary: more.summary, values: more.values, attached: all.attached });
  return c.redirect(url("topic", id, v.title), pending ? WAITING : undefined);
});

export const WAITING = "Thanks! Your text will appear once a moderator has approved it.";

/* ---------- Topic ---------- */

/** What the menu for moderators at a topic offers. */
const TOPIC_TOOLS: Mod[] = ["pin", "lock", "move", "remove", "approve", "stop"];
const SLOW: [number, string][] = [[0, "Slow mode off"], [5, "One post in 5 minutes"], [30, "One post in 30 minutes"], [120, "One post in 2 hours"], [1440, "One post a day"]];

export function topicOr404(c: Ctx, id: number): Row {
  const t = db.get("SELECT * FROM topics WHERE id = ?", id);
  if (t?.merged_into) throw new Redirect(`/topic/${t.merged_into}`);
  // Authors see their own text while it waits for a moderator.
  if (!t || !c.access.sees(t) || (t.deleted_at && !c.access.seesRemoved(t.forum_id) && !(t.pending && t.user_id === c.user?.id))) {
    throw notFound("This topic doesn't exist, or you're not allowed to see it.");
  }
  return t;
}
export function postOr404(c: Ctx, id = c.id): { p: Row; t: Row } {
  const p = db.get("SELECT * FROM posts WHERE id = ?", id);
  if (!p) throw notFound("This post doesn't exist.");
  const t = topicOr404(c, p.topic_id);
  if (p.deleted_at && !c.access.seesRemoved(t.forum_id) && !(p.pending && p.user_id === c.user?.id)) throw notFound("This post was deleted.");
  return { p, t };
}
const mayReply = (c: Ctx, t: Row) => P.mayReply(c.access, t);
const shown = (c: Ctx, t: Row) => c.access.seesRemoved(t.forum_id) ? "" : ` AND (p.deleted_at IS NULL${c.user ? ` OR (p.pending > 0 AND p.user_id = ${Number(c.user.id)})` : ""})`;
export const mayChange = (c: Ctx, p: Row, t: Row) => P.mayChange(c.access, p, t);
export const mayEdit = (c: Ctx, p: Row, t: Row) => P.mayEdit(c.access, p, t);
const mayDelete = (c: Ctx, p: Row, t: Row) => P.mayDelete(c.access, p, t);
const maySolve = (c: Ctx, t: Row) => P.maySolve(c.access, t);

export function postUrl(c: Ctx, p: Row, t: Row, date = byDate(c)): string {
  const votes = P.hasAnswers(c.access, t), best = votes && !date;
  const before: number = best ? db.value(`SELECT n - 1 FROM (SELECT p.id, row_number() OVER (ORDER BY ${F.bestOrder(t)}) n FROM posts p WHERE p.topic_id = ?${shown(c, t)}) x WHERE id = ?`, t.id, p.id) ?? 0
    : db.value(`SELECT COUNT(*) FROM posts p WHERE topic_id = ? AND id < ?${shown(c, t)}`, t.id, p.id);
  const page = Math.floor(before / config.postsPerPage) + 1, q = [...(votes && date ? ["order=date"] : []), ...(page > 1 ? [`page=${page}`] : [])];
  return `${url("topic", t.id, t.title)}${q.length ? "?" + q.join("&") : ""}#p${p.id}`;
}

const reactionBar = (c: Ctx, p: Row, t: Row, list: Row[]): Raw =>
  reactionButtons({ at: `/post/${p.id}`, id: `p${p.id}`, list, me: c.user?.id, can: !!c.user && p.user_id !== c.user.id && c.access.fine("react", t.forum_id) });
get("/post/:id/reactions", (c) => {
  const { p, t } = postOr404(c);
  if (p.deleted_at) throw notFound("This post was deleted.");
  const list = db.all("SELECT r.*, u.username, u.avatar_at FROM reactions r JOIN users u ON u.id = r.user_id WHERE r.post_id = ? ORDER BY r.created_at, u.id LIMIT 1000", p.id);
  return c.html(layout(c, { title: tr("Who reacted"), narrow: true, meta: { hide: true }, body: html`<h1>Who reacted</h1><p class="up-link"><a href="${postUrl(c, p, t)}">${t.title}</a></p>${whoReacted(list)}` }));
});

/** In areas, the first post is the article itself, and only comments are counted. */
const shift = (c: Ctx, t: Row) => c.access.nodes.get(t.forum_id)?.kind ? 1 : 0;
interface Beside { levels: Map<number, Level>; covers: Map<number, number>; replies: Map<number, number>; signed: Set<number>; voted: Set<number>; marked: Set<number>; ranks: Row[]; fields: Map<number, Row[]> }
function postView(c: Ctx, p: Row, t: Row, nr: number, reactions: Row[], x: Beside): Raw {
  const act = (path: string, label: string, confirm = "") =>
    html`<form method="post" action="/post/${p.id}/${path}"${confirm && html` data-confirm="${confirm}"`}><button class="act">${label}</button></form>`;
  const kind: string = c.access.nodes.get(t.forum_id)?.kind ?? "", article = !!kind && p.id === t.first_post_id;
  const solved = t.solution_id === p.id && !kind, mine = p.user_id === c.user?.id;
  const edit = mayEdit(c, p, t) && html`<a class="act" href="/post/${p.id}/edit">Edit</a>`;
  /** What is needed less often waits in a menu. */
  const more = [
    !mine && edit,
    mayMakeWiki(c, p, t) && act("wiki", p.wiki ? tr("Close wiki") : tr("Make wiki")),
    P.mayMakeOfficial(c.access, p, t) && act("official", p.official ? tr("No longer official") : tr("Mark as official")),
    mayDelete(c, p, t) && (mine ? act("delete", tr("Delete"), tr("Delete this post?")) : html`<a class="act" href="/post/${p.id}/remove">Remove</a>`),
    c.access.team("warn") && !p.is_staff && !mine && html`<a class="act" href="/member/${p.user_id}/warn?post=${p.id}">Warn</a>`,
    c.access.can("stop", t.forum_id) && !p.is_staff && !mine && html`<a class="act" href="/topic/${t.id}/stops?member=${p.user_id}">Stop replies here</a>`,
    (p.deleted_at || t.deleted_at) && c.access.can("erase", t.forum_id) && ofPost(p.id).length > 0 && act("files/delete", tr("Delete files"), tr("Delete the files in this post for good? This can't be undone.")),
    c.user && !mine && !p.deleted_at && html`<a class="act" href="/post/${p.id}/report">Report</a>`,
    !c.user && html`<a class="act" href="/report?post=${p.id}" rel="nofollow">Report</a>`,
  ].filter(Boolean);
  const helped = !!p.assistant && html`<span class="tag" title="An AI assistant wrote or changed this for the member.">with an assistant</span>`;
  const edited = p.edited_at && html`<span>edited ${c.access.can("editall", t.forum_id) || p.user_id === c.user?.id || (p.wiki && c.user) ? html`<a href="/post/${p.id}/history">${when(p.edited_at)}</a>` : when(p.edited_at)}</span>`;
  const foot = html`<footer>${voteButton(c, p, t, x.voted.has(p.id))}${!p.deleted_at && reactionBar(c, p, t, reactions)}<div class="acts">
        ${mayReply(c, t) && !p.deleted_at && html`<a class="act" href="${url("topic", t.id, t.title)}?quote=${p.id}#reply" data-quote="${p.id}">Quote</a>`}
        ${c.user && !p.deleted_at && html`<a class="act" href="/post/${p.id}/bookmark">${x.marked.has(p.id) ? tr("Bookmarked") : tr("Bookmark")}</a>`}
        ${maySolve(c, t) && p.id !== t.first_post_id && !p.deleted_at && act("solution", solved ? tr("Unmark solution") : tr("Mark as solution"))}
        ${mine && edit}
        ${article && P.maySilence(c.access, t) && html`<form method="post" action="/topic/${t.id}/comments"><button class="act" name="on" value="${t.comments_off ? 1 : 0}">${t.comments_off ? tr("Allow comments") : tr("Close comments")}</button></form>`}
        ${p.deleted_at && c.access.can(p.pending ? "approve" : "remove", t.forum_id) && act("restore", p.pending === 1 ? tr("Approve") : tr("Restore"))}
        ${more.length === 1 ? more : more.length > 0 && html`<details class="menu more"><summary class="act" aria-label="${article ? tr("More options") : tr`More about post ${nr}`}">${icon("more")}</summary><div>${more}</div></details>`}
      </div></footer>`;
  if (article) return html`<article class="article panel${p.deleted_at ? " gone" : ""}" id="p${p.id}">
    <div class="by">${avatar({ id: p.user_id, username: p.username, avatar_at: p.avatar_at })}<p>${userLink(p.user_id, p.username)}${p.is_staff ? html` ${teamTag(p.group_id, p.group_name)}` : ""}<br><span class="hint">${when(p.created_at)}${(kind === "articles" || kind === "blogs") && html` · ${readingTime(p.html)}`}${edited && html` · ${edited}`}${helped && html` ${helped}`}</span></p>${goneTag(p)}${block("post.author", c, { post: p, topic: t })}</div>
    ${kind === "data" && facts(t)}${kind === "gallery" && attachedView(c, p, t, kind)}<div class="prose">${raw(p.html)}</div>${kind !== "gallery" && attachedView(c, p, t, kind)}${!p.deleted_at && block("post.bottom", c, { post: p, topic: t })}${foot}</article>
    ${(kind === "articles" || kind === "blogs") && p.bio && seesProfile(c.access, { id: p.user_id, see_profile: p.see_profile }) && html`<section class="panel author" aria-label="${tr("About the author")}">${avatar({ id: p.user_id, username: p.username, avatar_at: p.avatar_at }, "l")}<div><h2>${p.username}</h2><p>${shorten(plain(F.render(p.bio).html), 300)}</p>${kind === "blogs" && html`<p><a href="${url("forum", t.forum_id, t.forum_title ?? "")}?by=${p.user_id}">${tr`More by ${p.username}`}</a></p>`}</div></section>`}`;
  return html`<article class="post${p.deleted_at ? " gone" : ""}${solved ? " solved" : ""}${p.official ? " official" : ""}" id="p${p.id}">
    <header>${x.covers.has(p.user_id) ? html`<img class="cover" src="/cover/${p.user_id}?v=${x.covers.get(p.user_id)}" alt="" width="1200" height="300" loading="lazy">` : html`<div class="cover none"></div>`}<span class="face">${avatar({ id: p.user_id, username: p.username, avatar_at: p.avatar_at }, "l")}${!!p.online && html`<span class="here" title="Online now"><span class="sr">Online now</span></span>`}</span>
      <div>${userLink(p.user_id, p.username)}
        ${(p.title || C.rankFor(x.ranks, p.post_count)) && html`<span class="utitle">${p.title || C.rankFor(x.ranks, p.post_count)}</span>`}
        ${p.is_staff ? html`${teamTag(p.group_id, p.group_name)}` : ""}${isNewcomer(p) && html`<span class="tag" title="Joined in the last 30 days. Be kind.">New here</span>`}
        ${levelView(x.levels.get(p.user_id))}
        <dl class="ustats"><div><dt>Posts</dt><dd>${fmt(p.post_count)}</dd></div>${x.replies.has(p.user_id) && html`<div><dt>Replies</dt><dd>${fmt(x.replies.get(p.user_id)!)}</dd></div>`}<div><dt>Joined</dt><dd>${shortDate(p.joined_at)}</dd></div>${x.fields.get(p.user_id)?.map((f) => html`<div><dt>${f.title}</dt><dd>${f.value.slice(0, 80)}</dd></div>`)}</dl>${block("post.author", c, { post: p, topic: t })}</div></header>
    <div class="content">
      <p class="meta"><a href="/post/${p.id}">${when(p.created_at)}</a>
        ${edited}${helped && html` ${helped}`}
        ${solved && html`<span class="tag good">${icon("check")}Solution</span>`}${!!p.official && html`<span class="tag team">${icon("shield")}Official answer</span>`}${p.wiki ? html`<span class="tag">Wiki</span>` : ""}${attachedTags(p)}${goneTag(p)}
        <a class="nr" href="/post/${p.id}" aria-label="Link to post ${nr}">#${nr}</a></p>
      <div class="prose">${raw(p.html)}</div>${attachedView(c, p, t, kind)}${x.signed.has(p.id) && signatureOf(p as any)}${!p.deleted_at && block("post.bottom", c, { post: p, topic: t })}
      ${foot}</div></article>`;
}

function pollView(c: Ctx, t: Row): Raw {
  const p = F.poll(t.id, c.user?.id), here = url("topic", t.id, t.title);
  if (!p) return html``;
  const may = P.mayVote(c.access, t) && !p.closed, again = may && p.mine.size > 0 && p.change, mayVote = may && (!p.mine.size || (again && !!c.q("vote"))), open = !p.later || p.closed || p.mine.size > 0;
  const results = !mayVote || (open && !!c.q("results")), who = p.names && open ? F.voters(t.id) : [];
  const info = tr`${plural(p.voters, "person has", "people have")} voted.${p.closed ? " The poll has ended." : ""}`;
  const rules = [p.multi && p.most > 0 && tr`At most ${plural(p.most, "answer", "answers")}.`, p.change && !p.closed && tr("You can change your vote until the end."), p.names && tr("Everyone can see who voted for what."), p.later && !p.closed && tr("The results appear once you have voted, or when the poll has ended.")].filter(Boolean);
  return html`<section class="panel form poll" id="poll"><h2>${p.question}</h2>${results && open ? html`<ul>${p.options.map((o) => {
      const share = p.voters ? Math.round((o.votes / p.voters) * 100) : 0, names = who.filter((x) => x.option_id === o.id);
      return html`<li><span>${o.text}${p.mine.has(o.id) && html` <span class="tag">Your choice</span>`}</span><b>${share} %</b><progress max="100" value="${share}" aria-label="${o.text}"></progress>${names.length > 0 && html`<details><summary>${plural(names.length, "vote", "votes")}</summary><p>${names.slice(0, 200).map((x, i) => html`${i > 0 && ", "}${userLink(x.id, x.username)}`)}</p></details>`}</li>`;
    })}</ul>${mayVote ? html`<p><a href="${here}${again ? "?vote=1" : ""}">Back to voting</a></p>` : again && html`<p><a href="${here}?vote=1#poll">Change my vote</a></p>`}`
    : results ? html`<ul class="plainly">${p.options.map((o) => html`<li>${o.text}</li>`)}</ul>`
    : html`<form method="post" action="/topic/${t.id}/vote">${p.options.map((o) => html`<label class="check"><input type="${p.multi ? "checkbox" : "radio"}" name="option" value="${o.id}"${p.mine.has(o.id) && raw(" checked")}> ${o.text}</label>`)}
      <div class="row"><button class="btn">Vote</button>${open && html`<a href="${here}?results=1${again ? "&vote=1" : ""}">Show results</a>`}</div></form>`}
    <p class="hint">${info}${p.closesAt && !p.closed && html` Open until ${fullDate(p.closesAt)}.`}${rules.map((x) => html` ${x}`)}</p></section>`;
}

function quoteOf(c: Ctx, id: number, topicId: number): string {
  try {
    const { p } = postOr404(c, id);
    if (p.topic_id !== topicId) return "";
    const name = db.value("SELECT username FROM users WHERE id = ?", p.user_id);
    // Keep only one level of quotes
    const own = p.body.split("\n").filter((l: string) => !l.startsWith(">")).join("\n").trim();
    return `> @${name} [wrote](/post/${p.id}):\n>\n${own.split("\n").map((l: string) => `> ${l}`).join("\n")}\n\n`;
  } catch { return ""; }
}

/** Reads posts of a topic together with everything shown beside them. `where` starts with AND. */
function showPosts(c: Ctx, t: Row, where: string, limit: number, offset: number, number: (p: Row, i: number) => number, order = "p.id") {
  const chosen = idList(db.all(`SELECT p.id FROM posts p WHERE p.topic_id = ?${shown(c, t)}${where} ORDER BY ${order} LIMIT ? OFFSET ?`, t.id, limit, offset).map((p) => p.id));
  const posts = db.all(
    `SELECT p.*, u.username, u.avatar_at, u.title, u.bio, u.signature, u.see_profile, u.cover_at, u.post_count, u.created_at joined_at, u.last_seen_at > ${Date.now() - 10 * MIN} AND ${seesOnlineSql(c.access)} online, u.group_id, g.is_staff, g.name group_name
     FROM posts p JOIN users u ON u.id = p.user_id JOIN groups g ON g.id = u.group_id
     WHERE p.id IN ${chosen} ORDER BY ${order}`);
  const ids = posts.map((p) => p.id as number), from = Math.min(...ids, Infinity), to = Math.max(...ids, 0);
  const blocked = c.user ? F.blockedBy(c.user.id) : new Set<number>();
  const reactions = new Map<number, Row[]>();
  for (const r of db.all(
    `SELECT r.post_id, r.user_id, r.type, u.username FROM reactions r JOIN users u ON u.id = r.user_id
     JOIN posts p ON p.id = r.post_id WHERE p.topic_id = ? AND p.id BETWEEN ? AND ? ORDER BY r.created_at`, t.id, from, to)) {
    reactions.set(r.post_id, [...(reactions.get(r.post_id) ?? []), r]);
  }
  // Once per member and page, below the first post that is shown
  const signed = new Set<number>(), writers = new Set<number>();
  if (signaturesOn() && c.user?.show_signatures !== 0) for (const p of posts) if (p.signature && !p.deleted_at && !writers.has(p.user_id)) { writers.add(p.user_id); signed.add(p.id); }
  // Covers and replies are among the details that members can hide. As on the profile, only topics count that the reader may see.
  const open = [...new Map(posts.map((p) => [p.user_id as number, p])).values()].filter((p) => seesProfile(c.access, { id: p.user_id, see_profile: p.see_profile }));
  const started = new Map(!open.length ? [] : db.all(`SELECT t.user_id, COUNT(*) n FROM topics t INDEXED BY topics_own WHERE t.user_id IN ${idList(open.map((p) => p.user_id))} AND t.forum_id IN ${idList(c.access.forums())} AND ${F.visibleTopics(c.access)} GROUP BY t.user_id`).map((r) => [r.user_id as number, r.n as number]));
  const levels = levelsOf(open.map((p) => ({ id: p.user_id, post_count: p.post_count })));
  if (levelsOn()) for (const p of posts) p.level = levels.get(p.user_id)?.level ?? null; // for extensions
  const besides: Beside = { levels, covers: new Map(open.filter((p) => p.cover_at).map((p) => [p.user_id, p.cover_at])), replies: new Map(open.map((p) => [p.user_id, Math.max(0, p.post_count - (started.get(p.user_id) ?? 0))])), signed, ranks: C.ranks(), fields: C.valuesFor(c.access, open.map((p) => p.user_id), true),
    voted: new Set(c.user && P.hasAnswers(c.access, t) ? db.all(`SELECT post_id FROM post_votes WHERE user_id = ? AND post_id IN ${idList(ids)}`, c.user.id).map((v) => v.post_id) : []),
    marked: new Set(c.user ? db.all("SELECT b.post_id FROM bookmarks b JOIN posts p ON p.id = b.post_id WHERE b.user_id = ? AND p.topic_id = ?", c.user.id, t.id).map((b) => b.post_id) : []) };
  X.readAhead(ids); looks.ahead([t.user_id, ...posts.map((p) => p.user_id)]);
  const views = posts.map((p, i) => {
    const one = postView(c, p, t, number(p, i), reactions.get(p.id) ?? [], besides);
    return blocked.has(p.user_id) ? html`<details class="panel blocked"><summary>Post by ${p.username}, whom you blocked. Show it anyway</summary>${one}</details>` : one;
  });
  return { posts, reactions, views, view: html`${views}` };
}
const numberOf = (c: Ctx, t: Row, id: number): number => db.value(`SELECT COUNT(*) FROM posts p WHERE p.topic_id = ? AND p.id <= ?${shown(c, t)}`, t.id, id) - shift(c, t);

/** Visitors can write first and sign up afterwards. */
const guestForm = (t: Row, kind: string, text = "", error = "") => html`<section id="reply"><h2>${kind ? tr("Write a comment") : tr("Reply")}</h2>${problem(error)}<form method="post" action="/topic/${t.id}/first" class="panel form">
  <div class="field"><label for="f-first">${kind ? tr("Your comment") : tr("Your reply")}</label><textarea id="f-first" name="body" rows="5" maxlength="${config.maxPostLength}" required aria-describedby="h-first">${"\n"}${text}</textarea>
    <small id="h-first">Write first, then sign up. We keep your text for a day and nobody else sees it until you post it.</small></div>
  <div class="row"><button class="btn" name="to" value="register">Sign up and post</button><button class="btn quiet" name="to" value="login">I have an account</button></div></form></section>`;
function topicPage(c: Ctx, t: Row, draft = "", error = "", wanted = c.page, given = 0): Raw {
  const may = (r: Mod) => c.access.can(r, t.forum_id), mod = c.access.moderates(t.forum_id), node = c.access.nodes.get(t.forum_id)!, kind: string = node.kind;
  const writer = c.req.method === "GET" && c.q("by") ? db.get("SELECT id, username FROM users WHERE id = ?", c.num("by")) : undefined;
  const only = writer ? ` AND p.user_id = ${Number(writer.id)}` : "";
  const hidden = shown(c, t) + only;
  const stop = stopFor(c.access, t), slow = P.slowFor(c.access, t), votes = P.hasAnswers(c.access, t) && !writer, best = votes && bestFirst(c, t);
  c.noFiles = !c.access.fine("attach", t.forum_id);
  const total: number = db.value(`SELECT COUNT(*) FROM posts p WHERE p.topic_id = ?${hidden}`, t.id);
  const pages = Math.max(1, Math.ceil(total / config.postsPerPage));
  const page = Math.min(wanted, pages);
  const offset = (page - 1) * config.postsPerPage;
  const { posts, reactions, views } = showPosts(c, { ...t, forum_title: node.title }, only, config.postsPerPage, offset, (p, i) => writer || best ? numberOf(c, t, p.id) : offset + i + 1 - shift(c, t), best ? F.bestOrder(t) : undefined);
  // An article stands on its own, everything after it is a comment
  const main = kind || votes ? posts.findIndex((p) => p.id === t.first_post_id) : -1, article = main < 0 ? "" : views[main], rest = views.filter((_, i) => i !== main);
  const lastShown = best ? t.last_post_id : posts.at(-1)?.id ?? 0;
  // Where this member stopped reading, on whatever device. app.js reports it exactly; without it the page counts.
  const stopped: number = c.user ? db.value("SELECT position_id FROM topic_reads WHERE user_id = ? AND topic_id = ?", c.user.id, t.id) ?? 0 : 0;
  const resume = page === 1 && !writer && !best && stopped > (posts[2]?.id ?? stopped) && stopped < t.last_post_id && !c.q("quote") ? numberOf(c, t, stopped) : 0;
  if (c.user && !writer) {
    if (best) F.markSeen(c.user, t.id, posts.map((p) => p.id)); else F.markRead(c.user.id, t.id, lastShown);
    if (page > 1 && !best) db.run("UPDATE topic_reads SET position_id = ? WHERE user_id = ? AND topic_id = ?", posts[0]?.id ?? 0, c.user.id, t.id);
  }
  const following = c.user && db.get("SELECT 1 FROM follows WHERE user_id = ? AND topic_id = ?", c.user.id, t.id);
  const here = url("topic", t.id, t.title);
  const tool = (action: string, label: string, confirm = "") =>
    html`<button name="action" value="${action}" class="plain"${confirm && html` data-confirm="${confirm}"`}>${label}</button>`;
  const targets = may("move") ? c.access.forums("move").filter((id) => id !== t.forum_id) : [];
  const solution = page === 1 && !kind && t.solution_id && db.get("SELECT p.*, u.username FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ? AND p.deleted_at IS NULL", t.solution_id);
  const official = page === 1 && !kind && !writer ? db.all("SELECT p.id, u.username FROM posts p JOIN users u ON u.id = p.user_id WHERE p.topic_id = ? AND p.official = 1 AND p.deleted_at IS NULL ORDER BY p.id LIMIT 5", t.id) : [];

  const people = db.all(`SELECT u.id, u.username, u.avatar_at FROM posts p JOIN users u ON u.id = p.user_id WHERE p.topic_id = ?${hidden} GROUP BY u.id ORDER BY COUNT(*) DESC, u.id LIMIT 12`, t.id);
  const trail = crumbs(c, c.access.nodes.get(t.forum_id));
  const open = !t.deleted_at && guest().sees(t);
  const first = open && db.get("SELECT p.*, u.username FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?", t.first_post_id);
  const meta = first && !writer ? topicMeta(t, first, posts, page, (id) => reactions.get(id)?.length ?? 0, trail, kind, forumsAt(c), pictureFor(first.id, first.html, false)) : undefined;
  const faces = html`<div class="faces">${people.map((p) => html`<a href="${url("member", p.id, p.username)}" title="${p.username}">${avatar(p as any, "s")}<span class="sr">${p.username}</span></a>`)}</div>`;
  const tags = [...F.labelsOf(t.id).map((l) => labelTag(l.name, l.color)), t.pinned ? html`<span class="tag">${icon("pin")}Pinned</span>` : "", !!node.private_topics && html`<span class="tag">${icon("lock")}Private</span>`, t.locked ? html`<span class="tag">${icon("lock")}Locked</span>` : "", t.slow_minutes > 0 && html`<span class="tag">Slow mode</span>`, goneTag(t).s && goneTag(t)];
  /** What can be done with the topic: at the right of the title, for articles and files beside the text. */
  const tools = html`<div class="row">${mayReply(c, t) && html`<a class="btn" href="#reply">${kind ? tr("Write a comment") : tr("Reply")}</a>`}${c.user && html`<form method="post" action="/topic/${t.id}/follow" data-live="[action$='/follow']"><button class="btn quiet" name="on" value="${following ? 0 : 1}">${following ? tr("Unfollow") : tr("Follow")}</button></form>`}
      <details class="menu"><summary class="btn quiet">More</summary><div>${writer ? html`<a href="${here}">All posts</a>` : html`<a href="${here}?by=${t.user_id}" rel="nofollow">Only posts by ${nameOf(t.user_id)}</a>`}<a href="/topic/${t.id}/print" rel="nofollow">Print view</a>${TOPIC_TOOLS.some(may) && html`<form method="post" action="/topic/${t.id}/moderate"><b class="menu-part">Moderate</b>
        ${may("pin") && (t.pinned ? tool("unpin", tr("Unpin")) : tool("pin", tr("Pin")))}${may("lock") && (t.locked ? tool("unlock", tr("Unlock")) : html`${tool("lock", tr("Lock"))}${!t.deleted_at && html`<a href="/topic/${t.id}/lock-later">Lock later</a>`}`)}
        ${t.deleted_at ? may(t.pending ? "approve" : "remove") && tool("restore", t.pending === 1 ? tr("Approve") : tr("Restore")) : html`${(may("move") || may("remove")) && html`<a href="/topic/${t.id}/posts">Choose posts</a>`}${may("move") && html`<a href="/topic/${t.id}/merge">Merge</a>`}${may("remove") && html`<a href="/topic/${t.id}/remove">Remove</a>`}`}${may("stop") && html`<a href="/topic/${t.id}/stops">Stop replies by a member</a>`}<a href="/topic/${t.id}/notes">Notes for the team</a>
        ${may("lock") && html`<label class="sr" for="slow">Slow mode</label><select id="slow" name="slow">${SLOW.map(([n, l]) => html`<option value="${n}"${n === t.slow_minutes && raw(" selected")}>${tr(l)}</option>`)}</select>${tool("slow", tr("Set slow mode"))}`}
        ${targets.length > 0 && html`<label class="sr" for="mv">Move to</label><select id="mv" name="forum">${targets.map((id) =>
          html`<option value="${id}">${c.access.nodes.get(id)!.title}</option>`)}</select>${!!node.private_topics && html`<label class="check"><input type="checkbox" name="reveal"> Others may read it there</label>`}${tool("move", tr("Move there"))}`}</form>`}</div></details></div>`;
  return layout(c, { title: t.title, crumbs: trail, meta, topic: writer ? undefined : { id: t.id, last: page === pages ? lastShown : 0 }, body: widgets(c, "topics", html`
    <div class="title"><div>${tags.some(Boolean) && html`<p class="over">${tags}</p>`}<h1${hang(t.title)}>${t.title}</h1>${kind ? t.summary && html`<p class="summary">${t.summary}</p>`
      : html`<p class="byline"><span>${icon("people")}${userLink(t.user_id, nameOf(t.user_id))}</span><span>${when(t.created_at)}</span><span>${icon("replies")}${fmt(t.reply_count)} ${counted(t.reply_count, "reply", "replies")}</span><span>${icon("eye")}${fmt(t.view_count)} ${counted(t.view_count, "view", "views")}</span></p>`}</div>${!kind && tools}</div>
    <div class="thread${kind ? " beside" : ""}">${kind && html`<aside class="about" aria-label="${tr("About this topic")}">${tools}
      <dl class="known"><div><dt>Comments</dt><dd>${fmt(t.reply_count)}</dd></div><div><dt>Views</dt><dd>${fmt(t.view_count)}</dd></div><div><dt>Started</dt><dd>${when(t.created_at)}</dd></div></dl>
      ${people.length > 1 && html`<h2>Taking part</h2>${faces}`}</aside>`}<div class="flow">
    ${solution && html`<div class="note solution"><p>${icon("check")}<b>Solved</b> by ${userLink(solution.user_id, solution.username)}. <a href="/post/${solution.id}">Go to solution</a></p></div>`}${official.length > 0 && html`<div class="note solution"><p>${icon("shield")}<b>Official answer</b> by ${official.map((o, i) => html`${i > 0 && ", "}<a href="/post/${o.id}">${o.username}</a>`)}</p></div>`}
    ${writer ? html`<p class="note">Only posts by ${writer.username}. <a href="${here}">Show all posts</a></p>` : support(c, t)}${mod && html`${stopNote(t)}${careNote(c, t)}`}
    ${resume > 0 && html`<p class="note resume">${kind ? tr`You stopped reading at comment ${fmt(resume)}.` : tr`You stopped reading at post ${fmt(resume)}.`} <a href="/post/${stopped}">Continue there</a></p>`}
    ${block("topic.top", c, { topic: t })}${page === 1 && !writer && pollView(c, t)}${article && html`${kind === "downloads" && downloadBox(c, t)}${article}${!writer && !!kind && around(c, t, kind)}`}${votes && t.reply_count > 0 && orderTabs(t, here, best)}
    ${kind && html`<h2 id="comments">${t.reply_count ? comments(t) : tr("Comments")}</h2>${page > 1 && html`<p><a href="${here}">Back to the text</a></p>`}${!rest.length && html`<p class="hint">No comments yet.</p>`}`}${pager(c, page, pages, undefined, here)}
    <div data-posts${best && raw(' data-order="votes"')}>${rest}</div>
    <p class="note live" role="status" hidden><a href="${here}?${c.user ? "new" : "last"}=1">Show new posts</a></p>
    ${pager(c, page, pages, tr("Pages, below the posts"), here)}
    ${!kind && people.length > 1 && html`<section class="panel box parts"><h2>Taking part</h2>${faces}</section>`}
    ${mayReply(c, t) ? html`<section id="reply"><h2>${kind ? tr("Write a comment") : tr("Reply")}</h2>${problem(error)}${t.slow_minutes > 0 && html`<p class="note">Slow mode: everyone can write once every ${P.duration(t.slow_minutes)}.${slow > 0 && tr` You can write again in ${P.duration(slow)}.`}</p>`}<form method="post" action="/topic/${t.id}/reply" class="panel form quick">${avatar(c.user as any, "l")}<div>
        ${kind === "downloads" && rateField(c, t, given)}${preparedField(c)}${editor(draft, `topic-${t.id}`, kind ? tr("Your comment") : tr("Your reply"))}${may("schedule") && html`<details class="poll-form"><summary>Publish later</summary>${timeField(undefined, tr("You'll find the reply under “Drafts” until then."))}</details>`}<button class="btn">${kind ? tr("Post comment") : tr("Post reply")}</button></div></form></section>`
      : stop ? html`<section id="reply" class="panel form stop"><h2>${icon("lock")} ${stopText(stop)}</h2><p><b>Reason:</b> <span class="pre">${stop.reason}</span></p>${stop.decision_id && html`<p><a href="/decision/${stop.decision_id}">Details, and how to object</a></p>`}</section>`
      : kind && (t.locked || t.comments_off) ? html`<p class="empty panel">Comments are closed.</p>`
      : t.locked ? html`<p class="empty panel">This topic is locked. New replies are not possible.</p>`
      : !c.user && G.mayWriteFirst(t) ? guestForm(t, kind, draft, error)
      : !c.user ? html`<p class="empty panel">${kind ? html`<a href="/login?next=${encodeURIComponent(here)}">Log in</a> to comment.` : html`<a href="/login?next=${encodeURIComponent(here)}">Log in</a> to reply.`}</p>`
      : html`<p class="empty panel">${kind ? tr("You can't comment here.") : tr("You can't reply in this forum.")}</p>`}${block("topic.bottom", c, { topic: t })}${open && feedLink(`/topic/${t.id}/feed`, kind ? tr("Feed of new comments") : tr("Feed of new replies"))}</div></div>`, !!kind, t) });
}

get("/topic/:id", (c) => {
  const t = topicOr404(c, c.id);
  if (c.q("last") && !c.user) return c.redirect(postUrl(c, { id: t.last_post_id }, t, P.hasAnswers(c.access, t)));
  if (c.q("new") && c.user) {
    const read = Math.max(c.user.read_all_id, db.value("SELECT last_post_id FROM topic_reads WHERE user_id = ? AND topic_id = ?", c.user.id, t.id) ?? 0);
    const next = db.get("SELECT id FROM posts WHERE topic_id = ? AND id > ? AND deleted_at IS NULL ORDER BY id LIMIT 1", t.id, read) ?? { id: t.last_post_id };
    return c.redirect(postUrl(c, next, t, P.hasAnswers(c.access, t)));
  }
  if (c.user?.id !== t.user_id) db.run("UPDATE topics SET view_count = view_count + 1 WHERE id = ?", t.id);
  return c.html(topicPage(c, t, c.q("quote") && c.user ? quoteOf(c, c.num("quote"), t.id) : c.q("draft") && c.user ? draftOf(c.user.id, `topic-${t.id}`)?.body ?? "" : ""));
});
/** Posts that were written while the page was open. */
get("/api/posts/:id", (c) => {
  const t = topicOr404(c, c.id), after = c.num("after");
  const { posts, view } = showPosts(c, t, ` AND p.id > ${Math.trunc(after)}`, 50, 0, (p) => numberOf(c, t, p.id));
  const last = posts.at(-1)?.id ?? after;
  if (c.user) F.markRead(c.user.id, t.id, last);
  return c.json({ html: throughUs(view.s), last });
});
const PER_PRINT = 200;
get("/topic/:id/print", (c) => {
  const t = topicOr404(c, c.id), blocked = c.user ? F.blockedBy(c.user.id) : new Set<number>();
  const total: number = db.value("SELECT COUNT(*) FROM posts WHERE topic_id = ? AND deleted_at IS NULL", t.id);
  const posts = db.all("SELECT p.*, u.username FROM posts p JOIN users u ON u.id = p.user_id WHERE p.topic_id = ? AND p.deleted_at IS NULL ORDER BY p.id LIMIT ? OFFSET ?", t.id, PER_PRINT, (c.page - 1) * PER_PRINT);
  return c.html(layout(c, { title: t.title, narrow: true, body: html`<div class="print"><p class="screen"><a href="${url("topic", t.id, t.title)}">Back to the topic</a></p><h1${hang(t.title)}>${t.title}</h1>
    <p class="hint">${config.siteUrl}/topic/${t.id}, printed ${fullDate(Date.now())}</p>${posts.filter((p) => !blocked.has(p.user_id)).map((p) => html`<article><h2>${p.username}, ${fullDate(p.created_at)}</h2>${attachedTags(p)}<div class="prose">${raw(p.html)}</div>${attachedView(c, p, t, "")}</article>`)}${pager(c, c.page, Math.ceil(total / PER_PRINT))}</div>` }));
});
get("/api/quote/:id", (c) => {
  c.need();
  const { t } = postOr404(c);
  return c.json({ text: quoteOf(c, c.id, t.id) });
});
post("/topic/:id/first", async (c) => {
  const t = topicOr404(c, c.id), f = await c.form(), body = f.text("body");
  if (c.user) return c.redirect(`${url("topic", t.id, t.title)}#reply`);
  if (!G.mayWriteFirst(t)) throw forbidden("You can't reply here.");
  const error = !body.trim() ? "Write something first." : body.length > config.maxPostLength ? "This text is too long." : G.guestTexts.blocked(c.net) ? "That was a lot in a short time. Try again in an hour." : "";
  if (error) return c.html(topicPage(c, t, body, error), 422);
  G.guestTexts.hit(c.net);
  c.setCookie("text", G.keep(t.id, body, c.cookie("text")), 86400);
  return c.redirect(f.str("to") === "login" ? `/login?next=${encodeURIComponent(`${url("topic", t.id, t.title)}?draft=1#reply`)}` : "/register");
});
post("/topic/:id/reply", async (c) => {
  const u = c.need();
  const t = topicOr404(c, c.id);
  if (!mayReply(c, t)) throw forbidden(P.whyNoReply(c.access, t));
  const f = await c.form(), body = f.text("body"), given = readStars(f), at = f.str("at") && c.access.can("schedule", t.forum_id) ? readTime(f) : 0, filled = withPrepared(c, f, body);
  if (filled !== undefined) return c.html(topicPage(c, t, filled, "", 1e6, given));
  const error = (at && !inTime(at) ? NOT_THEN : "") || P.replyProblem(c.access, t, body) || (given && !P.mayRate(c.access, t) ? "You can't rate this download, or have done it already." : "");
  if (error) return c.html(topicPage(c, t, body, error, 1e6, given), 422);
  const before = !at && F.sentAlready(u.id, body, { topicId: t.id });
  if (before) return c.redirect(postUrl(c, before, t));
  throttle(c);
  if (at) {
    scheduleReply(u.id, t, body, at);
    dropDraft(u.id, `topic-${t.id}`); c.arrived(`topic-${t.id}`);
    return c.redirect("/drafts", "The reply will be published at the time you chose.");
  }
  const pending = F.needsApproval(c.access, t.forum_id, body);
  const id = F.createReply(t, u.id, body, pending, given ? { stars: given } : undefined);
  dropDraft(u.id, `topic-${t.id}`); c.arrived(`topic-${t.id}`);
  if (pending) return c.redirect(url("topic", t.id, t.title), WAITING);
  return c.redirect(postUrl(c, { id }, t));
});
post("/topic/:id/comments", async (c) => {
  c.need();
  const t = topicOr404(c, c.id);
  if (!P.maySilence(c.access, t)) throw forbidden();
  const on = (await c.form()).str("on") === "1";
  db.run("UPDATE topics SET comments_off = ? WHERE id = ?", on ? 0 : 1, t.id);
  return c.redirect(url("topic", t.id, t.title), on ? "Others can comment again." : "Comments are closed.");
});
post("/topic/:id/vote", async (c) => {
  const u = c.need();
  const t = topicOr404(c, c.id);
  if (!P.mayVote(c.access, t)) throw forbidden(mayReply(c, t) ? undefined : P.whyNoReply(c.access, t));
  const error = F.vote(t.id, u.id, (await c.form()).ints("option"));
  return c.redirect(url("topic", t.id, t.title), error || "Your vote has been counted.");
});
post("/topic/:id/follow", async (c) => {
  const u = c.need();
  const t = topicOr404(c, c.id);
  const on = (await c.form()).str("on") === "1";
  F.follow(u.id, t.id, on);
  return c.redirect(url("topic", t.id, t.title), on ? "You're following this topic and will hear about new replies." : "You're no longer following this topic.");
});
const OWN_REPORT = "Somebody else in the team has to decide about reports of your own posts.";
post("/topic/:id/moderate", async (c) => {
  const u = c.need();
  const t = topicOr404(c, c.id);
  const f = await c.form(), action = f.str("action");
  // What waits for approval is decided by those who approve, whether it stays or goes
  const needs: Record<string, Mod> = { pin: "pin", unpin: "pin", lock: "lock", unlock: "lock", slow: "lock", move: "move", delete: "remove", restore: t.pending ? "approve" : "remove" };
  if (!c.access.can(needs[action] ?? "remove", t.forum_id) && !(action === "delete" && t.pending && c.access.can("approve", t.forum_id))) throw forbidden();
  const link = url("topic", t.id, t.title);
  const done: Record<string, [string, () => void]> = {
    pin: ["pinned", () => db.run("UPDATE topics SET pinned = 1 WHERE id = ?", t.id)],
    unpin: ["unpinned", () => db.run("UPDATE topics SET pinned = 0 WHERE id = ?", t.id)],
    lock: ["locked", () => lockNow(t.id)],
    unlock: ["unlocked", () => db.run("UPDATE topics SET locked = 0 WHERE id = ?", t.id)],
    delete: ["removed", () => {
      if (t.deleted_at && !t.pending) throw new HttpError(409, "This topic was already removed.");
      const { reason } = reasonOf(f);
      if (!reason && t.user_id !== u.id) throw new HttpError(422, "Give a reason. The author will read it.");
      M.removeTopic(t, u.id, reason);
    }],
    slow: ["slow mode changed", () => db.run("UPDATE topics SET slow_minutes = ? WHERE id = ?", SLOW.find(([n]) => n === f.int("slow"))?.[0] ?? 0, t.id)],
    restore: ["restored", () => { if (t.pending === 2 && !M.mayKeep(c.access, t.user_id)) throw forbidden(OWN_REPORT); if (t.pending === 2) return M.keepPost(db.get("SELECT * FROM posts WHERE id = ?", t.first_post_id)!, t, u.id); F.setTopicDeleted(t, false); M.restored("topic", t.id); }],
    move: ["moved", () => {
      if (!c.access.can("move", f.int("forum"))) throw forbidden("You can't move topics to that forum.");
      if (F.reveals(t, { forum_id: f.int("forum") }) && !f.has("reveal")) throw new HttpError(422, F.REVEALS);
      F.moveTopic(t, f.int("forum"));
    }],
  };
  if (!Object.hasOwn(done, action)) throw new HttpError(400, "Unknown action.");
  done[action][1]();
  if (action !== "delete") F.logAction(u.id, `Topic ${done[action][0]}`, t.title, link, t.forum_id);
  return c.redirect(action === "delete" && f.str("from") === "mod" ? modAt("reports") : link, `Topic ${done[action][0]}.`);
});

/* ---------- Post ---------- */

get("/post/:id", (c) => { const { p, t } = postOr404(c); return c.redirect(postUrl(c, p, t)); });

const editPage = (c: Ctx, p: Row, t: Row, v: { title: string; body: string; attached?: X.Attached } & Extras, error = "", labels = F.labelsOf(t.id).map((l) => l.id as number)) => { c.noFiles = !c.access.fine("attach", t.forum_id); return layout(c, { title: tr("Edit post"), crumbs: [...crumbs(c, c.access.nodes.get(t.forum_id)), [url("topic", t.id, t.title), t.title]], body: html`
  <h1>Edit post</h1>${problem(error)}<form method="post" class="panel form"><input type="hidden" name="was" value="${sha256(p.body)}">
    ${p.id === t.first_post_id && mayChange(c, p, t) && field({ label: tr("Title"), name: "title", value: v.title, attrs: 'required minlength="3" maxlength="120"' })}${p.id === t.first_post_id && mayChange(c, p, t) && html`${extraFields(c.access.nodes.get(t.forum_id)!, v)}${labelSelect(labels)}`}
    ${v.attached?.stars ? starsField(v.attached.stars) : v.attached && attachedFields(c, v.attached.version ? "downloads" : "gallery", v.attached)}
    ${preparedField(c)}${editor(v.body, `edit-${p.id}`, undefined, "body", true, !(p.id === t.first_post_id && c.access.nodes.get(t.forum_id)?.kind === "gallery"))}<div class="row"><button class="btn">Save changes</button><a class="btn quiet" href="/post/${p.id}">Cancel</a></div></form>` }); };
/** Pictures, version or stars that can be changed together with the text. Those who only improve a wiki post don't get them. */
function changeable(c: Ctx, p: Row, t: Row): X.Attached | undefined {
  if (!mayChange(c, p, t)) return undefined;
  const x = X.attachedOf(p.id);
  if (x.version) return { items: x.items, version: x.version };
  if (x.stars) return p.user_id === c.user?.id ? { stars: x.stars } : undefined;
  return x.items!.length || (p.id === t.first_post_id && c.access.nodes.get(t.forum_id)?.kind === "gallery") ? { items: x.items } : undefined;
}
get("/post/:id/edit", (c) => {
  c.need();
  const { p, t } = postOr404(c);
  if (!mayEdit(c, p, t)) throw forbidden();
  return c.html(editPage(c, p, t, { title: t.title, body: p.body, summary: t.summary, values: A.valuesOf([t.id]).get(t.id), attached: changeable(c, p, t) }));
});
post("/post/:id/edit", async (c) => {
  const u = c.need();
  const { p, t } = postOr404(c);
  if (!mayEdit(c, p, t)) throw forbidden();
  const f = await c.form();
  const v = { title: f.str("title", 400), body: f.text("body") };
  const first = p.id === t.first_post_id && mayChange(c, p, t);
  const labels = f.ints("label"), more = first ? readExtras(c.access.nodes.get(t.forum_id), f) : { error: "" }, old = changeable(c, p, t);
  const attached = old?.stars ? { stars: readStars(f) } : old && f.has("attached") ? readAttached(old.version ? "downloads" : "gallery", f) : undefined;
  // In a wiki post, or when somebody from the team helps, two may write at the same time
  if (f.has("was") && f.str("was") !== sha256(p.body) && v.body !== p.body) return c.html(editPage(c, p, t, { ...v, ...more, attached: attached ?? old }, "Somebody else changed this post while you were writing. Your text is still here. Look at the post in another tab and take over what is new there, then save again.", labels), 409);
  const filled = withPrepared(c, f, v.body);
  if (filled !== undefined) return c.html(editPage(c, p, t, { ...v, ...more, body: filled, attached: attached ?? old }, "", labels));
  const error = P.editProblem(c.access, p, t, first ? v.title : undefined, v.body, labels, { ...more, attached }) || more.error;
  if (error) return c.html(editPage(c, p, t, { ...v, ...more, attached: attached ?? old }, error, labels), 422);
  db.tx(() => {
    F.editPost(p, t, u.id, v.body, first ? v.title : undefined);
    if (first) F.setExtras(t.id, more);
    if (attached) F.editAttached(p, t, u.id, attached);
  });
  if (first && f.has("labels")) F.setLabels(t.id, labels);
  if (p.user_id !== u.id && !p.wiki) F.logAction(u.id, "Post edited", t.title, `/post/${p.id}`, t.forum_id);
  dropDraft(u.id, `edit-${p.id}`); c.arrived(`edit-${p.id}`);
  return c.redirect(postUrl(c, p, t), "Changes saved.");
});
get("/post/:id/history", (c) => {
  const u = c.need();
  const { p, t } = postOr404(c);
  if (p.user_id !== u.id && !p.wiki && !c.access.can("editall", t.forum_id)) throw forbidden();
  const list = [
    { body: p.body, created_at: p.edited_at ?? p.created_at, user_id: p.edited_by ?? p.user_id },
    ...db.all("SELECT * FROM revisions WHERE post_id = ? ORDER BY id DESC LIMIT 50", p.id)];
  return c.html(layout(c, { title: tr("History"), crumbs: [[url("topic", t.id, t.title), t.title]], body: html`<h1>History</h1><p><a href="/post/${p.id}">Back to the post</a></p>
    ${list.map((r: Row, i) => html`<section class="panel form"><h2>${i === 0 ? tr("Current version") : tr`Version ${list.length - i}`}</h2>
      <p class="hint">${db.value("SELECT username FROM users WHERE id = ?", r.user_id)}, ${when(r.created_at)}</p><pre class="source">${r.body}</pre>${i > 0 && mayEdit(c, p, t) && html`<form method="post" action="/post/${p.id}/version/${r.id}"><button class="btn quiet">Restore this version</button></form>`}</section>`)}` }));
});

const removePage = (c: Ctx, what: "post" | "topic", p: Row, t: Row, action: string, back: string) => { const author = nameOf(p.user_id), mod = c.q("from") === "mod"; return layout(c, { title: what === "post" ? tr("Remove post") : tr("Remove topic"), narrow: true, body: html`<h1>${what === "post" ? tr("Remove post") : tr("Remove topic")}</h1>
  <blockquote><b>${t.title}</b><br><span class="pre">${p.body.slice(0, 400)}</span></blockquote>${what === "topic" && t.reply_count > 0 && html`<p>${tr`With ${plural(t.reply_count, "reply", "replies")}.`}</p>`}
  <form method="post" action="${action}" class="panel form"><input type="hidden" name="action" value="delete">${mod && html`<input type="hidden" name="from" value="mod">`}${reasonFields("remove", author)}
    <p class="hint">It can be restored later.</p><div class="row"><button class="btn danger">Remove</button><a class="btn quiet" href="${mod ? modAt("reports") : back}">Cancel</a></div></form>` }); };
const nameOf = (id: number) => db.value("SELECT username FROM users WHERE id = ?", id) as string;
/** Rejecting what waits for approval is part of approving. */
const mayRemove = (c: Ctx, t: Row, pending: number) => c.access.can("remove", t.forum_id) || (!!pending && c.access.can("approve", t.forum_id));
get("/post/:id/remove", (c) => {
  c.need();
  const { p, t } = postOr404(c);
  if (!mayRemove(c, t, p.pending || t.pending)) throw forbidden();
  if (p.id === t.first_post_id) return c.redirect(`/topic/${t.id}/remove${c.q("from") === "mod" ? "?from=mod" : ""}`);
  return c.html(removePage(c, "post", p, t, `/post/${p.id}/delete`, `/post/${p.id}`));
});
get("/topic/:id/remove", (c) => {
  c.need();
  const t = topicOr404(c, c.id);
  if (!mayRemove(c, t, t.pending)) throw forbidden();
  return c.html(removePage(c, "topic", db.get("SELECT * FROM posts WHERE id = ?", t.first_post_id)!, t, `/topic/${t.id}/moderate`, url("topic", t.id, t.title)));
});

async function setDeleted(c: Ctx, deleted: boolean) {
  const u = c.need();
  const { p, t } = postOr404(c);
  if (deleted && p.deleted_at && !p.pending) throw new HttpError(409, "This post was already removed.");
  if (deleted ? !mayDelete(c, p, t) && !(p.pending && mayRemove(c, t, p.pending)) : !c.access.can(p.pending ? "approve" : "remove", t.forum_id)) throw forbidden();
  const what = deleted ? "Post deleted" : "Post restored";
  if (deleted) {
    const f = await c.form(), { reason } = reasonOf(f);
    if (!reason && p.user_id !== u.id) throw new HttpError(422, "Give a reason. The author will read it.");
    M.removePost(p, t, u.id, reason);
    if (f.str("from") === "mod") return c.redirect(modAt("reports"), "Post deleted.");
  } else if (p.pending === 2) {
    if (!M.mayKeep(c.access, p.user_id)) throw forbidden(OWN_REPORT);
    M.keepPost(p, t, u.id);
  }
  else {
    F.setPostDeleted(p, t, u.id, false);
    M.restored("post", p.id);
    F.logAction(u.id, what, t.title, `/post/${p.id}`, t.forum_id);
  }
  return c.redirect(c.access.seesRemoved(t.forum_id) ? postUrl(c, p, t) : url("topic", t.id, t.title), what + ".");
}
post("/post/:id/delete", (c) => setDeleted(c, true));
post("/post/:id/restore", (c) => setDeleted(c, false));

post("/post/:id/react", async (c) => {
  const u = c.needConfirmed();
  const { p, t } = postOr404(c);
  const type = (await c.form()).str("type");
  if (p.user_id === u.id || p.deleted_at) throw forbidden("You can't react to this post.");
  if (!db.get("SELECT 1 FROM reactions WHERE post_id = ? AND user_id = ? AND type = ?", p.id, u.id, type)) { // taking one's own back is always fine
    if (!F.isReaction(type)) throw new HttpError(400, "Unknown reaction.");
    if (!c.access.fine("react", t.forum_id)) throw forbidden("You can't react in this forum.");
  }
  F.react(p, u.id, type);
  return c.redirect(postUrl(c, p, t));
});
post("/post/:id/official", (c) => {
  const u = c.need(), { p, t } = postOr404(c);
  if (!P.mayMakeOfficial(c.access, p, t)) throw forbidden();
  db.run("UPDATE posts SET official = ? WHERE id = ?", p.official ? 0 : 1, p.id);
  F.logAction(u.id, p.official ? "Post is no longer official" : "Post marked as official", t.title, `/post/${p.id}`, t.forum_id);
  return c.redirect(postUrl(c, p, t));
});
post("/post/:id/solution", (c) => {
  const u = c.need();
  const { p, t } = postOr404(c);
  if (!maySolve(c, t) || p.id === t.first_post_id || p.deleted_at) throw forbidden();
  F.setSolution(t, p, u.id);
  return c.redirect(postUrl(c, p, t), t.solution_id === p.id ? "" : "Marked as the solution.");
});

const reportPage = (c: Ctx, p: Row, error = "") => layout(c, { title: tr("Report post"), narrow: true, body: html`<h1>Report post</h1>
  <p>Moderators see your report and your name. The author of the post is not told. You will hear what came of it.</p>${problem(error)}
  <form method="post" class="panel form"><div class="field"><label for="f-reason">What's wrong with this post?</label>
    <textarea id="f-reason" name="reason" rows="4" maxlength="1000" required></textarea></div>
    <div class="row"><button class="btn">Send report</button><a class="btn quiet" href="/post/${p.id}">Cancel</a></div></form>` });
get("/post/:id/report", (c) => { c.need(); return c.html(reportPage(c, postOr404(c).p)); });
post("/post/:id/report", async (c) => {
  const u = c.needConfirmed();
  const { p, t } = postOr404(c);
  const reason = (await c.form()).text("reason").slice(0, 1000);
  if (!reason) return c.html(reportPage(c, p, "Briefly describe what this is about."), 422);
  const open = db.get("SELECT 1 FROM reports WHERE post_id = ? AND user_id = ? AND handled_at IS NULL", p.id, u.id);
  if (!open) {
    throttle(c);
    db.run("INSERT INTO reports (post_id, user_id, reason, created_at) VALUES (?, ?, ?, ?)", p.id, u.id, reason, Date.now());
    emit("report.created", { postId: p.id });
    if (M.hideIfReported(p, t)) return c.redirect(p.id === t.first_post_id ? url("forum", t.forum_id, c.access.nodes.get(t.forum_id)!.title) : url("topic", t.id, t.title), "Thanks. The post is hidden until a moderator has decided.");
  }
  return c.redirect(postUrl(c, p, t), "Thanks, the moderators will take a look.");
});

/* ---------- Search ---------- */

export const searches = new Limiter(20, MIN);
/** Everybody waits while the database searches, so nobody may do it all the time, and no search may take long. */
export function searchFor(c: Ctx, f: F.Find, limit: number): ReturnType<typeof F.search> {
  const who = c.user ? `m${c.user.id}` : guestKey(c);
  if (who && searches.blocked(who)) throw new HttpError(429, "You're searching very fast. Wait a minute and try again.");
  if (who) searches.hit(who);
  try { return db.within(5000, () => F.search(c.access, f, limit, (c.page - 1) * limit)); } catch (e) {
    if (e instanceof DbError && e.late) throw new HttpError(503, "This search takes too long. Use rarer words or fewer filters.");
    throw e;
  }
}
const finding = (c: Ctx): F.Find => ({ q: c.q("q").slice(0, 200), forum: c.num("forum"), author: c.q("author").slice(0, 60), label: c.num("label"), from: c.q("from"), to: c.q("to"), state: c.q("state"), within: c.q("within"), sort: c.q("sort") });
get("/search", (c) => {
  const f = finding(c), asked = !!(f.q || f.author), narrowed = [f.forum, f.author, f.label, f.from, f.to, f.state, f.within, f.sort && f.sort !== "best"].filter(Boolean).length;
  const { total, more, hits } = asked ? searchFor(c, f, 20) : { total: 0, more: false, hits: [] };
  const labels = F.labels(), some = (x: number | string | undefined) => !!x;
  const nothing = f.author && !F.lookupUser(f.author.trim()) ? tr`There is no member “${f.author}”.` : some(f.label || f.from || f.to || f.state || f.within || f.forum || f.author) ? tr("Nothing found. Try fewer words or filters.") : tr`Nothing found for “${f.q}”. Try fewer or shorter words.`;
  return c.html(layout(c, { title: tr("Search"), body: html`<h1>Search</h1>
    <form action="/search" class="panel form"><div class="inline ask">${field({ label: tr("Search terms"), name: "q", type: "search", value: f.q, hint: asked ? "" : tr("Use “quotes” for exact phrases, and put a minus in front of a word to leave it out.") })}<button class="btn">Search</button></div>
      <details class="filters"><summary>${tr("Filters and order")}${narrowed > 0 && html` <span class="tag">${narrowed}</span>`}</summary><div class="grid">
        ${select(tr("Sort by"), "sort", [["best", tr("Best match")], ["new", tr("Newest")], ["old", tr("Oldest")], ["replies", tr("Most replies")]], f.sort || "best")}
        ${select(tr("Forum"), "forum", [[0, tr("All forums")], ...c.access.forums().map((id): [number, string] => [id, c.access.nodes.get(id)!.title])], f.forum)}
        ${field({ label: tr("Written by"), name: "author", value: f.author, attrs: 'maxlength="60" autocomplete="off"' })}
        ${labels.length > 0 && select(tr("Label"), "label", [[0, tr("Any")], ...labels.map((l): [number, string] => [l.id, l.name])], f.label)}
        ${select(tr("Solution"), "state", [["", tr("Any")], ["solved", tr("Solved")], ["unsolved", tr("Not solved")]], f.state)}
        ${select(tr("Look in"), "within", [["", tr("All posts")], ["topics", tr("First posts only")], ["titles", tr("Titles only")]], f.within)}
        ${field({ label: tr("From day"), name: "from", type: "date", value: f.from })}${field({ label: tr("To day"), name: "to", type: "date", value: f.to })}
      </div></details></form>
    ${asked && html`<p role="status">${more ? tr`More than ${fmt(total)} results. Add words or filters to narrow them down.` : total ? plural(total, "result", "results") : nothing}</p>`}
    ${hits.length > 0 && html`<h2 class="sr">Results</h2><ul class="hits panel">${hits.map((h) => html`<li><h3><a href="/post/${h.id}">${h.title}</a></h3><p>${mark(h.snippet)}</p>
      <p class="hint">${h.solution_id && html`<span class="tag good">Solved</span> `}${h.username} in ${c.access.nodes.get(h.forum_id)!.title}, ${when(h.created_at)}, ${plural(h.reply_count, "reply", "replies")}</p></li>`)}</ul>`}${pager(c, c.page, Math.ceil(total / 20))}` }));
});

/* ---------- Endpoints for app.js ---------- */

const previews = new Limiter(30, MIN);
post("/api/preview", async (c) => {
  const key = String(c.need().id);
  if (previews.blocked(key)) throw new HttpError(429, "Please slow down a little.");
  previews.hit(key);
  const body = (await c.form()).text("body");
  return c.json({ html: throughUs(F.render(body.slice(0, config.maxPostLength)).html) });
});
/** Names while somebody types @. The list of members is public, so this tells nothing new. */
const lookups = new Limiter(120, MIN);
get("/api/members", (c) => {
  const u = c.need(), key = String(u.id), q = nameKey(c.q("q").trim().slice(0, 24)), topic = c.num("topic");
  const groups = () => F.mentionable().filter((g) => nameKey(F.handleOf(g.name)).startsWith(q) && F.mayMention(u, g)).slice(0, 2).map((g) => ({ name: F.handleOf(g.name), picture: "👥" }));
  if (!q) return c.json([]);
  if (lookups.blocked(key)) throw new HttpError(429, "Please slow down a little.");
  lookups.hit(key);
  const here = topic && db.get(`SELECT 1 FROM topics t WHERE t.id = ? AND ${F.visibleTopics(c.access)}`, topic) ? topic : 0, away = F.blockedBy(u.id);
  // People from this topic first, then those who were here last, as far as they show it
  return c.json([...groups(), ...db.all(
    `SELECT u.id, u.username, u.avatar_at, EXISTS (SELECT 1 FROM posts p WHERE p.topic_id = ? AND p.user_id = u.id AND p.deleted_at IS NULL AND p.pending = 0) here FROM users u
     WHERE u.deleted_at IS NULL AND u.is_bot = 0 AND u.banned_at IS NULL AND u.id <> ? AND u.username_key LIKE ? ESCAPE '\\' ORDER BY here DESC, CASE WHEN ${seesOnlineSql(c.access)} THEN u.last_seen_at ELSE 0 END DESC, u.post_count DESC LIMIT 20`, here, u.id, `${q.replace(/[\\%_]/g, "\\$&")}%`)
    .filter((x) => !away.has(x.id)).slice(0, 8).map((x) => ({ name: x.username, picture: x.avatar_at ? `/avatar/${x.id}?v=${x.avatar_at}` : [...x.username][0].toUpperCase() }))].slice(0, 8));
});
get("/api/status", (c) => {
  if (!c.user && !c.q("topic")) c.need();
  let fresh = 0;
  if (c.q("topic")) {
    const t = topicOr404(c, c.num("topic"));
    fresh = db.value("SELECT COUNT(*) FROM posts WHERE topic_id = ? AND id > ? AND deleted_at IS NULL", t.id, c.num("after"));
  }
  else if (c.user && c.q("talk")) fresh = db.value("SELECT COUNT(*) FROM messages m JOIN conversation_members x ON x.conversation_id = m.conversation_id AND x.user_id = ? WHERE m.conversation_id = ? AND m.id >= x.since_id AND m.id > ?", c.user.id, c.num("talk"), c.num("after"));
  return c.json(c.user ? { notices: F.unreadNotices(c.access), messages: F.unreadConversations(c.user.id), fresh } : { fresh });
});
