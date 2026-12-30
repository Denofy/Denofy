/** Turns the text of other forum software into Markdown. */

/** The names that HTML 4 knows: first those of the signs 160 to 255 in their order, then the others, each with its sign. */
const LATIN = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
const OTHERS = `OEligŒ oeligœ ScaronŠ scaronš YumlŸ fnofƒ circˆ tilde˜ AlphaΑ BetaΒ GammaΓ DeltaΔ EpsilonΕ ZetaΖ EtaΗ ThetaΘ IotaΙ KappaΚ LambdaΛ MuΜ NuΝ XiΞ OmicronΟ PiΠ RhoΡ SigmaΣ TauΤ UpsilonΥ PhiΦ ChiΧ
  PsiΨ OmegaΩ alphaα betaβ gammaγ deltaδ epsilonε zetaζ etaη thetaθ iotaι kappaκ lambdaλ muμ nuν xiξ omicronο piπ rhoρ sigmafς sigmaσ tauτ upsilonυ phiφ chiχ psiψ omegaω thetasymϑ upsihϒ pivϖ
  ndash– mdash— lsquo‘ rsquo’ sbquo‚ ldquo“ rdquo” bdquo„ dagger† Dagger‡ bull• hellip… permil‰ prime′ Prime″ lsaquo‹ rsaquo› oline‾ frasl⁄ euro€ imageℑ weierp℘ realℜ trade™ alefsymℵ larr←
  uarr↑ rarr→ darr↓ harr↔ crarr↵ lArr⇐ uArr⇑ rArr⇒ dArr⇓ hArr⇔ forall∀ part∂ exist∃ empty∅ nabla∇ isin∈ notin∉ ni∋ prod∏ sum∑ minus− lowast∗ radic√ prop∝ infin∞ ang∠ and∧ or∨ cap∩ cup∪ int∫
  there4∴ sim∼ cong≅ asymp≈ ne≠ equiv≡ le≤ ge≥ sub⊂ sup⊃ nsub⊄ sube⊆ supe⊇ oplus⊕ otimes⊗ perp⊥ sdot⋅ lceil⌈ rceil⌉ lfloor⌊ rfloor⌋ lang〈 rang〉 loz◊ spades♠ clubs♣ hearts♥ diams♦`;
const NAMED = new Map<string, string>([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["ensp", " "], ["emsp", " "], ["thinsp", " "], ["zwnj", "\u200c"], ["zwj", "\u200d"], ["lrm", ""], ["rlm", ""],
  ...LATIN.split(" ").map((name, i): [string, string] => [name, name === "nbsp" ? " " : String.fromCharCode(160 + i)]), ...OTHERS.split(/\s+/).map((x): [string, string] => [x.slice(0, -1), x.slice(-1)])]);
export const entities = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,8}));/gi, (all, dec, hex, name) => {
  if (name) return NAMED.get(name) ?? all;
  const n = dec ? Number(dec) : parseInt(hex, 16);
  return n > 8 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : "";
});

/** phpBB since 3.2 and Flarum store XML around the original text. Without its tags, the original is left. */
export const unwrap = (s: string) => /^<[rt][ >]/.test(s) ? entities(s.replace(/<[^>]*>/g, "")) : s;

/** Links, mails and smilies that older versions of phpBB stored as HTML. */
export const oldPhpbb = (s: string, uid: string) => entities((uid ? s.replaceAll(`:${uid}`, "") : s)
  .replace(/\[\/\*:m\]/g, "").replace(/\[\/list:[ou]\]/g, "[/list]")
  .replace(/<!-- s(\S{1,50}) -->[\s\S]{0,500}?<!-- s\1 -->/g, "$1")
  .replace(/<!-- ([mwl]) --><a [^>]{0,1000}?href="([^"]{0,1000})"[^>]*>[\s\S]{0,1000}?<\/a><!-- \1 -->/g, "$2")
  .replace(/<!-- e --><a [^>]*>([\s\S]{0,300}?)<\/a><!-- e -->/g, "$1")
  .replace(/<!-- ia(\d+) -->[\s\S]{0,300}?<!-- ia\1 -->/g, "")
  .replace(/<br ?\/?>/g, "\n"));

export interface Context {
  /** Markdown for an attached file, by the number in the text. */
  file: (id: string, name?: string) => string;
  /** New number of a post. */
  post: (old: string) => number | undefined;
  /** What a member is called here. */
  member?: (old: string) => string | undefined;
  /** What stands between the tags is Markdown already. */
  markdown?: boolean;
}

export interface Node { alt?: string; tag: string; value: string; attrs: string; raw: string; children: (Node | string)[] }
const KNOWN = new Set("b i u s strike del em strong quote code php html icode url link img email list ulist olist li * size color colour font left right center centre justify align indent spoiler ispoiler hide media video youtube attach attachment user table tr td th heading h1 h2 h3 h4 h5 h6 hr sub sup highlight background bgcolor plain noparse".split(" "));
/** These could also be words in brackets, so they only count together with their end. */
const PAIRS = new Set("member mention iurl ftp tt nobbc me abbr acronym time post thread gallery".split(" "));
const RAW = new Set(["code", "php", "html", "icode", "plain", "noparse", "nobbc"]);
const TAG = /\[(\/?)([a-z][a-z0-9]{0,11}|\*)(?:=("[^"\]]{0,300}"[^\]]{0,200}|'[^'\]]{0,300}'[^\]]{0,200}|[^\]]{0,1000})|(\s[^\]]{0,300}))?\]/gi;

function parse(src: string): Node {
  const root: Node = { tag: "", value: "", attrs: "", raw: "", children: [] }, stack = [root], ends = new Set([...src.matchAll(/\[\/([a-z]{2,8})\]/gi)].map((m) => m[1].toLowerCase()));
  const add = (x: Node | string) => { if (x) stack[stack.length - 1].children.push(x); };
  let last = 0;
  TAG.lastIndex = 0;
  for (let m; (m = TAG.exec(src));) {
    const tag = m[2].toLowerCase();
    if (!KNOWN.has(tag) && !(PAIRS.has(tag) && ends.has(tag))) continue;
    add(src.slice(last, m.index));
    last = TAG.lastIndex;
    if (m[1]) {
      const i = stack.findLastIndex((n) => n.tag === tag);
      if (i > 0) stack.length = i; else add(m[0]);
      continue;
    }
    const quoted = /^(["'])(.*?)\1(.*)$/s.exec(m[3] ?? "");
    const n: Node = { tag, value: quoted ? quoted[2] : m[3] ?? "", attrs: (quoted?.[3] ?? "") + (m[4] ?? ""), raw: m[0], children: [] };
    if (tag === "*") while (stack.length > 1 && stack[stack.length - 1].tag !== "list" && stack.some((x) => x.tag === "list")) stack.pop();
    add(n);
    if (tag === "hr") continue;
    if (RAW.has(tag)) {
      // Not in lower case: some letters get longer there, and the place would be wrong
      const close = new RegExp(`\\[/${tag}\\]`, "gi"); close.lastIndex = last;
      const end = close.exec(src)?.index ?? -1;
      if (end >= 0) { n.children.push(src.slice(last, end)); last = TAG.lastIndex = end + tag.length + 3; }
      continue;
    }
    if (stack.length < 40) stack.push(n);
  }
  add(src.slice(last));
  return root;
}

/** Plain text must not become formatting by accident. Addresses stay as they are. */
const plain = (s: string) => s.split(/(https?:\/\/[^\s<>"\[\]]+)/).map((x, i) => i % 2 ? x : x
  .replace(/[\\`*~]/g, "\\$&").replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_").replace(/\](?=\()/g, "\\]").replace(/^( {0,3})(#{1,4}\s|>)/gm, "$1\\$2")).join("");
const plainText = (n: Node | string): string => typeof n === "string" ? n : n.children.map(plainText).join("");
/** Bold and the like can't go over line breaks in Markdown, so every line gets its own marks. */
const wrap = (s: string, mark: string) => s.split("\n").map((l) => l.replace(/^(\s*(?:(?:>|[-*]|\d+\.) )*\s*)(.*?)(\s*)$/s, (all, a, b, c) => b && !b.includes("\n") && !b.startsWith(mark) ? a + mark + b + mark + c : all)).join("\n");
const block = (s: string) => `\n\n${s.replace(/^\n+|\n+$/g, "")}\n\n`;
const address = (s: string) => { const t = s.trim().replace(/^["']|["']$/g, ""), u = /^(https?:\/\/|\/(?!\/))/i.test(t) ? t : /^www\./i.test(t) ? `http://${t}` : ""; return u.replace(/[()\s<>"]/g, (c) => encodeURIComponent(c).replace("(", "%28").replace(")", "%29")); };
const attr = (n: Node, name: string) => new RegExp(`(?:^|[\\s,])${name}\\s*[=:]\\s*["']?([^"',\\s\\]]+)`, "i").exec(`${n.value} ${n.attrs}`)?.[1] ?? "";
const VIDEO: Record<string, (id: string) => string> = { youtube: (id) => `https://www.youtube.com/watch?v=${id}`, vimeo: (id) => `https://vimeo.com/${id}`, twitter: (id) => `https://x.com/i/status/${id}` };

export function show(n: Node | string, x: Context): string {
  const escape = x.markdown ? (s: string) => s : plain;
  if (typeof n === "string") return escape(n);
  const inner = () => n.children.map((c) => show(c, x)).join("");
  switch (n.tag) {
    case "": return inner();
    case "p": return block(inner()); // only from HTML
    case "b": case "strong": return wrap(inner(), "**");
    case "i": case "em": return wrap(inner(), "*");
    case "s": case "strike": case "del": return wrap(inner(), "~~");
    case "code": case "php": case "html": {
      const code = plainText(n).replace(/^\n+|\s+$/g, "");
      return block(`\`\`\`${n.tag === "code" ? /^[\w+#.-]{1,20}$/.exec(n.value)?.[0] ?? "" : n.tag}\n${code.replace(/^( {0,3})```/gm, "$1 ```")}\n\`\`\``);
    }
    case "icode": case "tt": { const t = plainText(n); return t.includes("`") || t.includes("\n") || !t ? escape(t) : `\`${t}\``; }
    case "plain": case "noparse": case "nobbc": return escape(plainText(n));
    case "quote": {
      const text = inner().replace(/^\s+|\s+$/g, "");
      // vBulletin: [quote=Name;12], SMF: [quote author=Name link=topic=3.msg12#msg12 date=1]
      const name = (/^\s*author=(.{1,100}?)(?:\s+(?:link|date)=|$)/i.exec(n.attrs)?.[1] ?? n.value.replace(/;n?\d+$/, "").split(/, ?(?:post|member): /)[0]).trim();
      const id = attr(n, "post_id") || attr(n, "post") || attr(n, "pid") || (/;(\d+)$/.exec(n.value) ?? /\smsg=(\d+)|[.=]msg=?(\d+)/.exec(n.attrs))?.slice(1).find(Boolean), to = id ? x.post(id) : undefined;
      const head = name ? `**${escape(name)}** ${to ? `[wrote](/post/${to})` : "wrote"}:\n\n` : "";
      return block((head + text).split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n"));
    }
    case "url": case "link": case "iurl": case "ftp": {
      const text = plainText(n).trim(), to = address(n.value || text);
      if (!to) return inner();
      return !n.value || text === n.value.trim() ? to : n.children.some((c) => typeof c !== "string" && ["img", "attach", "attachment"].includes(c.tag)) ? `${inner()} ${to}` : `[${text.replace(/[\[\]\n]+/g, " ").slice(0, 300) || to}](${to})`;
    }
    case "img": { const to = address(plainText(n)); return to ? (to.startsWith("https://") ? `![${(n.alt ?? "").replace(/[\[\]\s]+/g, " ").trim().slice(0, 300)}](${to})` : to) : ""; }
    case "email": return escape(plainText(n));
    case "list": case "ulist": case "olist": {
      const numbers = n.tag === "olist" || (!!n.value && !/^(disc|circle|square)$/i.test(n.value)), items = n.children.filter((c): c is Node => typeof c !== "string" && (c.tag === "*" || c.tag === "li"));
      if (!items.length) return inner();
      return block(items.map((it, i) => (numbers ? `${i + 1}. ` : "- ") + it.children.map((c) => show(c, x)).join("").trim().replace(/\n{2,}/g, "\n").replace(/\n/g, "\n  ")).join("\n"));
    }
    case "*": case "li": return `\n- ${inner().trim()}`;
    case "spoiler": case "ispoiler": case "hide": return block(`::: spoiler ${n.value.replace(/[\n:]/g, " ").trim().slice(0, 100)}\n${inner().trim()}\n:::`);
    case "media": case "video": case "youtube": {
      const text = plainText(n).trim(), to = address(text) || (/^[\w-]{5,20}$/.test(text) ? VIDEO[n.tag === "youtube" ? "youtube" : n.value.toLowerCase()]?.(text) ?? "" : "");
      return to ? block(to) : escape(n.tag === "media" && n.value ? `${n.value}: ${text}` : text);
    }
    case "member": case "mention": return `@${x.member?.(n.value) ?? plainText(n).trim().replace(/^@/, "").replace(/\s+/g, "_")}`;
    // Only vBulletin has these. Its old addresses lead to the new place, see old-links.ts
    case "post": case "thread": {
      const text = plainText(n).trim(), id = n.value || text;
      return /^\d+$/.test(id) ? `[${n.value && text.replace(/[\[\]\n]+/g, " ") || `#${id}`}](/showthread.php?${n.tag === "post" ? "p" : "t"}=${id})` : inner();
    }
    case "me": return `\\* ${escape(n.value)} ${inner()}`;
    case "abbr": case "acronym": return inner() + (n.value ? escape(` (${n.value})`) : "");
    case "time": { const t = plainText(n).trim(); return /^\d{1,11}$/.test(t) ? `${new Date(Number(t) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : inner(); }
    case "attach": { const id = /(?:^|\s)id=["']?(\d+)/i.exec(n.attrs)?.[1]; return x.file(id ?? plainText(n).trim()); }
    case "attachment": return x.file(n.value.trim() || plainText(n).trim(), plainText(n).trim());
    case "table": {
      const rows = n.children.filter((c): c is Node => typeof c !== "string" && c.tag === "tr").map((r) => r.children.filter((c): c is Node => typeof c !== "string" && (c.tag === "td" || c.tag === "th")).map((c) => c.children.map((y) => show(y, x)).join("").trim().replace(/\s*\n\s*/g, " ").replaceAll("|", "\\|")));
      const width = Math.max(0, ...rows.map((r) => r.length));
      if (width < 2) return block(rows.map((r) => r.join("")).join("\n"));
      const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
      return block([line(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(line)].join("\n"));
    }
    case "heading": case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": return block(`${n.tag === "heading" ? "###" : "##"} ${inner().trim().replace(/\n+/g, " ")}`);
    case "hr": return block("---");
    default: return inner(); // underlined, colours, sizes and alignment have no counterpart
  }
}
export const tidy = (s: string) => s.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
export const fromBBCode = (src: string, x: Context) => tidy(show(parse(src.replace(/\r\n?/g, "\n")), x));
export const plainOf = (src: string) => plainText(parse(src)).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** What Flarum took for BBCode stands in <s> and <e>. Every other bracket belongs to the text, or to Markdown, and waits as another sign. */
const flarumText = (src: string, x: Context) => !/<s>\[[a-z*]/i.test(src) ? unwrap(src)
  : fromBBCode(unwrap(src.replace(/(<[se]>\[\/?[a-z*][^<]*)|<[^>]*>|\[/gi, (all) => all === "[" ? "\uE000" : all)), { ...x, markdown: true }).replaceAll("\uE000", "[");
/** The extension fof/upload: [upl-image-preview uuid=… url=… alt=…] or [upl-file uuid=… size=…]name[/upl-file]. */
const upload = (_: string, kind: string, attrs: string, inner = "") => {
  const get = (name: string) => new RegExp(`\\s${name}=("[^"]*"|\\S+)`).exec(attrs)?.[1].replace(/^"|"$/g, "") ?? "", to = address(get("url")), name = (inner || get("alt")).replace(/^\{.*\}$|[\[\]\n]/g, "").trim();
  return !to ? name : `${kind.startsWith("image") && to.startsWith("https://") ? "!" : ""}[${name || (kind.startsWith("image") ? "" : to)}](${to})`;
};
/** Flarum writes mentions with the number of the post or member. */
export const fromFlarum = (src: string, x: Context) => tidy(flarumText(src, x).replace(/\[upl-([a-z-]{1,30})((?:\s[^\]\n]{0,2000})?)\](?:([^\[\]\n]{0,300})\[\/upl-\1\])?/g, upload).replace(/@"([^"\n]{1,50})"#(p?)(\d+)/g, (_, name, p, id) => { const to = p && x.post(id); return to ? `[${name}](/post/${to})` : `@${name.replaceAll(" ", "_")}`; }));

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Discourse names uploads by their SHA-1 in base 62. */
export function sha1Of(short: string): string { let n = 0n; for (const c of short) n = n * 62n + BigInt(Math.max(0, ALPHABET.indexOf(c))); return n.toString(16).padStart(40, "0"); }
export const fromDiscourse = (src: string, x: Context & { topicPost: (topic: string, number: string) => number | undefined }) => {
  let s = src.replace(/\r\n?/g, "\n")
    .replace(/\[date="?(\d{4}-\d\d?-\d\d?)"?([^\]\n]{0,300})\]/g, (_, day, more) => [day, /\stime="?(\d\d?:\d\d)/.exec(more)?.[1], /\stimezone="?([\w/+-]+)/.exec(more)?.[1].replace(/.+/, "($&)")].filter(Boolean).join(" "))
    .replace(/!?\[([^\]\n]{0,300})\]\(upload:\/\/([0-9a-zA-Z]{20,32})(?:\.\w{1,8})?\)/g, (_, name, id) => x.file(sha1Of(id)) || name.split("|")[0])
    .replace(/^\[details(?:="?([^"\]\n]{0,150})"?)?\][ \t]*$/gm, (_, t) => `::: spoiler ${t ?? ""}`).replace(/^\[\/details\][ \t]*$/gm, ":::")
    .replace(/\[spoiler\]([\s\S]{0,5000}?)\[\/spoiler\]/g, (_, t) => `\n::: spoiler\n${t.trim()}\n:::\n`);
  // From the inside out, because quotes can be nested
  for (let i = 0, before = ""; i < 6 && s !== before; i++) {
    before = s;
    s = s.replace(/\[quote(?:="?([^"\]\n]{0,300})"?)?\]((?:(?!\[quote)[\s\S])*?)\[\/quote\]/g, (_, head = "", text) => {
      const name = head.split(",")[0].trim(), post = /post: ?(\d+)/.exec(head)?.[1], topic = /topic: ?(\d+)/.exec(head)?.[1], to = post && topic ? x.topicPost(topic, post) : undefined;
      return block(((name ? `**${name}** ${to ? `[wrote](/post/${to})` : "wrote"}:\n\n` : "") + text.trim()).split("\n").map((l: string) => (l ? `> ${l}` : ">")).join("\n"));
    });
  }
  return tidy(s);
};
