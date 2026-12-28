import { mailEnabled } from "./config.ts";
import { db, type Row } from "./db.ts";
import { AREAS, FULL, isArea } from "./admin-menu.ts";
import { agreeSince, settings } from "./settings.ts";

export const GUEST = 1, MEMBER = 2, MODERATOR = 3, ADMIN = 4;
/** The four rights in the table of every forum. "moderate" is the umbrella over MOD. */
export type Right = "view" | "topic" | "reply" | "moderate";
export type Rights = Record<Right, boolean>;
export const RIGHTS: Record<Right, string> = { view: "Read", topic: "Start topics", reply: "Reply", moderate: "Moderate" };
/** Finer rights about one's own things. Where nothing is set the main group has them, and further groups say nothing. */
export type Fine = "edit" | "delete" | "attach" | "poll" | "vote" | "react" | "message" | "connect" | "download";
export const FINE: Record<Fine, string> = { edit: "Edit own posts", delete: "Delete own posts", attach: "Attach files", poll: "Create polls", vote: "Vote in polls, for topics and for answers", react: "React to posts", message: "Start private messages", connect: "Connect programs that nobody has added", download: "Download files of versions" };
/** The single parts of moderating a forum. Where nothing is set, they follow "moderate" there, except for deleting for good. */
export type Mod = "editall" | "remove" | "lock" | "pin" | "move" | "approve" | "stop" | "solve" | "seeall" | "schedule" | "free" | "erase";
export const MOD: Record<Mod, string> = {
  editall: "Change posts of others and see earlier versions", remove: "Remove and restore topics and posts", lock: "Lock topics, reply in locked ones, set slow mode", pin: "Pin topics", move: "Move, split and merge topics",
  approve: "Approve posts, decide about reports and objections", stop: "Stop a member from replying in a topic", solve: "Choose solutions and labels in topics of others", seeall: "Read private topics of others", schedule: "Publish topics and replies later",
  free: "Write without approval and waiting times", erase: "Delete for good what is in the bin",
};
/** What the team does with members and the forum as a whole. Where nothing is set, team groups have it. */
export type Team = "warn" | "ban" | "spam" | "notes" | "badges" | "cases" | "private" | "events" | "invite" | "official" | "fast";
export const TEAM: Record<Team, string> = {
  warn: "Warn members and see earlier warnings", ban: "Ban members and lift bans", spam: "Remove new members as spammers", notes: "Write notes about members and set their level", badges: "Give and take away badges",
  cases: "Handle reports of illegal content, messages and events", private: "See what members show only to some people", events: "Add and change all events in the calendar", invite: "Invite people at any time, several with one link",
  official: "Mark own replies as the official answer", fast: "Write without speed limits and rules for words",
};
export type AnyRight = Right | Fine | Mod | Team;
export const isRight = (s: string): s is Right => Object.hasOwn(RIGHTS, s);
/** These aren't about a forum, so they only count everywhere. */
export const isGeneral = (s: string): boolean => s === "message" || s === "connect" || isTeam(s);
export const isFine = (s: string): s is Fine => Object.hasOwn(FINE, s);
export const isMod = (s: string): s is Mod => Object.hasOwn(MOD, s);
export const isTeam = (s: string): s is Team => Object.hasOwn(TEAM, s);
export const LABELS: Record<AnyRight, string> = { ...RIGHTS, ...FINE, ...MOD, ...TEAM };
/** Power over others. Needs an API key with "moderate", two-factor login if that is required, and never comes from a group that people enter on their own. */
export const isPower = (s: string): boolean => s === "moderate" || isMod(s) || isTeam(s);
/** Whoever has one of these somewhere counts as a moderator there. The rest only makes writing or reading easier. */
const ACTING: Mod[] = ["editall", "remove", "lock", "pin", "move", "approve", "stop", "solve"];

/** Stored instead of yes (1) and no (0). It beats every yes of other groups and of places further up. */
export const NEVER = -1;

/** Why something is allowed or not, see explain.ts for the words. */
export type Reason =
  /** No such forum, or the one above is hidden, or an API key without this permission. */
  | { code: "unknown" | "hidden" | "key"; node?: Row }
  | { code: "admin" | "guest" | "confirm" | "agree" }
  /** What one group says, or the exception for this member: stored for this forum, further up (then with `node`), for everything, or the standard. */
  | { code: "group"; group?: Row; yes: boolean; from: "forum" | "above" | "group" | "standard" | "nothing"; main: boolean; node?: Row; never?: boolean; umbrella?: boolean; but?: "read" | "joining" | "paused" };
export type Said = Extract<Reason, { code: "group" }>;
export interface Decision { yes: boolean; reasons: Reason[] }
const no = (reason: Reason): Decision => ({ yes: false, reasons: [reason] });

/** Applies when nothing is stored for a forum and group. */
export function defaultRights(group: Row): Rights {
  return { view: true, topic: group.id !== GUEST, reply: group.id !== GUEST, moderate: !!group.is_staff };
}
/** The standard of every right for people with this main group. The parts of moderating follow "moderate". */
export const standard = (group: Row, right: AnyRight): boolean => isRight(right) ? defaultRights(group)[right] : isFine(right) ? group.id !== GUEST || right === "download" : right !== "erase" && !!group.is_staff;

/** A group of the member, or without one the exceptions for the member alone. */
interface Source { key: string; group?: Row; main: boolean }
/** What is stored: the value, and the forum or category where. 0 = everywhere. */
export interface Stored { value: number; place: number }
const ME = "me";

/** Answers every permission question for one member (or guest). One instance per request. */
export class Access {
  readonly user: Row | null;
  readonly group: Row;
  /** Team member whose rights are on hold until two-factor login is set up. */
  readonly paused: boolean = false;
  /** What an API key may do. Missing for members who are logged in. */
  readonly scopes?: ReadonlySet<string>;
  /** Further groups the member belongs to. They only add rights, and are never team groups. */
  private more?: Row[];
  private nodeMap?: Map<number, Row>;
  private stored?: Map<string, number>;
  private readonly ways = new Map<number, number[]>();
  private readonly known = new Map<string, boolean>();
  private open?: ReadonlySet<string>;
  private confirm?: boolean;
  private agree?: boolean;

  constructor(user: Row | null, scopes?: ReadonlySet<string>) {
    this.user = user;
    this.scopes = scopes;
    this.group = db.get("SELECT * FROM groups WHERE id = ?", user?.group_id ?? GUEST)!;
    if (user && !user.totp_at && settings().staff2fa === "1") {
      if (this.group.is_staff || this.group.areas) {
        this.paused = true;
        this.group = db.get("SELECT * FROM groups WHERE id = ?", MEMBER)!;
      } else this.paused = db.all("SELECT name FROM member_rights WHERE user_id = ? AND value > 0", user.id).some((r) => isPower(r.name));
    }
  }
  allows(scope: string) { return !this.scopes || this.scopes.has(scope); }
  /** Belongs to a team group. What that allows is a question for team(). */
  get isStaff() { return !!this.group.is_staff && this.allows("moderate"); }
  /** Never with an API key: nothing in the admin area can be reached with one. */
  get isAdmin() { return !!this.group.is_admin && !this.scopes; }
  /** Areas of the administration that are open. Full administrators have all of them, others those of their main group. */
  get areas(): ReadonlySet<string> {
    return this.open ??= new Set(this.scopes || !this.user ? [] : this.group.is_admin ? [...Object.keys(AREAS), FULL] : String(this.group.areas).split(",").filter(isArea));
  }
  mayAdmin(areas: readonly string[]) { return areas.some((x) => this.areas.has(x)); }
  get groups(): Row[] {
    this.more ??= this.user ? db.all("SELECT g.* FROM user_groups x JOIN groups g ON g.id = x.group_id WHERE x.user_id = ? AND g.is_staff = 0 ORDER BY g.name", this.user.id) : [];
    return [this.group, ...this.more];
  }
  /** Upload limits in megabytes: the best of all groups. */
  get fileMb(): number { return Math.max(...this.groups.map((g) => g.file_mb)); }
  get quotaMb(): number { return Math.max(...this.groups.map((g) => g.quota_mb)); }

  /** Has to confirm the email address before writing anything. */
  get mustConfirm(): boolean {
    return this.confirm ??= !!this.user && mailEnabled && !this.group.is_admin && !this.user.email_verified_at && settings().confirmEmail === "1";
  }

  /** Terms, rules or privacy policy changed, and this member hasn't agreed yet. */
  get mustAgree(): boolean {
    return this.agree ??= !!this.user && !this.group.is_admin && agreeSince() > (this.user.rules_at ?? 0);
  }

  get nodes(): Map<number, Row> {
    if (this.nodeMap) return this.nodeMap;
    const map = this.nodeMap = new Map(db.all("SELECT * FROM nodes ORDER BY position, id").map((n) => [n.id as number, n]));
    // Numbers and the latest topic must not tell anything about private topics of others
    for (const n of map.values()) if (n.private_topics && this.ownOnly(n.id)) Object.assign(n, db.get(
      `SELECT COUNT(*) topic_count, COALESCE(SUM(reply_count + 1), 0) post_count, (SELECT id FROM topics WHERE forum_id = ?1 AND user_id = ?2 AND deleted_at IS NULL ORDER BY last_post_id DESC LIMIT 1) last_topic_id
       FROM topics WHERE forum_id = ?1 AND user_id = ?2 AND deleted_at IS NULL`, n.id, this.user?.id ?? 0));
    return map;
  }

  /* ---------- What is stored ---------- */

  private get rows(): Map<string, number> {
    if (this.stored) return this.stored;
    const map = this.stored = new Map<string, number>(), ids = idList(this.groups.map((g) => g.id));
    for (const p of db.all(`SELECT * FROM permissions WHERE group_id IN ${ids}`)) for (const r of Object.keys(RIGHTS)) if (p[r] !== null) map.set(`${p.group_id}:${p.node_id}:${r}`, p[r]);
    for (const f of db.all(`SELECT * FROM fine_rights WHERE group_id IN ${ids}`)) map.set(`${f.group_id}:${f.node_id ?? 0}:${f.name}`, f.value);
    if (this.user) for (const m of db.all("SELECT * FROM member_rights WHERE user_id = ?", this.user.id)) map.set(`${ME}:${m.node_id ?? 0}:${m.name}`, m.value);
    return map;
  }
  private get sources(): Source[] {
    return [...this.groups.map((group, i) => ({ key: String(group.id), group, main: i === 0 })), ...(this.user ? [{ key: ME, main: false }] : [])];
  }
  /** Where to look for a setting: the forum, whatever it takes over from, and last what counts everywhere. */
  way(nodeId: number): number[] {
    let way = this.ways.get(nodeId);
    if (!way) {
      way = [];
      for (let n = this.nodes.get(nodeId); n && !way.includes(n.id); n = n.inherit ? this.nodes.get(n.parent_id) : undefined) way.push(n.id);
      way.push(0);
      this.ways.set(nodeId, way);
    }
    return way;
  }
  /** The closest setting on the way counts, but a "never" further up beats it. `key` is the number of a group, or "me". */
  find(key: string, name: string, nodeId: number, above = false): Stored | undefined {
    let first: Stored | undefined;
    // `above` leaves out the place itself, to say what would count without a setting there
    for (const place of above ? this.way(nodeId).slice(1) : this.way(nodeId)) {
      const value = this.rows.get(`${key}:${place}:${name}`);
      if (value === undefined) continue;
      if (value < 0) return { value, place };
      first ??= { value, place };
    }
    return first;
  }

  /** What every group and the exceptions say about a right in one place, without asking who is allowed to act at all. */
  weigh(right: AnyRight, nodeId = 0): Decision {
    const node = this.nodes.get(nodeId), reasons = this.sources.map((s): Said => {
      const own = this.find(s.key, right, nodeId), above = isMod(right) ? this.find(s.key, "moderate", nodeId) : undefined;
      const never = own && own.value < 0 ? own : above && above.value < 0 ? above : undefined;
      // Deleting for good has to be allowed by name, it doesn't come with moderating
      const hit = never ?? own ?? (right === "erase" ? undefined : above), umbrella = !!hit && hit === above;
      const from = hit ? hit.place === 0 ? "group" : hit.place === nodeId ? "forum" : "above" : s.main ? "standard" : "nothing";
      const has = hit ? hit.value > 0 : s.main && standard(s.group!, right);
      return { code: "group", group: s.group, main: s.main, yes: has, from, ...(from === "above" ? { node: this.nodes.get(hit!.place) } : {}), ...(never ? { never: true } : {}), ...(umbrella ? { umbrella } : {}) };
    });
    for (const [i, r] of reasons.entries()) {
      if (!r.yes) continue;
      const s = this.sources[i];
      if (node && right !== "view" && !isFine(right) && !isTeam(right) && (this.find(s.key, "view", nodeId)?.value ?? 1) <= 0) r.but = "read";
      else if (isPower(right) && !s.main && this.paused) r.but = "paused";
      // Nobody becomes a moderator by joining a group on their own.
      else if (isPower(right) && !s.main && s.group && (s.group.joining === "open" || s.group.joining === "auto")) r.but = "joining";
      if (r.but) r.yes = false;
    }
    return { yes: !reasons.some((r) => r.never) && reasons.some((r) => r.yes), reasons };
  }

  /* ---------- Questions ---------- */

  can(right: Right | Mod, nodeId: number): boolean {
    const key = `${right}:${nodeId}`, known = this.known.get(key);
    if (known !== undefined) return known;
    const { yes } = this.decide(right, nodeId);
    this.known.set(key, yes);
    return yes;
  }

  /** Every answer about a right in a forum comes from here, with its reasons. */
  decide(right: Right | Mod, nodeId: number): Decision {
    const node = this.nodes.get(nodeId);
    if (!node || node.type !== "forum") return no({ code: "unknown" });
    // A subforum is only visible if the forum above it is.
    const parent = node.parent_id ? this.nodes.get(node.parent_id) : undefined;
    if (parent?.type === "forum" && !this.can("view", parent.id)) return no({ code: "hidden", node: parent });
    if (right !== "view" && !this.allows(isPower(right) ? "moderate" : "write")) return no({ code: "key" });
    if (this.group.is_admin) return { yes: true, reasons: [{ code: "admin" }] };
    if (right !== "view" && !this.user) return no({ code: "guest" });
    if (right !== "view" && this.mustConfirm) return no({ code: "confirm" });
    if (right !== "view" && this.mustAgree) return no({ code: "agree" });
    const d = this.weigh(right, nodeId);
    // One group may say yes to replying while another one, or a "never", takes away reading
    if (d.yes && right !== "view" && !this.can("view", nodeId)) return { yes: false, reasons: d.reasons.map((r) => r.code === "group" && r.yes ? { ...r, yes: false, but: "read" } : r) };
    return d;
  }

  /** The same for the finer rights. Without a forum it asks what counts where nothing else is set. */
  decideFine(right: Fine, nodeId = 0): Decision {
    // Reading, not writing: guests may do it unless an area says otherwise
    if (!this.user && right !== "download") return no({ code: "guest" });
    if (right !== "download" && !this.allows("write")) return no({ code: "key" });
    if (this.group.is_admin) return { yes: true, reasons: [{ code: "admin" }] };
    return this.weigh(right, nodeId);
  }
  fine(right: Fine, nodeId = 0): boolean { return this.decideFine(right, nodeId).yes; }
  /** In at least one forum. */
  fineSomewhere(right: Fine): boolean { return this.fine(right) || [...this.nodes.keys()].some((id) => this.fine(right, id) && this.can("view", id)); }

  /** What somebody does with members, not in a forum. */
  decideTeam(right: Team): Decision {
    if (!this.user) return no({ code: "guest" });
    if (!this.allows("moderate")) return no({ code: "key" });
    return this.group.is_admin ? { yes: true, reasons: [{ code: "admin" }] } : this.weigh(right);
  }
  team(right: Team): boolean {
    let yes = this.known.get(right);
    if (yes === undefined) this.known.set(right, yes = this.decideTeam(right).yes);
    return yes;
  }

  /** How long own posts can be changed there, in minutes: the best of all groups. 0 = always. */
  minutes(nodeId: number): number {
    if (this.group.is_admin) return 0;
    const all = this.groups.flatMap((group, i) => this.find(String(group.id), "minutes", nodeId)?.value ?? (i === 0 ? [Number(settings().editMinutes) || 0] : []));
    return all.includes(0) ? 0 : Math.max(...all);
  }

  forums(right: Right | Mod = "view"): number[] {
    return [...this.nodes.keys()].filter((id) => this.can(right, id));
  }

  /* Private topics: in some forums, members see their own topics only. Whatever shows topics asks one of these. */

  /** Sees nothing but own topics in this forum. Its moderators see all. */
  ownOnly(nodeId: number): boolean { return !!this.nodes.get(nodeId)?.private_topics && !this.can("seeall", nodeId); }
  /** May read every topic in this forum. */
  seesAll(nodeId: number): boolean { return this.can("view", nodeId) && !this.ownOnly(nodeId); }
  /** May read this topic, as far as the place where it is decides about that. Needs forum_id and user_id. */
  sees(t: Row): boolean { return this.can("view", t.forum_id) && (!this.ownOnly(t.forum_id) || (!!this.user && t.user_id === this.user.id)); }
  /** The same as an SQL condition for the topic `t`. */
  get topics(): string {
    // The plus keeps the database from collecting all topics of all forums first: walking through the newest ones is much faster
    const all = this.forums(), own = all.filter((id) => this.ownOnly(id)), rest = `+t.forum_id IN ${idList(all.filter((id) => !own.includes(id)))}`;
    return own.length && this.user ? `(${rest} OR (+t.forum_id IN ${idList(own)} AND t.user_id = ${Math.trunc(Number(this.user.id))}))` : rest;
  }

  /* ---------- Moderating ---------- */

  /** Has at least one part of moderating in this forum. */
  moderates(nodeId: number): boolean { return ACTING.some((r) => this.can(r, nodeId)); }
  get moderated(): number[] { return [...this.nodes.keys()].filter((id) => this.moderates(id)); }
  /** What was removed, or waits for approval, can be read by those who decide about it. */
  seesRemoved(nodeId: number): boolean { return this.can("remove", nodeId) || this.can("approve", nodeId); }
  /** Has something to do on the page for moderators. */
  get moderatesAny(): boolean { return this.isStaff || (["warn", "ban", "cases"] as const).some((r) => this.team(r)) || this.moderated.length > 0; }
}

/** IDs as a safe SQL list. Accepts numbers only. */
export const idList = (ids: number[]) => `(${ids.map((n) => Math.trunc(Number(n))).join(",") || "NULL"})`;
