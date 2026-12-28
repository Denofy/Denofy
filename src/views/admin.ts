/** The frame of the administration: the menu at the side, folded on small screens. */
import { areasFor, entryAt, menu } from "../admin-menu.ts";
import { esc, html, raw, Raw } from "../html.ts";
import type { Ctx } from "../http.ts";
import { tr } from "../i18n.ts";
import { icon, layout } from "./layout.ts";
import { isSymbol, symbol } from "../icons.ts";

/** One group is open: the one with this page. The others fold out, also without the script. */
const sections = (c: Ctx) => {
  const now = entryAt(c.path);
  return html`${menu().map((g) => { const pages = g.pages.filter((p) => !p.under && c.access.mayAdmin(areasFor(g, p))), here = pages.some((p) => p === now); return pages.length > 0 && html`<details class="group in-${g.icon}${here ? " now" : ""}"${here && raw(" open")}><summary>${(isSymbol(g.icon) ? symbol(g.icon) : icon(g.icon))}${tr(g.label)}</summary><ul>${pages.map((p) =>
    html`<li><a href="${p.href}"${p === now && raw(' aria-current="page"')}>${tr(p.label)}</a></li>`)}</ul></details>`; })}`;
};

/** Things the search can lead to need an address of their own. */
function anchored(body: Raw): Raw {
  let n = 0;
  return raw(body.s.replace(/(<label class="check">\s*<input type="checkbox")((?![^>]*\sid=)[^>]*\sname="([\w-]+)")|<(h[23])>|(<label>[^<]+<(?:select|input))(?![^>]*\sid=)/g, (_, box, rest, name, h, inner) => box ? `${box} id="c${++n}-${name}"${rest}` : inner ? `${inner} id="in${++n}"` : `<${h} id="part${++n}">`));
}

/** On phones a row of a table becomes a small block, and every value needs the heading of its column beside it. */
const named = (body: Raw): Raw => raw(body.s.replace(/<table\b[^>]*>[\s\S]*?<\/table>/g, (table) => {
  const head = /<thead>([\s\S]*?)<\/thead>/.exec(table);
  if (!head || /colspan|rowspan/.test(table)) return table;
  const names = [...head[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].includes('class="sr"') ? "" : m[1].replace(/<[^>]*>/g, "").trim().replaceAll('"', "&quot;")), at = head.index + head[0].length;
  return table.slice(0, at) + table.slice(at).replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/g, (row) => { let i = 0; return row.replace(/<t[dh]\b/g, (cell) => { const name = names[i++]; return name ? `${cell} data-th="${name}"` : cell; }); });
}));

/** Something new: a button that opens the form. It is open right away if there is nothing else to see, or a mistake to correct. */
export const adder = (label: string, open: unknown, form: Raw): Raw => html`<details class="adder"${!!open && raw(" open")}><summary class="btn">${icon("plus")}${label}</summary>${form}</details>`;
/** The parts of a page that would be too long otherwise. Each has an address of its own, so this works without the script. */
export const tabs = (label: string, all: [string, string][], now: string): Raw => html`<nav class="tabs" aria-label="${label}">${all.map(([href, text]) => html`<a href="${href}"${href === now && raw(' aria-current="page"')}>${text}</a>`)}</nav>`;
/** First page, main menu and widgets are one entry of the menu. */
export const layoutTabs = (now: string): Raw => tabs(tr("Layout"), [["/admin/home", tr("First page")], ["/admin/home/footer", tr("Footer")], ["/admin/menu", tr("Main menu")], ["/admin/widgets", tr("Widgets")]], now);
/** The button of a long form stays in sight. */
export const saveBar = (label: string): Raw => html`<div class="savebar"><button class="btn">${label}</button><span class="hint" data-unsaved hidden>There are changes you haven't saved.</span></div>`;

/** `heading` is off for pages of extensions, which bring their own. */
export function adminPage(c: Ctx, title: string, body: Raw, heading = true): Raw {
  // Some pages repeat their title, which now stands above everything.
  const twice = `<h2>${esc(tr(title))}</h2>`, content = named(anchored(body.s.startsWith(twice) ? raw(body.s.slice(twice.length)) : body));
  if (c.bare) return html`<h1>${tr(title)}</h1>${content}`;
  const now = entryAt(c.path), nav = (cls: string) => html`<nav class="${cls}" aria-label="Administration"><a class="back" href="/">Back to the forum</a>${sections(c)}</nav>`;
  return layout(c, { title: tr`Admin: ${tr(title)}`, admin: true, side: nav("side admin-nav"), body: html`<div class="admin">
    <details class="admin-menu"><summary>${icon("menu")}<span>Administration${now && html`<b>${tr(now.label)}</b>`}</span></summary>${nav("admin-nav panel")}</details>
    <div class="admin-body">${heading && html`<h1>${tr(title)}</h1>`}${content}</div></div>` });
}
