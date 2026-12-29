/** What the team keeps about a topic: notes nobody else sees, and when it locks itself. */
import { db, type Row } from "./db.ts";
import { logAction } from "./forum.ts";
import { DAY, url } from "./util.ts";

export const notesOf = (topicId: number): Row[] => db.all("SELECT n.*, u.username FROM topic_notes n JOIN users u ON u.id = n.user_id WHERE n.topic_id = ? ORDER BY n.id LIMIT 100", topicId);
export const addNote = (topicId: number, userId: number, text: string) => db.run("INSERT INTO topic_notes (topic_id, user_id, text, created_at) VALUES (?, ?, ?, ?)", topicId, userId, text, Date.now());
/** Notes go along when a topic becomes part of another one. */
export const moveNotes = (from: number, to: number) => db.run("UPDATE topic_notes SET topic_id = ? WHERE topic_id = ?", to, from);

/** Days without a reply after which a topic can lock itself. */
export const QUIET = [7, 14, 30, 60, 90, 180, 365];
export const setLock = (topicId: number, byId: number, at: number | null, days: number) => db.run("UPDATE topics SET lock_at = ?, lock_days = ?, lock_by = ? WHERE id = ?", at, days, at || days ? byId : null, topicId);
/** When it happens if nobody replies until then, or 0. */
export const locksAt = (t: Row): number => t.locked ? 0 : Math.min(t.lock_at ?? Infinity, t.lock_days ? t.last_post_at + t.lock_days * DAY : Infinity) % Infinity || 0;
/** Locks now. A plan to do that later is gone, so whoever unlocks the topic keeps it open. */
export const lockNow = (topicId: number) => db.run("UPDATE topics SET locked = 1, lock_at = NULL, lock_days = 0, lock_by = NULL WHERE id = ?", topicId);
/** Locks what is due. */
export function lockDue(now = Date.now()) {
  for (const t of db.all(`SELECT * FROM topics WHERE locked = 0 AND lock_by IS NOT NULL AND deleted_at IS NULL AND (lock_at <= ?1 OR (lock_days > 0 AND last_post_at <= ?1 - lock_days * ${DAY})) ORDER BY id LIMIT 200`, now)) db.tx(() => {
    lockNow(t.id);
    logAction(t.lock_by, "Topic locked by itself", t.title, url("topic", t.id, t.title), t.forum_id);
  });
}
