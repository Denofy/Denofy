/** Short messages at the top of every page, or only of some. */
import type { Access } from "./access.ts";
import { db, type Row } from "./db.ts";
import { render } from "./forum.ts";

export const TONES = { "": "Plain", good: "Good news", warn: "Please note", bad: "Important" } as const;
export const PLACES = { "": "On every page", home: "Only on the first page", forums: "Only in forums and topics" } as const;
export interface Announcement { text: string; members: boolean; days: number; tone: string; place: string; groups: number[]; from?: number }

export const all = () => db.all("SELECT * FROM announcements ORDER BY id DESC");
export function add(a: Announcement) {
  const from = a.from && a.from > Date.now() ? a.from : null;
  db.run("INSERT INTO announcements (text, html, members_only, created_at, ends_at, tone, place, groups, starts_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", a.text, render(a.text).html, a.members ? 1 : 0, Date.now(),
    a.days ? (from ?? Date.now()) + a.days * 86400_000 : null, Object.hasOwn(TONES, a.tone) ? a.tone : "", Object.hasOwn(PLACES, a.place) ? a.place : "", a.groups.join(","), from);
}
export const groupsOf = (a: Row): number[] => String(a.groups).split(",").map(Number).filter(Boolean);

const fits = (place: string, path: string) => !place || (place === "home" ? path === "/" : /^\/(forum|topic)\//.test(path));
/** `hidden`: ids a visitor without an account has closed, from a cookie. */
export function current(a: Access, hidden: string, path: string): Row[] {
  const id = a.user?.id ?? 0, now = Date.now(), closed = new Set(id ? [] : hidden.split("."));
  const list = db.all("SELECT * FROM announcements a WHERE (ends_at IS NULL OR ends_at > ?1) AND (starts_at IS NULL OR starts_at <= ?1) AND (members_only = 0 OR ?2 > 0) AND NOT EXISTS (SELECT 1 FROM announcements_seen s WHERE s.announcement_id = a.id AND s.user_id = ?2) ORDER BY id DESC", now, id);
  return list.filter((x) => { const groups = groupsOf(x); return !closed.has(String(x.id)) && fits(x.place, path) && (!groups.length || a.groups.some((g) => groups.includes(g.id))); }).slice(0, 3);
}
