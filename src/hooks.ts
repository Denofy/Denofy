/** Where extensions connect: events, filters, blocks on pages, menu entries, scripts and regular work. Everything returns a function that takes it back. */
import { logError } from "./errors.ts";
import { raw, type Raw } from "./html.ts";
import type { Ctx } from "./http.ts";
import type { Row } from "./db.ts";
import type { PageKind, Place } from "./widgets.ts";

/** Events after saving. */
export interface Events {
  "topic.created": { topicId: number; postId: number; userId: number; pending: boolean };
  "post.created": { topicId: number; postId: number; userId: number; pending: boolean };
  /** Visible for others now: right after writing, or once a moderator has approved it. */
  "topic.published": { topicId: number; postId: number };
  "post.published": { topicId: number; postId: number };
  "post.edited": { topicId: number; postId: number; byId: number };
  "topic.solved": { topicId: number; postId: number };
  /** Others can't see it any more: removed, or hidden after reports. `byId` is null if nobody decided it. */
  "topic.removed": { topicId: number; postId: number; byId: number | null };
  "post.removed": { topicId: number; postId: number; byId: number | null };
  /** It is back after that. */
  "topic.restored": { topicId: number; postId: number };
  "post.restored": { topicId: number; postId: number };
  "topic.moved": { topicId: number; from: number; to: number };
  /** All posts of a topic are in another one now. */
  "topic.merged": { topicId: number; into: number };
  /** `type` is empty if somebody took their reaction back. */
  "post.reacted": { topicId: number; postId: number; userId: number; type: string };
  "report.created": { postId: number };
  "user.registered": { userId: number };
  "user.renamed": { userId: number; from: string; to: string };
  /** `until` is null if it has no end. Nothing is told when a ban ends by itself. */
  "user.banned": { userId: number; byId: number; until: number | null };
  "user.unbanned": { userId: number; byId: number };
  /** The name is gone already. To delete what you store, use `personal` instead: it also works for accounts that were deleted while the extension was off. */
  "user.deleted": { userId: number };
  /** A file of a version was downloaded. Counts once a day per person, and never for its author. */
  "file.downloaded": { fileId: number; postId: number };
}
/** Places on pages where extensions can show something, with what they get to know about the page. */
export interface Slots {
  "page.top": {}; "page.bottom": {}; "side": {}; "menu": {}; "footer": {};
  "home.top": {}; "home.aside": {}; "home.bottom": {};
  "forum.top": { forum: Row }; "forum.bottom": { forum: Row }; "topic.top": { topic: Row }; "topic.bottom": { topic: Row };
  "post.author": { post: Row; topic: Row }; "post.bottom": { post: Row; topic: Row };
  "member.top": { member: Row }; "member.bottom": { member: Row };
}
/** One question to administrators, or to members with memberSettings(). The forum builds the form by itself. */
export interface Setting {
  name: string; label: string; type?: "text" | "long" | "number" | "yesno" | "choice" | "forum" | "groups";
  value?: string; hint?: string; choices?: [value: string, label: string][]; min?: number; max?: number;
  /** What it is called if no forum is chosen. */
  none?: string;
}
/** A kind of widget. The forum draws the box and the heading around what `show` returns. */
export interface WidgetType {
  label: string; description?: string; settings: Setting[];
  /** Nothing to show = the widget stays hidden. `others` are the kinds of all widgets on the page, `topic` is the one somebody is reading. */
  show: (c: Ctx, option: (name: string) => string, others: string[], topic?: Row) => Raw | undefined | false | "";
  /** The only pages it has something to show on, if it isn't all of them. */
  pages?: PageKind[];
  /** Where a new one stands, if it isn't beside the content. */
  place?: Place;
  /** Where “Show all” leads. */
  more?: string;
  /** The usual heading, if it isn't the label. */
  heading?: (option: (name: string) => string) => string;
  /** Why the answers can't be saved. */
  problem?: (option: (name: string) => string) => string;
}
export type Undo = () => void;
/** What extensions ask every member, by extension. */
export const memberForms = new Map<string, Setting[]>();
type Handler<K extends keyof Events> = (data: Events[K]) => void | Promise<void>;
type Block<K extends keyof Slots> = (c: Ctx, data: Slots[K]) => Raw | undefined | false | "";
interface Link { href: string; label: string }
interface Job { minutes: number; next: number; busy: boolean; fn: () => void | Promise<void>; name: string }

const handlers = new Map<string, Handler<any>[]>();
const blocks = new Map<string, { fn: Block<any>; order: number }[]>();
const filters: ((text: string) => string)[] = [];
/** Where a text is meant to go: the forum, and the topic if there is one already. */
export interface Where { forum?: number; topic?: number }
const checks: ((text: string, user: Row, where: Where) => string | undefined | false)[] = [];
const jobs: Job[] = [];
export const navLinks: Link[] = [];
/** Kinds of widgets from extensions. */
export const widgetTypes = new Map<string, WidgetType>();
export function addWidget(id: string, type: WidgetType): Undo {
  if (widgetTypes.has(id)) throw new Error(`There is already a widget ${id}.`);
  widgetTypes.set(id, type);
  return () => void widgetTypes.delete(id);
}
/** Addresses of style sheets and scripts that every page loads. */
export const styles: string[] = [];
export const scripts: string[] = [];

export function put<T>(list: T[], item: T): Undo {
  list.push(item);
  return () => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); };
}
const listIn = <T>(map: Map<string, T[]>, key: string) => { let l = map.get(key); if (!l) map.set(key, l = []); return l; };

export const on = <K extends keyof Events>(event: K, fn: Handler<K>): Undo => put(listIn(handlers, event), fn);
/** Errors in an extension are logged and never stop the forum. */
export function emit<K extends keyof Events>(event: K, data: Events[K]) {
  for (const fn of [...handlers.get(event) ?? []]) {
    Promise.resolve().then(() => fn(data)).catch((e) => logError(`Extension, event ${event}`, e));
  }
}
/** Saving can't wait, and nobody notices a missing answer. Without this, "undefined" or "[object Promise]" would replace what somebody wrote. */
function said(answer: unknown): string {
  if (answer instanceof Promise) { answer.catch(() => {}); throw new Error("It has to answer at once, so its function can't be async."); }
  if (typeof answer !== "string") throw new Error(`It has to return a text, not ${typeof answer}.`);
  return answer;
}
export const addFilter = (fn: (text: string) => string): Undo => put(filters, fn);
export function filterText(text: string): string {
  for (const fn of filters) {
    try { text = said(fn(text)); } catch (e) { logError("Extension, text filter", e); }
  }
  return text;
}
export const addCheck = (fn: (typeof checks)[number]): Undo => put(checks, fn);
/** Why an extension refuses a text, or an empty string. */
export function refusal(text: string, user: Row, where: Where): string {
  for (const fn of checks) {
    try { const why = fn(text, user, where); if (why) return said(why); } catch (e) { logError("Extension, check of a text", e); }
  }
  return "";
}
export function addBlock<K extends keyof Slots>(slot: K, fn: Block<K>, order = 0): Undo {
  const list = listIn(blocks, slot), undo = put(list, { fn, order });
  list.sort((a, b) => a.order - b.order);
  return undo;
}
/** What extensions show in this place. */
export function block<K extends keyof Slots>(slot: K, c: Ctx, data: Slots[K]): Raw {
  let out = "";
  for (const { fn } of blocks.get(slot) ?? []) {
    try { const x = fn(c, data); if (x) out += x.s; } catch (e) { logError(`Extension, block ${slot}`, e); }
  }
  return raw(out);
}
export function every(minutes: number, fn: Job["fn"], name = "job"): Undo {
  const m = Math.max(1, minutes);
  return put(jobs, { minutes: m, next: Date.now() + m * 60_000, busy: false, fn, name });
}
/** What an extension knows about members. The forum asks for it when somebody exports their data, and has it deleted with the account. */
export interface Personal {
  /** Everything stored about this member, or nothing. Becomes part of their export as JSON. */
  export: (userId: number) => unknown;
  /** Delete it. Can be called again for the same member, so it must not matter if nothing is left. */
  erase: (userId: number) => void;
}
export const personal = new Map<string, Personal>();
export function addPersonal(id: string, p: Personal): Undo {
  if (personal.has(id)) throw new Error("personal() can only be called once.");
  personal.set(id, p);
  return () => void personal.delete(id);
}
/** For the export of a member: an entry for every extension that has something. */
export function personalData(userId: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [id, p] of personal) {
    try { const x = p.export(userId); if (x !== undefined && x !== null) out[id] = JSON.parse(JSON.stringify(x)); }
    catch (e) { logError(`Extension ${id}, export of personal data`, e); out[id] = { error: "This part couldn't be read. Please ask the administrators." }; }
  }
  return out;
}
/** Returns whether it worked everywhere, or in the one extension that is asked for. */
export function erasePersonal(userId: number, only?: string): boolean {
  let ok = true;
  for (const [id, p] of personal) if (!only || id === only) {
    try { p.erase(userId); } catch (e) { ok = false; logError(`Extension ${id}, deletion of personal data`, e); }
  }
  return ok;
}
export async function runJobs(now = Date.now()) {
  await Promise.all(jobs.filter((j) => !j.busy && j.next <= now).map(async (j) => {
    j.busy = true; j.next = now + j.minutes * 60_000;
    try { await j.fn(); } catch (e) { logError(`Extension, ${j.name}`, e); } finally { j.busy = false; }
  }));
}
export type { Row };
