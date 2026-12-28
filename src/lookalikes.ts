/** Names that look like others: letters from another script, and capital I, small l and 1. After Unicode TS #39, but only what is hard to tell apart in a name. */
import { db } from "./db.ts";

/** What looks alike, letter by letter: the first line like the second. */
const PAIRS = [
  // Cyrillic
  ["аԁеһіјӏкорԛѕѵԝхуүсёїАВСЕНІЈКӀМОРЅТХУҮԚԜѴЁЇ", "adehijlkopqsvwxyycëïABCEHIJKIMOPSTXYYQWVËÏ"],
  // Greek
  ["αγικνορυηάίόύΑΒΕΖΗΙΚΜΝΟΡΤΥΧ", "ayiknopunáíóúABEZHIKMNOPTYX"],
  // Armenian
  ["օսհոյզցՕՏՍԼ", "ouhnjqgOSUL"],
  // Rare Latin letters
  ["ıɩɑɡǀɪ", "iiaglI"],
  // Zero in other scripts
  ["०০੦૦୦௦౦೦൦๐໐၀", "oooooooooooo"],
];
const LIKE = new Map(PAIRS.flatMap(([from, to]) => { const t = [...to]; return [...from].map((x, i) => [x, t[i]] as const); }));

/** The name in Latin letters, as far as it looks like them. */
export const inLatin = (name: string) => [...name.normalize("NFKC")].map((x) => LIKE.get(x) ?? x).join("");
/** Equal for names that differ only in what readers can't see. */
const byLetters = (name: string) => inLatin(name).toLowerCase();
const byShape = (name: string) => inLatin(name).replace(/[Il1]/g, "|").replace(/[O0]/g, "0").toLowerCase();
export const lookAlike = (a: string, b: string) => byLetters(a) === byLetters(b) || byShape(a) === byShape(b);

/** Scripts whose letters look like those of the others. Mixtures with any other script, as in Japanese names, are fine. */
const SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Armenian}/u, /\p{Script=Coptic}/u, /\p{Script=Cherokee}/u, /\p{Script=Lisu}/u];
export const mixesScripts = (name: string) => SCRIPTS.filter((s) => s.test(name.normalize("NFKC"))).length > 1;

/** With which letters a name in the database can begin to look like one that begins with `x`. */
const start = (x: string) => { const s = inLatin(x).toLowerCase(); return /[il1]/.test(s) ? "l" : s === "0" ? "o" : s; };
const STARTS = Map.groupBy([..."il1o0IO", ...[...LIKE].flat()], start);
/** Whether somebody else has or had a name that looks like this one. */
export function hasDouble(name: string, userId = 0): boolean {
  const letters = [...name.normalize("NFKC")], first = [...new Set([letters[0], ...STARTS.get(start(letters[0])) ?? []].map((x) => x.toLowerCase()))];
  const those = (column: string) => `CHAR_LENGTH(${column}) = ? AND SUBSTR(${column}, 1, 1) IN (${first.map(() => "?").join(", ")})`;
  return db.all(`SELECT username name FROM users WHERE id <> ? AND deleted_at IS NULL AND ${those("username_key")} UNION ALL SELECT name FROM old_names WHERE user_id <> ? AND ${those("name_key")}`,
    userId, letters.length, ...first, userId, letters.length, ...first).some((o) => lookAlike(o.name, name));
}
/** Members whose names look alike, in groups, and those who mix scripts. For names from before this was checked. */
export function doubles(): { id: number; username: string }[][] {
  const all = db.all("SELECT id, username FROM users WHERE deleted_at IS NULL ORDER BY id") as { id: number; username: string }[], seen = new Set<string>();
  const groups = [byLetters, byShape].flatMap((by) => [...Map.groupBy(all, (u) => by(u.username)).values()].filter((g) => g.length > 1));
  return [...groups, ...all.filter((u) => mixesScripts(u.username)).map((u) => [u])].filter((g) => { const k = g.map((u) => u.id).join(); return !seen.has(k) && seen.add(k); });
}
