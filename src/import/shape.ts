/** What an importer hands over, and small helpers all of them use. */
import type { Row } from "../db.ts";
import { readable, wrapOld } from "../old-passwords.ts";
import type { Dump } from "./sql.ts";
import type { Context } from "./text.ts";

export interface User { id: number; name: string; email: string; pass: string; created: number; seen: number; verified: boolean; bannedUntil?: number | null; banned?: boolean; reason?: string; location?: string; title?: string; bio?: string;
  signature?: (x: Context) => string;
  /** Possible places of the profile picture, below the folder with the pictures or the one with the uploads. */
  picture?: string[] }
/** `position` only has to sort. A `label` isn't a place but a mark on topics. `closed`: not everybody could read it. */
export interface Place { id: number; parent: number; kind: "category" | "forum" | "label"; title: string; description: string; position: number; slug?: string; closed?: boolean }
export interface Topic { id: number; forum: number; labels?: number[]; user: number; guest?: string; title: string; created: number; pinned: boolean; locked: boolean; views: number; solution?: number }
export interface Post { id: number; topic: number; user: number; guest?: string; created: number; edited: number; text: (x: Context & { topicPost: (t: string, n: string) => number | undefined }) => string; number?: number }
/** `paths` are possible places below the folder with the uploads. */
export interface Upload { id: string; post: number; user: number; name: string; paths: string[] }
/** One per topic. `most` answers may be chosen, 0 means as many as there are. `closes` is a time, 0 means never. */
export interface OldPoll { topic: number; question: string; options: { id: number; text: string }[]; votes: { option: number; user: number }[]; most: number; closes: number; change: boolean; names: boolean; later: boolean }
/** Goes only to `members`: those who took part and still have it. Messages with the same `key` are one conversation. */
export interface OldMessage { key: string; title: string; user: number; guest?: string; created: number; members: number[]; text: (x: Context) => string }
export interface Source {
  title: string; core: string[]; tables: Record<string, string>;
  /** Which folder --files expects. */
  folder: string;
  /** Which folder --pictures expects, if the profile pictures are somewhere else. */
  pictures?: string;
  /** Speeds up reading. */
  indexes: [table: string, column: string][];
  users(d: Dump): Iterable<User>; places(d: Dump): Iterable<Place>; topics(d: Dump): Iterable<Topic>;
  /** Oldest first. */
  posts(d: Dump): Iterable<Post>;
  likes?(d: Dump): Iterable<{ post: number; user: number; at: number }>;
  uploads?(d: Dump): Iterable<Upload>;
  polls?(d: Dump): Iterable<OldPoll>;
  /** Oldest first. */
  messages?(d: Dump): Iterable<OldMessage>;
  /** Gives a table its name in `tables`, where the prefix isn't enough. */
  rename?(table: string): string;
}

export const at = (seconds: unknown) => Number(seconds ?? 0) * 1000;
export const time = (s: unknown) => s ? Date.parse(String(s).trim().replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00").replace(/(T[\d:.]+)$/, "$1Z")) || 0 : 0;
export const hash = (kind: string, h: string) => readable(h ?? "") ? wrapOld(kind, h) : "";
/** A dump may lack a table that only an extension creates. The reader makes an empty one then. */
export function* map<T>(rows: Iterable<Row>, fn: (r: Row) => T): Generator<T> { for (const r of rows) yield fn(r); }

/** Reads what PHP's serialize() wrote. Only arrays, texts and numbers, anything else gives undefined. */
export function unserialize(text: string): unknown {
  const b = Buffer.from(text);
  let at = 0;
  const until = (c: string) => { const e = b.indexOf(c, at); if (e < 0) throw new Error(); const s = b.toString("utf8", at, e); at = e + c.length; return s; };
  const value = (depth: number): unknown => {
    const kind = until(":");
    if (kind === "i" || kind === "d" || kind === "b") return Number(until(";"));
    if (kind === "s") { const n = Number(until(":")), s = b.toString("utf8", at + 1, at + 1 + n); if (b[at] !== 34 || b.toString("latin1", at + 1 + n, at + 3 + n) !== '";') throw new Error(); at += n + 3; return s; }
    if (kind !== "a" || depth > 5) throw new Error();
    const n = Number(until(":")), out = new Map<string, unknown>();
    if (b[at++] !== 123) throw new Error();
    for (let i = 0; i < n; i++) { const k = value(depth + 1); out.set(String(k), value(depth + 1)); }
    if (b[at++] !== 125) throw new Error();
    return out;
  };
  try { return value(0); } catch { return undefined; }
}
/** “Re: Re: Meeting” belongs to “Meeting”. For software that doesn't store what a message answers. */
export const thread = (title: string) => title.replace(/^(?:\s*(?:re|aw|wg|fw|fwd)\s*(?:\[\d+\])?:)+/i, "").trim().toLowerCase();
/**
 * For software where every member has a copy. The same people under the same title are one conversation, so nobody gets to see an answer that went only to some.
 * `to` are the recipients everyone could see. Whoever else holds a copy (blind copies, groups) gets a conversation of their own, which nobody else sees.
 */
export function* deliver(m: Omit<OldMessage, "key" | "members">, key: string, to: number[], holders: Iterable<number>): Generator<OldMessage> {
  const open = [...new Set([m.user, ...to])].sort((a, b) => a - b), have = new Set(holders), members = open.filter((u) => have.has(u));
  if (members.length) yield { ...m, key: `${key}|${open}`, members };
  for (const u of have) if (!open.includes(u)) yield { ...m, key: `${key}|${open}|${u}`, members: [u] };
}
/** The rows of a table by one of its columns, for the few that a poll needs. */
export const grouped = (rows: Iterable<Row>, by: string) => { const m = new Map<number, Row[]>(); for (const r of rows) { const l = m.get(r[by]); if (l) l.push(r); else m.set(r[by], [r]); } return m; };
