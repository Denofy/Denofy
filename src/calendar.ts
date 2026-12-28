/**
 * The calendar. An event has times as a clock on the wall shows them, so that a meeting at 19:00 stays at 19:00 when
 * summer time begins. Repeated events are one row; their days are worked out when needed.
 */
import type { Access } from "./access.ts";
import { alert } from "./community.ts";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { render } from "./forum.ts";
import { tr } from "./i18n.ts";
import { plain } from "./seo.ts";
import { settings } from "./settings.ts";
import { REGULAR, trustOf } from "./trust.ts";
import { DAY, HOUR, wallDate, wallTime } from "./util.ts";

export type Answer = "yes" | "maybe" | "no";
export const REPEATS: [string, string][] = [["", "Not at all"], ["week", "Every week"], ["weeks", "Every two weeks"], ["month", "Every month on the same day"], ["year", "Every year"]];
export interface EventInput { title: string; place: string; body: string; starts: string; ends: string; allDay: boolean; repeats: string; until: string; seats: number; topicId: number | null }
/** One time an event takes place. `from` and `to` are on the wall clock, see wall(). */
export interface Date1 { event: Row; day: string; from: number; to: number; off: boolean }

/* ---------- Who ---------- */

export const mayView = (a: Access): boolean => { const who = settings().calendar; return who === "all" || (who === "members" && !!a.user); };
export function mayAdd(a: Access): boolean {
  if (!a.user || a.mustConfirm || !mayView(a)) return false;
  const who = settings().calendarAdd;
  return a.team("events") || (!a.user.held && (who === "members" || (who === "regular" && trustOf(a.user) >= REGULAR)));
}
export const mayChange = (a: Access, e: Row): boolean => !!a.user && mayView(a) && (a.team("events") || (e.user_id === a.user.id && !a.user.held));

/* ---------- Times ---------- */

/** A time on the wall clock as a number: that of the same time in UTC. Only for counting and showing. */
export const wall = (s: string): number => Date.parse(s.length === 10 ? s + "T00:00Z" : s + "Z");
export const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10);
export const stamp = (t: number): string => new Date(t).toISOString().slice(0, 16);
export const isDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(wall(s)) && dayOf(wall(s)) === s;
export const isTime = (s: string): boolean => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && !Number.isNaN(wall(s)) && stamp(wall(s)) === s;
export const isZone = (zone: string): boolean => { try { new Intl.DateTimeFormat("en", { timeZone: zone }); return !!zone; } catch { return false; } };

const clocks = new Map<string, Intl.DateTimeFormat>();
/** What the clock on the wall shows at a moment. */
export function clock(t: number, zone = settings().timeZone): number {
  if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  const p = Object.fromEntries(clocks.get(zone)!.formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
/** The moment at which the clock on the wall shows this. */
export function moment(w: number, zone = settings().timeZone): number {
  const first = w - (clock(w, zone) - w);
  return w - (clock(first, zone) - first);
}
export const zoneName = (): string => settings().timeZone.replaceAll("_", " ");

const MAX = 4000;
/** The days on which an event begins, from and until a time on the wall clock. */
function starts(e: Row, from: number, to: number): number[] {
  const first = wall(e.starts), long = wall(e.ends) - first, until = e.repeat_until ? wall(e.repeat_until) + DAY : Infinity, out: number[] = [];
  const add = (t: number) => { if (t + long >= from && t < to && t < until) out.push(t); };
  if (!e.repeats) { add(first); return out; }
  if (e.repeats === "week" || e.repeats === "weeks") {
    const step = (e.repeats === "week" ? 7 : 14) * DAY;
    for (let i = Math.max(0, Math.floor((from - long - first) / step)), n = 0; first + i * step < Math.min(to, until) && n < MAX; i++, n++) add(first + i * step);
    return out;
  }
  const d = new Date(first), by = e.repeats === "month" ? 1 : 12;
  for (let i = 0; i < MAX; i++) {
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i * by, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
    if (t >= to || t >= until) break;
    if (new Date(t).getUTCDate() === d.getUTCDate()) add(t); // not in months without a 31st
  }
  return out;
}
const offOf = (id: number) => new Set(db.all("SELECT day FROM events_off WHERE event_id = ?", id).map((x) => x.day as string));
export function datesOf(e: Row, from: number, to: number): Date1[] {
  const off = offOf(e.id), long = wall(e.ends) - wall(e.starts);
  return starts(e, from, to).map((t) => ({ event: e, day: dayOf(t), from: t, to: t + long, off: !!e.cancelled_at || off.has(dayOf(t)) }));
}
/** Everything that touches a span of time on the wall clock, in order. */
export function between(from: number, to: number): Date1[] {
  const rows = db.all("SELECT e.*, u.username FROM events e JOIN users u ON u.id = e.user_id WHERE e.starts < ? AND (e.repeats <> '' OR e.ends >= ?) AND (e.repeat_until = '' OR e.repeat_until >= ?)", stamp(to), dayOf(from), dayOf(from - 60 * DAY));
  return rows.flatMap((e) => datesOf(e, from, to)).filter((d) => d.to > from || (d.event.all_day && d.to >= from) || d.from >= from).sort((x, y) => x.from - y.from || x.event.id - y.event.id);
}
/** What comes next, including what is going on right now. */
export function upcoming(count: number, days = 365): Date1[] {
  const now = clock(Date.now()), today = wall(dayOf(now));
  return between(today, now + days * DAY).filter((d) => !d.off && !over(d, now)).slice(0, count);
}
export const over = (d: Date1, now = clock(Date.now())): boolean => (d.event.all_day ? d.to + DAY : d.to) <= now;
/** The day asked for, else the next one, else the last. */
export function dateOf(e: Row, day = ""): Date1 | undefined {
  if (day) return isDay(day) ? datesOf(e, wall(day), wall(day) + DAY).find((d) => d.day === day) : undefined;
  const now = clock(Date.now()), next = datesOf(e, now - 61 * DAY, now + 5 * 366 * DAY).find((d) => !over(d, now) && !d.off); // events last 60 days at most
  if (next) return next;
  const past = datesOf(e, wall(e.starts), now).filter((d) => over(d, now));
  return past.findLast((d) => !d.off) ?? past.at(-1) ?? datesOf(e, wall(e.starts), wall(e.starts) + DAY)[0];
}
export const isLong = (d: Date1) => dayOf(d.from) !== dayOf(d.to);
/** "3 March 2027, 19:00 to 21:00", in the language of whoever reads it. */
export function spoken(d: Date1): string {
  if (d.event.all_day) return isLong(d) ? tr`${wallDate(d.from)} to ${wallDate(d.to)}` : wallDate(d.from);
  if (d.from === d.to) return `${wallDate(d.from)}, ${wallTime(d.from)}`;
  return isLong(d) ? tr`${`${wallDate(d.from)}, ${wallTime(d.from)}`} to ${`${wallDate(d.to)}, ${wallTime(d.to)}`}` : tr`${`${wallDate(d.from)}, ${wallTime(d.from)}`} to ${wallTime(d.to)}`;
}
export const link = (d: Date1): string => `/event/${d.event.id}${d.event.repeats ? `?day=${d.day}` : ""}`;

/* ---------- Writing ---------- */

export const find = (id: number): Row | undefined => db.get("SELECT e.*, u.username, u.avatar_at FROM events e JOIN users u ON u.id = e.user_id WHERE e.id = ?", id);
/** Returns an error message or an empty string. The first day of an event that is already there may be long ago. */
export function check(x: EventInput, old?: Row): string {
  if (x.title.length < 3) return "The title needs at least 3 characters.";
  const ok = x.allDay ? isDay : isTime;
  if (!ok(x.starts) || !ok(x.ends)) return "Say when it begins and ends.";
  if (wall(x.ends) < wall(x.starts)) return "It can't end before it begins.";
  const long = wall(x.ends) - wall(x.starts), year = Number(x.starts.slice(0, 4)), now = new Date().getUTCFullYear();
  if (x.starts.slice(0, 10) !== old?.starts.slice(0, 10) && (year < now - 1 || year > now + 10)) return "Choose a day within the next ten years.";
  if (long > 60 * DAY) return "An event can last 60 days at most.";
  if (x.repeats && long >= { week: 7, weeks: 14, month: 28, year: 60 }[x.repeats]! * DAY) return "It would begin again before it is over.";
  if (x.until && (!isDay(x.until) || x.until < x.starts.slice(0, 10))) return "The last day of the repetition is before the first.";
  return "";
}
const values = (x: EventInput) => [x.title, x.place, x.body, x.body ? render(x.body).html : "", x.starts, x.ends, Number(x.allDay), x.repeats, x.repeats ? x.until : "", x.seats, x.topicId];
export const add = (userId: number, x: EventInput): number => db.run(
  "INSERT INTO events (title, place, body, html, starts, ends, all_day, repeats, repeat_until, seats, topic_id, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", ...values(x), userId, Date.now()).id;

/** Those who want to come on one of the days that aren't over yet, without the one who changes something. */
function guests(e: Row, byId: number, day = ""): number[] {
  const now = clock(Date.now()), long = wall(e.ends) - wall(e.starts), ahead = new Map<string, boolean>();
  const isAhead = (d: string) => { if (!ahead.has(d)) { const date = dateOf(e, d); ahead.set(d, !!date && !over(date, now)); } return ahead.get(d)!; };
  const rows = db.all("SELECT user_id, day FROM event_answers WHERE event_id = ? AND day >= ? AND (? = '' OR day = ?) AND answer <> 'no' AND user_id <> ? ORDER BY day", e.id, dayOf(now - long - DAY), day, day, byId);
  return [...new Set(rows.filter((x) => isAhead(x.day)).map((x) => x.user_id as number))];
}
export function change(e: Row, x: EventInput, byId: number) {
  db.tx(() => {
    const people = guests(e, byId), today = dayOf(clock(Date.now()));
    db.run("UPDATE events SET title = ?, place = ?, body = ?, html = ?, starts = ?, ends = ?, all_day = ?, repeats = ?, repeat_until = ?, seats = ?, topic_id = ?, edited_at = ? WHERE id = ?", ...values(x), Date.now(), e.id);
    const now = find(e.id)!;
    if (!now.repeats) {
      // Only one day is left. It takes the answers with it when it moves, and what was said about other days goes
      const day = dayOf(wall(now.starts)), before = e.repeats ? day : dayOf(wall(e.starts)), moved = e.starts !== now.starts || e.all_day !== now.all_day;
      if (offOf(e.id).has(before) && !e.cancelled_at) db.run("UPDATE events SET cancelled_at = ? WHERE id = ?", Date.now(), e.id);
      db.run("DELETE FROM events_off WHERE event_id = ?", e.id);
      db.run("DELETE FROM event_answers WHERE event_id = ? AND day <> ?", e.id, before);
      if (moved) db.run("UPDATE event_answers SET day = ?, reminded = 0 WHERE event_id = ?", day, e.id);
    } else for (const { day } of db.all("SELECT DISTINCT day FROM event_answers WHERE event_id = ? AND day >= ?", e.id, today)) if (!dateOf(now, day)) db.run("DELETE FROM event_answers WHERE event_id = ? AND day = ?", e.id, day);
    if (["starts", "ends", "all_day", "repeats", "place"].some((k) => e[k] !== now[k])) for (const id of people) alert(id, () => tr`Changed: “${now.title}”. Look at the time and place again.`, `/event/${e.id}`);
  });
}
/** Calls off everything, or one day of a repeated event. */
export function callOff(e: Row, byId: number, day = "") {
  db.tx(() => {
    const people = guests(e, byId, day);
    if (day) db.run("INSERT OR IGNORE INTO events_off VALUES (?, ?)", e.id, day);
    else db.run("UPDATE events SET cancelled_at = ? WHERE id = ?", Date.now(), e.id);
    for (const id of people) alert(id, () => day ? tr`“${e.title}” on ${wallDate(wall(day))} is cancelled.` : tr`“${e.title}” is cancelled.`, `/event/${e.id}${day ? `?day=${day}` : ""}`);
  });
}
export function callOn(e: Row, day = "") {
  if (day) db.run("DELETE FROM events_off WHERE event_id = ? AND day = ?", e.id, day);
  else db.tx(() => {
    db.run("UPDATE events SET cancelled_at = NULL WHERE id = ?", e.id);
    if (!e.repeats) db.run("DELETE FROM events_off WHERE event_id = ?", e.id); // from the time when it still repeated
  });
}
/** Deletes an event. Those who wanted to come hear about it, and the author if it was the team. */
export function remove(e: Row, byId: number, reason = "") {
  db.tx(() => {
    if (!e.cancelled_at) for (const id of guests(e, byId)) alert(id, () => tr`“${e.title}” is cancelled.`, "/calendar");
    if (e.user_id !== byId) alert(e.user_id, () => tr`The moderators removed your event “${e.title}”. Reason: ${reason}`, "/contact", "decision");
    db.run("DELETE FROM events WHERE id = ?", e.id);
  });
}

/* ---------- Answers ---------- */

const SOON = 3 * HOUR;
export const answers = (e: Row, day: string): Row[] => db.all("SELECT a.answer, a.created_at, u.id, u.username, u.avatar_at FROM event_answers a JOIN users u ON u.id = a.user_id WHERE a.event_id = ? AND a.day = ? ORDER BY a.created_at, u.id", e.id, day);
/** Returns an error message or an empty string. An empty answer takes it back. */
export function answer(d: Date1, userId: number, what: Answer | ""): string {
  if (d.off) return "This event is cancelled.";
  if (over(d)) return "This event is already over.";
  return db.tx(() => {
    const e = d.event;
    if (!what) { db.run("DELETE FROM event_answers WHERE event_id = ? AND day = ? AND user_id = ?", e.id, d.day, userId); return ""; }
    if (what === "yes" && e.seats && db.value("SELECT COUNT(*) FROM event_answers WHERE event_id = ? AND day = ? AND answer = 'yes' AND user_id <> ?", e.id, d.day, userId) >= e.seats) return "All places are taken.";
    db.run(`INSERT INTO event_answers VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (event_id, day, user_id) DO UPDATE SET answer = excluded.answer, created_at = excluded.created_at`, e.id, d.day, userId, what, Date.now(), Number(moment(d.from) - Date.now() < SOON));
    return "";
  });
}
/** Tells those who said yes a day before, or shortly before if they decided later than that. */
export function remindDue(now = Date.now()) {
  const here = clock(now);
  let room = 200;
  for (const { event_id, day } of db.all("SELECT DISTINCT event_id, day FROM event_answers WHERE answer = 'yes' AND reminded = 0 AND day <= ? AND day >= ? ORDER BY day, event_id", dayOf(here + DAY), dayOf(here - DAY))) {
    const e = find(event_id)!, d = dateOf(e, day), left = d ? moment(d.from) - now : -1;
    if (left > DAY) continue;
    // Whoever decided less than a day before only hears shortly before. They must not take the room of those who are due
    const until = left > SOON ? now + left - DAY : Number.MAX_SAFE_INTEGER;
    for (const { user_id } of db.all("SELECT user_id FROM event_answers WHERE event_id = ? AND day = ? AND answer = 'yes' AND reminded = 0 AND created_at < ? ORDER BY user_id LIMIT ?", event_id, day, until, room)) {
      db.run("UPDATE event_answers SET reminded = 1 WHERE event_id = ? AND day = ? AND user_id = ?", event_id, day, user_id);
      if (d && !d.off && left > 0 && settings().calendar !== "0") alert(user_id, () => tr`Reminder: “${e.title}”, ${spoken(d)}`, link(d), "reminder");
      room--;
    }
    if (room <= 0) return;
  }
}

/* ---------- For other calendars ---------- */

const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n").replace(/[\u0000-\u001f\u007f]/g, "");
/** No line may be longer than 75 bytes; what is left goes on in the next, behind a space. */
function fold(line: string): string {
  let out = "", size = 0;
  for (const ch of line) { const n = Buffer.byteLength(ch); if (size + n > 74) { out += "\r\n "; size = 1; } out += ch; size += n; }
  return out;
}
const basic = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
/** A calendar file (RFC 5545). Every date stands for itself and in UTC, which all programs understand. */
export function ics(dates: Date1[], name: string, /** An address that is asked again and again. */ again = false): string {
  const host = new URL(config.siteUrl).hostname;
  const lines = dates.flatMap((d) => { const e = d.event; return ["BEGIN:VEVENT", `UID:event-${e.id}-${d.day}@${host}`, `DTSTAMP:${basic(e.edited_at ?? e.created_at)}`,
    ...(e.all_day ? [`DTSTART;VALUE=DATE:${dayOf(d.from).replaceAll("-", "")}`, `DTEND;VALUE=DATE:${dayOf(d.to + DAY).replaceAll("-", "")}`] : [`DTSTART:${basic(moment(d.from))}`, ...(d.to > d.from ? [`DTEND:${basic(moment(d.to))}`] : [])]),
    `SUMMARY:${text(e.title)}`, ...(e.place ? [`LOCATION:${text(e.place)}`] : []), ...(e.html ? [`DESCRIPTION:${text(plain(e.html).slice(0, 2000))}`] : []), `URL:${config.siteUrl}${link(d)}`, ...(d.off ? ["STATUS:CANCELLED"] : []), "END:VEVENT"]; });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Denofy//Calendar//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${text(name)}`, ...(again ? ["REFRESH-INTERVAL;VALUE=DURATION:P1D", "X-PUBLISHED-TTL:P1D"] : []), ...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}
