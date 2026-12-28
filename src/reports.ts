/**
 * Reports about what isn't a post: private messages and events. The team sees exactly what was reported and nothing around it.
 * Nobody handles a report by or about themselves.
 */
import type { Access } from "./access.ts";
import { alert } from "./community.ts";
import { db, type Row } from "./db.ts";
import { logAction } from "./forum.ts";
import { tr } from "./i18n.ts";
import { DAY } from "./util.ts";

export type Kind = "message" | "event";
/** Closed reports are kept as long as somebody could still ask about them. */
const KEEP = 365 * DAY;

/** Returns false if this member has reported it before. */
export const report = (kind: Kind, ref: number, userId: number, authorId: number, reason: string): boolean =>
  db.run("INSERT OR IGNORE INTO other_reports (kind, ref, user_id, author_id, reason, created_at, seen) VALUES (?, ?, ?, ?, ?, ?, ?)", kind, ref, userId, authorId, reason, Date.now(),
    kind === "message" ? db.value("SELECT html FROM messages WHERE id = ?", ref) ?? null : null).changes > 0;
export const hasReported = (kind: Kind, ref: number, userId: number) => !!db.get("SELECT 1 FROM other_reports WHERE kind = ? AND ref = ? AND user_id = ?", kind, ref, userId);

const where = (a: Access) => `r.handled_at IS NULL AND ${a.team("cases") ? `r.author_id <> ${Number(a.user!.id)} AND NOT EXISTS (SELECT 1 FROM other_reports o WHERE o.kind = r.kind AND o.ref = r.ref AND o.user_id = ${Number(a.user!.id)})` : "1 = 0"}`;
export const open = (a: Access): Row[] => db.all(
  `SELECT r.*, u.username reporter, w.username author, COALESCE(r.seen, m.html) html, m.created_at written_at FROM other_reports r JOIN users u ON u.id = r.user_id JOIN users w ON w.id = r.author_id
   LEFT JOIN messages m ON r.kind = 'message' AND m.id = r.ref WHERE ${where(a)} ORDER BY r.id LIMIT 100`);
export const openCount = (a: Access): number => db.value(`SELECT COUNT(*) FROM (SELECT DISTINCT r.kind, r.ref FROM other_reports r WHERE ${where(a)}) x`);
export const find = (a: Access, id: number): Row | undefined => db.get(`SELECT r.* FROM other_reports r WHERE r.id = ? AND ${where(a)}`, id);
export const isOpen = (kind: Kind, ref: number): boolean => !!db.get("SELECT 1 FROM other_reports WHERE kind = ? AND ref = ? AND handled_at IS NULL", kind, ref);
/** Files in a message can be looked at while it is reported. */
export const showsMessage = (a: Access, messageId: number): boolean => a.team("cases") && !!db.get(`SELECT 1 FROM other_reports r WHERE r.kind = 'message' AND r.ref = ? AND ${where(a)}`, messageId);

/** Closes everything about the same thing and tells those who reported it. `acted` = the team did something. */
export function close(r: Row, byId: number, acted: boolean, target: string) {
  db.tx(() => {
    for (const x of db.all("SELECT * FROM other_reports WHERE kind = ? AND ref = ? AND handled_at IS NULL", r.kind, r.ref)) {
      db.run("UPDATE other_reports SET handled_at = ?, handled_by = ?, outcome = ?, seen = NULL WHERE id = ?", Date.now(), byId, acted ? "removed" : "kept", x.id);
      alert(x.user_id, () => acted ? tr("Thank you for your report. The moderators took action.") : tr("The moderators looked at your report and found no violation of the rules."), "/notifications", "decision");
    }
    logAction(byId, r.kind === "message" ? "Report about a message closed" : "Report about an event closed", target);
  });
}
/** Also those about posts. */
export function cleanUp(now = Date.now()) { for (const t of ["reports", "other_reports"]) db.run(`DELETE FROM ${t} WHERE handled_at < ?`, now - KEEP); }
