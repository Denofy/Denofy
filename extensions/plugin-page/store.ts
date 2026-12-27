/**
 * What the catalogue knows. An entry belongs to its topic: title, author, text, pictures, files, versions and ratings are the forum's own.
 * So approval, reports, removal, permissions, search and notifications work here as everywhere. Only the rest has tables of its own.
 */
import * as X from "../../src/attached.ts";
import { db, type Row } from "../../src/db.ts";
import type { Ctx } from "../../src/extension.ts";
import * as files from "../../src/files.ts";
import * as P from "../../src/posting.ts";
import { plain, shorten } from "../../src/seo.ts";
import { dayKey, edges, isProgram } from "../../src/stats.ts";
import { stopped } from "../../src/stops.ts";
import { DAY, Limiter, slug } from "../../src/util.ts";
import { readPackage, type Facts, type Kind } from "./package.ts";

/** Every step runs once. Only add new ones at the end. */
export const TABLES = [
  "CREATE TABLE shared_packages (topic_id INTEGER PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE, kind VARCHAR(10) NOT NULL, slug VARCHAR(60) NOT NULL)",
  "CREATE INDEX shared_packages_slug ON shared_packages(kind, slug)",
  // Since 2.0. Entries from before have no summary, and then their text has to do
  "ALTER TABLE shared_packages ADD COLUMN summary VARCHAR(300) NOT NULL DEFAULT ''",
  "ALTER TABLE shared_packages ADD COLUMN homepage VARCHAR(300) NOT NULL DEFAULT ''",
  // When it was recommended, 0 = never
  "ALTER TABLE shared_packages ADD COLUMN featured INTEGER NOT NULL DEFAULT 0",
  // 1 = by the author, 2 = by the team
  "ALTER TABLE shared_packages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
  "CREATE TABLE shared_versions (post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, facts TEXT NOT NULL)",
  "CREATE INDEX shared_versions_topic ON shared_versions(topic_id)",
  "CREATE TABLE shared_days (topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, day VARCHAR(10) NOT NULL, views INTEGER NOT NULL DEFAULT 0, downloads INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (topic_id, day))",
];

const FIELDS = `a.topic_id id, a.topic_id, a.kind, a.slug folder, a.summary, a.homepage, a.featured, a.hidden, t.created_at, t.title, t.user_id, t.forum_id, t.first_post_id, t.reply_count, t.locked, t.pending, t.deleted_at, t.merged_into, u.username, u.avatar_at`;
const FROM = "FROM shared_packages a JOIN topics t ON t.id = a.topic_id JOIN posts f ON f.id = t.first_post_id JOIN users u ON u.id = t.user_id";
const OPEN = "t.deleted_at IS NULL AND t.merged_into IS NULL AND a.hidden = 0";
export const href = (a: Row, more = "") => `/plugins/${a.id}${more || (slug(a.title) && `-${slug(a.title)}`)}`;
/** Entries from before 2.0 say what they are in the text only. */
const told = (list: Row[]) => list.map((a) => a.summary ? a : { ...a, summary: shorten(plain(db.value("SELECT html FROM posts WHERE id = ?", a.first_post_id) ?? ""), 180) });
export const byId = (id: number): Row | undefined => told(db.all(`SELECT ${FIELDS} ${FROM} WHERE a.topic_id = ?`, id))[0];
/** The topic as the rules in posting.ts want it. */
export const topicOf = (a: Row): Row => db.get("SELECT * FROM topics WHERE id = ?", a.topic_id)!;

/* ---------- Who may what ---------- */

export const isTeam = (c: Ctx, a: Row) => c.access.can("editall", a.forum_id);
export const isMine = (c: Ctx, a: Row) => !!c.user && c.user.id === a.user_id;
/** New versions, texts and pictures. Authors keep that right for as long as they may write there, without a time limit. */
export const mayManage = (c: Ctx, a: Row) => !!c.user && !a.deleted_at && c.access.allows("write") && (isTeam(c, a) || (isMine(c, a) && !a.locked && c.access.can("topic", a.forum_id) && !stopped(c.access, topicOf(a))));
export const maySee = (c: Ctx, a: Row) => !a.merged_into && c.access.sees(a) && (!a.deleted_at || (a.pending > 0 && isMine(c, a)) || c.access.seesRemoved(a.forum_id)) && (!a.hidden || isMine(c, a) || isTeam(c, a));
export const mayRate = (c: Ctx, a: Row) => { const t = topicOf(a); return !!c.user && !isMine(c, a) && P.mayReply(c.access, t) && c.access.fine("vote", t.forum_id) && !X.reviewBy(t.id, c.user.id); };

/* ---------- Lists ---------- */

export interface Search { kind?: Kind | ""; q?: string; sort?: string; by?: number }
export const SORTS = ["updated", "downloads", "rating", "title"];
const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;
export function list(c: Ctx, s: Search, limit: number, offset = 0): { total: number; list: Row[] } {
  let where = `${OPEN} AND ${c.access.topics}`;
  const values: (string | number)[] = [];
  if (s.kind) { where += " AND a.kind = ?"; values.push(s.kind); }
  if (s.by) { where += " AND t.user_id = ?"; values.push(s.by); }
  if (s.q) { where += " AND (t.title LIKE ? ESCAPE '\\' OR a.summary LIKE ? ESCAPE '\\' OR a.slug LIKE ? ESCAPE '\\' OR f.body LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')"; values.push(...Array(5).fill(like(s.q))); }
  return { total: Number(db.value(`SELECT COUNT(*) ${FROM} WHERE ${where}`, ...values)), list: told(db.all(`SELECT ${FIELDS} ${FROM} WHERE ${where} ORDER BY ${X.orderOf("downloads", s.sort ?? "").replace("t.pinned DESC, ", "")} LIMIT ? OFFSET ?`, ...values, limit, offset)) };
}
export const featured = (c: Ctx, limit = 3) => told(db.all(`SELECT ${FIELDS} ${FROM} WHERE ${OPEN} AND a.featured > 0 AND ${c.access.topics} ORDER BY a.featured DESC LIMIT ?`, limit));
/** Everything by one member, including what waits or is offline. */
export const ownOf = (userId: number) => told(db.all(`SELECT ${FIELDS} ${FROM} WHERE t.user_id = ? AND t.merged_into IS NULL AND (t.deleted_at IS NULL OR t.pending > 0) ORDER BY LOWER(t.title), t.id`, userId));
export function everything(q: string, limit: number, offset: number): { total: number; list: Row[] } {
  const where = "t.merged_into IS NULL AND (t.title LIKE ?1 ESCAPE '\\' OR a.slug LIKE ?1 ESCAPE '\\' OR u.username LIKE ?1 ESCAPE '\\')";
  return { total: Number(db.value(`SELECT COUNT(*) ${FROM} WHERE ${where}`, like(q))), list: told(db.all(`SELECT ${FIELDS} ${FROM} WHERE ${where} ORDER BY a.topic_id DESC LIMIT ?2 OFFSET ?3`, like(q), limit, offset)) };
}
export const counts = (c: Ctx): Record<Kind, number> => {
  const all = db.all(`SELECT a.kind, COUNT(*) n ${FROM} WHERE ${OPEN} AND ${c.access.topics} GROUP BY a.kind`), of = (k: Kind) => Number(all.find((x) => x.kind === k)?.n ?? 0);
  return { plugin: of("plugin"), theme: of("theme") };
};
/** Every name exists once, so that nobody passes off something else under a known one. What waits for approval holds its name, too. */
export const named = (kind: Kind, folder: string): Row | undefined => told(db.all(`SELECT ${FIELDS} ${FROM} WHERE a.kind = ? AND a.slug = ? AND (t.deleted_at IS NULL OR t.pending > 0) AND t.merged_into IS NULL ORDER BY a.topic_id LIMIT 1`, kind, folder))[0];

/* ---------- Versions ---------- */

export interface Version { post_id: number; name: string; created_at: number; downloads: number; file?: Row; facts?: Facts }
/** Newest first. Those whose file was withdrawn have none any more. */
export function versions(a: Row): Version[] {
  const facts = new Map(db.all("SELECT post_id, facts FROM shared_versions WHERE topic_id = ?", a.id).map((v) => [v.post_id as number, JSON.parse(v.facts) as Facts]));
  return X.versionsOf(a.topic_id).map((v) => ({ post_id: v.post_id, name: v.name, created_at: v.created_at, downloads: Number(v.downloads), file: X.itemsOf(v.post_id)[0], facts: facts.get(v.post_id) }));
}
export const current = (list: Version[]) => list.find((v) => v.file);
export const site = (homepage: string) => homepage.length > 300 ? "" : homepage;
export const add = (topicId: number, x: { kind: Kind; folder: string; summary: string; homepage: string }) =>
  db.run("INSERT INTO shared_packages (topic_id, kind, slug, summary, homepage) VALUES (?, ?, ?, ?, ?)", topicId, x.kind, x.folder, x.summary, site(x.homepage));
export const addVersion = (id: number, postId: number, facts: Facts) => db.run("INSERT OR IGNORE INTO shared_versions (post_id, topic_id, facts) VALUES (?, ?, ?)", postId, id, JSON.stringify(facts));
/** Looks into the files of versions from before 2.0, once. What can't be read stays as it is. */
export async function catchUp() {
  for (const v of db.all("SELECT v.post_id, p.topic_id FROM versions v JOIN posts p ON p.id = v.post_id JOIN shared_packages a ON a.topic_id = p.topic_id LEFT JOIN shared_versions s ON s.post_id = v.post_id WHERE s.post_id IS NULL ORDER BY v.post_id DESC LIMIT 500")) {
    const f = X.itemsOf(v.post_id)[0], data = f && await files.read(f);
    if (data) try { addVersion(v.topic_id, v.post_id, readPackage({ name: f.name, data }).facts); } catch { /* the page then shows less */ }
  }
}

/* ---------- Pictures ---------- */

/** Pictures stand at the end of the first post, so the topic shows them as well, and the catalogue takes them from there. */
const PICTURES = /(?:^|\n+)(?:!\[[^\]\n]*\]\(\/file\/[\w-]{22}\.\w+\)\s*)+$/;
export interface Picture { key: string; ext: string; note: string }
export function split(body: string): { text: string; pictures: Picture[] } {
  const end = PICTURES.exec(body)?.[0] ?? "";
  return { text: body.slice(0, body.length - end.length).trimEnd(), pictures: [...end.matchAll(/!\[([^\]\n]*)\]\(\/file\/([\w-]{22})\.(\w+)\)/g)].map((m) => ({ note: m[1], key: m[2], ext: m[3] })) };
}
export const join = (text: string, pictures: Picture[]) => [text, ...pictures.map((p) => `![${p.note.replace(/[\[\]\n]/g, "")}](/file/${p.key}.${p.ext})`)].filter(Boolean).join("\n\n");

/* ---------- Numbers ---------- */

const seen = new Limiter(1, DAY);
const count = (id: number, what: "views" | "downloads", now = Date.now()) => db.run(`INSERT INTO shared_days (topic_id, day, ${what}) VALUES (?, ?, 1) ON CONFLICT (topic_id, day) DO UPDATE SET ${what} = shared_days.${what} + 1`, id, dayKey(now));
/** Once a day per visitor, without the author and programs. Who it was is never stored. */
export function countView(c: Ctx, a: Row) {
  const key = `${a.id} ${c.user?.id ?? c.ip}`;
  if (isMine(c, a) || (!c.user && isProgram(String(c.req.headers["user-agent"] ?? ""))) || seen.blocked(key)) return;
  seen.hit(key);
  count(a.id, "views");
}
/** Called by the forum's own counter, which has the same rules. */
export function countDownload(postId: number) {
  const p = db.get("SELECT p.topic_id FROM posts p JOIN shared_packages a ON a.topic_id = p.topic_id WHERE p.id = ?", postId);
  if (p) count(p.topic_id, "downloads");
}

export interface Numbers { edges: number[]; views: number[]; downloads: number[]; before: { views: number; downloads: number } }
const marks = (list: number[]) => `(${list.map(Number).join(",") || "NULL"})`;
/** For these entries, or for all of them. */
export function numbers(range: string, ids?: number[], now = Date.now()): Numbers {
  const e = edges(range, now), from = e[0], start = from - (now - from), which = ids ? ` AND topic_id IN ${marks(ids)}` : "";
  const days = db.all(`SELECT day, SUM(views) views, SUM(downloads) downloads FROM shared_days WHERE day >= ?${which} GROUP BY day`, dayKey(from));
  const spread = (k: "views" | "downloads") => e.slice(1).map((end, i) => days.filter((d) => d.day >= dayKey(e[i]) && d.day < dayKey(end)).reduce((n, d) => n + Number(d[k]), 0));
  const b = db.get(`SELECT COALESCE(SUM(views), 0) views, COALESCE(SUM(downloads), 0) downloads FROM shared_days WHERE day >= ? AND day < ?${which}`, dayKey(start), dayKey(from))!;
  return { edges: e, views: spread("views"), downloads: spread("downloads"), before: { views: Number(b.views), downloads: Number(b.downloads) } };
}
/** Sums per entry since the start of the period. */
export function perEntry(ids: number[], since: number): Map<number, { views: number; downloads: number }> {
  return new Map(db.all(`SELECT topic_id, SUM(views) views, SUM(downloads) downloads FROM shared_days WHERE day >= ? AND topic_id IN ${marks(ids)} GROUP BY topic_id`, dayKey(since)).map((r) => [r.topic_id, { views: Number(r.views), downloads: Number(r.downloads) }]));
}
export const daily = (id: number, since: number) => db.all("SELECT day, views, downloads FROM shared_days WHERE topic_id = ? AND day >= ? ORDER BY day", id, dayKey(since));
/** What was downloaded most since then. */
export const top = (since: number, limit = 5): Row[] => db.all(`SELECT ${FIELDS}, d.downloads ${FROM} JOIN (SELECT topic_id, SUM(downloads) downloads FROM shared_days WHERE day >= ? GROUP BY topic_id) d ON d.topic_id = a.topic_id WHERE ${OPEN} AND d.downloads > 0 ORDER BY d.downloads DESC, a.topic_id LIMIT ?`, dayKey(since), limit).map((a) => ({ ...a, downloads: Number(a.downloads) }));
