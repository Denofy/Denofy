/** What was removed: a list for moderators, and deleting it for good. Until then everything can come back. */
import { type Access, idList } from "./access.ts";
import { keysOf, starsOf, versionOf } from "./attached.ts";
import { db, type Row } from "./db.ts";
import * as files from "./files.ts";
import { checkBody, editPost, setPostDeleted } from "./forum.ts";
import * as search from "./search.ts";
import { settings } from "./settings.ts";
import { DAY } from "./util.ts";

export type Kind = "topic" | "post";
/** Neither what waits for approval nor what was merged into another topic. Posts of a removed topic go with it. */
const WHERE: Record<Kind, string> = {
  topic: "t.deleted_at IS NOT NULL AND t.pending = 0 AND t.merged_into IS NULL",
  post: "p.deleted_at IS NOT NULL AND p.pending = 0 AND t.deleted_at IS NULL AND p.id <> t.first_post_id",
};
const FROM: Record<Kind, string> = { topic: "topics t JOIN posts p ON p.id = t.first_post_id", post: "posts p JOIN topics t ON t.id = p.topic_id" };
const mine = (a: Access) => ` AND t.forum_id IN ${idList(a.forums("remove"))} AND ${a.topics}`;
/** Somebody still waits for an answer about it. */
const OBJECTED = (kind: Kind) => `EXISTS (SELECT 1 FROM decisions d WHERE d.objected_at IS NOT NULL AND d.answered_at IS NULL AND ${kind === "post" ? "d.post_id = p.id" : "d.post_id IN (SELECT id FROM posts WHERE topic_id = t.id)"})`;

const by = (kind: Kind, author: number) => author ? ` AND ${kind === "topic" ? "t" : "p"}.user_id = ${Math.trunc(author)}` : "";
/** `author`: only what this member wrote, 0 = everybody. */
export const count = (a: Access, kind: Kind, author = 0): number => db.value(`SELECT COUNT(*) FROM ${FROM[kind]} WHERE ${WHERE[kind]}${mine(a)}${by(kind, author)}`);
export const list = (a: Access, kind: Kind, limit: number, offset: number, author = 0): Row[] => db.all(
  `SELECT ${kind === "topic" ? "t" : "p"}.id, t.id topic_id, t.title, t.forum_id, t.reply_count, p.body, u.id author_id, u.username author, x.deleted_at, x.deleted_by, b.username by_name, n.title forum, ${OBJECTED(kind)} objected,
     (SELECT d.reason FROM decisions d WHERE d.kind = '${kind}' AND d.${kind}_id = x.id ORDER BY d.id DESC LIMIT 1) reason
   FROM ${FROM[kind]} JOIN ${kind}s x ON x.id = ${kind === "topic" ? "t" : "p"}.id JOIN users u ON u.id = ${kind === "topic" ? "t" : "p"}.user_id JOIN nodes n ON n.id = t.forum_id LEFT JOIN users b ON b.id = x.deleted_by
   WHERE ${WHERE[kind]}${mine(a)}${by(kind, author)} ORDER BY x.deleted_at DESC, x.id DESC LIMIT ? OFFSET ?`, limit, offset);
/** One entry, if this member may do something with it. */
export const find = (a: Access, kind: Kind, id: number): Row | undefined => db.get(
  `SELECT ${kind === "topic" ? "t" : "p"}.*, t.title, t.forum_id, ${OBJECTED(kind)} objected FROM ${FROM[kind]} WHERE ${kind === "topic" ? "t" : "p"}.id = ? AND ${WHERE[kind]}${mine(a)}`, id);

/** Takes a post out of the database, with everything that hangs on it. Decisions about it stay, without the text. */
function erasePost(p: Row) {
  const used = files.ofPost(p.id);
  for (const t of ["revisions", "reactions", "notifications", "reports"]) db.run(`DELETE FROM ${t} WHERE post_id = ?`, p.id);
  for (const t of ["decisions", "cases"]) db.run(`UPDATE ${t} SET post_id = NULL WHERE post_id = ?`, p.id);
  db.run("UPDATE topics SET solution_id = NULL WHERE solution_id = ?", p.id);
  db.run("UPDATE topic_reads SET position_id = 0 WHERE position_id = ?", p.id);
  search.remove(p.id);
  db.run("DELETE FROM posts WHERE id = ?", p.id); // the rest follows, see migrations.ts
  for (const f of used) if (!files.isUsed(f)) files.remove(f);
}
export function erase(kind: Kind, id: number) {
  db.tx(() => {
    if (kind === "post") { const p = db.get("SELECT * FROM posts WHERE id = ?", id); if (p) erasePost(p); return; }
    // Addresses of topics that were merged into this one lead nowhere now
    for (const m of db.all("SELECT id FROM topics WHERE merged_into = ?", id)) erase("topic", m.id);
    db.run("UPDATE topics SET first_post_id = NULL, last_post_id = NULL, solution_id = NULL WHERE id = ?", id);
    for (const p of db.all("SELECT * FROM posts WHERE topic_id = ? ORDER BY id", id)) erasePost(p);
    db.run("DELETE FROM poll_votes WHERE option_id IN (SELECT id FROM poll_options WHERE topic_id = ?)", id);
    for (const t of ["poll_options", "polls", "topic_reads", "follows"]) db.run(`DELETE FROM ${t} WHERE topic_id = ?`, id);
    db.run("UPDATE decisions SET topic_id = NULL WHERE topic_id = ?", id);
    db.run("UPDATE nodes SET last_topic_id = NULL WHERE last_topic_id = ?", id);
    db.run("DELETE FROM topics WHERE id = ?", id);
  });
}
/** Empties itself if the administration wants that. What somebody objects to stays until there is an answer. */
export function cleanUp(now = Date.now()) {
  const days = Number(settings().binDays) || 0;
  if (!days) return;
  for (const kind of ["post", "topic"] as const) {
    const at = kind === "topic" ? "t" : "p";
    for (const x of db.all(`SELECT ${at}.id FROM ${FROM[kind]} WHERE ${WHERE[kind]} AND ${at}.deleted_at < ? AND NOT ${OBJECTED(kind)} LIMIT 200`, now - days * DAY)) erase(kind, x.id);
  }
}

/* ---------- Several posts into one ---------- */

/**
 * Puts posts of one author in a topic together. The oldest one stays and gets the texts of the others in their order.
 * The others go to the bin, so this can be taken back. Returns an error message or an empty string.
 */
export function mergePosts(topic: Row, ids: number[], byId: number): string {
  const posts = db.all(`SELECT * FROM posts WHERE topic_id = ? AND deleted_at IS NULL AND id IN ${idList(ids)} ORDER BY id`, topic.id), [first, ...rest] = posts;
  if (!rest.length) return "Choose at least two posts.";
  if (rest.some((p) => p.user_id !== first.user_id)) return "Only posts by the same author can be merged. Nobody should seem to have written the words of someone else.";
  if (posts.some((p) => versionOf(p.id) || starsOf(p.id)) || rest.some((p) => keysOf(p.id).length)) return "Versions, reviews and albums can't be merged.";
  const body = posts.map((p) => p.body).join("\n\n"), error = checkBody(body);
  if (error) return error;
  db.tx(() => {
    const solution = rest.some((p) => p.id === topic.solution_id);
    editPost(first, topic, byId, body);
    for (const p of rest) {
      for (const t of ["reactions", "post_votes", "bookmarks"]) {
        // Everybody counts once, and nobody for their own post
        const there = new Set<number>([...(t === "bookmarks" ? [] : [first.user_id]), ...db.all(`SELECT user_id FROM ${t} WHERE post_id = ?`, first.id).map((r) => r.user_id)]);
        for (const r of db.all(`SELECT user_id FROM ${t} WHERE post_id = ?`, p.id)) if (!there.has(r.user_id)) db.run(`UPDATE ${t} SET post_id = ? WHERE post_id = ? AND user_id = ?`, first.id, p.id, r.user_id);
        db.run(`DELETE FROM ${t} WHERE post_id = ?`, p.id);
      }
      db.run("UPDATE notifications SET post_id = ? WHERE post_id = ?", first.id, p.id);
      db.run("UPDATE reports SET post_id = ? WHERE post_id = ? AND handled_at IS NULL", first.id, p.id);
      setPostDeleted(p, db.get("SELECT * FROM topics WHERE id = ?", topic.id)!, byId, true);
    }
    for (const id of posts.map((p) => p.id)) db.run("UPDATE posts SET vote_count = (SELECT COUNT(*) FROM post_votes v WHERE v.post_id = posts.id) WHERE id = ?", id);
    if (solution && first.id !== topic.first_post_id) db.run("UPDATE topics SET solution_id = ? WHERE id = ?", first.id, topic.id);
  });
  return "";
}
