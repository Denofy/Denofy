/** Words of the interface that the administrators changed. They come before the translations. */
import { db } from "./db.ts";
import { changeWords, languages } from "./i18n.ts";

export const MAX = 2000;
export function load() {
  const all = new Map<string, Record<string, string>>();
  for (const r of db.all("SELECT * FROM own_texts")) { if (!all.has(r.language)) all.set(r.language, {}); all.get(r.language)![r.key] = r.text; }
  changeWords(all);
}
/** Every text that can be changed. Words that depend on a number have several forms and stay as they are. */
export const keys = (): string[] => {
  const found = new Set<string>(), plural = new Set<string>();
  for (const l of languages.values()) for (const [k, v] of Object.entries(l.words)) (typeof v === "string" ? found : plural).add(k);
  return [...found].filter((k) => !plural.has(k)).sort((a, b) => a.localeCompare(b, "en"));
};
export const shipped = (language: string, key: string): string => { const l = languages.get(language)!, w = Object.hasOwn(l.words, key) ? l.words[key] : ""; return typeof w === "string" && w ? w : key; };
export const changed = (language: string): Map<string, string> => new Map(db.all("SELECT key, text FROM own_texts WHERE language = ?", language).map((r) => [r.key, r.text]));

/** Placeholders and tags, sorted. A changed text needs the same ones. */
const marks = (s: string) => (s.match(/\{\d+\}|<\/?\d+\/?>/g) ?? []).sort().join(" ");
/** An empty text goes back to the original. Returns an error message. */
export function change(language: string, key: string, text: string): string {
  if (!languages.has(language) || !keys().includes(key)) return "This text doesn't exist.";
  if (text.length > MAX) return "This text is too long.";
  if (text && marks(text) !== marks(key)) return "Keep all placeholders, such as {0} and <1>…</1>, exactly as they are.";
  if (!text || text === shipped(language, key)) db.run("DELETE FROM own_texts WHERE language = ? AND key = ?", language, key);
  else db.run("INSERT OR REPLACE INTO own_texts VALUES (?, ?, ?)", language, key, text);
  load();
  return "";
}
