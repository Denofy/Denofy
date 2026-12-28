/**
 * The catalogue of plugins and themes on another forum, see extensions/plugin-page. Nothing is asked before an administrator wants it.
 * Only the list is fetched, with nothing about this forum, and themes somebody adds here. Themes contain no programs.
 */
import { alert } from "./community.ts";
import { config } from "./config.ts";
import { db } from "./db.ts";
import { listExtensions } from "./extension.ts";
import { logError } from "./errors.ts";
import { download } from "./fetch.ts";
import { tr } from "./i18n.ts";
import { saveSettings, settings } from "./settings.ts";
import { parseTheme, storeTheme, themes } from "./themes.ts";
import { DAY, HOUR } from "./util.ts";

export interface Offer { kind: "plugin" | "theme"; id: string; name: string; summary: string; author: string; version: string; url: string; file: string }
const MOST = 1000, base = () => config.catalogueUrl;
export const host = () => new URL(base()).host;
const line = (x: unknown, max: number) => typeof x === "string" ? x.replace(/\p{Cc}+/gu, " ").trim().slice(0, max) : "";
/** Only addresses of the catalogue itself. */
const own = (x: unknown): string => typeof x === "string" && URL.canParse(x, base()) && new URL(x, base()).origin === new URL(base()).origin ? new URL(x, base()).href : "";
/** Another server wrote this, so everything is checked. */
export function readList(text: string): Offer[] {
  const x = JSON.parse(text);
  if (x?.denofy !== 1 || !Array.isArray(x.items)) throw new Error("This is not a catalogue of Denofy.");
  return x.items.slice(0, MOST).flatMap((i: any): Offer[] => {
    const o: Offer = { kind: i?.kind === "theme" ? "theme" : "plugin", id: line(i?.id, 60), name: line(i?.name, 120), summary: line(i?.summary, 300), author: line(i?.author, 60), version: line(i?.version, 40), url: own(i?.url), file: own(i?.file) };
    return /^[a-z][a-z0-9-]*$/.test(o.id) && o.name && o.url && /^\d/.test(o.version) ? [o] : [];
  });
}
export const offers = (): Offer[] => { try { return JSON.parse(settings().catalogue || "[]"); } catch { return []; } };
export const isOn = () => !!base();

/** Number by number; what isn't a number, such as beta, comes before the finished version. */
export function newer(a: string, b: string): boolean {
  const cut = (v: string) => { const [, n, rest] = /^([\d.]*)(.*)$/.exec(v)!; return { n: n.split(".").map(Number), rest }; }, x = cut(a), y = cut(b);
  for (let i = 0; i < Math.max(x.n.length, y.n.length); i++) { const d = (x.n[i] || 0) - (y.n[i] || 0); if (d) return d > 0; }
  return x.rest !== y.rest && (!x.rest || (!!y.rest && x.rest > y.rest));
}
const named = (name: string) => name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[\s_-]+/g, "-").replace(/^[^a-z]+|-$/g, "").slice(0, 60);
/** What is here and has a newer version there. What came with Denofy is updated together with it. */
export function updates(): { kind: Offer["kind"]; here: string; version: string; offer: Offer }[] {
  const all = offers(), find = (kind: Offer["kind"], id: string, version: string) => all.find((o) => o.kind === kind && o.id === id && !!version && newer(o.version, version));
  return [...listExtensions().filter((x) => !x.official).flatMap((x) => { const offer = find("plugin", x.id, x.version); return offer ? [{ kind: "plugin" as const, here: x.id, version: x.version, offer }] : []; }),
    ...themes().filter((t) => t.source === "upload").flatMap((t) => { const offer = find("theme", named(t.theme.name), t.theme.version); return offer ? [{ kind: "theme" as const, here: t.id, version: t.theme.version, offer }] : []; })];
}

const get = async (address: string, max: number) => { const r = await download(address, { max }); if (r.status !== 200) throw new Error(`The other server answered with ${r.status}.`); return r.body.toString("utf8"); };
/** Returns why it didn't work, or an empty string. */
export async function look(): Promise<string> {
  try {
    const list = readList(await get(`${base()}/list.json`, 2_000_000));
    saveSettings({ catalogue: JSON.stringify(list), catalogueAt: String(Date.now()), catalogueError: "" });
    return "";
  } catch (e) {
    const why = e instanceof SyntaxError ? "This is not a catalogue of Denofy." : (e as Error).message;
    saveSettings({ catalogueAt: String(Date.now()), catalogueError: why.slice(0, 300) });
    return why;
  }
}
/** Once a day, if the administrators want that. They hear of every version once. */
export async function daily(now = Date.now()): Promise<boolean> {
  const s = settings();
  if (s.catalogueCheck !== "1" || !isOn() || now - Number(s.catalogueAt) < (s.catalogueError ? 6 * HOUR : DAY)) return false;
  const why = await look();
  if (why) { logError("Looking into the catalogue", why); return true; }
  const key = (u: { kind: string; here: string; offer: Offer }) => `${u.kind} ${u.here} ${u.offer.version}`, told = new Set(settings().catalogueTold.split("\n")), found = updates(), fresh = found.filter((u) => !told.has(key(u)));
  saveSettings({ catalogueTold: found.map(key).join("\n") });
  if (fresh.length) for (const u of db.all("SELECT u.id FROM users u JOIN groups g ON g.id = u.group_id WHERE g.is_admin = 1 AND u.deleted_at IS NULL"))
    for (const x of fresh.slice(0, 5)) alert(u.id, () => tr`“${x.offer.name}” has a new version: ${x.offer.version}`, x.kind === "theme" ? "/admin/themes" : "/admin/extensions");
  return true;
}
/** Fetches a theme and puts it beside the others, or in the place of the one it updates. Throws with a message for the administrator. */
export async function addThemeFrom(id: string): Promise<string> {
  const o = offers().find((x) => x.kind === "theme" && x.id === id);
  if (!o?.file) throw new Error("This theme isn't in the catalogue any more.");
  let x: unknown;
  try { x = JSON.parse(await get(o.file, 700_000)); } catch (e) { throw e instanceof SyntaxError ? new Error("This is not a theme.") : e; }
  // Not something else under a known name
  if (named(parseTheme(x).name) !== id) throw new Error("This file contains another theme than the catalogue says.");
  return storeTheme(x);
}
