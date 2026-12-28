/** What search engines, feed readers and link previews get to see. Never more than a guest. */
import { tr } from "./i18n.ts";
import { Access } from "./access.ts";
import { config } from "./config.ts";
import { type Row } from "./db.ts";
import { type Raw, html, raw } from "./html.ts";
import { settings } from "./settings.ts";
import { asset, fileLink } from "./style.ts";
import { url } from "./util.ts";

export interface Meta {
  description?: string;
  /** The one address this content should be known by, without the domain. Default: the path, plus the page number. */
  canonical?: string;
  image?: string;
  /** "article" for topics. */
  type?: string;
  feed?: { href: string; title: string };
  /** Structured data, see schema.org. */
  data?: unknown[];
  /** The page is public but should not be listed. */
  hide?: boolean;
}

const ENTITY: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
/** Our own rendered HTML without spoilers, and without quotes if they should go, too. Each up to its own end: another one can be inside. */
function without(markup: string, quotes: boolean): string {
  let out = "", last = 0, open = 0;
  for (const m of markup.matchAll(/<(\/?)(details|blockquote)\b[^>]*>/g)) {
    if (m[2] === "blockquote" && !quotes) continue;
    if (open) { if (!m[1]) open++; else if (!--open) last = m.index + m[0].length; }
    else if (m[0] === "<blockquote>" || m[0] === '<details class="spoiler">') { out += markup.slice(last, m.index) + " "; open = 1; }
  }
  return open ? out : out + markup.slice(last);
}
/** Text of our own rendered HTML. Quotes from others are left out. */
export const plain = (markup: string): string => without(markup, true).replace(/<[^>]*>/g, " ")
  .replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITY[e]).replace(/\s+/g, " ").trim();
export function shorten(s: string, max = 160): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max - 1).replace(/[\s,;:.–-]+$/, "").toWellFormed() + "…";
}
/** The first picture of a post that isn't inside a spoiler. */
export const pictureOf = (markup: string): string | undefined => /<img src="([^"]+)"/.exec(without(markup, false))?.[1]?.replaceAll("&amp;", "&");
export const absolute = (path: string) => config.siteUrl + path;
/** Data inside a script element: no sequence may end the element early. */
const embed = (data: unknown) => raw(JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));

/** The picture for links to pages without one of their own: the one on the first page, then the icon of the forum, then one that comes with Denofy. */
function preview(m: Meta): { src: string; large: boolean } {
  if (m.image) return { src: m.image, large: true };
  const banner = asset("banner"), icon = asset("icon");
  return banner ? { src: absolute(banner), large: true } : icon ? { src: absolute(icon), large: false } : { src: absolute(fileLink("preview.png")), large: true };
}

export function head(title: string, path: string, page: number, m?: Meta): Raw {
  if (!m || m.hide || settings().indexing !== "1") return html`<meta name="robots" content="noindex">
  ${m?.feed && html`<link rel="alternate" type="application/atom+xml" href="${m.feed.href}" title="${m.feed.title}">`}`;
  const address = absolute((m.canonical ?? path) + (page > 1 ? `?page=${page}` : ""));
  const picture = preview(m);
  return html`${m.description && html`<meta name="description" content="${m.description}">`}
  <link rel="canonical" href="${address}">
  <meta property="og:site_name" content="${settings().name}"><meta property="og:type" content="${m.type ?? "website"}"><meta property="og:title" content="${title}">
  <meta property="og:url" content="${address}">${m.description && html`<meta property="og:description" content="${m.description}">`}<meta property="og:image" content="${picture.src}">
  <meta name="twitter:card" content="${picture.large ? "summary_large_image" : "summary"}">
  ${m.feed && html`<link rel="alternate" type="application/atom+xml" href="${m.feed.href}" title="${m.feed.title}">`}
  ${m.data?.map((d) => html`<script type="application/ld+json">${embed(d)}</script>`)}`;
}

const person = (p: Row) => /^Deleted member \d+$/.test(p.username) ? { "@type": "Person", name: p.username } : { "@type": "Person", name: p.username, url: absolute(url("member", p.user_id, p.username)) };
const iso = (t: number) => new Date(t).toISOString();
const likes = (n: number) => n ? { interactionStatistic: { "@type": "InteractionCounter", interactionType: "https://schema.org/LikeAction", userInteractionCount: n } } : {};

const SCHEMA: Record<string, string> = { articles: "Article", gallery: "ImageGallery", blogs: "BlogPosting", forum: "DiscussionForumPosting" };
/** https://developers.google.com/search/docs/appearance/structured-data/discussion-forum */
export function topicMeta(t: Row, first: Row, shown: Row[], page: number, likesOf: (id: number) => number, crumbs: [string, string][], kind = "", home = "/", picture = pictureOf(first.html)): Meta {
  const path = url("topic", t.id, t.title);
  const text = plain(first.html);
  const src = picture;
  const image = src?.startsWith("/") ? absolute(src) : src;
  const at = (p: Row) => absolute(path + (page > 1 ? `?page=${page}` : "") + `#p${p.id}`);
  return {
    canonical: path, type: "article", image, description: t.summary || shorten(text) || undefined,
    feed: { href: `/topic/${t.id}/feed`, title: tr`Replies to ${t.title}` },
    data: [{
      "@context": "https://schema.org", "@type": SCHEMA[kind] ?? SCHEMA.forum, "@id": absolute(path), url: absolute(path), headline: t.title,
      ...(kind === "articles" || kind === "blogs" ? { articleBody: text || t.title, mainEntityOfPage: absolute(path) } : { text: text || t.title }), ...(image ? { image } : {}), author: person(first), datePublished: iso(first.created_at), ...(first.edited_at ? { dateModified: iso(first.edited_at) } : {}),
      ...likes(likesOf(first.id)), commentCount: t.reply_count,
      comment: shown.filter((p) => p.id !== first.id && !p.deleted_at).map((p) => ({ "@type": "Comment", url: at(p), text: plain(p.html) || "Quote", author: person(p), datePublished: iso(p.created_at), ...likes(likesOf(p.id)) })),
    }, {
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [[home, "Forums"], ...crumbs, [path, t.title]].map(([href, name], i) => ({ "@type": "ListItem", position: i + 1, name, item: absolute(href) })),
    }],
  };
}

/** The rights of someone who isn't logged in. */
export const guest = () => new Access(null);
