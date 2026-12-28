/**
 * What limited administrators may hand out: never more than they have themselves.
 * Full administrators aren't held back by anything here, and limited ones can't touch them.
 */
import { ADMIN, Access, FINE, GUEST, LABELS, MEMBER, MOD, NEVER, RIGHTS, TEAM, isFine, isGeneral, isMod, isPower, isRight, isTeam, type AnyRight, type Fine, type Mod, type Right, type Team } from "./access.ts";
import { AREAS, isArea } from "./admin-menu.ts";
import { db, type Row } from "./db.ts";
import { forbidden } from "./http.ts";
import { tr } from "./i18n.ts";
import { settings } from "./settings.ts";

export const ALL = Object.keys(LABELS) as AnyRight[];
const BASE = Object.keys(RIGHTS) as Right[];
export const areasOf = (g: Row): string[] => g.is_admin ? Object.keys(AREAS) : String(g.areas ?? "").split(",").filter(isArea);

/* ---------- Reading and writing what is stored ---------- */

export type Name = AnyRight | "minutes";
/** What is set for a group or a member in one place. What is missing follows from further up. */
export type Values = Partial<Record<Name, number>>;

/** `place` is a forum or a category, 0 = everywhere. */
export function valuesOf(groupId: number, place = 0): Values {
  const out: Values = Object.fromEntries(db.all("SELECT name, value FROM fine_rights WHERE group_id = ? AND COALESCE(node_id, 0) = ?", groupId, place).map((r) => [r.name, r.value]));
  const row = place && db.get("SELECT * FROM permissions WHERE group_id = ? AND node_id = ?", groupId, place);
  if (row) for (const r of BASE) if (row[r] !== null) out[r] = row[r];
  return out;
}
export function setValue(groupId: number, place: number, name: Name, value: number | undefined) {
  if (place && isRight(name)) {
    const now = { ...db.get("SELECT * FROM permissions WHERE group_id = ? AND node_id = ?", groupId, place), [name]: value ?? null }, row = BASE.map((r) => now[r] ?? null);
    if (row.every((x) => x === null)) db.run("DELETE FROM permissions WHERE group_id = ? AND node_id = ?", groupId, place);
    else db.put("permissions", ["node_id", "group_id"], { node_id: place, group_id: groupId, ...Object.fromEntries(BASE.map((r, i) => [r, row[i]])) });
    return;
  }
  db.run("DELETE FROM fine_rights WHERE group_id = ? AND COALESCE(node_id, 0) = ? AND name = ?", groupId, place, name);
  if (value !== undefined) db.run("INSERT INTO fine_rights (group_id, node_id, name, value) VALUES (?, ?, ?, ?)", groupId, place || null, name, value);
}
export const exceptionsOf = (userId: number, place = 0): Values => Object.fromEntries(db.all("SELECT name, value FROM member_rights WHERE user_id = ? AND COALESCE(node_id, 0) = ?", userId, place).map((r) => [r.name, r.value]));
export function setException(userId: number, place: number, name: AnyRight, value: number | undefined) {
  db.run("DELETE FROM member_rights WHERE user_id = ? AND COALESCE(node_id, 0) = ? AND name = ?", userId, place, name);
  if (value !== undefined) db.run("INSERT INTO member_rights (user_id, node_id, name, value) VALUES (?, ?, ?, ?)", userId, place || null, name, value);
}
/** Members with exceptions in one place, with what is set for them. */
export function exceptionsAt(place: number): { id: number; username: string; list: [AnyRight, number][] }[] {
  const all = new Map<number, { id: number; username: string; list: [AnyRight, number][] }>();
  for (const r of db.all("SELECT r.name, r.value, u.id, u.username FROM member_rights r JOIN users u ON u.id = r.user_id WHERE COALESCE(r.node_id, 0) = ? ORDER BY u.username_key, r.id", place)) {
    if (!all.has(r.id)) all.set(r.id, { id: r.id, username: r.username, list: [] });
    all.get(r.id)!.list.push([r.name, r.value]);
  }
  return [...all.values()];
}
/** What a new forum or category can start with. Everything else is set afterwards. Nothing here gives anybody more. */
export const STARTS: Record<string, string> = { "": "Everybody, as in the category or forum above", news: "Everybody reads and replies, only the team starts topics", members: "Only members, not guests", team: "Only the team" };
export function startWith(a: Access, nodeId: number, how: string) {
  const right: Right | undefined = how === "news" ? "topic" : how === "members" || how === "team" ? "view" : undefined;
  if (right) for (const g of db.all("SELECT * FROM groups WHERE is_admin = 0 AND is_staff = 0")) {
    if (how === "members" ? g.id !== GUEST : g.id === GUEST && right !== "view") continue;
    // Limited administrators must not lock themselves out of what they have just made
    if (g.id === a.group.id && how === "team") continue;
    setValue(g.id, nodeId, right, 0);
  }
}
/** A forum or category gives up everything of its own and follows what is above it. Exceptions for members stay. */
export function takeOver(nodeId: number) {
  db.run("DELETE FROM permissions WHERE node_id = ?", nodeId);
  db.run("DELETE FROM fine_rights WHERE node_id = ?", nodeId);
  db.run("UPDATE nodes SET inherit = 1 WHERE id = ?", nodeId);
}

export const fineNames = (place: number): Fine[] => (Object.keys(FINE) as Fine[]).filter((x) => !place || !isGeneral(x));
export const modNames = Object.keys(MOD) as Mod[], teamNames = Object.keys(TEAM) as Team[];
/** What can be set in this place: what the team does with members only counts everywhere. */
export const namesFor = (place: number): AnyRight[] => [...BASE, ...fineNames(place), ...modNames, ...(place ? [] : teamNames)];
/** Groups whose finer rights can be set. */
export const fineGroups = (): Row[] => db.all("SELECT * FROM groups WHERE is_admin = 0 AND id <> ? AND id <> ? ORDER BY id", GUEST, ADMIN);
export const editMinutes = (): number => Number(settings().editMinutes) || 0;
/** 0 means always. */
export const longer = (minutes: number, than: number) => than > 0 && (minutes === 0 || minutes > than);

const TOO_MUCH = "You can't give others more than you have yourself. Ask a full administrator.";

/* ---------- Who has more ---------- */

/** Somebody who is in this group and nothing else, to ask what the group can do. */
export const nobodyIn = (g: Row): Access => new Access(g.id === GUEST ? null : { id: 0, group_id: g.id, totp_at: 1, email_verified_at: 1, rules_at: Infinity, post_count: 0, created_at: 0 });

const below = (a: Access, place: number): Row[] => [...a.nodes.values()].filter((n) => n.type === "forum" && a.way(n.id).includes(place));
/** In a new forum nobody had rights before, so everything can be given except for power that somebody doesn't have in general. */
const inNew = (a: Access, right: AnyRight) => !isPower(right) || a.weigh(right).yes;
/** Whether `a` has this right in a place: in a category or everywhere, that means in all forums there. */
export function holds(a: Access, right: AnyRight, place = 0): boolean {
  if (a.isAdmin) return true;
  if (isTeam(right)) return a.team(right);
  if (isFine(right)) return a.fine(right, place);
  const node = a.nodes.get(place);
  if (node?.type === "forum") return a.can(right, place);
  const forums = place && !node ? [] : below(a, place);
  return forums.length ? forums.every((n) => a.can(right, n.id)) : inNew(a, right);
}

/** Whether this group has nothing that `a` doesn't have. Members are the start for everybody, so that group is always fine. */
export function hasMore(a: Access, g: Row): boolean {
  if (a.isAdmin || g.id === MEMBER || g.id === GUEST) return false;
  if (g.is_admin || (g.is_staff && !a.group.is_staff) || areasOf(g).some((x) => !a.areas.has(x))) return true;
  if (g.file_mb > a.fileMb || g.quota_mb > a.quotaMb) return true;
  const other = nobodyIn(g), key = String(g.id);
  if (teamNames.some((r) => other.team(r) && !a.team(r))) return true;
  for (const n of a.nodes.values()) {
    if (n.type !== "forum") continue;
    if ([...BASE, ...modNames].some((r) => other.can(r, n.id) && !a.can(r, n.id))) return true;
  }
  return [0, ...a.nodes.keys()].some((place) => {
    const minutes = other.find(key, "minutes", place);
    return (minutes && longer(minutes.value, a.minutes(place))) || fineNames(place).some((r) => (other.find(key, r, place)?.value ?? 0) > 0 && !a.fine(r, place));
  });
}
export function mustMayGive(a: Access, g: Row) {
  if (hasMore(a, g)) throw forbidden(tr`You can't do this with the group “${tr(g.name)}”, because it has rights that you don't have yourself. Ask a full administrator.`);
}
/** Everything that could take over or change an account. */
export const mayChangeMember = (a: Access, u: Row): boolean => a.isAdmin || (
  ![db.get("SELECT * FROM groups WHERE id = ?", u.group_id)!, ...db.all("SELECT g.* FROM user_groups x JOIN groups g ON g.id = x.group_id WHERE x.user_id = ? ORDER BY g.id", u.id)].some((g) => hasMore(a, g))
  && !db.all("SELECT * FROM member_rights WHERE user_id = ? AND value > 0", u.id).some((r) => !holds(a, r.name, r.node_id ?? 0)));
export function mustMayChange(a: Access, u: Row) {
  if (!mayChangeMember(a, u)) throw forbidden(tr`You can't change ${u.username}, because this member has rights that you don't have yourself. Ask a full administrator.`);
}

/** Whether taking a group away would lift a “never” that `a` can't lift. */
export function mustMayLift(a: Access, g: Row) {
  if (a.isAdmin) return;
  for (const place of [0, ...a.nodes.keys()]) for (const [name, value] of Object.entries(valuesOf(g.id, place))) {
    if (value < 0 && !holds(a, name as AnyRight, place)) throw forbidden(TOO_MUCH);
  }
}

/* ---------- Nothing beyond one's own rights, whatever is changed ---------- */

interface Levels { of: Map<string, number>; minutes: Map<string, number> }
/** For every group and every exception: never, no or yes, in every place. Groups count twice, as the main group and as a further one. */
function levels(): Levels {
  const of = new Map<string, number>(), minutes = new Map<string, number>();
  const each = (a: Access, who: string, key: string, main: boolean) => {
    for (const place of [0, ...a.nodes.keys()]) {
      const forum = a.nodes.get(place)?.type === "forum", hides = (a.find(key, "view", place)?.value ?? 1) <= 0;
      for (const r of namesFor(place)) {
        let level: number;
        if (main) {
          const d = a.weigh(r, place), never = d.reasons.some((x) => x.code === "group" && x.never);
          level = never ? NEVER : (forum && !isFine(r) ? a.can(r as Right, place) : d.yes) ? 1 : 0;
        } else {
          const own = a.find(key, r, place), above = isMod(r) ? a.find(key, "moderate", place) : undefined, hit = [own, above].find((x) => x && x.value < 0) ?? own ?? (r === "erase" ? undefined : above);
          level = !hit ? 0 : hit.value > 0 && hides && !isFine(r) ? 0 : Math.sign(hit.value);
        }
        of.set(`${who}|${r}|${place}`, level);
      }
      const time = main ? a.minutes(place) : a.find(key, "minutes", place)?.value;
      if (time !== undefined) minutes.set(`${who}|${place}`, time);
    }
  };
  for (const g of db.all("SELECT * FROM groups WHERE is_admin = 0 ORDER BY id")) {
    const a = nobodyIn(g);
    each(a, `main ${g.id}`, String(g.id), true);
    if (g.id !== GUEST) each(a, `more ${g.id}`, String(g.id), false);
  }
  for (const u of db.all("SELECT * FROM users WHERE id IN (SELECT user_id FROM member_rights) ORDER BY id")) each(new Access(u), `member ${u.id}`, "me", false);
  return { of, minutes };
}
/**
 * Carries out a change of permissions, and takes it back if anybody would get something by it that `a` doesn't have.
 * It compares before and after, so it doesn't matter how the change was made: a forum that moved counts like a tick.
 */
export function guarded<T>(a: Access, work: () => T): T {
  if (a.isAdmin) return db.tx(work);
  a.forums(); // what counts are the own rights from before the change
  const before = levels();
  return db.tx(() => {
    const result = work(), after = levels(), nodes = new Map(db.all("SELECT * FROM nodes").map((n) => [n.id as number, n]));
    /** A new forum starts with what is above it, or with what counts everywhere. */
    const start = (place: number) => { const n = nodes.get(place); return n?.inherit && n.parent_id ? n.parent_id : 0; };
    for (const [key, level] of after.of) {
      const [who, right, at] = key.split("|"), place = Number(at), was = before.of.get(key) ?? before.of.get(`${who}|${right}|${start(place)}`) ?? 0;
      if (level > was && !holds(a, right as AnyRight, place)) throw forbidden(TOO_MUCH);
    }
    for (const [key, time] of after.minutes) {
      const [who, at] = key.split("|"), place = Number(at), was = before.minutes.get(key) ?? before.minutes.get(`${who}|${start(place)}`);
      if ((was === undefined || longer(time, was)) && longer(time, a.minutes(place))) throw forbidden(TOO_MUCH);
    }
    return result;
  });
}
