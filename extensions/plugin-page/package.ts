/** Finds out what somebody uploaded, and whether other forums could use it. Its code is never run. */
import { API, HttpError, parseTheme, themeFile, tr } from "../../src/extension.ts";
import { weakSpots } from "../../src/style.ts";
import type { Theme } from "../../src/themes.ts";
import { entries, ZipError, type Entry } from "./zip.ts";

export type Kind = "plugin" | "theme";
/** What the code of a plugin seems to do, found by searching for the usual ways to do it. */
export const SIGNS: Record<string, { label: string; find: RegExp }> = {
  network: { label: "Connects to other servers", find: /\bfetch\s*\(|["']node:(?:https?|http2|net|tls|dgram)["']|\bWebSocket\b/ },
  files: { label: "Reads or writes files on the server", find: /["'](?:node:)?fs(?:\/promises)?["']/ },
  programs: { label: "Starts other programs", find: /child_process|worker_threads/ },
  database: { label: "Works with the database", find: /\bdb\s*\.\s*(?:run|all|get|value|exec|tx|put)\b|\.tables\s*\(/ },
  pages: { label: "Adds pages of its own", find: /\bapi\s*\.\s*(?:get|post)\s*\(/ },
  script: { label: "Loads a script in the browsers of visitors", find: /\bapi\s*\.\s*script\s*\(/ },
  hidden: { label: "Builds code while running, which is hard to check", find: /\beval\s*\(|\bnew\s+Function\s*\(/ },
};
/** Stored with every version, so that pages don't have to open the file again. */
export interface Facts { files: number; signs: string[]; needs: string[]; denofy: number; /** Without its CSS, for the small picture. */ look?: Theme }
export interface Package {
  kind: Kind;
  /** The name of its folder. Tells packages of the same kind apart. */
  slug: string;
  name: string; description: string; version: string; homepage: string;
  file: { name: string; data: Buffer };
  facts: Facts;
  /** Nothing that stops it, but worth knowing. */
  warnings: string[];
}
const wrong = (text: string) => new HttpError(422, text);
const MAX_JSON = 200_000, MAX_CSS = 500_000, MAX_CODE = 2_000_000, MAX_SEARCH = 8_000_000;
/** Things that end up in packages by accident and tell strangers too much. */
const SECRET = /(^|\/)(\.env(\.[\w-]+)?|\.git\/.*|\.npmrc|id_(rsa|ed25519|ecdsa)|[^/]+\.(pem|key|p12|pfx|db|sqlite))$/i;

/** The files beside the one that says what it is: at the top, or in the only folder there. */
function find(all: Entry[], name: string): { folder: string; beside: (name: string) => Entry | undefined } | undefined {
  const at = (path: string) => all.find((e) => e.name === path);
  const hits = at(name) ? [""] : all.map((e) => e.name.split("/")).filter((p) => p.length === 2 && p[1] === name).map((p) => `${p[0]}/`);
  if (hits.length > 1) throw wrong("There are several in this file. Upload them one by one.");
  return hits.length ? { folder: hits[0].slice(0, -1), beside: (x) => at(hits[0] + x) } : undefined;
}
function json(data: Buffer, name: string): Record<string, unknown> {
  try {
    const x = JSON.parse(data.toString("utf8").replace(/^\uFEFF/, ""));
    if (typeof x === "object" && x !== null && !Array.isArray(x)) return x;
  } catch { /* said below */ }
  throw wrong(tr`${name} isn't valid JSON. Often a comma is missing, or there is one too many.`);
}
const text = (x: unknown) => typeof x === "string" ? x.replace(/\p{Cc}+/gu, " ").trim() : "";
const SLUG = /^[a-z][a-z0-9-]{0,59}$/;
function version(x: unknown, file: string): string {
  const v = text(x);
  if (!/^\d[\w.+-]{0,39}$/.test(v)) throw wrong(tr`Enter a version in ${file}, for example "version": "1.0.0".`);
  return v;
}

/** Searches the code. A file that is too large for that says so itself. */
function search(all: Entry[]): { signs: string[]; warnings: string[] } {
  const found = new Set<string>(), warnings: string[] = [];
  let left = MAX_SEARCH;
  for (const e of all.filter((e) => /\.(ts|js|mjs|cjs|mts)$/.test(e.name))) {
    let code = "";
    try { code = e.read(Math.max(1, Math.min(MAX_CODE, left))).toString("utf8"); } catch { if (warnings.length < 3) warnings.push(tr`“${e.name}” is too large to be searched.`); continue; }
    left -= code.length;
    for (const [k, x] of Object.entries(SIGNS)) if (x.find.test(code)) found.add(k);
  }
  if (all.some((e) => e.name.includes("node_modules/"))) warnings.push(tr("It contains node_modules. Denofy plugins usually don't need packages."));
  return { signs: Object.keys(SIGNS).filter((k) => found.has(k)), warnings };
}
function plugin(data: Buffer, name: string, all: Entry[], p: NonNullable<ReturnType<typeof find>>): Package {
  const m = json(p.beside("extension.json")!.read(MAX_JSON), "extension.json");
  // Downloads from GitHub have the branch in the name of the folder. Without a folder, the name of the file has to do
  const slug = p.folder ? p.folder.replace(/-(?:main|master)$/, "") : name.replace(/\.zip$/i, "").replace(/[-_ ]v?\d[\w.-]*$/i, "");
  if (!SLUG.test(slug)) throw wrong("Put everything into a folder with a name of small letters, digits and hyphens, for example my-plugin, and pack that folder.");
  if (!p.beside("index.ts")) throw wrong("index.ts is missing beside extension.json.");
  if (m.denofy !== API) throw wrong(tr`It was made for version ${Number(m.denofy) || "?"} of the extension interface, this forum has version ${API}.`);
  if (!text(m.name) || !text(m.description)) throw wrong("Enter a name and a description in extension.json. People see them here.");
  const v = version(m.version, "extension.json"), homepage = text(m.homepage), { signs, warnings } = search(all);
  return { kind: "plugin", slug, name: text(m.name), description: text(m.description).slice(0, 300), version: v, homepage: /^https:\/\/[^\s<>]+$/.test(homepage) ? homepage : "", file: { name: `${slug}-${v}.zip`, data },
    facts: { files: all.length, signs, needs: Array.isArray(m.needs) ? m.needs.map(String).filter((x) => SLUG.test(x)).slice(0, 20) : [], denofy: API }, warnings };
}
/** Whether it came as a folder or as one file: what is stored is the one file every forum can add. */
function theme(x: Record<string, unknown>, count = 1): Package {
  let t;
  try { t = parseTheme(x); } catch (e) { throw wrong((e as Error).message); }
  const slug = t.name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[\s_-]+/g, "-").replace(/^[^a-z]+|-$/g, "").slice(0, 60);
  if (!SLUG.test(slug)) throw wrong("Give the theme a name with Latin letters.");
  // A style that was downloaded as a theme has no version yet
  t.version = version(t.version || "1.0.0", "theme.json");
  const weak = weakSpots(t);
  return { kind: "theme", slug, name: t.name, description: t.description, version: t.version, homepage: "", file: { name: `${slug}-${t.version}.theme.json`, data: Buffer.from(themeFile(t)) },
    facts: { files: count, signs: [], needs: [], denofy: API, look: { ...t, css: "" } }, warnings: weak.length ? [tr`Some text is hard to read: ${weak.slice(0, 4).join(", ")}`] : [] };
}

export function readPackage(file: { name: string; data: Buffer }): Package {
  const { data, name } = file;
  if (data.subarray(0, 2).toString("latin1") !== "PK") {
    if (/\.json$/i.test(name)) return theme(json(data, name));
    throw wrong("Choose a plugin as a ZIP file, or a theme as a ZIP or JSON file.");
  }
  try {
    const all = entries(data).filter((e) => !/^__MACOSX\/|(^|\/)(\.DS_Store|Thumbs\.db)$/.test(e.name)), secret = all.find((e) => SECRET.test(e.name));
    if (secret) throw wrong(tr`“${secret.name}” can contain passwords or private data. Take it out and pack the file again.`);
    const p = find(all, "extension.json");
    if (p) return plugin(data, name, all, p);
    const t = find(all, "theme.json");
    if (!t) throw wrong("There is neither an extension.json nor a theme.json in it.");
    const css = t.beside("theme.css");
    return theme({ ...json(t.beside("theme.json")!.read(MAX_JSON), "theme.json"), ...(css ? { css: css.read(MAX_CSS).toString("utf8") } : {}) }, all.length);
  } catch (e) { throw e instanceof ZipError ? wrong(e.message) : e; }
}
