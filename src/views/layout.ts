import { randomBytes } from "node:crypto";
import * as Services from "../services.ts";
import { mayView } from "../calendar.ts";
import { SYMBOLS, TEAM_SIGNS, icon, isSymbol, site, symbol, teamSign } from "../icons.ts";
import { asset, barColor, fileLink, layoutOf, postsOf, styleLink } from "../style.ts";
import { DEFAULT_THEME, hasTheme, theme } from "../themes.ts";
import { counted, language, wordsOf, languages, tr } from "../i18n.ts";
import { mayInvite } from "../community.ts";
import { current, TONES } from "../announcements.ts";
import type { Access } from "../access.ts";
import { Redirect, type Ctx } from "../http.ts";
import { arranged, entries, isMenuAddress, type Item } from "../menu.ts";
import { db, perRow, type Row } from "../db.ts";
import { esc, html, raw, type Raw, spoken } from "../html.ts";
import { config, mailEnabled } from "../config.ts";
import { settings } from "../settings.ts";
import { REFUSALS } from "../mail.ts";
import { lonely, unreadConversations, unreadNotices } from "../forum.ts";
import { openCases } from "../moderation.ts";
import { head, type Meta } from "../seo.ts";
import { published } from "../pages.ts";
import { block, memberForms, navLinks, scripts, styles } from "../hooks.ts";
import { front, href as pageHref, inMenu } from "../own-pages.ts";
import { ago, fmt, fullDate, plural, url } from "../util.ts";

export { icon } from "../icons.ts";
export const when = (t: number) => html`<time datetime="${new Date(t).toISOString()}" title="${fullDate(t)}">${ago(t)}</time>`;

export function avatar(u: { id: number; username: string; avatar_at?: number | null }, size = "m"): Raw {
  if (u.avatar_at) return html`<img class="av av-${size}" data-m="${u.id}" src="/avatar/${u.id}?v=${u.avatar_at}" alt="" loading="lazy">`;
  return html`<span class="av av-${size} av-c${u.id % 6}" data-m="${u.id}" aria-hidden="true">${[...u.username].slice(0, 2).join("").toUpperCase()}</span>`;
}
/** Every forum has a colour of its own, which it keeps. */
export const hue = (id: number) => `fc${id % 8}`;
/** The symbol of a forum. */
export const forumSign = (n: Row) => html`<span class="sign-f ${hue(n.id ?? 7)}" aria-hidden="true">${symbol(n.icon || "chat")}</span>`;
/** Choice of a symbol. An emoji from earlier stays until something else is chosen. */
export const symbolPicker = (now: string) => html`<fieldset class="symbols"><legend>Symbol</legend><div>${[...(now && !isSymbol(now) ? [[now, now] as const] : []), ...Object.entries(SYMBOLS).map(([k, x]) => [k, tr(x.label)] as const)].map(([k, l]) =>
  html`<label title="${l}"><input type="radio" name="icon" value="${k}"${k === (now || "chat") && raw(" checked")}><span class="sr">${l}</span>${isSymbol(k) ? symbol(k) : html`<span aria-hidden="true">${k}</span>`}</label>`)}</div></fieldset>`;
/** What may be stored after a choice: a known symbol, or what was there before. */
export const chosenSymbol = (value: string, before = ""): string => isSymbol(value) || value === before ? value : "";
/** What links to members need to know. For many at once, call `ahead` with their ids first. */
export const looks = perRow((list, ids) => new Map(db.all(`SELECT u.id, g.color, u.is_bot FROM users u JOIN groups g ON g.id = u.group_id WHERE u.id IN ${list}`, ...ids).map((u) => [u.id as number, u])));
/** A group can give its members' names a colour. */
export const userLink = (id: number, name: string) => { const u = looks(id); return html`<a class="user${u?.color ? ` gc-${u.color}` : ""}" href="${url("member", id, name)}">${name}</a>${u?.is_bot === 1 && html` ${botTag()}`}`; };
/** Nobody shall take the bot for a person. */
export const botTag = () => html`<span class="tag bot">Bot</span>`;

/** The sign of a team group: its own picture, the one that was chosen, or a crown for administrators and a shield for everybody else. */
export function groupSign(id: number): Raw {
  const g = db.once(`sign:${id}`, () => db.get("SELECT sign, is_admin FROM groups WHERE id = ?", id)), own = asset(`group-${id}`);
  if (own) return html`<img class="own-sign" src="${own}" alt="">`;
  return !g || g.sign === "none" ? html`` : teamSign(Object.hasOwn(TEAM_SIGNS, g.sign) ? g.sign : g.is_admin ? "crown" : "shield");
}
export const teamTag = (id: number, name: string) => html`<span class="tag team">${groupSign(id)}${tr(name)}</span>`;
export const signPicker = (now: string, admin: boolean) => html`<fieldset class="symbols signs"><legend>Icon beside the name of the group</legend><div>${[["", tr("Automatic"), teamSign(admin ? "crown" : "shield")], ...Object.entries(TEAM_SIGNS).map(([k, x]) => [k, tr(x.label), teamSign(k)]), ["none", tr("No icon"), "–"]].filter(([k]) => k !== (admin ? "crown" : "shield") || k === now).map(([k, l, sign]) =>
  html`<label title="${l}"><input type="radio" name="sign" value="${k}"${k === now && raw(" checked")}><span class="sr">${l}</span>${typeof sign === "string" ? html`<span aria-hidden="true">${sign}</span>` : sign}</label>`)}</div></fieldset>`;

/** How much is new to this member. */
export const tally = (n: number): Raw => n ? html`<span class="tally" title="${plural(n, "new post", "new posts")}"><span aria-hidden="true">${n > 99 ? "99+" : n}</span><span class="sr">${plural(n, "new post", "new posts")}</span></span>` : html``;

/** `at` is needed where the same page is also the answer to a form with another address. */
export function pager(c: Ctx, page: number, pages: number, label = "Pages", at = c.path): Raw {
  const href = (n: number) => {
    const p = new URLSearchParams(c.url.searchParams);
    p.delete("quote");
    n === 1 ? p.delete("page") : p.set("page", String(n));
    return at + (p.size ? "?" + p : "");
  };
  // Something was removed since, or somebody typed a number: the last page, instead of saying that there is nothing
  if (pages > 0 && page > pages && c.req.method === "GET") throw new Redirect(href(pages));
  if (pages < 2) return html``;
  const nums = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return html`<nav class="pager" aria-label="${label}">
    ${page > 1 && html`<a href="${href(page - 1)}" rel="prev">Previous</a>`}
    ${nums.map((n, i) => html`${i > 0 && n - nums[i - 1] > 1 && html`<span>…</span>`}${n === page
      ? html`<span class="now" aria-current="page">${n}</span>` : html`<a href="${href(n)}">${n}</a>`}`)}
    ${page < pages && html`<a href="${href(page + 1)}" rel="next">Next</a>`}
  </nav>`;
}

export const feedLink = (href: string, label: string) => html`<p class="feed"><a href="${href}">${icon("feed")}${label}</a></p>`;

export type Crumb = [href: string, label: string];
interface Page { title: string; body: Raw; crumbs?: Crumb[]; narrow?: boolean; /** One small form in the middle, like the login. */ tight?: boolean; side?: Raw; /** The administration has a place of its own, without menus, footer and announcements of the forum. */ admin?: boolean; topic?: { id: number; last: number };
  /** Pages that search engines may list. Everything without it is marked as not for them. */
  meta?: Meta }

/** Where the forums are listed: on the first page, unless an own page is there. */
export const forumsAt = (c: Ctx): string => front(c.access) ? "/forums" : "/";
/** The theme for this visitor: one an administrator is trying out, their own choice, or that of the forum. */
export function themeOf(c: Ctx): string {
  if (config.safeMode) return DEFAULT_THEME;
  const s = settings(), trying = c.access.areas.has("looks") ? c.cookie("try") : "", own = s.themeChoice === "1" ? c.user?.skin : "";
  return [trying, own, s.theme].find((x) => x && hasTheme(x)) ?? DEFAULT_THEME;
}

/** The administrators' own entries for the menu. */
export const ownLinks = (text: string): Item[] => text.split("\n").flatMap((line) => {
  const [label, href = "", sign = ""] = line.split("|").map((x) => x.trim());
  if (!label || !isMenuAddress(href) || (sign && !isSymbol(sign))) return [];
  return [{ href, label: label.slice(0, 40), sign, icon: href.startsWith("/") ? "dot" : "out", on: false }];
}).slice(0, 12);
/** Every entry in its usual place. `place` is the forum one is in. */
export function usualMenu(a: Access, path: string, place = 0): Item[] {
  const first = front(a), areas = [...a.nodes.values()].filter((n) => n.menu && n.type === "forum" && a.can("view", n.id));
  return [
    ...(first ? [{ key: "home", href: "/", label: tr("Home"), sign: first.icon || "house", icon: "dot", on: path === "/" }] : []),
    { key: "forums", href: first ? "/forums" : "/", label: tr("Forums"), icon: "forums", on: path === (first ? "/forums" : "/") || (/^\/(forum|topic)\//.test(path) && !areas.some((n) => n.id === place)) },
    ...areas.map((n) => ({ key: `area:${n.id}`, href: url("forum", n.id, n.title), label: n.title as string, sign: n.icon || "news", icon: "dot", on: n.id === place })),
    ...inMenu(a).filter((x) => x.id !== first?.id).map((x) => ({ key: `page:${x.id}`, href: pageHref(x), label: x.title, sign: x.icon, icon: "dot", on: path === pageHref(x) })),
    { key: "new", href: "/new", label: a.user ? tr("New") : tr("Latest"), icon: "news", on: ["/new", "/unanswered", "/highlights"].includes(path) },
    { key: "members", href: "/members", label: tr("Members"), icon: "people", on: path.startsWith("/member") || path === "/groups" },
    ...(mayView(a) ? [{ key: "calendar", href: "/calendar", label: tr("Calendar"), sign: "calendar", icon: "dot", on: path.startsWith("/calendar") || path.startsWith("/event/") }] : []),
    ...navLinks.map((l) => ({ key: `nav:${l.href}`, href: l.href, label: tr(l.label), icon: "dot", on: path === l.href || path.startsWith(l.href + "/") })),
  ];
}
const itemSign = (x: Item) => x.sign ? symbol(x.sign) : icon(x.icon);
/** Menu and forums at the side. */
function sidebar(c: Ctx, items: Item[], crumbs: Crumb[] = []): Raw {
  const all = [...c.access.nodes.values()], here = /^\/forum\/(\d+)/.exec(c.path)?.[1] ?? /^\/forum\/(\d+)/.exec(crumbs.at(-1)?.[0] ?? "")?.[1];
  const inside = (parent: number | null) => all.filter((n) => n.parent_id === parent && n.type === "forum" && !n.menu && c.access.can("view", n.id)); // those in the menu are above already
  const list = (forums: Row[]): Raw => html`<ul>${forums.map((n) => { const kids = inside(n.id); return html`<li><a href="${url("forum", n.id, n.title)}"${String(n.id) === here && raw(' aria-current="page"')}>${forumSign(n)}<span>${n.title}</span></a>${kids.length > 0 && list(kids)}</li>`; })}</ul>`;
  const loose = inside(null);
  const entry = (x: Item): Raw => html`<li>${x.href ? html`<a href="${x.href}"${x.on && !(here && x.href === forumsAt(c)) && raw(' aria-current="page"')}>${itemSign(x)}<span>${x.text ?? x.label}</span></a>` : html`<span class="above">${itemSign(x)}<span>${x.label}</span></span>`}${x.subs && html`<ul>${x.subs.map(entry)}</ul>`}</li>`;
  return html`<nav class="side" aria-label="Menu and forums"><ul>${items.map(entry)}</ul>
    ${loose.length > 0 && list(loose)}${all.filter((n) => n.type === "category").map((n) => { const f = inside(n.id); return f.length > 0 && html`<h2>${n.title}</h2>${list(f)}`; })}${block("side", c, {})}</nav>`;
}

/** Pages about topics have a second row below the menu: ways to look at them, wherever one is. */
const TALK = /^\/(forums|forum\/.+|topic\/.+|post\/.+|new|new-topic|unanswered|highlights|following|bookmarks|drafts)$/;
function lists(c: Ctx, docked: (string | undefined)[]): Raw {
  const ways: [string, string][] = [["/new", c.user ? tr("New") : tr("Latest")], ["/unanswered", tr("Unanswered")], ["/highlights", tr("Highlights")],
    ...(c.user ? [["/following", tr("Following")], ["/bookmarks", tr("Bookmarks")], ["/drafts", tr("Drafts")]] as [string, string][] : [])];
  return html`<nav class="sub" aria-label="Lists of topics"><div class="wrap">${([[forumsAt(c), tr("Overview")], ...ways] as [string, string][]).map(([href, label]) => html`<a href="${href}"${docked.includes(href) && raw(' class="docked"')}${c.path === href && raw(' aria-current="page"')}>${label}</a>`)}</div></nav>`;
}

/** Addresses of profiles elsewhere, one per line. */
export const socialLinks = (text: string): string[] => text.split("\n").map((x) => x.trim()).filter((x) => /^https:\/\/[^\s"<>]+$/.test(x) && URL.canParse(x)).slice(0, 10);

function foot(c: Ctx, s: Record<string, string>, pages: Set<string>): Raw {
  const forums = [...c.access.nodes.values()].filter((n) => n.type === "forum" && c.access.can("view", n.id) && c.access.nodes.get(n.parent_id)?.type !== "forum").slice(0, 6);
  const list = (title: string, links: (Raw | false | "")[], only = "") => html`<div${only && html` class="${only}"`}><h2>${title}</h2><ul>${links.filter(Boolean).map((l) => html`<li>${l}</li>`)}</ul></div>`, a = (href: string, label: string) => html`<a href="${href}">${label}</a>`;
  const logo = asset("logo"), social = socialLinks(s.socialLinks), own = ownLinks(s.footerLinks);
  return html`<footer class="wrap"><div class="foot"><div class="about"><p class="brand">${logo ? html`<img src="${logo}" alt="${s.name}">` : s.name}</p>${(s.footerText || s.tagline) && html`<p>${s.footerText || tr(s.tagline)}</p>`}
      ${social.length > 0 && html`<ul class="social">${social.map((x) => { const at = site(x); return html`<li><a href="${x}" rel="me noopener" aria-label="${at.name}" title="${at.name}">${at.sign}</a></li>`; })}</ul>`}</div>
    <nav aria-label="About this forum">
      ${forums.length > 0 && list(tr("Forums"), forums.map((n) => a(url("forum", n.id, n.title), n.title)), "only-wide")}
      ${list(tr("Community"), [a("/new", c.user ? tr("New") : tr("Latest")), a("/highlights", tr("Highlights")), a("/members", tr("Members")), a("/search", tr("Search")), !c.user && s.registration === "1" && a("/register", tr("Sign up")), ...own.map((l) => a(l.href, l.label))])}
      ${list(tr("Help and legal"), [pages.has("terms") && a("/terms", tr("Terms of use")), pages.has("rules") && a("/rules", tr("Rules")), a("/contact", tr("Contact")), a("/report", tr("Report illegal content")), pages.has("privacy") && a("/privacy", tr("Privacy")), pages.has("imprint") && a("/imprint", tr("Imprint")), a("/developers", tr("For developers")), Services.askedFor(c).length > 0 && a("/cookies", tr("Cookie settings"))])}</nav></div>
    ${block("footer", c, {})}
    <div class="base"><span>© ${new Date().getFullYear()} ${s.name}</span><span>Powered by <a href="https://denofy.com" rel="noopener">Denofy</a>, free software under the MIT License</span>
    ${theme(themeOf(c)).scheme === "both" && html`<form method="post" action="/look" class="looks"><input type="hidden" name="back" value="${c.req.method === "GET" ? c.path + c.url.search : "/"}">${Object.entries(LOOKS).map(([k, label]) => html`<button name="look" value="${k}" aria-pressed="${String(lookNow(c) === k)}" title="${tr(label)}" aria-label="${tr("Appearance")}: ${tr(label)}">${icon(k === "auto" ? "device" : k === "light" ? "sun" : "moon")}</button>`)}</form>`}
    ${!c.user && languages.size > 1 && html`<form method="post" action="/language" class="speak"><input type="hidden" name="back" value="${c.path}"><label for="language">Language</label> <select id="language" name="language">${[...languages.values()].map((x) => html`<option value="${x.code}" lang="${x.code}"${x.code === language() && raw(" selected")}>${x.name}</option>`)}</select> <button class="btn quiet small">Change</button></form>`}</div></footer>`;
}

/** Light, dark or as the device has it. Visitors without an account keep their choice in a cookie. */
const LOOKS = { auto: "Same as device", light: "Light", dark: "Dark" };
export const isLook = (s: string) => Object.hasOwn(LOOKS, s);
const lookNow = (c: Ctx): string => c.user?.theme ?? (isLook(c.cookie("look")) ? c.cookie("look") : "auto");

export function layout(c: Ctx, p: Page): Raw {
  const s = settings();
  const u = c.user;
  // Statistics and ads by others, if this visitor may have them here
  const others = p.admin ? [] : Services.loaded(c, !!p.meta && !p.meta.hide), nonce = others.includes("adsense") ? randomBytes(16).toString("base64") : "", once = nonce && html` nonce="${nonce}"`, joined = others.length > 0 && c.cookie("joined") === "1";
  if (others.length) { const before = c.policy ?? String; c.policy = (csp) => Services.policy(before(csp), others, nonce); }
  if (joined) c.setCookie("joined", "", 0);
  const ad = (place: string) => nonce && s.adsenseSlot && [place, "both"].includes(s.adsensePlace) && html`<aside class="ad-space" aria-label="Advertisement"><small>Advertisement</small><ins class="adsbygoogle" data-ad-client="${s.adsenseId}" data-ad-slot="${s.adsenseSlot}" data-ad-format="auto" data-full-width-responsive="true"></ins></aside>`;
  const asked = p.admin ? [] : Services.askedFor(c);
  const skin = themeOf(c), t = theme(skin), at = p.admin ? "side" : layoutOf(t), trying = c.access.areas.has("looks") && !!c.cookie("try") && c.cookie("try") === skin;
  const n = u ? unreadNotices(c.access) : 0;
  const m = u ? unreadConversations(u.id) : 0;
  const cases = u && c.access.moderatesAny ? openCases(c.access) + lonely(c.access).length : 0;
  const pages = published(), look = styleLink(skin, !c.path.startsWith("/admin/style"), trying), logo = asset("logo"), icon512 = asset("icon");
  const first = front(c.access), place = Number(/^\/forum\/(\d+)/.exec(c.path)?.[1] ?? /^\/forum\/(\d+)/.exec(p.crumbs?.at(-1)?.[0] ?? "")?.[1]);
  const chosen = entries(), usual = usualMenu(c.access, c.path, place), mainly = chosen.length ? arranged(usual, chosen, c.access, c.path) : [...usual, ...ownLinks(s.menuLinks).map((x) => ({ ...x, on: c.path === x.href }))];
  const items: Item[] = [
    ...mainly,
    ...(u && c.access.moderatesAny ? [{ href: "/mod", label: cases ? tr`Moderation (${cases})` : tr("Moderation"), tool: cases, icon: "shield", on: c.path.startsWith("/mod") }] : []),
    ...(c.access.areas.size ? [{ href: "/admin", label: tr("Admin"), tool: 0, icon: "gear", on: c.path.startsWith("/admin") }] : []),
  ];
  // What doesn't fit at the top goes to "More", on tablets sooner than on wide screens: about 8 pixels for a letter, 28 around a word.
  // Name, search and signs leave 590 for the menu beside a name of six letters
  const fit = (room: number) => { const i = mainly.findIndex((x) => (room -= x.label.length * 8 + (x.subs ? 44 : 28)) < 0); return i < 0 ? mainly.length : i; };
  const wide = fit(Math.max(280, 656 - s.name.length * 11)), slim = Math.min(wide, fit(360));
  const talk = !p.admin && (TALK.test(c.path) || c.path === forumsAt(c));
  const direct = mainly.filter((x) => x.href), third = chosen.length ? direct[2] : mainly.find((x) => x.key === "members");
  const quick = chosen.length ? direct.slice(0, 2) : [mainly[0], mainly.find((x) => x.key === (first ? "forums" : "new"))!];
  const link = (x: Item, withIcon = false, only = "") => html`<a href="${x.href}"${only && html` class="${only}"`}${x.on && raw(' aria-current="page"')}>${withIcon ? html`${itemSign(x)}<span class="label">${x.label}</span>` : x.label}</a>`;
  // One level: at the top it opens, in lists it stands below
  const within = (x: Item) => x.on || !!x.subs?.some((s) => s.on);
  const listed = (x: Item, withIcon = false, only = ""): Raw => x.subs ? html`<div class="${`below ${only}`.trim()}" role="group" aria-label="${x.label}">${x.href ? link(x, withIcon) : html`<span class="above">${withIcon && itemSign(x)}${x.label}</span>`}${x.subs.map((s) => link(s, withIcon, "deep"))}</div>` : link(x, withIcon, only);
  const atTop = (x: Item, only = ""): Raw => x.subs ? html`<details class="${`menu more ${only}`.trim()}"><summary${within(x) && raw(' class="on"')}>${x.label}</summary><div>${x.href && link(x)}${x.subs.map((s) => link(s))}</div></details>` : link(x, false, only);
  // The member's own menu, behind their picture
  const mine = u ? url("member", u.id, u.username) : "";
  const own = (href: string, sign: string, label: string) => html`<a href="${href}"${c.path === href && raw(' aria-current="page"')}>${icon(sign)}${label}</a>`;
  return html`<html ${spoken()} data-accent="${s.accent}" data-theme="${lookNow(c)}" data-size="${u?.font_size ?? "m"}">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${p.title === s.name ? p.title : `${p.title} – ${s.name}`}</title>
  ${head(p.title, c.path, c.page, p.meta)}
  ${icon512 ? html`<link rel="icon" href="${icon512}" type="image/png">` : html`<link rel="icon" href="/static/icon.svg" type="image/svg+xml">`}<link rel="apple-touch-icon" href="${icon512 || "/static/icon-192.png"}">
  <link rel="search" type="application/opensearchdescription+xml" href="/opensearch.xml" title="${s.name}"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="${barColor(skin, trying)}">
  <link rel="stylesheet" href="${fileLink("style.css")}">${look && html`<link rel="stylesheet" href="${look}" data-look-css>`}${styles.map((x) => html`<link rel="stylesheet" href="${x}">`)}
  ${wordsOf(language()) && html`<script src="/words/${language()}.js"${once} defer></script>`}<script src="${fileLink("app.js")}"${once} defer></script>${scripts.map((x) => html`<script src="${x}"${once} defer></script>`)}
  ${others.length > 0 && html`<script src="${fileLink("services.js")}"${once} defer data-services="${Services.forScript(others, joined)}"></script>`}${nonce && html`<meta name="referrer" content="strict-origin-when-cross-origin">`}${!p.admin && Services.active().includes("adsense") && html`<meta name="google-adsense-account" content="${s.adsenseId}">`}
</head>
<body data-layout="${at}" data-posts="${postsOf(t)}"${p.admin && raw(' data-area="admin"')}${u && html` data-user="${u.id}"`}${u && c.access.fileMb > 0 && !c.access.mustConfirm && !c.noFiles && c.access.fineSomewhere("attach") && html` data-upload="${c.access.fileMb}"`}${u && settings().describePictures === "1" && raw(" data-describe")}${p.topic && html` data-topic="${p.topic.id}" data-last="${p.topic.last}"`}>
  <a class="skip" href="#content">Skip to content</a>
  <header class="top"><div class="wrap">
    <a class="brand" href="/">${logo ? html`<img src="${logo}" alt="${s.name}">` : html`<img class="logo" src="/static/icon.svg" alt=""><span class="name">${s.name}</span>`}${p.admin && html`<span class="where">Administration</span>`}</a>
    ${p.admin ? html`<form class="find" action="/admin/search" role="search"><label class="sr" for="q">Find a setting</label>${icon("search")}
      <input id="q" name="q" type="search" placeholder="Find a setting" maxlength="80" value="${c.path === "/admin/search" ? c.q("q") : ""}"></form>`
    : html`<form class="find" action="/search" role="search"><label class="sr" for="q">Search</label>${icon("search")}
      <input id="q" name="q" type="search" placeholder="Search" autocomplete="off" value="${c.path === "/search" ? c.q("q") : ""}"></form>`}
    <nav class="main" aria-label="Main menu">
      <div class="strip">${mainly.slice(0, wide).map((x, i) => atTop(x, i < slim ? "" : "wide"))}</div>${slim < mainly.length && html`<details class="menu rest${wide === mainly.length ? " slim" : ""}"><summary${mainly.slice(slim).some(within) && html` class="on${mainly.slice(wide).some(within) ? "" : " early"}"`}>More</summary><div>${mainly.slice(slim).map((x, i) => listed(x, false, i + slim < wide ? "slim" : ""))}</div></details>`}
    </nav>
    <div class="me">${items.filter((x) => x.tool !== undefined).map((x) => html`<a class="ico tool" href="${x.href}" title="${x.label}" aria-label="${x.label}"${x.on && raw(' aria-current="page"')}>${icon(x.icon)}${!!x.tool && html`<b>${x.tool}</b>`}</a>`)}${u ? html`
      <a class="ico" href="/messages" aria-label="Messages, ${m} unread">${icon("mail")}<b data-count="messages"${!m && raw(" hidden")}>${m}</b></a>
      <a class="ico" href="/notifications" aria-label="Notifications, ${n} unread">${icon("bell")}<b data-count="notices"${!n && raw(" hidden")}>${n}</b></a>
      <details class="menu account"><summary aria-label="Account of ${u.username}">${avatar(u as any, "s")}</summary><div>
        <a class="self" href="${mine}"${c.path === mine && raw(' aria-current="page"')}>${avatar(u as any, "s")}<span><strong>${u.username}</strong><small>${tr("My profile")}</small></span></a>
        <div>${own("/bookmarks", "bookmark", tr("Bookmarks"))}${own("/following", "eye", tr("Following"))}${own("/drafts", "draft", tr("Drafts"))}${own("/files", "folder", tr("My files"))}</div>
        <div>${own("/account", "gear", tr("Settings"))}${own("/account/security", "lock", tr("Security"))}${mayInvite(c.access) && own("/invites", "invite", tr("Invite someone"))}</div>
        <div class="extra">${block("menu", c, {})}</div>
        <div><form method="post" action="/logout"><button class="plain">${icon("logout")}${tr("Log out")}</button></form></div></div></details>`
    : html`<a href="/login">Log in</a>${s.registration === "1" && html`<a class="btn light" href="/register">Sign up</a>`}`}</div>
  </div></header>
  ${talk && lists(c, quick.map((x) => x.href))}
  <div class="frame">${at === "side" && (p.side ?? sidebar(c, mainly, p.crumbs))}<main id="content" class="wrap${p.narrow ? " narrow" : ""}${p.tight ? " tight" : ""}">
    ${trying && html`<form method="post" action="/admin/themes/${skin}" class="note confirm"><span>You're trying out the theme <b>${tr(t.name)}</b>. Nobody else sees it.</span><button class="btn small" name="do" value="use">Use it for the forum</button><button class="btn quiet small" name="do" value="stop">Stop trying</button></form>`}
    ${config.safeMode && c.access.isAdmin && html`<p class="note bad">The forum runs in safe mode, without extensions, themes and own CSS. Restart it without SAFE_MODE to leave.</p>`}
    ${p.crumbs && html`<nav class="crumbs" aria-label="Breadcrumb"><a href="${forumsAt(c)}">Forums</a>${p.crumbs.map(([h, l]) => html`<a href="${h}">${l}</a>`)}</nav>`}
    ${u && mailEnabled && !u.email_verified_at && html`<form method="post" action="/account/confirm" class="note confirm"><span>${c.access.mustConfirm
      ? tr("Confirm your email address to start posting.") : tr("Confirm your email address to get notifications by email.")} ${u.mail_refused > 0 ? html`Our email to <b>${u.email}</b> could not be delivered. Is the address right?` : html`Use the link we emailed to <b>${u.email}</b> or request a new one.`}</span>
      <button class="btn quiet small">Send link</button> <a href="/account">Wrong address?</a></form>`}
    ${u && mailEnabled && u.email_verified_at && u.mail_refused > 0 && html`<form method="post" action="/account/confirm" class="note bad confirm"><span>Our email to <b>${u.email}</b> could not be delivered. ${u.mail_refused >= REFUSALS
      ? tr("Until that changes, we only write to you when you ask for it, for example for a new password.") : tr("Without an address that works, you can't reset your password.")}</span>
      <button class="btn quiet small">Try again</button> <a href="/account">Change address</a></form>`}
    ${s.maintenance === "1" && html`<p class="note bad">Maintenance mode is on. Only administrators see the forum. <a href="/admin/system">Turn it off</a></p>`}
    ${c.access.mustAgree && c.path !== "/agree" && html`<p class="note">Our terms, rules or privacy policy have changed. <a href="/agree">Read and agree</a> to keep writing.</p>`}
    ${c.access.paused && c.path !== "/account/2fa" && html`<p class="note bad">Your team rights are on hold until you set up two-factor login. <a href="/account/security">Set it up now</a></p>`}
    ${!p.admin && current(c.access, c.cookie("closed"), c.path).map((a) => html`<section class="note announce${a.tone && ` ${a.tone}`}" id="announce-${a.id}" aria-label="Announcement"><div class="prose">${urgency(a.tone)}${raw(a.html)}</div><form method="post" action="/announcement/${a.id}/close" data-live="#announce-${a.id}" data-gone><input type="hidden" name="back" value="${c.req.method === "GET" ? c.path + c.url.search : "/"}"><button class="ico" title="${tr("Close")}" aria-label="${tr("Close")}">${icon("close")}</button></form></section>`)}
    ${c.flash && html`<p class="note ok" role="status" data-flash${c.done && raw('="done"')}>${c.flash}</p>`}
    ${block("page.top", c, {})}${ad("top")}${p.body}${ad("bottom")}${block("page.bottom", c, {})}
  </main></div>
  ${!p.admin && foot(c, s, pages)}
  ${asked.length > 0 ? Services.open(c) && c.path !== "/cookies" && html`<section class="cookies panel ask" id="cookies" aria-label="${tr("Cookies")}"><p>${tr`May we use ${asked.map((id) => Services.nameOf(id)).join(", ")} for statistics or advertising? You can change your mind at any time.`} <a href="/cookies">${tr("Cookie settings")}</a>${pages.has("privacy") && html` · <a href="/privacy">${tr("Privacy")}</a>`}</p>
    <form method="post" action="/cookies"><input type="hidden" name="back" value="${c.req.method === "GET" ? c.path + c.url.search : "/"}"><button class="btn small" name="all" value="0">Only necessary ones</button><button class="btn small" name="all" value="1">Allow all</button></form></section>`
  : !p.admin && s.cookieNotice === "1" && !c.cookie("cookies") && html`<section class="cookies panel" id="cookies" aria-label="${tr("Cookies")}"><p><span>We only use cookies this forum needs, for example to keep you logged in.</span>${!Services.active().length && html` <span class="rest">No tracking, no advertising.</span>`}${pages.has("privacy") && html` <a href="/privacy">${tr("Privacy")}</a>`}</p>
    <form method="post" action="/cookies" data-live="#cookies" data-gone><input type="hidden" name="back" value="${c.req.method === "GET" ? c.path + c.url.search : "/"}"><button class="btn small">Got it</button></form></section>`}
  <nav class="dock" aria-label="Quick menu">${quick.map((x) => link(x, true))}${u ? html`<a href="/new-topic" class="write">${icon("plus")}Write</a>
    <a href="/notifications"${c.path === "/notifications" && raw(' aria-current="page"')}><span class="ico">${icon("bell")}<b data-count="notices"${!n && raw(" hidden")}>${n}</b></span>Alerts</a>` : third && link(third, true)}
    <details class="menu"><summary>${icon("menu")}Menu</summary><div>${items.filter((x) => x.subs || (!quick.includes(x) && (u || x !== third))).map((x) => listed(x, true))}${!u && html`<a href="/login">Log in</a>${s.registration === "1" && html`<a href="/register">Sign up</a>`}`}</div></details></nav>
</body></html>`;
}

export function errorPage(c: Ctx, status: number, message: string): Raw {
  const title = status === 404 ? "Not found" : status === 403 ? "No access" : "That didn't work";
  return layout(c, { title: tr(title), narrow: true, body: html`<div class="lost"><span class="lost-sign">${icon(status === 404 ? "search" : status === 403 ? "lock" : "news")}</span><h1>${tr(title)}</h1><p>${message}</p><div class="row"><a class="btn" href="${forumsAt(c)}">Back to the forums</a>${status === 404 && html`<a class="btn quiet" href="/search">Search</a>`}</div></div>` });
}

/* ---------- Forms ---------- */

export const problem = (error?: string) => error ? html`<p class="note bad" role="alert">${tr(error)}</p>` : html``;

interface Field { label: string; name: string; id?: string; value?: unknown; type?: string; hint?: string; attrs?: string }
export const field = (f: Field) => {
  const id = f.id ?? `f-${f.name}`;
  return html`<div class="field"><label for="${id}">${f.label}</label>
  <input id="${id}" name="${f.name}" type="${f.type ?? "text"}" value="${f.value ?? ""}" ${raw(f.attrs ?? "")}${f.hint && html` aria-describedby="h-${id}"`}>
  ${f.hint && html`<small id="h-${id}">${f.hint}</small>`}</div>`;
};

export const select = (label: string, name: string, options: [string | number, string][], value: unknown) => html`<div class="field">
  <label for="f-${name}">${label}</label><select id="f-${name}" name="${name}">${options.map(([v, l]) =>
    html`<option value="${v}"${String(v) === String(value) && raw(" selected")}>${l}</option>`)}</select></div>`;

/** A few short answers stand side by side, so that all of them can be seen. Longer ones, also in another language, become a list. */
export const choice = (label: string, name: string, options: [string, string][], value: unknown): Raw => {
  if (options.length > 3 || options.some(([, l]) => l.length > 32) || options.reduce((n, [, l]) => n + l.length, 0) > 56 || !options.some(([v]) => v === String(value))) return select(label, name, options, value);
  return html`<div class="field"><label for="f-${name}">${label}</label><span class="seg choice" role="radiogroup" aria-label="${label}">${options.map(([v, l]) => { const on = v === String(value);
    return html`<label><input type="radio" name="${name}" value="${v}"${on && html` id="f-${name}" checked`}><span>${l}</span></label>`; })}</span></div>`;
};

/** The pages of one's own settings belong together: the same heading and tabs on all of them. */
export const accountHead = (c: Ctx): Raw => html`<h1>Settings</h1><nav class="tabs" aria-label="Your settings">${([["/account", "Profile"], ["/account/security", "Security"], ["/account/notifications", "Notifications"], ["/account/privacy", "Privacy"], ["/account/name", "Name"], ["/account/keys", "API keys"], ...(memberForms.size ? [["/account/extensions", "Extensions"]] as const : [])] as const).map(([href, label]) => html`<a href="${href}"${c.path === href && raw(' aria-current="page"')}>${tr(label)}</a>`)}</nav>`;

/** Text editor. `draft` is the key under which the browser keeps the draft. */
export const editor = (value = "", draft = "", label = "Text", name = "body", mentions = true, must = true) => html`<div class="editor" data-editor="${mentions ? "mentions" : ""}">
  <div class="tools" hidden>
    ${[["bold", tr("Bold")], ["italic", tr("Italic")], ["strike", tr("Strike through")], ["heading", tr("Heading")], ["link", tr("Link")], ["quote", tr("Quote")], ["code", tr("Code")], ["list", tr("List")], ["numbers", tr("Numbered list")], ["table", tr("Table")], ["spoiler", tr("Spoiler")]]
      .map(([k, t]) => html`<button type="button" data-md="${k}" title="${t}" aria-label="${t}">${icon(k)}</button>`)}
    <button type="button" data-emoji aria-expanded="false" title="Emoji" aria-label="Emoji">${icon("smile")}</button><button type="button" data-file title="Add images or files" aria-label="Add images or files" hidden>${icon("file")}</button>
    <button type="button" class="end" data-preview aria-pressed="false">Preview</button><button type="button" class="end" data-rich hidden></button></div>
  <label class="sr" for="f-${name}">${tr(label)}</label>
  <textarea id="f-${name}" name="${name}" rows="${must ? 8 : 4}"${must && raw(" required")}${draft && html` data-draft="${draft}"`}>${"\n"}${value}</textarea>
  <div class="preview prose" hidden></div>
  <p class="hint" data-status role="status"></p>
  <small>You can use Markdown.${mentions && tr(" Mention someone with @name.")}</small></div>`;

/** Part of a text with the words somebody was looking for, see excerpt in search.ts. */
export const mark = (s: string): Raw => raw(esc(s).replaceAll("\u0001", "<mark>").replaceAll("\u0002", "</mark>"));

/** What an announcement in yellow or red means, for everyone who doesn't see the colour or doesn't know it. */
export const urgency = (tone: string): Raw | false => (tone === "warn" || tone === "bad") && html`<p class="tone-word">${tr(TONES[tone as "warn"])}</p>`;
/** Class of a heading that starts with a quotation mark, see .hang in style.css. */
export const hang = (title: string): Raw | false => /^["“”„«»‘‚]/.test(title) && raw(' class="hang"');

export const labelTag = (name?: string, color = 0) => name ? html`<span class="tag label av-c${color}">${name}</span>` : html``;
/** The labels of a topic from a list, which come as JSON. */
export const labelTags = (t: Row) => (t.labels as { name: string; color: number }[]).map((l) => labelTag(l.name, l.color));
export const goneTag = (x: Row) => x.pending === 2 ? html`<span class="tag bad">Hidden after reports</span>` : x.pending ? html`<span class="tag bad">Awaiting approval</span>` : x.deleted_at ? html`<span class="tag bad">Deleted</span>` : html``;

/** The last pages of a long topic, right in the list. */
function jumps(t: Row): Raw {
  const pages = Math.ceil((t.reply_count + 1) / config.postsPerPage);
  return pages < 2 || t.kind ? html`` : html`<span class="jumps">${[2, 3, 4].filter((n) => n < pages).slice(0, pages > 4 ? 2 : 3).map((n) => html`<a href="${url("topic", t.id, t.title)}?page=${n}" aria-label="Page ${n}">${n}</a>`)}${pages > 4 && html`<span>…</span>`}<a href="${url("topic", t.id, t.title)}?page=${pages}" aria-label="Page ${pages}">${pages}</a></span>`;
}
export function topicRow(t: Row, withForum = false, choose = false, votes = !!t.voting): Raw {
  const fresh = t.new_count > 0;
  const href = url("topic", t.id, t.title) + (fresh ? "?new=1" : ""), last = t.reply_count > 0;
  return html`<li class="topic${fresh ? " fresh" : ""}${t.pinned && !withForum ? " stuck" : ""}${t.deleted_at ? " gone" : ""}">
    ${t.me ? html`<span class="pair" title="${tr("You replied here")}">${avatar({ id: t.user_id, username: t.username, avatar_at: t.avatar_at })}${avatar(t.me, "s")}<span class="sr">You replied here</span></span>` : avatar({ id: t.user_id, username: t.username, avatar_at: t.avatar_at })}
    <div class="what"><h3>${choose && html`<input type="checkbox" name="topic" value="${t.id}" aria-label="Choose ${t.title}"> `}${labelTags(t)}<a href="${href}">${t.title}</a>${tally(t.new_count)}</h3>
      <p>${t.pinned ? html`<span class="tag">${icon("pin")}Pinned</span>` : ""}${t.locked ? html`<span class="tag">${icon("lock")}Locked</span>` : ""}${
        t.solution_id && !t.kind ? html`<span class="tag good">${icon("check")}Solved</span>` : ""}${goneTag(t)}<span class="by">${t.username}, ${when(t.created_at)}</span>
        ${withForum && html`<a class="in ${hue(t.forum_id)}" href="${url("forum", t.forum_id, t.forum_title)}">${symbol(t.forum_icon || "chat")}${t.forum_title}</a>`}${jumps(t)}</p></div>
    <p class="num">${votes && html`<span>${!!t.voting && html`${icon("votes")}<b>${fmt(t.vote_count)}</b> <span class="sr">${counted(t.vote_count, "vote", "votes")}</span>`}</span> `}<span>${icon("replies")}<b>${fmt(t.reply_count)}</b> <span class="sr">${t.kind ? counted(t.reply_count, "comment", "comments") : counted(t.reply_count, "reply", "replies")}</span></span></p>
    <p class="last">${avatar(last ? { id: t.last_user_id, username: t.last_username, avatar_at: t.last_avatar_at } : { id: t.user_id, username: t.username, avatar_at: t.avatar_at }, "s")}<span class="sr">${tr("Last post")}: </span><a href="/post/${t.last_post_id}">${when(t.last_post_at)}</a><span>${last ? t.last_username : t.username}</span></p></li>`;
}
export function topicRows(list: Row[], empty: string, withForum = false, choose = false): Raw {
  if (!list.length) return html`<div class="empty panel">${icon("forums")}<p>${empty}</p></div>`;
  const votes = list.some((t) => t.voting);
  return html`<div class="cap cols" aria-hidden="true"><span>Topic</span><span class="num">${votes && html`<span>Votes</span>`}<span>Replies</span></span><span>Last post</span></div><ul class="topics panel">${list.map((t) => topicRow(t, withForum, choose, votes))}</ul>`;
}
