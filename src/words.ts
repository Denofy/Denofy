/** Prepares the words posts are found by, see search.ts. Must not import db.ts: restoring a backup needs this, too. */
import type { Kind } from "./dialect.ts";

const LONGEST = 60;
export const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
export const wordsOf = (text: string): string[] => (fold(text).match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.slice(0, LONGEST));
/** MySQL leaves out words with less than three letters. */
export const padded = (w: string) => w.padEnd(3, "_");

/** For PostgreSQL: every word with its places. Between title and body is a gap, so that no phrase reaches from one into the other. */
function vector(title: string, body: string): string {
  const places = new Map<string, string[]>();
  let at = 0;
  const add = (words: string[], weight: string) => { for (const w of words) { const list = places.get(w), p = `${Math.min(++at, 16383)}${weight}`; if (!list) places.set(w, [p]); else if (list.length < 200) list.push(p); } };
  add(wordsOf(title), "A"); at += 10; add(wordsOf(body), "");
  let size = 0;
  // More than a million bytes don't fit
  return [...places].map(([w, p]) => `'${w}':${p.join(",")}`).filter((x) => (size += Buffer.byteLength(x)) < 900_000).join(" ");
}
/** The columns of post_search that every database wants in its own way. */
export const wordColumns = (kind: Kind) => kind === "postgres" ? ["words"] : ["title_words", "body_words"];
export const wordValues = (kind: Kind, title: string, body: string) => kind === "postgres" ? [vector(title, body)] : [title, body].map((x) => wordsOf(x).map(padded).join(" "));
