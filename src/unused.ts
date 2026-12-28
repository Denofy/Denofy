/** Accounts nobody uses: a reminder by email, then they are deleted. And accounts whose address was never confirmed. Both are off at first. */
import { mailEnabled } from "./config.ts";
import { db, type Row } from "./db.ts";
import { deleteAccount } from "./deletions.ts";
import { sendUnused } from "./mails.ts";
import { settings } from "./settings.ts";
import { DAY } from "./util.ts";

/** Days between the reminder and the end. */
export const NOTICE = 30;
/** A reminder that is older no longer counts, for example after the forum was switched off for a while. */
const STALE = NOTICE + 15;
/** Per round of ten minutes, so that a large forum doesn't send thousands of emails at once. */
const MAILS = 100, ACCOUNTS = 20;

/** Never the team, banned members (they could come back), or accounts that programs and feeds write with. */
const ordinary = (now: number) => `u.deleted_at IS NULL AND u.is_bot = 0 AND (u.banned_at IS NULL OR u.banned_until < ${now})
  AND NOT EXISTS (SELECT 1 FROM groups g WHERE (g.is_staff = 1 OR g.is_admin = 1 OR g.areas <> '') AND (g.id = u.group_id OR g.id IN (SELECT x.group_id FROM user_groups x WHERE x.user_id = u.id)))
  AND NOT EXISTS (SELECT 1 FROM api_keys k WHERE k.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM client_refresh r WHERE r.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM feeds f WHERE f.user_id = u.id)`;
const quiet = "u.last_seen_at < ?1 AND u.created_at < ?1";
const again = (list: Row[]) => list.map((u) => db.get("SELECT * FROM users WHERE id = ?", u.id)!);

let busy = false;
export async function cleanUp(now = Date.now()) {
  if (busy) return;
  busy = true;
  try {
    const s = settings(), unused = Number(s.unusedDays) || 0, unconfirmed = Number(s.unconfirmedDays) || 0;
    // Turned off and on again, everybody gets a new reminder
    if (!unused) db.run("UPDATE users SET unused_mail_at = NULL WHERE unused_mail_at IS NOT NULL");
    // Without email nobody could be reminded, or confirm an address
    if (!mailEnabled) return;
    if (unused) {
      const since = now - unused * DAY;
      for (const u of again(db.all(`SELECT u.id FROM users u WHERE ${ordinary(now)} AND ${quiet} AND u.unused_mail_at > ?2 AND u.unused_mail_at <= ?3 AND u.unused_mail_at > u.last_seen_at ORDER BY u.id LIMIT ${ACCOUNTS}`, since, now - STALE * DAY, now - NOTICE * DAY)))
        await deleteAccount(u);
      for (const u of again(db.all(`SELECT u.id FROM users u WHERE ${ordinary(now)} AND ${quiet} AND (u.unused_mail_at IS NULL OR u.unused_mail_at <= ?2 OR u.unused_mail_at <= u.last_seen_at) ORDER BY u.id LIMIT ${MAILS}`, since, now - STALE * DAY))) db.tx(() => {
        db.run("UPDATE users SET unused_mail_at = ? WHERE id = ?", now, u.id);
        sendUnused(u, now + NOTICE * DAY);
      });
    }
    if (unconfirmed) {
      const wrote = ["posts", "messages", "events"].map((t) => `NOT EXISTS (SELECT 1 FROM ${t} y WHERE y.user_id = u.id)`).join(" AND ");
      for (const u of again(db.all(`SELECT u.id FROM users u WHERE ${ordinary(now)} AND ${quiet} AND u.email_verified_at IS NULL AND ${wrote} ORDER BY u.id LIMIT ${ACCOUNTS}`, now - unconfirmed * DAY))) await deleteAccount(u);
    }
  } finally { busy = false; }
}
