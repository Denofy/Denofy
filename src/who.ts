/** What members show of themselves, and to whom. Some in the team can look past it, and the settings say so. */
import { type Access } from "./access.ts";
import { db, type Row } from "./db.ts";
import { saveSettings, settings } from "./settings.ts";

export type Circle = "all" | "members" | "follow" | "nobody";
const CIRCLES: Record<Circle, string> = { all: "Everyone", members: "Members", follow: "Members I follow", nobody: "Nobody" };
export const CHOICES = { see_profile: ["all", "members", "follow", "nobody"], see_online: ["all", "members", "follow", "nobody"], may_write: ["members", "follow", "nobody"] } as const satisfies Record<string, readonly Circle[]>;
export const choicesFor = (k: keyof typeof CHOICES): [Circle, string][] => CHOICES[k].map((x) => [x, CIRCLES[x]]);

function within(a: Access, id: number, circle: string): boolean {
  if (circle === "all" || a.team("private") || a.user?.id === id) return true;
  if (!a.user || circle === "nobody") return false;
  return circle === "members" || !!db.get("SELECT 1 FROM watches WHERE user_id = ? AND kind = 'member' AND ref = ? AND level = 1", id, a.user.id);
}
/** Place, about me, cover, own fields, badges, groups, numbers and the list of posts. */
export const seesProfile = (a: Access, u: Row) => within(a, u.id, u.see_profile);
export const seesOnline = (a: Access, u: Row) => within(a, u.id, u.see_online);
/** Only for starting a conversation: whoever was written to can always answer. */
export const mayWrite = (a: Access, u: Row) => !!a.user && within(a, u.id, u.may_write);
/** The same as within() for lists, with the member as `u`. */
const withinSql = (a: Access, column: "see_profile" | "see_online"): string => a.team("private") ? "1 = 1" : !a.user ? `u.${column} = 'all'`
  : `(u.${column} IN ('all', 'members') OR u.id = ${Number(a.user.id)} OR (u.${column} = 'follow' AND EXISTS (SELECT 1 FROM watches w WHERE w.user_id = u.id AND w.kind = 'member' AND w.ref = ${Number(a.user.id)} AND w.level = 1)))`;
export const seesProfileSql = (a: Access) => withinSql(a, "see_profile");
export const seesOnlineSql = (a: Access) => withinSql(a, "see_online");
/** Once a minute: remembers when the most members were here at the same time. Only the number, not who. */
export function countOnline(now = Date.now()) {
  const n: number = db.value("SELECT COUNT(*) FROM users WHERE last_seen_at > ? AND deleted_at IS NULL", now - 10 * 60_000);
  if (n > Number(settings().onlineMost)) saveSettings({ onlineMost: String(n), onlineMostAt: String(now) });
}
