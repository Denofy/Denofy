/** How emails look. The text comes from mails.ts and stays the same: programs that show no design get it as it is. */
import { config } from "./config.ts";
import { db } from "./db.ts";
import { html, raw, type Raw } from "./html.ts";
import { language, tr } from "./i18n.ts";
import { settings, type Settings } from "./settings.ts";
import { asset, FONTS, lookAsTheme, palette } from "./style.ts";
import { DEFAULT_THEME, theme, type Colors } from "./themes.ts";

export type LetterLook = Pick<Settings, "mailFormat" | "mailColors" | "mailBar" | "mailButton" | "mailHeader" | "mailLogo" | "mailCorners" | "mailFooter">;

/** The colours of the forum, or two of their own, for light and dark. */
function colorsFor(s: LetterLook): { day: Required<Colors>; night: Required<Colors>; corners: number; header: string; font: string } {
  const base = theme(DEFAULT_THEME), t = lookAsTheme();
  let day = { ...base.light, ...t.light } as Required<Colors>, night = { ...base.dark, ...t.dark } as Required<Colors>;
  if (t.scheme === "dark") day = night; else if (t.scheme === "light") night = day;
  if (s.mailColors === "own") {
    const p = palette(s.mailBar, s.mailButton, { light: day, dark: night }), night2 = night === day ? p.day : p.night;
    day = { ...day, bar: p.bar, accent: p.day, btn: p.day, btnink: "#ffffff" };
    night = { ...night, bar: p.bar, accent: night2, btn: night2, btnink: night2 === p.day ? "#ffffff" : "#0d1a15" };
  }
  return { day, night, corners: s.mailCorners === "" ? t.corners : Number(s.mailCorners), header: s.mailHeader || t.header,
    font: (FONTS[t.font]?.[1] || FONTS.standard[1]).replace(/^Geist, /, "") };
}
/** Mail programs don't show SVG, so the name appears instead. */
export const logoFits = () => { const mime = db.value("SELECT mime FROM assets WHERE name = 'logo'"); return !!mime && mime !== "image/svg+xml"; };

/* ---------- From text to parts ---------- */

const own = (url: string) => url.startsWith(`${config.siteUrl}/`);
const LINK = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/;
const LABELS: Record<string, string> = { confirm: "Confirm address", reset: "Choose a new password", forgot: "Reset password", contact: "Contact", mod: "Moderation" };
const labelOf = (url: string) => tr(LABELS[url.slice(config.siteUrl.length + 1).split("/")[0]] ?? "Open");

interface Parts { hello: string; blocks: string[]; small: string[] }
/** Takes the greeting and the name at the end out of the text, because the design has places for them. */
function partsOf(text: string): Parts {
  const all = text.trim().split(/\n{2,}/), sign = all.lastIndexOf(`${settings().name}\n${config.siteUrl}/`);
  const hello = /^[^\n]{1,80},$/.test(all[0]) ? all.shift()! : "", end = sign < 0 ? all.length : sign - (hello ? 1 : 0);
  const body = all.slice(0, end), about = (b: string) => b.includes(`${config.siteUrl}/account/notifications`);
  return { hello, blocks: body.filter((b) => !about(b)), small: [...body.filter(about), ...all.slice(sign < 0 ? end : end + 1)] };
}

/** The letter as a page for mail programs: tables and styles in every element, because many of them know nothing else. `scheme` is for the preview. */
export function letterHtml(subject: string, text: string, s: LetterLook = settings(), scheme?: "light" | "dark"): string {
  const { day, night, corners, header, font } = colorsFor(s), c = scheme === "dark" ? night : day, name = settings().name, site = `${config.siteUrl}/`;
  const { hello, blocks, small } = partsOf(text);
  const a = (url: string, label: string) => html`<a href="${url}" class="m-link" style="color:${c.accent};text-decoration:underline;overflow-wrap:anywhere">${label}</a>`;
  const rich = (line: string): Raw => {
    // “Your report: https://…” becomes a link with these words, but only to the forum itself. Other addresses stay visible
    const named = /^(.*[.!?] )?(.+): (\S+)$/.exec(line);
    if (named && own(named[3]) && !/https?:/.test(named[2])) return html`${named[1] ?? ""}${a(named[3], named[2])}`;
    return html`${line.split(LINK).map((x, i) => i % 2 ? a(x, x) : x)}`;
  };
  const lines = (l: string[]) => html`${l.map((x, i) => html`${i > 0 && raw("<br>")}${rich(x)}`)}`;
  const p = (l: string[]) => html`<p style="margin:0 0 16px">${lines(l)}</p>`;
  const button = (url: string) => html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td class="m-btn" bgcolor="${c.btn}" style="background:${c.btn};border-radius:${Math.min(corners, 10)}px"><a href="${url}" class="m-btn" style="display:inline-block;padding:12px 24px;font-weight:600;color:${c.btnink};text-decoration:none">${labelOf(url)}</a></td></tr></table>${
    /\/(?:confirm|reset)\//.test(url) && html`<p class="m-soft" style="margin:0 0 16px;font-size:13px;color:${c.soft}">${tr("If the button doesn't work, open this address:")}<br>${a(url, url)}</p>`}`;
  const item = (title: string, more: string[], url: string) => html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="m-line" style="padding:14px 0;border-top:1px solid ${c.line}"><a href="${url}" class="m-link" style="font-weight:600;color:${c.accent};text-decoration:none">${title}</a>${more.length > 0 && html`<br><span class="m-soft" style="font-size:14px;color:${c.soft}">${more.join(" ")}</span>`}</td></tr></table>`;
  const block = (b: string): Raw => {
    const l = b.split("\n"), last = l.at(-1)!;
    if (!own(last) || /\s/.test(last)) return p(l);
    if (l.length === 1) return button(last);
    return l[0].endsWith(":") ? html`${p(l.slice(0, -1))}${button(last)}` : item(l[0], l.slice(1, -1), last);
  };
  const bar = header === "color", logo = s.mailLogo === "1" && logoFits() ? config.siteUrl + asset("logo") : "";
  const top = header !== "none" && html`<tr><td class="${bar ? "m-bar" : "m-line"}" style="padding:20px 32px;${bar ? `background:${c.bar}` : `border-bottom:1px solid ${c.line}`}"><a href="${site}" class="${bar ? "" : "m-ink"}" style="font-size:18px;font-weight:700;text-decoration:none;color:${bar ? "#ffffff" : c.ink}">${logo ? html`<img src="${logo}" alt="${name}" height="36" style="display:block;height:36px;width:auto;max-width:100%;border:0">` : name}</a></td></tr>`;
  const footer = s.mailFooter.trim();
  const dark = !scheme && night !== day ? `@media (prefers-color-scheme: dark) { .m-page { background: ${night.sunk} !important; } .m-card { background: ${night.panel} !important; border-color: ${night.line} !important; }
.m-ink { color: ${night.ink} !important; } .m-soft { color: ${night.soft} !important; } .m-line { border-color: ${night.line} !important; } .m-link { color: ${night.accent} !important; }
.m-bar { background: ${night.bar} !important; } .m-btn { background: ${night.btn} !important; color: ${night.btnink} !important; } }` : "";
  const short = (blocks.find((b) => !/^https?:/.test(b)) ?? "").split("\n")[0].slice(0, 140);
  return "<!DOCTYPE html>\n" + html`<html lang="${language()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="${scheme ?? (night === day ? "light" : "light dark")}"><title>${subject}</title>
<style>${raw(`@media (max-width: 480px) { .m-pad { padding-left: 20px !important; padding-right: 20px !important; } }\n${dark}`)}</style></head>
<body class="m-page" style="margin:0;padding:0;background:${c.sunk}"><div style="display:none;max-height:0;overflow:hidden">${short}</div>
<table role="presentation" class="m-page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${c.sunk}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="m-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${c.panel};border:1px solid ${c.line};border-radius:${corners}px;border-collapse:separate;overflow:hidden;font-family:${font};font-size:16px;line-height:1.55;text-align:left">
${top}<tr><td class="m-pad m-ink" style="padding:28px 32px 16px;color:${c.ink}">${hello && html`<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${hello}</h1>`}${blocks.map(block)}</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;font-family:${font};font-size:13px;line-height:1.55"><tr><td class="m-pad m-soft" align="center" style="padding:20px 32px;color:${c.soft}">${small.map((b) => p(b.split("\n")))}
${footer && p(footer.split("\n"))}<p style="margin:0">${a(site, name)}</p></td></tr></table></td></tr></table></body></html>`.s;
}
/** The same for programs that only show text. */
export const letterText = (text: string, s: LetterLook = settings()) => s.mailFooter.trim() ? `${text.trimEnd()}\n\n${s.mailFooter.trim()}\n` : text;
