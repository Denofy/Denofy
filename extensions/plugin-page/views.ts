/** The pages of the catalogue. */
import * as X from "../../src/attached.ts";
import { db, type Row } from "../../src/db.ts";
import { avatar, editor, field, html, icon, problem, raw, render, tr, userLink, when, type Ctx } from "../../src/extension.ts";
import * as files from "../../src/files.ts";
import type { Raw } from "../../src/html.ts";
import { symbol } from "../../src/icons.ts";
import * as P from "../../src/posting.ts";
import { itemsField, stars, starsField } from "../../src/routes/attached.ts";
import { bars, change } from "../../src/routes/stats.ts";
import { sketch } from "../../src/routes/themes.ts";
import { plain, shorten } from "../../src/seo.ts";
import { fmt, fmt1, plural, url } from "../../src/util.ts";
import { layout, pager } from "../../src/views/layout.ts";
import { SIGNS, type Facts, type Kind, type Package } from "./package.ts";
import * as S from "./store.ts";

export const PAGE = 24, MAX_PICTURES = 6;
export const kindName = (k: Kind) => k === "theme" ? tr("Theme") : tr("Plugin");
export const kindSign = (k: Kind) => symbol(k === "theme" ? "palette" : "plug");
const current = (on: boolean) => on && raw(' aria-current="page"');

/* ---------- Pieces ---------- */

/** The first picture, the colours of a theme, or a sign. */
function cover(a: Row, facts?: Facts, pictures = S.split(db.value("SELECT body FROM posts WHERE id = ?", a.first_post_id) ?? "").pictures): Raw {
  const p = pictures[0], f = p && files.byKey(p.key);
  if (f) return html`<img src="${X.smallHref({ ...f, small: db.value("SELECT key || '.' || ext FROM files WHERE big_id = ?", f.id) })}" alt="" loading="lazy">`;
  if (facts?.look) return sketch(facts.look);
  return html`<span class="ad-none av-c${a.id % 6}" aria-hidden="true">${kindSign(a.kind)}</span>`;
}
const rated = (a: Row) => { const r = X.ratingOf(a.topic_id); return r.count > 0 && html`<span class="ad-rated" title="${tr`${fmt1(r.average)} of 5 stars, ${plural(r.count, "rating", "ratings")}`}"><i aria-hidden="true">★</i>${fmt1(r.average)}<span class="sr">${plural(r.count, "rating", "ratings")}</span></span>`; };
const loaded = (list: S.Version[]) => list.reduce((n, v) => n + v.downloads, 0);
/** Why others don't see an entry, or see it first. */
export const tags = (a: Row) => html`${a.pending ? html`<span class="tag bad">Awaiting approval</span>` : a.deleted_at ? html`<span class="tag bad">Deleted</span>` : ""}${a.hidden > 0 && html`<span class="tag bad">Offline</span>`}${a.featured > 0 && html`<span class="tag good">${icon("star")}Recommended</span>`}`;

export function card(a: Row): Raw {
  const list = S.versions(a), now = S.current(list);
  return html`<li class="panel ad-card"><div class="ad-cover">${cover(a, now?.facts)}<span class="ad-kind">${kindSign(a.kind)}${kindName(a.kind)}</span></div>
    <div class="ad-text"><h3><a href="${S.href(a)}">${a.title}</a>${now && html` <span class="ad-ver">${now.name}</span>`}</h3>${tags(a)}<p>${a.summary}</p></div>
    <p class="ad-foot">${avatar({ id: a.user_id, username: a.username, avatar_at: a.avatar_at }, "s")}<span class="ad-by">${userLink(a.user_id, a.username)}</span>${rated(a)}<span title="${plural(loaded(list), "download", "downloads")}">${icon("load")}${fmt(loaded(list))}<span class="sr"> ${tr("Downloads")}</span></span></p></li>`;
}

/* ---------- Catalogue ---------- */

export interface Way { kind: Kind; forum: Row }
export function catalogue(c: Ctx, s: { kind: Kind | ""; q: string; sort: string }, ways: Way[], ready: boolean, intro = ""): Raw {
  const n = S.counts(c), found = S.list(c, s, PAGE, (c.page - 1) * PAGE), start = !s.q && !s.kind && !s.sort && c.page === 1, best = start ? S.featured(c) : [];
  const to = (x: Partial<typeof s>) => { const p = new URLSearchParams(Object.entries({ ...s, ...x }).filter(([, v]) => v)); return `/plugins${p.size ? `?${p}` : ""}`; };
  const sorts: [string, string][] = [["", tr("Latest update")], ["downloads", tr("Most downloads")], ["rating", tr("Best rated")], ["title", tr("By name")]];
  return layout(c, { title: tr("Plugins and themes"), meta: { description: tr("Plugins and themes made by the community, with versions, ratings and a topic for questions.") }, body: html`
    <section class="ad-hero"><div><h1>Plugins and themes</h1><p>${intro || tr("Made by the community, for your forum. Every entry has its own topic for questions and ideas.")}</p>
        <form class="ad-search" action="/plugins" role="search">${s.kind && html`<input type="hidden" name="kind" value="${s.kind}">`}<label class="sr" for="ad-q">Search plugins and themes</label>${icon("search")}<input id="ad-q" name="q" type="search" maxlength="60" placeholder="Search by name, purpose or author" value="${s.q}"><button class="btn">Search</button></form></div>
      <div class="ad-share"><h2>Made something yourself?</h2><p>Upload the file. The rest is read from it, and a topic opens in the right forum.</p><div class="row"><a class="btn" href="/plugins/new">${icon("plus")}Upload</a>${c.user && html`<a class="btn quiet" href="/plugins/mine">My uploads</a>`}</div></div></section>
    ${!ready && c.access.isAdmin && html`<p class="note">Choose the forums where topics open first: <a href="/admin/plugins">set up plugins and themes</a>.</p>`}
    ${best.length > 0 && html`<section><h2>Recommended</h2><ul class="ad-grid big">${best.map(card)}</ul></section>`}
    <div class="ad-bar"><nav class="tabs" aria-label="Kind">${([["", tr("All"), n.plugin + n.theme], ["plugin", tr("Plugins"), n.plugin], ["theme", tr("Themes"), n.theme]] as [Kind | "", string, number][]).map(([k, l, m]) => html`<a href="${to({ kind: k })}"${current(k === s.kind)}>${l} <span class="hint">${fmt(m)}</span></a>`)}</nav>
      <nav class="ad-sorts" aria-label="Order">${sorts.map(([k, l]) => html`<a href="${to({ sort: k })}"${current(k === s.sort)}>${l}</a>`)}</nav></div>
    ${s.q && html`<p class="hint">${tr`${fmt(found.total)} found for “${s.q}”.`} <a href="${to({ q: "" })}">Show all</a></p>`}
    ${found.list.length ? html`<ul class="ad-grid">${found.list.map(card)}</ul>` : html`<div class="empty panel">${kindSign(s.kind || "plugin")}<p>${s.q ? tr("Nothing found. Try another word.") : tr("Nothing here yet. Be the first to share something!")}</p>${!s.q && ways.length > 0 && html`<p><a class="btn" href="/plugins/new">Upload</a></p>`}</div>`}
    ${pager(c, c.page, Math.ceil(found.total / PAGE))}` });
}

/* ---------- One entry ---------- */

const load = (c: Ctx, a: Row, v: S.Version, big = false): Raw => !v.file ? html`<span class="hint">${tr("Withdrawn")}</span>`
  : P.mayLoad(c.access, S.topicOf(a)) ? html`<a class="btn${big ? "" : " quiet small"}" href="${files.href(v.file)}" download>${icon("load")}${big ? tr("Download") : v.name}<span class="sr">: ${a.title} ${v.name}</span></a>`
  : c.user ? html`<span class="hint">${tr("You can't download files here.")}</span>` : html`<a class="btn${big ? "" : " quiet small"}" href="/login?next=${encodeURIComponent(S.href(a))}">Log in to download</a>`;
const step = (s: Raw) => html`<li><p>${s}</p></li>`;
const install = (a: Row) => a.kind === "theme"
  ? html`<ol class="ad-steps">${step(html`Download the file.`)}${step(html`Open <b>Admin → Themes</b> in your forum and choose it under <b>Add a theme</b>.`)}${step(html`Press <b>Try out</b>. Only you see it until you use it for the forum.`)}</ol>`
  : html`<ol class="ad-steps">${step(html`Download and unpack the file.`)}${step(html`Put the folder on your server as <code>own/extensions/${a.folder}</code>.`)}${step(html`Switch it on under <b>Admin → Extensions</b>.`)}</ol>`;

export function signsList(facts?: Facts): Raw {
  if (!facts) return html``;
  return html`<ul class="ad-signs">${facts.signs.map((k) => html`<li class="${k === "hidden" || k === "programs" ? "warn" : ""}">${icon(k === "hidden" || k === "programs" ? "eye" : "check")}${tr(SIGNS[k]?.label ?? k)}</li>`)}${!facts.signs.length && html`<li>${icon("check")}${tr("Nothing special was found")}</li>`}</ul>`;
}

export function detail(c: Ctx, a: Row, error = "", draft = ""): Raw {
  const list = S.versions(a), now = S.current(list), first = db.get("SELECT * FROM posts WHERE id = ?", a.first_post_id)!, { text, pictures } = S.split(first.body), r = X.ratingOf(a.topic_id), manage = S.mayManage(c, a), topic = url("topic", a.topic_id, a.title);
  const reviews = db.all("SELECT p.id, p.html, p.created_at, r.stars, u.id user_id, u.username, u.avatar_at FROM posts p JOIN ratings r ON r.post_id = p.id JOIN users u ON u.id = p.user_id WHERE p.topic_id = ? AND p.deleted_at IS NULL AND p.user_id <> ? ORDER BY p.id DESC LIMIT 5", a.topic_id, a.user_id);
  const forum = c.access.nodes.get(a.forum_id), replies = db.all("SELECT p.id, p.html, p.created_at, u.id user_id, u.username, u.avatar_at FROM posts p JOIN users u ON u.id = p.user_id WHERE p.topic_id = ? AND p.deleted_at IS NULL AND p.id <> ? AND NOT EXISTS (SELECT 1 FROM ratings r WHERE r.post_id = p.id) AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.post_id = p.id) ORDER BY p.id DESC LIMIT 3", a.topic_id, a.first_post_id).reverse();
  const picture = pictures[0] && `/file/${pictures[0].key}.${pictures[0].ext}`;
  return layout(c, { title: a.title, meta: { description: a.summary, image: picture, hide: a.hidden > 0 || !!a.deleted_at }, body: html`
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/plugins">Plugins and themes</a><a href="/plugins?kind=${a.kind}">${a.kind === "theme" ? tr("Themes") : tr("Plugins")}</a></nav>
    ${a.pending > 0 && html`<p class="note">${tr("A moderator looks at this first. Until then only you and the team see it.")}</p>`}${a.hidden > 0 && html`<p class="note bad">${a.hidden === 2 ? tr("The team took this offline.") : tr("This is offline. Only the author and the team see this page.")}</p>`}
    <header class="ad-head"><div class="ad-face">${cover(a, now?.facts, a.kind === "theme" && now?.facts?.look ? [] : pictures)}</div><div><h1>${a.title}</h1><p class="ad-lead">${a.summary}</p>
      <p class="ad-meta"><span class="tag">${kindName(a.kind)}</span>${tags(a)}<span>${tr("by")} ${userLink(a.user_id, a.username)}</span>${now && html`<span>${tr`Version ${now.name}`}, ${when(now.created_at)}</span>`}${r.count > 0 && html`<a href="#ratings">${stars(r.average, r.count)}</a>`}</p></div></header>
    <div class="ad-cols"><div class="ad-main">
      ${pictures.length > 0 && html`<div class="prose ad-shots" tabindex="0" role="group" aria-label="Pictures">${pictures.map((p, i) => html`<a class="pic" href="/file/${p.key}.${p.ext}"><img src="/file/${p.key}.${p.ext}" alt="${p.note && p.note !== "-" ? p.note : tr`Picture ${i + 1} of ${pictures.length}`}" loading="lazy"></a>`)}</div>`}
      <section class="panel ad-box"><h2>About</h2><div class="prose">${raw(render(text).html)}</div></section>
      <section class="panel ad-box"><h2>Versions</h2><ol class="ad-versions">${list.map((v, i) => html`<li><div><h3>${v.name}${v === now && html` <span class="tag good">${tr("Current")}</span>`}</h3><p class="hint">${when(v.created_at)} · ${plural(v.downloads, "download", "downloads")}${v.file && html` · ${files.size(v.file.size)}`}</p></div>
          <div class="row">${load(c, a, v)}${manage && v.file && html`<form method="post" action="${S.href(a, "/withdraw")}" data-confirm="${tr`Withdraw version ${v.name}? Its file is deleted, and nobody can download it any more.`}"><input type="hidden" name="version" value="${v.post_id}"><button class="btn quiet small danger">Withdraw</button></form>`}</div>
          ${i === list.length - 1 ? v.post_id === a.first_post_id && html`<p class="hint">${tr("First version")}</p>` : html`<div class="prose">${raw(db.value("SELECT html FROM posts WHERE id = ?", v.post_id))}</div>`}</li>`)}</ol></section>
      <section class="panel ad-box" id="ratings"><h2>Ratings</h2>${r.count ? html`<div class="ad-rating"><p><b>${fmt1(r.average)}</b>${stars(r.average, r.count)}<span class="hint">${plural(r.count, "rating", "ratings")}</span></p>
          <ul>${[5, 4, 3, 2, 1].map((n) => html`<li><span>${n}<span aria-hidden="true"> ★</span></span><progress max="${r.count}" value="${r.spread[n - 1]}" aria-label="${plural(n, "star", "stars")}"></progress><span>${fmt(r.spread[n - 1])}</span></li>`)}</ul></div>` : html`<p class="hint">Nobody has rated this yet.</p>`}
        ${reviews.map((x) => html`<article class="ad-review">${avatar({ id: x.user_id, username: x.username, avatar_at: x.avatar_at }, "s")}<div><p>${userLink(x.user_id, x.username)} ${stars(x.stars)} <a class="hint" href="/post/${x.id}">${when(x.created_at)}</a></p><div class="prose">${raw(x.html)}</div></div></article>`)}
        ${problem(error)}${S.mayRate(c, a) ? html`<form method="post" action="${S.href(a, "/rate")}" class="ad-rate">${starsField(0)}<div class="field"><label for="ad-words">What do you think of it?</label><textarea id="ad-words" name="body" rows="3" required>${"\n"}${draft}</textarea><small>Your rating also appears in the topic.</small></div><button class="btn">Rate</button></form>` : !c.user ? html`<p><a href="/login?next=${encodeURIComponent(S.href(a))}">Log in to rate</a></p>` : ""}</section>
      <section class="panel ad-box"><h2>Questions and ideas</h2>${replies.length > 0 && html`<ul class="ad-talk">${replies.map((x) => html`<li>${avatar({ id: x.user_id, username: x.username, avatar_at: x.avatar_at }, "s")}<p><a href="/post/${x.id}">${shorten(plain(x.html), 140) || tr("Show")}</a><span class="hint">${x.username}, ${when(x.created_at)}</span></p></li>`)}</ul>`}
        <p><a class="btn quiet" href="${topic}">${icon("replies")}Open the topic</a> <span class="hint">${tr`In ${forum?.title ?? ""}`}, ${plural(a.reply_count, "reply", "replies")}</span></p></section>
    </div>
    <aside class="ad-side">
      <section class="panel ad-box ad-get">${now ? html`${load(c, a, now, true)}<p class="hint">${tr`Version ${now.name}`} · ${files.size(now.file!.size)} · ${plural(loaded(list), "download", "downloads")}</p>` : html`<p>${tr("No version is available at the moment.")}</p>`}
        ${a.kind === "theme" && now && c.access.mayAdmin(["looks"]) && html`<form method="post" action="${S.href(a, "/install")}"><button class="btn quiet">${symbol("palette")}Add to this forum</button></form>`}
        ${a.kind === "plugin" && html`<p class="ad-warn">${icon("shield")}<span>Plugins have full access to the server and the database. Only use code from people you trust.</span></p>`}</section>
      ${manage && html`<section class="panel ad-box"><h2>${S.isMine(c, a) ? tr("Your upload") : tr("Manage")}</h2><ul class="ad-tools"><li><a href="/plugins/new?for=${a.id}">${icon("plus")}New version</a></li><li><a href="${S.href(a, "/edit")}">${symbol("wrench")}Edit text and pictures</a></li><li><a href="${S.href(a, "/stats")}">${icon("news")}Statistics</a></li>
        <li><form method="post" action="${S.href(a, "/state")}"><button class="plain" name="hidden" value="${a.hidden ? 0 : 1}"${!!a.hidden && a.hidden === 2 && !S.isTeam(c, a) && raw(" disabled")}>${icon("eye")}${a.hidden ? tr("Put online again") : tr("Take offline")}</button></form></li></ul></section>`}
      <section class="panel ad-box"><h2>How to install it</h2>${install(a)}</section>
      <section class="panel ad-box"><h2>Details</h2><dl class="ad-facts"><div><dt>First published</dt><dd>${when(a.created_at)}</dd></div>${now?.facts && html`<div><dt>Made for</dt><dd>${tr`Interface ${now.facts.denofy || "?"}`}</dd></div>`}${a.kind === "plugin" && html`<div><dt>Folder</dt><dd><code>${a.folder}</code></dd></div>`}
        ${!!now?.facts?.needs.length && html`<div><dt>Needs</dt><dd>${now.facts.needs.join(", ")}</dd></div>`}${a.homepage && html`<div><dt>Website</dt><dd><a href="${a.homepage}" rel="nofollow ugc noopener">${new URL(a.homepage).host}</a></dd></div>`}</dl></section>
      ${a.kind === "plugin" && now?.facts && html`<section class="panel ad-box"><h2>What the code does</h2>${signsList(now.facts)}<p class="hint">Found by searching the code. This is no guarantee, so have a look at it yourself.</p></section>`}
    </aside></div>` });
}

/** Above the topic, so that readers there find the current version. */
export function banner(c: Ctx, a: Row): Raw {
  const now = S.current(S.versions(a));
  return html`<section class="panel ad-banner" aria-label="${kindName(a.kind)}"><div class="ad-face">${cover(a, now?.facts)}</div><div><p class="ad-title"><a href="${S.href(a)}">${a.title}</a>${now && html` <span class="ad-ver">${now.name}</span>`}</p><p class="hint">${a.summary}</p></div><div class="row">${now && load(c, a, now, true)}<a class="btn quiet" href="${S.href(a)}">Details</a></div></section>`;
}

/* ---------- Uploading ---------- */

const steps = (now: number) => html`<ol class="ad-progress">${[tr("Choose the file"), tr("Check and describe"), tr("Online, with its topic")].map((l, i) => html`<li${i + 1 === now && raw(' aria-current="step"')}${i + 1 < now && raw(' class="done"')}><span aria-hidden="true">${i + 1 < now ? icon("check") : i + 1}</span>${l}</li>`)}</ol>`;
export function uploadPage(c: Ctx, ways: Way[], target?: Row, error = ""): Raw {
  const mb = c.access.fileMb;
  return layout(c, { title: tr("Upload"), narrow: true, body: html`<nav class="crumbs" aria-label="Breadcrumb"><a href="/plugins">Plugins and themes</a>${target && html`<a href="${S.href(target)}">${target.title}</a>`}</nav>
    <h1>${target ? tr`New version of ${target.title}` : tr("Upload a plugin or theme")}</h1>${steps(1)}
    ${ways.length ? html`<form method="post" action="/plugins/new${target ? `?for=${target.id}` : ""}" enctype="multipart/form-data" class="ad-drop panel" data-ad-drop="${mb}" data-large="${tr`The file is too large. The limit is ${mb} MB.`}" data-failed="${tr("The upload failed. Check your connection.")}" data-checking="${tr("Checking the file…")}" data-sending="${tr("Uploading…")}">
        <span class="ad-drop-sign">${icon("load")}</span><h2><label for="ad-file">Drop the file here</label></h2><p class="hint">${tr`ZIP file of a plugin or theme, or the JSON file of a theme, up to ${mb} MB`}</p>
        <input id="ad-file" name="file" type="file" accept=".zip,.json,application/zip,application/json" required><p class="ad-pick" hidden><button type="button" class="btn">Choose a file</button></p>
        <div class="ad-load" hidden><progress max="100" value="0" aria-label="${tr("Upload")}"></progress><p role="status"></p></div><div class="ad-error" role="alert">${problem(error)}</div><button class="btn ad-send">Upload and check</button></form>
      <div class="ad-help"><section><h2>${kindSign("plugin")}Plugin</h2><p>A ZIP file with <code>extension.json</code> and <code>index.ts</code>, directly in it or in one folder.</p><p class="hint">${where(ways, "plugin")}</p></section>
        <section><h2>${kindSign("theme")}Theme</h2><p>The file from <b>Admin → Themes → Download</b>, or a ZIP file with <code>theme.json</code> and <code>theme.css</code>.</p><p class="hint">${where(ways, "theme")}</p></section></div>
      <p class="hint">Nothing from the file is run here. Name, version and description are read from it, and you can change them before it goes online.</p>`
    : html`<div class="empty panel">${icon("lock")}<p>You can't upload plugins or themes at the moment.</p></div>`}` });
}
const where = (ways: Way[], kind: Kind) => { const w = ways.find((x) => x.kind === kind); return w ? tr`Opens a topic in “${w.forum.title}”.` : tr("Can't be uploaded at the moment."); };

export interface Entry { title: string; summary: string; version: string; body: string; pictures: S.Picture[] }
const asItems = (list: S.Picture[]) => list.map((p) => ({ key: p.key, note: p.note }));
/** Uses the picture list of albums, with words that fit here. */
function pictureField(c: Ctx, pictures: S.Picture[]): Raw {
  const list = itemsField(c, "gallery", asItems(pictures).slice(0, MAX_PICTURES)).s.replace(/data-max="\d+"/, `data-max="${MAX_PICTURES}"`).replace(/<small>[\s\S]*?<\/small>/, "");
  return html`<div class="ad-pictures">${raw(list)}<p class="hint">${tr`Up to ${MAX_PICTURES}. The first one stands for the entry in the catalogue. Drag them to change the order.`}</p></div>`;
}
const texts = (c: Ctx, v: Entry, draft = "") => html`${field({ label: tr("Name"), name: "title", value: v.title, attrs: 'required maxlength="120"' })}
  ${field({ label: tr("In one sentence"), name: "summary", value: v.summary, attrs: 'required maxlength="200"', hint: tr("Appears in the catalogue below the name.") })}
  ${editor(v.body, draft, tr("Description"))}${pictureField(c, v.pictures)}`;

export function checkPage(c: Ctx, p: Package, f: Row, forum: Row, v: Entry, target?: Row, error = ""): Raw {
  const last = target && S.versions(target)[0];
  c.noFiles = !c.access.fine("attach", forum.id);
  return layout(c, { title: tr("Check and describe"), narrow: true, body: html`<nav class="crumbs" aria-label="Breadcrumb"><a href="/plugins">Plugins and themes</a><a href="/plugins/new${target ? `?for=${target.id}` : ""}">Upload</a></nav>
    <h1>${target ? tr`New version of ${target.title}` : tr("Check and describe")}</h1>${steps(2)}
    <section class="panel ad-result"><div class="ad-face">${p.facts.look ? sketch(p.facts.look) : html`<span class="ad-none av-c1" aria-hidden="true">${kindSign(p.kind)}</span>`}</div>
      <div><p class="ad-title">${icon("check")}${p.kind === "theme" ? tr("This is a theme") : tr("This is a plugin")}</p><p class="hint">${f.name} · ${files.size(f.size)} · ${plural(p.facts.files, "file", "files")}${p.kind === "plugin" && html` · <code>${p.slug}</code>`}</p>
        ${p.kind === "plugin" && signsList(p.facts)}${p.warnings.length > 0 && html`<ul class="ad-warnings">${p.warnings.map((w) => html`<li>${w}</li>`)}</ul>`}</div></section>
    ${target ? html`<p class="note">${last && tr`The latest version is ${last.name}.`} Everyone who follows the topic hears about the new one.</p>`
      : html`<p class="note">${tr`A topic for it opens in “${forum.title}”.`}</p>`}
    ${problem(error)}
    <form method="post" class="panel form">${field({ label: tr("Version"), name: "version", value: v.version, attrs: `required maxlength="${X.MAX_NAME}" autocomplete="off" placeholder="1.0.0"` })}
      ${target ? editor(v.body, "", tr("What's new")) : texts(c, v)}<div class="row"><button class="btn">${target ? tr("Publish version") : tr("Publish and open the topic")}</button><a class="btn quiet" href="/plugins/new${target ? `?for=${target.id}` : ""}">Choose another file</a></div></form>` });
}
export function editPage(c: Ctx, a: Row, v: Entry, error = ""): Raw {
  c.noFiles = !c.access.fine("attach", a.forum_id);
  return layout(c, { title: tr`Edit ${a.title}`, narrow: true, body: html`<nav class="crumbs" aria-label="Breadcrumb"><a href="/plugins">Plugins and themes</a><a href="${S.href(a)}">${a.title}</a></nav><h1>Edit text and pictures</h1><p>The first post of the topic changes with it.</p>${problem(error)}
    <form method="post" class="panel form">${texts(c, v)}<div class="row"><button class="btn">Save</button><a class="btn quiet" href="${S.href(a)}">Cancel</a></div></form>` });
}

/* ---------- Numbers ---------- */

export const RANGES = (): [string, string][] => [["30", tr("30 days")], ["90", tr("13 weeks")], ["365", tr("12 months")]];
export const rangeOf = (c: Ctx) => ["30", "90", "365"].includes(c.q("range")) ? c.q("range") : "30";
const ranges = (now: string) => html`<nav class="tabs" aria-label="Period">${RANGES().map(([k, l]) => html`<a href="?range=${k}"${current(k === now)}>${l}</a>`)}</nav>`;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const figure = (label: string, value: string, more: string | Raw = "") => html`<div class="panel"><dt>${label}</dt><dd>${value}</dd><dd class="hint">${more}</dd></div>`;
const charts = (n: S.Numbers) => html`<div class="charts">${bars(tr("Downloads"), n.edges, n.downloads, fmt(sum(n.downloads)), change(sum(n.downloads), n.before.downloads))}${bars(tr("Visits"), n.edges, n.views, fmt(sum(n.views)), change(sum(n.views), n.before.views))}</div>`;
/** Downloads can start in the topic, too, so there can be more of them than visits. */
const quota = (n: { views: number; downloads: number }) => n.views ? fmt(Math.round(n.downloads / n.views * 100)) : "–";
const privacy = () => html`<p class="hint">Visits and downloads count once a day per person, without the author and known programs. Only the sums of a day are stored, never who it was.</p>`;
const ratingText = (a: Row) => { const r = X.ratingOf(a.topic_id); return r.count ? html`<span class="ad-rated"><i aria-hidden="true">★</i>${fmt1(r.average)}</span> <span class="hint">(${fmt(r.count)})</span>` : html`<span class="hint">–</span>`; };
/** The way downloads went, as a small line of bars. The number stands beside it. */
function spark(list: number[]): Raw {
  const max = Math.max(1, ...list);
  return html`<svg class="ad-spark" viewBox="0 0 ${list.length * 4} 24" preserveAspectRatio="none" aria-hidden="true">${list.map((v, i) => v > 0 && html`<rect x="${i * 4}" y="${(24 - Math.max(2, v / max * 24)).toFixed(1)}" width="3" height="${Math.max(2, v / max * 24).toFixed(1)}"/>`)}</svg>`;
}
const table = (range: string, list: Row[], actions: (a: Row) => Raw, author = false) => {
  const since = S.numbers(range, []).edges[0], per = S.perEntry(list.map((a) => a.id), since);
  return html`<div class="panel scroll"><table class="rows ad-table"><thead><tr><th>Name</th>${author && html`<th>Author</th>`}<th>Version</th><th class="end">Visits</th><th class="end">Downloads</th><th><span class="sr">Course of the downloads</span></th><th class="end">In total</th><th>Rating</th></tr></thead><tbody>${list.map((a) => {
    const v = S.versions(a), n = per.get(a.id) ?? { views: 0, downloads: 0 };
    return html`<tr><td><div class="ad-name">${kindSign(a.kind)}<div><a href="${S.href(a)}">${a.title}</a> ${tags(a)}<div class="ad-acts">${actions(a)}</div></div></div></td>${author && html`<td>${userLink(a.user_id, a.username)}</td>`}<td>${S.current(v)?.name ?? "–"}</td><td class="end">${fmt(n.views)}</td><td class="end"><b>${fmt(n.downloads)}</b></td><td>${spark(S.numbers(range, [a.id]).downloads)}</td><td class="end">${fmt(loaded(v))}</td><td>${ratingText(a)}</td></tr>`; })}</tbody></table></div>`;
};
const stateForm = (c: Ctx, a: Row, back: string) => html`<form method="post" action="${S.href(a, "/state")}"><input type="hidden" name="back" value="${back}"><button class="btn quiet small" name="hidden" value="${a.hidden ? 0 : 1}"${a.hidden === 2 && !S.isTeam(c, a) && raw(" disabled")}>${a.hidden ? tr("Put online again") : tr("Take offline")}<span class="sr">: ${a.title}</span></button></form>`;

export function minePage(c: Ctx, range: string): Raw {
  const list = S.ownOf(c.user!.id), ids = list.map((a) => a.id), n = S.numbers(range, ids), all = list.reduce((x, a) => x + loaded(S.versions(a)), 0), rates = list.map((a) => X.ratingOf(a.topic_id)), votes = sum(rates.map((r) => r.count));
  return layout(c, { title: tr("My uploads"), body: html`<nav class="crumbs" aria-label="Breadcrumb"><a href="/plugins">Plugins and themes</a></nav><div class="head"><div><h1>My uploads</h1><p>Your plugins and themes, and how they are doing.</p></div><a class="btn" href="/plugins/new">${icon("plus")}Upload</a></div>
    ${list.length ? html`${ranges(range)}<dl class="figures">${figure(tr("Downloads"), fmt(sum(n.downloads)), change(sum(n.downloads), n.before.downloads))}${figure(tr("Visits"), fmt(sum(n.views)), change(sum(n.views), n.before.views))}${figure(tr("Downloads per 100 visits"), quota({ views: sum(n.views), downloads: sum(n.downloads) }))}${figure(tr("Average rating"), votes ? fmt1(sum(rates.map((r) => r.average * r.count)) / votes) : "–", plural(votes, "rating", "ratings"))}</dl>
      ${charts(n)}<h2>${tr`Your entries (${list.length})`}</h2><p class="hint">${tr`${plural(all, "download", "downloads")} since the beginning.`}</p>
      ${table(range, list, (a) => html`${S.mayManage(c, a) && html`<a class="btn quiet small" href="/plugins/new?for=${a.id}">New version</a><a class="btn quiet small" href="${S.href(a, "/edit")}">Edit</a>`}<a class="btn quiet small" href="${S.href(a, "/stats")}">Statistics</a>${S.mayManage(c, a) && stateForm(c, a, "/plugins/mine")}`)}${privacy()}`
    : html`<div class="empty panel">${kindSign("plugin")}<p>You haven't uploaded anything yet.</p><p><a class="btn" href="/plugins/new">Upload a plugin or theme</a></p></div>`}` });
}
export function statsPage(c: Ctx, a: Row, range: string): Raw {
  const n = S.numbers(range, [a.id]), list = S.versions(a), max = Math.max(1, ...list.map((v) => v.downloads)), r = X.ratingOf(a.topic_id), followers = Number(db.value("SELECT COUNT(*) FROM follows WHERE topic_id = ?", a.topic_id));
  return layout(c, { title: tr`Statistics of ${a.title}`, body: html`<nav class="crumbs" aria-label="Breadcrumb"><a href="/plugins">Plugins and themes</a><a href="${S.href(a)}">${a.title}</a></nav><div class="head"><div><h1>${tr`Statistics of ${a.title}`}</h1></div><a class="btn quiet" href="${S.href(a, "/stats.csv")}?range=${range}" download>${icon("load")}Download as a table</a></div>
    ${ranges(range)}<dl class="figures">${figure(tr("Downloads"), fmt(sum(n.downloads)), tr`${fmt(loaded(list))} in total`)}${figure(tr("Visits"), fmt(sum(n.views)), change(sum(n.views), n.before.views))}${figure(tr("Downloads per 100 visits"), quota({ views: sum(n.views), downloads: sum(n.downloads) }))}${figure(tr("Average rating"), r.count ? fmt1(r.average) : "–", plural(r.count, "rating", "ratings"))}${figure(tr("Replies in the topic"), fmt(a.reply_count), tr`${fmt(followers)} follow it`)}</dl>
    ${charts(n)}<h2>Downloads by version</h2><div class="panel scroll"><table class="rows"><thead><tr><th>Version</th><th>Published</th><th class="end">Downloads</th><th class="ad-wide"><span class="sr">Compared with each other</span></th></tr></thead><tbody>${list.map((v) => html`<tr><td><b>${v.name}</b></td><td>${when(v.created_at)}</td><td class="end">${fmt(v.downloads)}</td><td class="ad-wide"><progress max="${max}" value="${v.downloads}" aria-hidden="true"></progress></td></tr>`)}</tbody></table></div>
    <details class="numbers"><summary>All numbers as a table</summary><div class="panel scroll"><table><thead><tr><th>Day</th><th>Visits</th><th>Downloads</th></tr></thead><tbody>${S.daily(a.id, n.edges[0]).reverse().map((d) => html`<tr><td>${d.day}</td><td>${fmt(d.views)}</td><td>${fmt(d.downloads)}</td></tr>`)}</tbody></table></div></details>${privacy()}` });
}

/* ---------- Administration ---------- */

export function adminBody(c: Ctx, range: string, ways: Partial<Record<Kind, Row>>, q: string): Raw {
  const n = S.numbers(range), k = S.counts(c), found = S.everything(q, PAGE, (c.page - 1) * PAGE), waits = Number(db.value("SELECT COUNT(*) FROM shared_packages a JOIN topics t ON t.id = a.topic_id WHERE t.pending > 0")), best = S.top(n.edges[0]), max = Math.max(1, ...best.map((x) => x.downloads));
  const missing = (["plugin", "theme"] as const).filter((x) => !ways[x]);
  return html`${missing.length > 0 && html`<section class="panel form ad-setup"><h2>Where should topics open?</h2><p>Every upload opens a topic, plugins in one forum and themes in another. ${missing.length === 1 && tr`Only the one for “${missing[0] === "theme" ? tr("Themes") : tr("Plugins")}” is missing.`}</p><div class="row"><form method="post" action="/admin/plugins/forums"><button class="btn">${icon("plus")}Create the forums</button></form><a class="btn quiet" href="/admin/extensions/plugin-page">Choose forums that exist</a></div></section>`}
    ${waits > 0 && html`<p class="note"><a href="/mod">${tr`${plural(waits, "upload waits", "uploads wait")} for approval.`}</a></p>`}
    <div class="ad-bar">${ranges(range)}<p class="row"><a class="btn quiet small" href="/plugins">Open the catalogue</a><a class="btn quiet small" href="/admin/extensions/plugin-page">Settings</a></p></div>
    <dl class="figures">${figure(tr("Downloads"), fmt(sum(n.downloads)), change(sum(n.downloads), n.before.downloads))}${figure(tr("Visits"), fmt(sum(n.views)), change(sum(n.views), n.before.views))}${figure(tr("Plugins"), fmt(k.plugin), ways.plugin ? tr`Topics in ${ways.plugin.title}` : tr("No forum chosen"))}${figure(tr("Themes"), fmt(k.theme), ways.theme ? tr`Topics in ${ways.theme.title}` : tr("No forum chosen"))}</dl>
    ${charts(n)}${best.length > 0 && html`<h2>Most downloaded in this period</h2><ol class="panel ad-top">${best.map((x) => html`<li><a href="${S.href(x)}">${x.title}</a><progress max="${max}" value="${x.downloads}" aria-hidden="true"></progress><b>${fmt(x.downloads)}</b></li>`)}</ol>`}
    <h2>All entries</h2><form class="panel form inline" action="/admin/plugins">${field({ label: tr("Name, folder or author"), name: "q", type: "search", value: q })}<button class="btn">Search</button></form>
    ${found.list.length ? table(range, found.list, (a) => html`${!a.hidden && !a.deleted_at && html`<form method="post" action="/admin/plugins/${a.id}/feature"><button class="btn quiet small" name="on" value="${a.featured ? 0 : 1}">${a.featured ? tr("Don't recommend") : tr("Recommend")}<span class="sr">: ${a.title}</span></button></form>`}<a class="btn quiet small" href="${S.href(a, "/stats")}">Statistics</a>${!a.deleted_at && stateForm(c, a, "/admin/plugins")}<a class="btn quiet small" href="${url("topic", a.topic_id, a.title)}">Topic</a>`, true) : html`<p class="empty panel">No entries.</p>`}
    ${pager(c, c.page, Math.ceil(found.total / PAGE))}<p class="hint">To delete an entry for good, delete its topic. It leaves the catalogue at once and can be restored from the bin.</p>${privacy()}`;
}

export const memberList = (a: Row[]) => html`<section><h2>Plugins and themes</h2><ul class="ad-grid">${a.map(card)}</ul></section>`;
/** `kind` is missing if both have the same forum. */
export const invite = (w: { kind?: Kind }, may: boolean) => html`<div class="panel ad-banner"><span class="ad-face"><span class="ad-none av-c1" aria-hidden="true">${kindSign(w.kind ?? "plugin")}</span></span><div><p class="ad-title">${w.kind === "theme" ? tr("All themes at a glance") : w.kind ? tr("All plugins at a glance") : tr("All plugins and themes at a glance")}</p><p class="hint">With pictures, versions and ratings. An upload opens its topic here by itself.</p></div><div class="row"><a class="btn quiet" href="/plugins${w.kind && `?kind=${w.kind}`}">Browse</a>${may && html`<a class="btn" href="/plugins/new">${icon("plus")}Upload</a>`}</div></div>`;
