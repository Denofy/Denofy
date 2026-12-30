/** Help for people who write extensions and themes: examples to start from, checking for mistakes, and packing for others. Only used by the command line, see cli.ts. */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, watch, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";
import { config } from "./config.ts";
import { folderOf, linkSource } from "./own-folder.ts";
import { ACCENTS } from "./settings.ts";
import { FONTS, weakSpots } from "./style.ts";
import { missingIn } from "./texts.ts";
import { COLORS, parseTheme, reloadThemes, themeErrors, themeFile } from "./themes.ts";

/** `errors` stop it from working. `hints` are worth a look, but may be fine. */
export interface Report { errors: string[]; hints: string[] }

/* ---------- Examples ---------- */

const examples = fileURLToPath(new URL("./examples/", import.meta.url));
export const EXAMPLES: Record<string, string> = {
  simple: "a text above the forums, with a setting",
  page: "a guestbook: a page with a form, a table, and what data protection needs",
  widget: "a box that counts the days to a date",
  events: "a message to members when something happens",
  member: "something every member can fill in, shown beside their posts",
  script: "a script and a style sheet for browsers",
};
/** Copies an example into a new folder. */
export function createExtension(to: string, id: string, example: string) {
  mkdirSync(to, { recursive: true });
  const put = (name: string, text: string) => writeFileSync(join(to, name), text);
  if (example === "simple") {
    put("extension.json", JSON.stringify({ denofy: 1, name: id, description: "", version: "0.1.0", author: "" }, null, 2) + "\n");
    put("index.ts", 'import { html, type Extension } from "../../src/extension.ts";\n\nexport default {\n  setup(api) {\n    api.settings([{ name: "text", label: "Text", value: "Hello!" }]);\n    api.block("home.top", () => html`<p class="note">${api.option("text")}</p>`);\n  },\n} satisfies Extension;\n');
    return;
  }
  cpSync(join(examples, example), to, { recursive: true });
  // The example is one folder deeper than an extension
  for (const f of readdirSync(to).filter((x) => x.endsWith(".ts"))) put(f, readFileSync(join(to, f), "utf8").replace(/"\.\.\/\.\.\/\.\.\/src\//g, '"../../src/'));
}

/* ---------- Testing, and showing changes at once ---------- */

/** Runs the files *.test.ts of an extension, see testing.ts. Returns the exit code. */
export async function testExtension(id: string): Promise<number> {
  if (process.versions.deno) throw new Error("Tests of extensions need Node.js.");
  if (!process.env.TEST_DATABASE_URL) throw new Error("Tests need a database server and a user who may create databases. Say where, for example TEST_DATABASE_URL=postgres://postgres:password@localhost/postgres. Your forum's own database isn't touched. See https://docs.denofy.com/guide/testing.");
  const folder = folderOf("extensions", id), files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".test.ts") && !/(^|[\\/])node_modules[\\/]/.test(f)).map((f) => join(folder, f));
  if (!files.length) throw new Error(`There are no tests in ${folder}. Their names end in .test.ts.`);
  const broken = folder.startsWith(config.ownDir) ? linkSource() : "";
  if (broken) throw new Error(broken);
  return new Promise((ok, fail) => spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--test", ...files], { stdio: "inherit", env: { ...process.env, EXTENSION: id, NODE_TEST_CONTEXT: undefined } }).on("error", fail).on("exit", (code) => ok(code ?? 1)));
}
/** With npm run dev, themes are read again as soon as a file changes. Extensions restart the forum, which Node.js does by itself. */
export function watchThemes() {
  let timer: NodeJS.Timeout | undefined;
  for (const dir of new Set([join(config.ownDir, "themes"), config.themesDir])) if (existsSync(dir)) {
    watch(dir, { recursive: true }, () => {
      clearTimeout(timer);
      // Editors write a file in several steps
      timer = setTimeout(() => { reloadThemes(); console.log(themeErrors.size ? [...themeErrors].map(([id, e]) => `Theme ${id}: ${e}`).join("\n") : "Themes read again. Reload the page."); }, 100);
    }).on("error", () => { /* the folder is gone */ }).unref();
  }
}

/* ---------- Checking ---------- */

/** Never part of a package. Tests are for whoever writes the extension. */
const LEFT_OUT = /\.test\.ts$|^(\.DS_Store|Thumbs\.db|\.git|\.github|\.gitignore|\.vscode|\.idea|node_modules)$/;
/** Things that tell strangers too much. The same as in extensions/plugin-page/package.ts. */
const SECRET = /(^|\/)(\.env(\.[\w-]+)?|\.npmrc|id_(rsa|ed25519|ecdsa)|[^/]+\.(pem|key|p12|pfx|db|sqlite))$/i;
/** Paths of all files, without links. */
function filesOf(folder: string): string[] {
  const out: string[] = [], walk = (at: string) => {
    for (const f of readdirSync(at, { withFileTypes: true })) {
      if (LEFT_OUT.test(f.name)) continue;
      if (f.isDirectory()) walk(join(at, f.name)); else if (f.isFile()) out.push(relative(folder, join(at, f.name)).replaceAll("\\", "/"));
    }
  };
  walk(folder);
  return out.sort();
}
const some = (list: string[], most = 5) => list.slice(0, most).join(", ") + (list.length > most ? ` and ${list.length - most} more` : "");
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
function readJson(path: string, name: string, r: Report): Record<string, unknown> | undefined {
  if (!existsSync(path)) { r.errors.push(`${name} is missing.`); return undefined; }
  try { const x = JSON.parse(readFileSync(path, "utf8")); if (isObject(x)) return x; r.errors.push(`${name} has to be an object in { }.`); }
  catch (e) { r.errors.push(`${name} isn't valid JSON: ${(e as Error).message}`); }
  return undefined;
}
const isVersion = (x: unknown) => typeof x === "string" && /^\d[\w.+-]{0,39}$/.test(x);
/** What people see in the list, and what the catalogue asks for. */
function identity(m: Record<string, unknown>, file: string, r: Report) {
  for (const k of ["name", "description", "author"]) if (typeof m[k] !== "string" || !m[k].trim()) r.hints.push(`${file}: “${k}” is empty. Fill it in before you share this.`);
  if (!isVersion(m.version)) r.hints.push(`${file}: “version” should look like "1.0.0". Without it, nobody hears about updates.`);
}
/** Names that code takes from src/extension.ts, without types. */
const imported = (code: string): string[] => [...code.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*["'][^"']*\/src\/extension\.ts["']/g)]
  .flatMap((m) => m[1].replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "").split(",")).map((x) => x.trim()).filter((x) => x && !x.startsWith("type ")).map((x) => x.split(/\s+as\s+/)[0]);

/** Looks for the usual mistakes, without running any code of the extension. */
export async function checkExtension(id: string): Promise<Report> {
  const E = await import("./extension.ts"), folder = folderOf("extensions", id), r: Report = { errors: [], hints: [] }, m = readJson(join(folder, "extension.json"), "extension.json", r);
  if (m) {
    if (m.denofy !== E.API) r.errors.push(`extension.json: “denofy” has to be ${E.API}, the version of the extension interface.`);
    identity(m, "extension.json", r);
    if (m.homepage && !/^https:\/\//.test(String(m.homepage))) r.hints.push("extension.json: “homepage” has to begin with https://, or it isn't shown.");
    if (m.since !== undefined && !/^\d+\.\d+\.\d+$/.test(String(m.since))) r.errors.push('extension.json: “since” is the oldest version of Denofy it works with, for example "0.11.0".');
    if (m.needs !== undefined && !Array.isArray(m.needs)) r.errors.push('extension.json: “needs” is a list, for example ["word-filter"].');
    else for (const x of (m.needs as unknown[] | undefined) ?? []) if (!E.exists(String(x))) r.hints.push(`extension.json: it needs “${x}”, which isn't installed here.`);
  }
  if (!existsSync(join(folder, "index.ts"))) { r.errors.push("index.ts is missing."); return r; }
  const files = filesOf(folder), sources = files.filter((f) => /^(?!public\/).*\.ts$/.test(f)).map((name) => ({ name, code: readFileSync(join(folder, name), "utf8") })), all = sources.map((s) => s.code).join("\n");
  let readable = true;
  // Deno doesn't have it
  const strip = (nodeModule as { stripTypeScriptTypes?: (code: string) => string }).stripTypeScriptTypes;
  for (const { name, code } of sources) {
    if (strip) try { strip(code); } catch (e) { readable = false; r.errors.push(`${name}: ${(e as Error).message.trim().split("\n")[0]}`); }
    for (const x of imported(code)) if (!Object.hasOwn(E, x)) r.errors.push(`${name}: src/extension.ts has no “${x}”. If it is a type, write “type ${x}”.`);
    const inside = [...new Set([...code.matchAll(/["'](?:\.\.\/)+src\/([\w/-]+\.ts)["']/g)].map((x) => x[1]).filter((x) => x !== "extension.ts"))];
    if (inside.length) r.hints.push(`${name}: it uses ${some(inside)} from src/, which can change with any update. Only src/extension.ts stays the same.`);
  }
  if (!/\bexport\s+default\b/.test(sources.find((s) => s.name === "index.ts")!.code)) r.errors.push("index.ts: “export default { setup(api) { … } }” is missing.");
  for (const x of all.matchAll(/\.\s*(style|script)\(\s*["']([^"']+)["']/g)) if (!files.includes(`public/${x[2]}`)) r.errors.push(`public/${x[2]} is missing, but api.${x[1]} loads it.`);
  const unserved = files.filter((f) => f.startsWith("public/") && !E.isServed(f.slice(7)));
  if (unserved.length) r.hints.push(`Browsers don't get ${some(unserved)}. Files have to be directly in public/ and end in .css, .js, .svg, .png, .webp or .woff2.`);
  if (/\b(?:CREATE|ALTER) TABLE\b[^"`]*\b(?:REFERENCES\s+users|user_id)\b/i.test(all) && !/\.\s*personal\(/.test(all)) r.hints.push("It stores something about members, but doesn't call api.personal. Then their data is neither exported nor deleted with the account. ON DELETE CASCADE isn't enough, because the forum keeps an empty account.");
  if (/\.\s*post\(\s*["'`]/.test(all) && !/\bc\.(?:need\w*\(|user\b|access\b)/.test(all)) r.hints.push("It has addresses for forms, but never asks who is there. Begin with c.need(), c.needConfirmed() or c.needAdmin().");
  const secrets = files.filter((f) => SECRET.test(f));
  if (secrets.length) r.hints.push(`${some(secrets)} can contain passwords or private data. It can't be packed like that.`);
  if (readable) for (const f of files) {
    const code = /^languages\/([\w-]+)\.json$/.exec(f)?.[1];
    if (!code || !readJson(join(folder, f), f, r)) continue;
    // What the forum translates itself counts as unused there, but is no mistake
    const { missing, broken, ...x } = missingIn(id, code, folder), unused = x.unused.filter((t) => !all.includes(t)), quoted = (l: string[]) => some(l.map((x) => `“${x}”`), 3);
    if (missing.length) r.hints.push(`${f}: not translated: ${quoted(missing)}`);
    if (broken.length) r.hints.push(`${f}: placeholders such as {0} don't match: ${quoted(broken)}`);
    if (unused.length) r.hints.push(`${f}: no longer used: ${quoted(unused)}`);
  }
  return r;
}

const CHOICES: Record<string, string[]> = { layout: ["side", "top"], header: ["plain", "color"], posts: ["flow", "column"], scheme: ["both", "light", "dark"] };
const FIELDS = ["denofy", "name", "description", "author", "version", ...Object.keys(CHOICES), "light", "dark", "variants", "font", "fontHeads", "corners"];
/** The forum ignores what it doesn't know, so that typing errors go unnoticed. Here they are named. */
export function checkTheme(id: string): Report {
  const folder = folderOf("themes", id), r: Report = { errors: [], hints: [] }, t = readJson(join(folder, "theme.json"), "theme.json", r);
  if (!t) return r;
  const file = join(folder, "theme.css"), css = existsSync(file) ? readFileSync(file, "utf8") : "";
  try {
    const weak = weakSpots(parseTheme({ ...t, css }));
    if (weak.length) r.hints.push(`Hard to read, at least 4.5 is needed: ${some(weak, 8)}`);
  } catch (e) { r.errors.push((e as Error).message); }
  identity(t, "theme.json", r);
  const odd = Object.keys(t).filter((k) => !FIELDS.includes(k));
  if (odd.length) r.hints.push(`theme.json: unknown and ignored: ${some(odd)}`);
  for (const [k, list] of Object.entries(CHOICES)) if (t[k] !== undefined && !list.includes(t[k] as string)) r.hints.push(`theme.json: “${k}” has to be ${list.join(" or ")}.`);
  for (const k of ["font", "fontHeads"]) if (t[k] && !Object.hasOwn(FONTS, String(t[k]))) r.hints.push(`theme.json: “${k}” has to be one of ${Object.keys(FONTS).filter((x) => x && x !== "own").join(", ")}, or empty.`);
  if (t.corners !== undefined && !(Number.isInteger(t.corners) && Number(t.corners) >= 0 && Number(t.corners) <= 32)) r.hints.push("theme.json: “corners” has to be a whole number from 0 to 32.");
  const variants = isObject(t.variants) ? t.variants : {}, colors = (x: Record<string, unknown>, at: string) => {
    for (const k of ["light", "dark"]) if (isObject(x[k])) for (const n of Object.keys(x[k])) if (!(COLORS as readonly string[]).includes(n)) r.hints.push(`theme.json: there is no colour “${n}” (${at}${k}).`);
  };
  colors(t, "");
  for (const [k, v] of Object.entries(variants)) { if (!Object.hasOwn(ACCENTS, k)) r.hints.push(`theme.json: there is no variant “${k}”. Possible are ${Object.keys(ACCENTS).filter(Boolean).join(", ")}.`); if (isObject(v)) colors(v, `${k}, `); }
  const names = (s: string) => [...s.matchAll(/--[\w-]+/g)].map((x) => x[0]), known = new Set([...names(readFileSync(join(config.publicDir, "style.css"), "utf8")), ...[...css.matchAll(/(--[\w-]+)\s*:/g)].map((x) => x[1]), ...COLORS.map((x) => `--${x}`)]);
  const lost = [...new Set([...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map((x) => x[1]))].filter((x) => !known.has(x));
  if (lost.length) r.hints.push(`theme.css: these variables don't exist: ${some(lost)}`);
  return r;
}

/* ---------- Packing ---------- */

/** A ZIP file. Always the same for the same content. */
export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), packed = deflateRawSync(f.data, { level: 9 }), small = packed.length < f.data.length, data = small ? packed : f.data, head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(0x0800, 2); head.writeUInt16LE(small ? 8 : 0, 4); head.writeUInt16LE(0, 6); head.writeUInt16LE(0x21, 8); // 1 January 1980
    head.writeUInt32LE(crc32(f.data), 10); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(f.data.length, 18); head.writeUInt16LE(name.length, 22);
    const entry = Buffer.alloc(20); // comment, disk, attributes, place
    entry.writeUInt32LE((0o100644 << 16) >>> 0, 6); entry.writeUInt32LE(at, 10);
    parts.push(Buffer.from("504b0304", "hex"), head, name, data);
    list.push(Buffer.concat([Buffer.from("504b01021403", "hex"), head, entry.subarray(0, 14), name]));
    at += 30 + name.length + data.length;
  }
  const table = Buffer.concat(list), end = Buffer.alloc(22);
  end.write("504b0506", "hex"); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(table.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, table, end]);
}
/** What others can put into own/extensions/, or upload to a catalogue. */
export function packExtension(id: string): { name: string; data: Buffer } {
  const folder = folderOf("extensions", id), m = JSON.parse(readFileSync(join(folder, "extension.json"), "utf8")), files = filesOf(folder), secret = files.filter((f) => SECRET.test(f));
  if (secret.length) throw new Error(`${some(secret)} can contain passwords or private data. Take it out first.`);
  if (!isVersion(m.version)) throw new Error('Enter a version in extension.json, for example "1.0.0".');
  if (typeof m.name !== "string" || !m.name.trim() || typeof m.description !== "string" || !m.description.trim()) throw new Error("Enter a name and a description in extension.json. Others see them first.");
  return { name: `${id}-${m.version}.zip`, data: zip(files.map((f) => ({ name: `${id}/${f}`, data: readFileSync(join(folder, f)) }))) };
}
/** The single file that every forum can add under Admin, Themes. */
export function packTheme(id: string): { name: string; data: Buffer } {
  const folder = folderOf("themes", id), css = join(folder, "theme.css"), t = parseTheme({ ...JSON.parse(readFileSync(join(folder, "theme.json"), "utf8")), ...(existsSync(css) ? { css: readFileSync(css, "utf8") } : {}) });
  if (!isVersion(t.version)) throw new Error('Enter a version in theme.json, for example "1.0.0".');
  return { name: `${id}-${t.version}.theme.json`, data: Buffer.from(themeFile(t)) };
}
