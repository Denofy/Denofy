import { esc } from "./html.ts";
import { highlight } from "./highlight.ts";

/**
 * A small Markdown renderer. Input is never passed through as HTML:
 * every piece of text goes through esc(), and only this code creates tags.
 * All repetitions are bounded so long input can't slow things down.
 * public/markdown.js reads the same language in the browser. Change both together.
 */
/** A member, or a group that can be mentioned. */
export type MentionLookup = (name: string) => { id: number; username: string; group?: boolean } | undefined;
export interface FileInfo { name: string; size: string; image: boolean; video?: boolean; width: number | null; height: number | null }
/** What the renderer can ask about the world. Everything is optional. */
export interface Lookups {
  file?: (key: string) => FileInfo | undefined;
  /** Title and description of a page, if they are already known. */
  card?: (url: string) => { title: string; description: string; site: string } | undefined;
  /** Title of a topic in this forum. */
  own?: (url: string) => string | undefined;
}
/** `bare`: addresses of pictures without a description. Those within quotes don't count, others wrote them. */
export interface Rendered { html: string; mentions: number[]; /** Groups that were mentioned. */ groups: number[]; files: string[]; links: string[]; bare: string[] }
/** Stands in place of the description of a picture that is only decoration: ![-](/file/…). Screen readers skip it. */
export const DECORATION = "-";
/** The name of a file, as cameras and older versions of this forum put it there, describes nothing. */
export const describes = (s: string) => !!s.trim() && !/\.(?:jpe?g|png|webp|gif|heic|avif)$/i.test(s.trim());

interface State { lookup: MentionLookup; mentions: Set<number>; groups: Set<number>; x: Lookups; files: Set<string>; links: Set<string>; bare: Set<string>; quotes: number }
const FILE = /^\/file\/([\w-]{22})\.[a-z0-9]{1,8}$/;

const URL_PART = String.raw`(?:https?:\/\/|\/(?![\/\\]))(?:[^\s()<>"]|\([^\s()<>"]{0,200}\)){0,1000}`; // brackets only in pairs
const INLINE = new RegExp(
  [
    "\\\\([\\\\`*_~\\[\\]()#>@!\\-]|(?<=^\\\\)[+:|]|(?<=^\\d{1,9}\\\\)[.)])", // 1 escaped character. Some only at the start, where they would begin a list or a table
    "`([^`\\n]{1,2000})`", // 2 Code
    String.raw`(!?)\[([^\[\]\n]{0,300})\]\((${URL_PART})\)`, // 3 image? 4 text 5 target
    String.raw`\*\*(?=\S)([^\n]{1,1000}?)(?<=\S)\*\*(?!\*)`, // 6 bold
    String.raw`~~(?=\S)((?:[^\\\n~]|\\[^\n]){1,1000})~~`, // 7 strikethrough
    String.raw`\*(?=[^\s*])((?:[^\\*\n]|\\[^\n]){1,1000})(?<=\S)\*`, // 8 italic
    String.raw`(?<![\p{L}\p{N}_])_(?=[^\s_])((?:[^\\_\n]|\\[^\n]){1,1000})(?<=\S)_(?![\p{L}\p{N}_])`, // 9 italic
    String.raw`(https?:\/\/[^\s<>"]{1,1000})`, // 10 bare link
    String.raw`(?<![\p{L}\p{N}_\/@.])@([\p{L}\p{N}_\-]{3,24})`, // 11 mention
  ].join("|"),
  "gu",
);

function link(href: string, inner: string): string {
  const external = !href.startsWith("/");
  return `<a href="${esc(href)}"${external ? ' rel="nofollow ugc noopener" target="_blank"' : ""}>${inner}</a>`;
}

/** Whether a picture is only decoration. Notes those that should have a description and don't. */
function decoration(href: string, label: string, st: State): boolean {
  if (!describes(label) && !st.quotes) st.bare.add(href);
  return label.trim() === DECORATION;
}
/** An uploaded file: images and videos are shown, everything else becomes a link with name and size. */
function fileLink(href: string, label: string, st: State): string {
  const key = FILE.exec(href)?.[1];
  const f = key && st.x.file?.(key);
  if (!f) return "";
  st.files.add(key);
  if (f.video) return `<video class="clip" src="${esc(href)}" title="${esc(label || f.name)}" controls playsinline preload="metadata"><a href="${esc(href)}">${esc(label || f.name)}</a></video>`;
  if (!f.image) return `<a class="file" href="${esc(href)}">${esc(label || f.name)} <small>${esc(f.size)}</small></a>`;
  const plain = decoration(href, label, st), img = `<img src="${esc(href)}" alt="${plain ? "" : esc(label || f.name)}"${f.width ? ` width="${f.width}" height="${f.height}"` : ""} loading="lazy">`;
  return plain ? img : `<a class="pic" href="${esc(href)}">${img}</a>`; // a link needs a name, and decoration has none
}

/** Videos are only linked. The script turns the link into a player after a click, so nobody is tracked before. */
function video(url: string): string {
  const y = /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#\s]{0,200}&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(url);
  const v = /^https:\/\/(?:www\.)?vimeo\.com\/(\d{5,12})(?:[?#]|$)/.exec(url);
  return y ? `youtube:${y[1]}` : v ? `vimeo:${v[1]}` : "";
}
/** A link alone on its line. */
function card(url: string, st: State): string {
  const own = st.x.own?.(url);
  if (own) return `<p>${link(url, esc(own))}</p>\n`;
  st.links.add(url);
  const c = st.x.card?.(url);
  const host = esc(new URL(url).hostname.replace(/^www\./, ""));
  const v = video(url);
  if (v) return `<div class="card video" data-video="${v}"><a href="${esc(url)}" rel="nofollow ugc noopener" target="_blank">${esc(c?.title || "Watch the video")}</a><small>Plays from ${host}, which then learns that you are watching.</small></div>\n`;
  if (!c) return "";
  return `<div class="card">${link(url, esc(c.title))}${c.description ? `<p>${esc(c.description)}</p>` : ""}<small>${esc(c.site || host)}</small></div>\n`;
}

function inline(src: string, st: State, depth = 0): string {
  if (depth > 5) return esc(src);
  let out = "";
  let last = 0;
  for (const m of src.matchAll(INLINE)) {
    out += esc(src.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) out += esc(m[1]);
    else if (m[2] !== undefined) out += `<code>${esc(m[2])}</code>`;
    else if (m[5] !== undefined) {
      const file = m[5].startsWith("/file/") ? fileLink(m[5], m[4], st) : "";
      if (file) out += file;
      else if (m[3] && m[5].startsWith("https://")) {
        out += `<img src="${esc(m[5])}" alt="${decoration(m[5], m[4], st) ? "" : esc(m[4])}" loading="lazy" referrerpolicy="no-referrer">`;
      } else out += link(m[5], m[4] ? inlineNoLinks(m[4]) : esc(m[5]));
    } else if (m[6] !== undefined) out += `<strong>${inline(m[6], st, depth + 1)}</strong>`;
    else if (m[7] !== undefined) out += `<del>${inline(m[7], st, depth + 1)}</del>`;
    else if (m[8] !== undefined) out += `<em>${inline(m[8], st, depth + 1)}</em>`;
    else if (m[9] !== undefined) out += `<em>${inline(m[9], st, depth + 1)}</em>`;
    else if (m[10] !== undefined) {
      let url = m[10];
      // Signs at the end belong to the sentence, a closing bracket only if none was opened in the address
      for (let n = 0; n < 20 && /[.,;:!?)\]*_~'"]$/.test(url) && !(url.endsWith(")") && url.split("(").length >= url.split(")").length); n++) url = url.slice(0, -1);
      const tail = m[10].slice(url.length);
      out += link(url, esc(url.length > 70 ? url.slice(0, 67) + "…" : url)) + esc(tail);
    } else if (m[11] !== undefined) {
      const user = st.lookup(m[11]);
      if (user?.group) {
        st.groups.add(user.id);
        out += `<a class="mention" href="/groups/${user.id}">@${esc(user.username)}</a>`;
      } else if (user) {
        st.mentions.add(user.id);
        out += `<a class="mention" href="/member/${user.id}">@${esc(user.username)}</a>`;
      } else out += esc(m[0]);
    }
  }
  return out + esc(src.slice(last));
}
const inlineNoLinks = (s: string) => esc(s.replace(/[*`~]/g, ""));

const LIST = /^ {0,3}([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HR = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const SPOILER = /^ {0,3}:{3,}\s*spoiler\b\s*(.{0,150})$/i;
const SPOILER_END = /^ {0,3}:{3,}\s*$/;
const TABLE = /^ {0,3}\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;
const cells = (l: string) => l.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).slice(0, 20).map((x) => x.replaceAll("\\|", "|").trim());
const FENCE = /^ {0,3}```\s*([\w+#.-]{0,20})\s*$/;

/* Where a block ends. blocks() and visible() have to agree on it. */

/** The lines from the one after `from` up to the fence that closes the code, which `end` points to. */
function codeAt(lines: string[], from: number): { inside: string[]; end: number } {
  let end = from + 1;
  while (end < lines.length && !/^ {0,3}```\s*$/.test(lines[end])) end++;
  return { inside: lines.slice(from + 1, end), end };
}
/** The lines of a quote without its sign. `end` points to the last one. */
function quoteAt(lines: string[], from: number): { inside: string[]; end: number } {
  let end = from;
  while (end < lines.length && /^ {0,3}>/.test(lines[end])) end++;
  return { inside: lines.slice(from, end).map((l) => l.replace(/^ {0,3}> ?/, "")), end: end - 1 };
}
/** What a spoiler hides, up to its own end: another one can be inside. */
function spoilerAt(lines: string[], from: number): { inside: string[]; end: number } {
  let end = from + 1;
  for (let open = 1; end < lines.length; end++) {
    if (SPOILER.test(lines[end])) open++;
    else if (SPOILER_END.test(lines[end]) && !--open) break;
  }
  return { inside: lines.slice(from + 1, end), end };
}
const isTable = (lines: string[], i: number) => lines[i].includes("|") && TABLE.test(lines[i + 1] ?? "") && lines[i + 1].includes("-") && cells(lines[i]).length > 1 && cells(lines[i]).length === cells(lines[i + 1]).length;
/** The entries of a list, each as lines of its own. None for a single line that is moved in. */
function listAt(lines: string[], from: number, ordered: boolean): { items: string[][]; end: number } {
  const items: string[][] = [];
  let i = from;
  for (; i < lines.length; i++) {
    const m = LIST.exec(lines[i]);
    if (m && /\d/.test(m[1]) === ordered && !/^ {2,}/.test(lines[i])) items.push([m[2]]);
    else if (/^ {2,}\S/.test(lines[i]) && items.length) items[items.length - 1].push(lines[i].replace(/^ {2,4}/, ""));
    else break;
  }
  return { items, end: i - 1 };
}

function blocks(lines: string[], st: State, depth: number): string {
  if (depth > 6) return `<p>${esc(lines.join("\n"))}</p>`;
  let out = "";
  let para: string[] = [];
  const flush = () => {
    const alone = para.length === 1 && !depth && /^https?:\/\/[^\s<>"]{3,1000}$/.test(para[0].trim()) && URL.canParse(para[0].trim()) ? card(para[0].trim(), st) : "";
    if (alone) out += alone;
    else if (para.length) out += `<p>${para.map((l) => inline(l.trim(), st)).join("<br>\n")}</p>\n`;
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const code = codeAt(lines, i);
      i = code.end;
      out += `<pre><code${fence[1] ? ` data-lang="${esc(fence[1])}"` : ""}>${highlight(code.inside.join("\n"), fence[1])}</code></pre>\n`;
      continue;
    }
    const head = /^ {0,3}(#{1,4})\s+(.+)$/.exec(line);
    if (head) {
      flush();
      const level = Math.min(head[1].length + 2, 6);
      out += `<h${level}>${inline(head[2].trim(), st)}</h${level}>\n`;
      continue;
    }
    if (HR.test(line)) { flush(); out += "<hr>\n"; continue; }

    if (/^ {0,3}>/.test(line)) {
      flush();
      const quote = quoteAt(lines, i);
      i = quote.end;
      st.quotes++;
      out += `<blockquote>${blocks(quote.inside, st, depth + 1).replace(/<p>(?=&quot;|[“”„«»‘‚])/g, '<p class="hang">')}</blockquote>\n`;
      st.quotes--;
      continue;
    }

    const spoiler = SPOILER.exec(line);
    if (spoiler) {
      flush();
      const { inside, end } = spoilerAt(lines, i);
      i = end;
      out += `<details class="spoiler"><summary>${esc(spoiler[1].trim() || "Spoiler")}</summary>${blocks(inside, st, depth + 1)}</details>\n`;
      continue;
    }
    if (isTable(lines, i)) {
      flush();
      const side = cells(lines[i + 1]).map((x) => x.endsWith(":") ? x.startsWith(":") ? ' class="mid"' : ' class="end"' : "");
      // One cell for all that are missing, or a few signs would become a very long page
      const row = (l: string, tag: string) => { const x = cells(l).slice(0, side.length), rest = side.length - x.length; return `<tr>${x.map((text, n) => `<${tag}${side[n]}>${inline(text, st)}</${tag}>`).join("")}${rest ? `<td${rest > 1 ? ` colspan="${rest}"` : ""}></td>` : ""}</tr>`; };
      out += `<div class="scroll"><table><thead>${row(line, "th")}</thead><tbody>`;
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) out += row(lines[i], "td");
      i--;
      out += "</tbody></table></div>\n";
      continue;
    }

    const first = LIST.exec(line);
    if (first) {
      flush();
      const ordered = /\d/.test(first[1]);
      const { items, end } = listAt(lines, i, ordered);
      if (!items.length) { para.push(line); continue; } // single indented item
      i = end;
      const tag = ordered ? "ol" : "ul";
      const start = ordered && parseInt(first[1]) !== 1 ? ` start="${parseInt(first[1])}"` : "";
      out += `<${tag}${start}>${items.map((it) => {
        const inner = blocks(it, st, depth + 1).trim();
        return `<li>${inner.replace(/^<p>([\s\S]*?)<\/p>/, "$1")}</li>`;
      }).join("")}</${tag}>\n`;
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

/** The lines without spoilers, found in the same way as in blocks(). */
function visible(lines: string[], depth: number): string[] {
  if (depth > 6) return lines;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) { const { end } = codeAt(lines, i); out.push(...lines.slice(i, end + 1)); i = end; }
    else if (/^ {0,3}>/.test(line)) { const { inside, end } = quoteAt(lines, i); out.push(...visible(inside, depth + 1).map((l) => `> ${l}`)); i = end; }
    else if (SPOILER.test(line)) i = spoilerAt(lines, i).end;
    else if (isTable(lines, i)) { for (; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) out.push(lines[i]); i--; }
    else {
      const first = LIST.exec(line), { items, end } = first ? listAt(lines, i, /\d/.test(first[1])) : { items: [], end: i };
      if (!items.length || HR.test(line)) { out.push(line); continue; }
      const sign = /\d/.test(first![1]) ? `${first![1]} ` : "- ";
      for (const item of items) out.push(...visible(item, depth + 1).map((l, n) => (n ? "    " : sign) + l));
      i = end;
    }
  }
  return out;
}
const linesOf = (src: string) => src.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
/** The text without what is hidden in spoilers, for search results. */
export const withoutSpoilers = (src: string) => /:::\s*spoiler/i.test(src) ? visible(linesOf(src), 0).join("\n") : src;

/** What a reader sees of a text, in one line and without any markup. Pictures and files are named by their label. */
export const readable = (src: string): string => textOf(renderMarkdown(src, () => undefined, { own: (url) => url, file: () => ({ name: "", size: "", image: true, width: null, height: null }) }).html);
/** The same for a text that is HTML already. */
export const textOf = (html: string): string => html
  .replace(/<img [^>]*?alt="([^"]*)"[^>]*>/g, " $1 ").replace(/<\/?(?:a|code|del|em|span|strong)\b[^>]*>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
  .replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' })[e] ?? "'");

/** So many different names and links are looked up per text. Each one is a question to the database. Never limit files this way: those a text doesn't name are deleted. */
const MOST = 100;
/** Asks only once for the same thing, and not for more than MOST. */
function few<T>(ask: (key: string) => T | undefined): (key: string) => T | undefined {
  const known = new Map<string, T | undefined>();
  return (key) => {
    if (!known.has(key) && known.size < MOST) known.set(key, ask(key));
    return known.get(key);
  };
}

export function renderMarkdown(src: string, lookup: MentionLookup, x: Lookups = {}): Rendered {
  const st: State = { lookup: few(lookup), mentions: new Set(), groups: new Set(), x: { ...x, card: x.card && few(x.card), own: x.own && few(x.own) }, files: new Set(), links: new Set(), bare: new Set(), quotes: 0 };
  const out = blocks(linesOf(src), st, 0);
  return { html: out, mentions: [...st.mentions], groups: [...st.groups], files: [...st.files], links: [...st.links], bare: [...st.bare] };
}
