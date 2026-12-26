/** Replies that visitors write before they have an account. They wait for a day and become a draft after signing up or logging in. */
import { Access, MEMBER } from "./access.ts";
import { needsSetup } from "./auth.ts";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { draft, saveDraft } from "./drafts.ts";
import { mayReply } from "./posting.ts";
import { settings } from "./settings.ts";
import { DAY, HOUR, Limiter, newToken, sha256, url } from "./util.ts";

export const guestTexts = new Limiter(20, HOUR);
/** Could somebody who signs up now reply here? */
export const mayWriteFirst = (t: Row): boolean => settings().guestWriting === "1" && settings().registration === "1" && !needsSetup()
  && mayReply(new Access({ id: 0, group_id: MEMBER, email_verified_at: 1, rules_at: Date.now() }), t);

/** Returns the token for the cookie. The database only knows its hash. */
export function keep(topicId: number, body: string, old: string): string {
  const token = newToken();
  db.tx(() => {
    if (old) db.run("DELETE FROM guest_texts WHERE token_hash = ?", sha256(old));
    db.run("INSERT INTO guest_texts VALUES (?, ?, ?, ?)", sha256(token), topicId, body, Date.now());
  });
  return token;
}
const find = (token: string) => token ? db.get("SELECT g.*, t.title FROM guest_texts g JOIN topics t ON t.id = g.topic_id WHERE g.token_hash = ? AND g.created_at > ?", sha256(token), Date.now() - DAY) : undefined;
/** Where to go on writing, or an empty string. */
export const waitingAt = (token: string): string => { const g = find(token); return g ? `${url("topic", g.topic_id, g.title)}?draft=1#reply` : ""; };
/** Gives the text to a member. A draft that is already there stays in front of it. */
export function handOver(token: string, userId: number) {
  const g = find(token);
  if (!g) return;
  const key = `topic-${g.topic_id}`, before = draft(userId, key)?.body ?? "";
  db.tx(() => {
    const both = before && !before.includes(g.body) ? `${before}\n\n${g.body}` : before || g.body;
    saveDraft(userId, key, "", both.length <= config.maxPostLength * 2 ? both : g.body);
    db.run("DELETE FROM guest_texts WHERE token_hash = ?", g.token_hash);
  });
}
export const cleanUp = (now = Date.now()) => db.run("DELETE FROM guest_texts WHERE created_at < ?", now - DAY);
