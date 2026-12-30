/** What members hear about, and where: on the site, by email, as a message from the browser. New kinds go into this list. */
import { mailEnabled } from "./config.ts";
import { db, type Row } from "./db.ts";
import { settings } from "./settings.ts";

export type Way = "here" | "mail" | "push";
export interface NoticeKind {
  key: string; label: string;
  /** Name of the column for emails, after mail_. Without one, there is no choice: decisions are always sent. */
  mail?: string;
  /** False = always shown on the site. */
  here?: false;
  /** Only on or off. Emails and devices then follow another kind. */
  whole?: true;
  /** Only for those who may approve posts somewhere. */
  team?: true;
}
export const KINDS: NoticeKind[] = [
  { key: "mention", label: "Someone mentions me", mail: "mentions" },
  { key: "reply", label: "New replies in topics I follow", mail: "replies" },
  { key: "solution", label: "My reply is marked as the solution", mail: "solutions" },
  { key: "solved", label: "A topic I follow is solved", mail: "solved" },
  { key: "reaction", label: "Reactions to my posts and messages", mail: "reactions" },
  { key: "topic", label: "New topics in forums and labels and from members I follow", mail: "topics" },
  { key: "message", label: "New private messages", mail: "messages", here: false },
  { key: "bot", label: "Messages from the forum's bot", whole: true },
  { key: "reminder", label: "Reminders for bookmarks and for events I take part in", mail: "reminders" },
  { key: "badge", label: "Badges I receive", mail: "badges" },
  { key: "group", label: "Everything else, such as news about my groups and invitations", mail: "groups" },
  { key: "waiting", label: "Posts that wait for my approval", mail: "waiting", team: true },
  { key: "decision", label: "Decisions by the moderators about me", here: false },
];
/** Every column with a choice about emails, for turning them all off. */
export const MAILS = [...KINDS.flatMap((k) => k.mail ? [`mail_${k.mail}`] : []), "mail_weekly"];
const kindOf = new Map(KINDS.map((k) => [k.key, k]));

/** Does this member want to hear about it this way? Kinds nobody can choose are shown and pushed, but never emailed. */
export function wants(u: Row, way: Way, key: string): boolean {
  if (way === "mail") { const k = kindOf.get(key); return !!k?.mail && !!u[`mail_${k.mail}`]; }
  return !String(way === "here" ? u.here_off : u.push_off).split(" ").includes(key);
}
/** How to store something new for a member: undefined if nobody would ever see it. */
export function place(who: number | Row, key: string): { hidden: number; push: boolean } | undefined {
  const u = typeof who === "number" ? db.get("SELECT * FROM users WHERE id = ?", who) : who;
  if (!u) return undefined;
  const here = wants(u, "here", key), push = wants(u, "push", key);
  return here || push || (mailEnabled && wants(u, "mail", key)) ? { hidden: here ? 0 : 1, push } : undefined;
}
/** The kinds that may come as a message from the browser, as part of a query. */
export function pushed(u: Row, column: string): string {
  const off = KINDS.filter((k) => !wants(u, "push", k.key)).map((k) => `'${k.key}'`);
  return off.length ? `${column} NOT IN (${off.join(", ")})` : "1 = 1"; // an empty list isn't allowed there
}

/** Can this be chosen? Some things are always shown, or never emailed. */
export const canChoose = (k: NoticeKind, way: Way) => k.whole ? way === "here" : way === "mail" ? !!k.mail : way === "push" || k.here !== false;
/** What is off for new members, as here:… mail:… push:… */
export const offAtStart = () => new Set(settings().noticesOff.split(" ").filter(Boolean));
/** Gives a new member what the administrators chose. Everybody can change it afterwards. */
export function startNotices(userId: number) {
  const off = offAtStart(), list = (way: Way) => KINDS.filter((k) => canChoose(k, way) && off.has(`${way}:${k.key}`));
  db.run("UPDATE users SET here_off = ?, push_off = ? WHERE id = ?", list("here").map((k) => k.key).join(" "), list("push").map((k) => k.key).join(" "), userId);
  for (const k of list("mail")) db.run(`UPDATE users SET mail_${k.mail} = 0 WHERE id = ?`, userId);
}
