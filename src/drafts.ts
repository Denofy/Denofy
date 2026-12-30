/** Drafts that follow a member to every device, and topics and replies that appear at a set time. */
import { Access } from "./access.ts";
import { isBanned } from "./auth.ts";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { needsFiles } from "./areas.ts";
import { attachedProblem, filesRefused, mayReply } from "./posting.ts";
import { createReply, createTopic, type TopicExtras } from "./forum.ts";
import { logError } from "./errors.ts";
import { DAY } from "./util.ts";

/* ---------- Drafts ---------- */

const KEY = /^(new-topic|new-message|(topic|message|change|edit|version|later)-\d{1,15})$/;
const KEEP = 90 * DAY, MAX = 50;
export const draft = (userId: number, key: string) => db.get("SELECT title, body, updated_at FROM drafts WHERE user_id = ? AND key = ?", userId, key);
export const drafts = (userId: number) => db.all("SELECT * FROM drafts WHERE user_id = ? ORDER BY updated_at DESC", userId);
export const dropDraft = (userId: number, key: string) => db.run("DELETE FROM drafts WHERE user_id = ? AND key = ?", userId, key);

/** An empty text deletes the draft. Returns the time it was saved, or 0. */
export function saveDraft(userId: number, key: string, title: string, body: string): number {
  if (!KEY.test(key) || body.length > config.maxPostLength * 2) return 0;
  if (!body && !title) { dropDraft(userId, key); return 0; }
  const now = Date.now();
  db.put("drafts", ["user_id", "key"], { user_id: userId, key, title, body, updated_at: now });
  for (const d of db.all("SELECT key FROM drafts WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100 OFFSET ?", userId, MAX)) db.run("DELETE FROM drafts WHERE user_id = ? AND key = ?", userId, d.key);
  return now;
}
export const cleanUp = (now = Date.now()) => db.run("DELETE FROM drafts WHERE updated_at < ?", now - KEEP);

/* ---------- Scheduled topics ---------- */

export type Extras = Pick<TopicExtras, "labelIds" | "poll" | "summary" | "values" | "attached">;
export function schedule(userId: number, forumId: number, title: string, body: string, x: Extras, at: number) {
  db.run("INSERT INTO scheduled (user_id, forum_id, title, body, extras, publish_at) VALUES (?, ?, ?, ?, ?, ?)", userId, forumId, title, body, JSON.stringify(x), at);
}
export const scheduleReply = (userId: number, t: Row, body: string, at: number) => db.run("INSERT INTO scheduled (user_id, forum_id, title, body, extras, publish_at, topic_id) VALUES (?, ?, '', ?, '{}', ?, ?)", userId, t.forum_id, body, at, t.id);
export const scheduled = (userId: number) => db.all("SELECT s.*, n.title forum, t.title topic FROM scheduled s JOIN nodes n ON n.id = s.forum_id LEFT JOIN topics t ON t.id = s.topic_id WHERE s.user_id = ? ORDER BY s.publish_at", userId);
export const oneScheduled = (userId: number, id: number) => db.get("SELECT * FROM scheduled WHERE id = ? AND user_id = ?", id, userId);

/** Older entries know only one label. */
export function extrasOf(s: Row): Extras {
  const x = JSON.parse(s.extras);
  return { labelIds: x.labelIds ?? (x.labelId ? [x.labelId] : []), poll: x.poll, summary: x.summary, values: x.values, attached: x.attached };
}

/** The reply goes to where the topic is by then. */
function publishReply(s: Row, a: Access | undefined): number {
  let t = db.get("SELECT * FROM topics WHERE id = ?", s.topic_id);
  while (t?.merged_into) t = db.get("SELECT * FROM topics WHERE id = ?", t.merged_into);
  if (!a || !t || t.deleted_at || !a.sees(t) || !mayReply(a, t) || !a.can("schedule", t.forum_id) || filesRefused(a, s.body, t.forum_id)) {
    db.run("UPDATE scheduled SET error = 'You can no longer reply there.' WHERE id = ?", s.id);
    return 0;
  }
  return db.tx(() => {
    db.run("DELETE FROM scheduled WHERE id = ?", s.id);
    return createReply(t, s.user_id, s.body);
  });
}
/** Publishes one topic or reply now and returns its number. Rights count at this moment, not when it was written. */
export function publish(s: Row): number {
  const user = db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", s.user_id);
  const a = user && !isBanned(user) ? new Access(user) : undefined;
  if (s.topic_id) return publishReply(s, a);
  if (!a?.can("topic", s.forum_id) || !a.can("schedule", s.forum_id)) {
    db.run("UPDATE scheduled SET error = 'You no longer have the rights to publish this.' WHERE id = ?", s.id);
    return 0;
  }
  const x = extrasOf(s), kind: string = a.nodes.get(s.forum_id)?.kind ?? "";
  if ((x.poll && !a.fine("poll", s.forum_id)) || filesRefused(a, s.body, s.forum_id) || (needsFiles(kind) && !!attachedProblem(a, s.forum_id, kind, x.attached ?? {}, [], (x.attached?.items ?? []).map((i) => i.key)))) {
    db.run("UPDATE scheduled SET error = 'Polls or files are no longer allowed for you there. Open the topic and take them out.' WHERE id = ?", s.id);
    return 0;
  }
  return db.tx(() => {
    db.run("DELETE FROM scheduled WHERE id = ?", s.id);
    return createTopic(s.forum_id, s.user_id, s.title, s.body, x);
  });
}
export function publishDue(now = Date.now()) {
  for (const s of db.all("SELECT * FROM scheduled WHERE publish_at <= ? AND error = '' ORDER BY publish_at LIMIT 20", now)) {
    // One that can't be published must not hold up the others
    try { publish(s); } catch (e) { logError(`Scheduled text ${s.id}`, e); }
  }
}
