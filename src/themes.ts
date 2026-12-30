/**
 * Themes: colours, fonts, corners, layout and CSS under one name. They contain no code, so trying one is safe.
 * They come from the folder themes/, from a file an administrator uploaded, or from an extension.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { db } from "./db.ts";
import { logError } from "./errors.ts";
import type { Undo } from "./hooks.ts";
import { tr } from "./i18n.ts";
import { folderOf, foldersIn } from "./own-folder.ts";
import { ACCENTS } from "./settings.ts";

export const THEME_FORMAT = 1;
export const DEFAULT_THEME = "modern";
/** The colours a theme can set, see https://docs.denofy.com/reference/themes. */
export const COLORS = ["bg", "panel", "sunk", "ink", "soft", "line", "accent", "wash", "btn", "btnink", "mark", "tally", "bad", "badwash", "bar"] as const;
export type Colors = Partial<Record<(typeof COLORS)[number], string>>;
export interface Theme {
  name: string; description: string; author: string; version: string;
  /** Menu and forums at the side, or a menu in the header only. */
  layout: "side" | "top";
  /** A header in the colour `bar`, or one like the panels. */
  header: "plain" | "color";
  /** Who wrote a post: above the text, or in a column of its own. */
  posts: "flow" | "column";
  scheme: "both" | "light" | "dark";
  light: Colors; dark: Colors;
  /** The same theme in other colours, under a name from ACCENTS. What a variant leaves out stays as it is. */
  variants: Record<string, Pick<Theme, "light" | "dark">>;
  font: string; fontHeads: string; corners: number;
  css: string;
}
export type Source = "folder" | "upload" | "extension";
export const MAX_CSS = 100_000;

/** What is wrong with a style sheet, or an empty string. */
export function cssProblem(css: string): string {
  if (css.length > MAX_CSS) return "That is too much CSS.";
  let open = 0;
  for (const x of css.replace(/\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, "")) { if (x === "{") open++; else if (x === "}" && --open < 0) break; }
  return open || /\/\*(?![\s\S]*\*\/)/.test(css) ? "A bracket or comment isn't closed. Nothing was saved." : "";
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const unescaped = (css: string) => css.replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, (_, h, other) => { const n = parseInt(h, 16); return other ?? (n && n <= 0x10ffff ? String.fromCodePoint(n) : ""); });
/**
 * Whether CSS could load something from another site. Reads it as browsers do: with escapes and line breaks inside addresses, and strings end with their line.
 * What only looks like a comment here could be code for a browser, so a comment that could load something counts, too.
 */
export function loadsForeign(css: string): boolean {
  const plain = unescaped(css.replace(/"(?:\\[\s\S]|[^"\\\n\r\f])*"?|'(?:\\[\s\S]|[^'\\\n\r\f])*'?|url\(\s*(?!["'\s)])(?:\\[\s\S]|[^)\\])*\)|\/\*[\s\S]*?\*\//gi, (x) => x.startsWith("/*") && !/(?:url|src|image|image-set)\s*\(|@import/i.test(unescaped(x)) ? "" : x))
    .replace(/[\u0000-\u001f]/g, "").replaceAll("http://www.w3.org/", "");
  // Some addresses of the forum itself lead elsewhere, such as /picture?url=…, so only places with files are fine
  return /[\\/]{2}|https?:|@import|\b(?:url|src)\((?!["'\s]*(?:data:|#|\/(?:static|asset|file|ext)\/))|[\\/](?:\.|%2e){2}/i.test(plain)
    || (/image-set\(/i.test(plain) && /["'\\/](?:picture|download|login)[?/]/i.test(plain));
}

/** Checks everything, because the text ends up in style sheets and pages. Throws with a message for the administrator. */
export function parseTheme(x: unknown): Theme {
  if (!isObject(x) || typeof x.name !== "string" || !x.name.trim()) throw new Error("This is not a theme.");
  if (x.denofy !== THEME_FORMAT) throw new Error("This theme was made for another version of Denofy.");
  const text = (k: string, max: number) => typeof x[k] === "string" ? (x[k] as string).replace(/\p{Cc}+/gu, " ").trim().slice(0, max) : "";
  const colors = (k: "light" | "dark", from = x): Colors => {
    const all = isObject(from[k]) ? from[k] : {};
    return Object.fromEntries(COLORS.filter((n) => all[n] !== undefined).map((n) => {
      if (typeof all[n] !== "string" || !/^#[0-9a-f]{6}$/i.test(all[n])) throw new Error(tr`The colour “${n}” must look like #1a2b3c.`);
      return [n, all[n].toLowerCase()];
    }));
  };
  const css = typeof x.css === "string" ? x.css : "", wrong = cssProblem(css);
  if (wrong) throw new Error(wrong);
  // Whoever only visits a page must not be announced to other sites.
  if (loadsForeign(css)) throw new Error("Themes can't load anything from other sites.");
  return {
    name: text("name", 40), description: text("description", 200), author: text("author", 80), version: text("version", 20),
    layout: x.layout === "top" ? "top" : "side", header: x.header === "color" ? "color" : "plain", posts: x.posts === "column" ? "column" : "flow", scheme: x.scheme === "light" || x.scheme === "dark" ? x.scheme : "both",
    light: colors("light"), dark: colors("dark"), variants: Object.fromEntries(Object.entries(isObject(x.variants) ? x.variants : {}).flatMap(([k, v]) => Object.hasOwn(ACCENTS, k) && isObject(v) ? [[k, { light: colors("light", v), dark: colors("dark", v) }]] : [])), font: text("font", 20), fontHeads: text("fontHeads", 20),
    corners: Number.isInteger(x.corners) && (x.corners as number) >= 0 && (x.corners as number) <= 32 ? x.corners as number : 12, css,
  };
}
/** As a file to share. */
export const themeFile = (t: Theme) => JSON.stringify({ denofy: THEME_FORMAT, ...t }, null, 2) + "\n";

const FALLBACK = parseTheme({ denofy: THEME_FORMAT, name: "Standard" });
const all = new Map<string, { theme: Theme; source: Source }>();
export const themeErrors = new Map<string, string>();

/** Reads the folder and the uploaded themes again, so that work on a theme shows without a restart. */
export function reloadThemes() {
  for (const [id, x] of all) if (x.source !== "extension") all.delete(id);
  themeErrors.clear();
  const add = (id: string, source: Source, read: () => unknown) => {
    try { if (!all.has(id)) all.set(id, { theme: parseTheme(read()), source }); } catch (e) { themeErrors.set(id, (e as Error).message); logError(`Theme ${id}`, e); }
  };
  const folders = foldersIn("themes").sort((a, b) => Number(b === DEFAULT_THEME) - Number(a === DEFAULT_THEME) || (a < b ? -1 : 1));
  for (const id of folders) {
    const file = join(folderOf("themes", id), "theme.json"), css = join(folderOf("themes", id), "theme.css");
    add(id, "folder", () => ({ ...JSON.parse(readFileSync(file, "utf8")), ...(existsSync(css) ? { css: readFileSync(css, "utf8") } : {}) }));
  }
  for (const r of db.all("SELECT id, data FROM themes ORDER BY created_at")) add(r.id, "upload", () => JSON.parse(r.data));
}
reloadThemes();

export const themes = () => [...all].map(([id, x]) => ({ id, ...x }));
export const hasTheme = (id: string) => all.has(id);
export const theme = (id: string): Theme => (config.safeMode ? undefined : all.get(id)?.theme) ?? all.get(DEFAULT_THEME)?.theme ?? FALLBACK;

/** For extensions. */
export function addTheme(id: string, x: unknown): Undo {
  const entry = { theme: parseTheme(x), source: "extension" as const };
  if (!/^[a-z][a-z0-9-]*$/.test(id) || all.has(id)) throw new Error(`There is already a theme “${id}”, or the name isn't possible.`);
  all.set(id, entry);
  return () => { if (all.get(id) === entry) all.delete(id); };
}
/** Stores a theme from a file. One with the same name that was uploaded before is replaced. Returns its id. */
export function storeTheme(x: unknown): string {
  const t = parseTheme(x), base = "own-" + (t.name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[\s_-]+/g, "-").slice(0, 40) || "theme");
  // Different names can lead to the same letters, and names in other scripts to none at all
  const same = [...all].find(([, e]) => e.source === "upload" && e.theme.name === t.name)?.[0], taken = (id: string) => all.has(id) || !!db.get("SELECT 1 FROM themes WHERE id = ?", id);
  let id = same ?? base;
  for (let n = 2; !same && taken(id); n++) id = `${base}-${n}`;
  db.run("INSERT INTO themes VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET data = ?2", id, themeFile(t), Date.now());
  reloadThemes();
  return id;
}
export function removeTheme(id: string): boolean {
  const gone = db.run("DELETE FROM themes WHERE id = ?", id).changes > 0;
  if (gone) reloadThemes();
  return gone;
}
