/**
 * What posts are found by. The words are stored without accents and in small letters, prepared here, so that
 * PostgreSQL, MySQL and MariaDB find the same. In MySQL, words are found once the change is saved for good.
 */
import { db, type Row } from "./db.ts";
import { fold, padded, wordColumns, wordsOf, wordValues } from "./words.ts";

export { fold, wordsOf };

export interface Term { /** More than one belong together, in this order. */ words: string[]; /** Longer words that begin like this fit, too. */ start: boolean }
export interface Match { all: Term[]; not: Term[]; /** One of them is enough. */ any?: boolean; titles?: boolean }

/* ---------- Storing ---------- */

export const put = (id: number, title: string, body: string) => {
  const values = wordValues(db.kind, title, body), row = Object.fromEntries(wordColumns(db.kind).map((c, i) => [c, values[i]]));
  db.put("post_search", ["post_id"], { post_id: id, title, body, ...row });
};
export function change(id: number, x: { title?: string; body?: string }) {
  const old = db.get("SELECT title, body FROM post_search WHERE post_id = ?", id);
  if (old) put(id, x.title ?? old.title, x.body ?? old.body);
}
export const remove = (id: number) => db.run("DELETE FROM post_search WHERE post_id = ?", id);

/* ---------- Finding ---------- */

/** Words, "exact phrases" and -excluded words. Nothing if there is nothing to look for. */
export function matchFor(q: string, titles = false): Match | undefined {
  const all: Term[] = [], not: Term[] = [];
  for (const m of [...q.toLowerCase().replace(/[„“”«»]/g, '"').matchAll(/(?<=^|\s)(-?)(?:"([^"]*)"|([^\s"]+))/g)].slice(0, 12)) {
    const words = wordsOf(m[2] ?? m[3]);
    if (!words.length) continue;
    // A phrase stays together. In e-mail or v1.2 the parts can stand anywhere, as in any other search
    if (m[1]) not.push({ words, start: false });
    else if (m[2] !== undefined) all.push({ words, start: false });
    else all.push(...words.map((w) => ({ words: [w], start: w.length > 2 }))); // "a…" would be nearly every post
  }
  return all.length ? { all: all.slice(0, 12), not, titles } : undefined;
}

/** Only letters and digits get here, see wordsOf, so nothing in it can have a meaning of its own. */
function pg(m: Match): string {
  const term = (t: Term) => `(${t.words.map((w) => `'${w}'${t.start || m.titles ? `:${t.start ? "*" : ""}${m.titles ? "A" : ""}` : ""}`).join(" <-> ")})`;
  return `(${m.all.map(term).join(m.any ? " | " : " & ")})${m.not.map((t) => ` & !${term(t)}`).join("")}`;
}
const my = (t: Term) => t.start ? `${padded(t.words[0])}*` : `"${t.words.map(padded).join(" ")}"`;

/** Conditions and order for a query with the table post_search as `s`. */
export function sqlFor(m: Match): { where: string; score: string; whereValues: string[]; scoreValues: string[] } {
  if (db.kind === "postgres") return { where: `${m.titles ? "ts_filter(s.words, '{a}')" : "s.words"} @@ CAST(? AS TSQUERY)`, score: "ts_rank('{0.17, 0.17, 0.17, 1}', s.words, CAST(? AS TSQUERY), 1)", whereValues: [pg(m)], scoreValues: [pg({ ...m, not: [] })] };
  const words = m.all.map(my).join(" "), wanted = [...m.all.map((t) => (m.any ? "" : "+") + my(t)), ...m.not.map((t) => `-${my(t)}`)].join(" ");
  // Going through the texts as well takes far too long in large forums, and for titles they don't matter
  if (m.titles) return { where: "MATCH (s.title_words) AGAINST (? IN BOOLEAN MODE)", score: "MATCH (s.title_words) AGAINST (? IN BOOLEAN MODE)", whereValues: [wanted], scoreValues: [words] };
  return { where: "MATCH (s.title_words, s.body_words) AGAINST (? IN BOOLEAN MODE)", score: "(6 * MATCH (s.title_words) AGAINST (? IN BOOLEAN MODE) + MATCH (s.body_words) AGAINST (? IN BOOLEAN MODE))",
    whereValues: [wanted], scoreValues: [words, words] };
}

/* Private messages are few per person, so they are found without an index: all words in one line, with a space around each. */
export const lineFor = (text: string) => ` ${wordsOf(text).join(" ")} `;
/** Conditions for a column with such a line. Only letters and digits get into the patterns, see wordsOf. */
export function lineSql(column: string, m: Match): { where: string; values: string[] } {
  const like = (t: Term) => `% ${t.words.join(" ")}${t.start ? "" : " "}%`;
  return { where: [...m.all.map(() => `${column} LIKE ?`), ...m.not.map(() => `${column} NOT LIKE ?`)].join(" AND "), values: [...m.all, ...m.not].map(like) };
}
export const fitsLine = (line: string, m: Match) => { const has = (t: Term) => line.includes(` ${t.words.join(" ")}${t.start ? "" : " "}`); return m.all.every(has) && !m.not.some(has); };

/** The part of a text around the first match, with matches between \x01 and \x02. */
export function excerpt(text: string, match?: Match): string {
  const parts = (match?.all ?? []).flatMap((t) => t.words.map((w) => [w, t.start] as const));
  const words = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)], hit = (w: string) => { const x = fold(w); return parts.some(([p, start]) => start ? x.startsWith(p) : x === p); };
  const first = Math.max(0, words.findIndex((w) => hit(w[0]))), from = Math.max(0, first - 8), shown = words.slice(from, from + 30);
  if (!shown.length) return "";
  let out = from ? "…" : "", at = from ? shown[0].index : 0;
  for (const w of shown) { if (hit(w[0])) { out += `${text.slice(at, w.index)}\x01${w[0]}\x02`; at = w.index + w[0].length; } }
  const last = shown.at(-1)!, end = from + 30 < words.length ? last.index + last[0].length : text.length;
  return out + text.slice(at, Math.min(end, at + 1000)) + (end < text.length ? "…" : "");
}

/** Builds the words of all posts again. `body` says what one is found by. */
export function rebuild(body: (post: Row) => string) {
  db.tx(() => {
    db.run("DELETE FROM post_search");
    for (let id = 0, rows: Row[]; (rows = db.all("SELECT p.id, p.body, p.topic_id, t.first_post_id, CASE WHEN t.first_post_id = p.id THEN t.title ELSE '' END title FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id > ? ORDER BY p.id LIMIT 1000", id)).length; id = rows.at(-1)!.id)
      for (const p of rows) put(p.id, p.title, body(p));
  });
}
