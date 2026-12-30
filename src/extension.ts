/**
 * The extension API and its loader.
 * An extension is a folder extensions/<id>/ with extension.json (who it is) and index.ts (what it does, default export of type Extension).
 * It runs with all privileges of the server. Only enable code you trust. The code of extensions that are off is never read.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { versionsOf, itemsOf, type Attached } from "./attached.ts";
import { alert, joinGroup, leaveGroup } from "./community.ts";
import { config, VERSION } from "./config.ts";
import { db, type Row } from "./db.ts";
import { logError } from "./errors.ts";
import * as files from "./files.ts";
import * as F from "./forum.ts";
import { addBlock, addCheck, addFilter, addPersonal, addWidget, erasePersonal, every, memberForms, navLinks, on, personal, put, scripts, styles, type Personal, type Setting, type Slots, type Undo, type WidgetType } from "./hooks.ts";
import { learn, tr } from "./i18n.ts";
import { forbidden, get, hasRoute, HttpError, lines, notFound, oneLine, post, type Ctx, type Form } from "./http.ts";
import type { Raw } from "./html.ts";
import { forumJson, memberJson, postJson, topicJson } from "./json.ts";
import { saveSettings, settings } from "./settings.ts";
import * as P from "./posting.ts";
import { folderOf, foldersIn, linkSource } from "./own-folder.ts";
import { addTheme } from "./themes.ts";
import { layout } from "./views/layout.ts";
import { compare, isVersion } from "./release.ts";
import { Limiter, MIN } from "./util.ts";
import { made } from "./tables.ts";
import { migrations } from "./migrations.ts";
import { adminPage } from "./views/admin.ts";
import { addAdminPage } from "./admin-menu.ts";

export { html, raw } from "./html.ts";
export { tr } from "./i18n.ts";
export { avatar, editor, field, icon, problem, select, userLink, when } from "./views/layout.ts";
export { render } from "./forum.ts";
export { HttpError } from "./http.ts";
export { plain } from "./seo.ts";
export { parseTheme, themeFile } from "./themes.ts";
export type { Ctx } from "./http.ts";
export type { Events, Personal, Setting, Slots } from "./hooks.ts";

/** Grows only when something is removed or works differently. New functions don't change it. */
export const API = 1;

/** A kind of widget that administrators can place, see docs/EXTENSIONS.md. */
export interface Widget {
  label: string; description?: string; settings?: Setting[];
  /** The content of the box. Return nothing to hide it. */
  show: WidgetType["show"];
  /** The only pages administrators can choose for it, if it isn't all of them. */
  pages?: WidgetType["pages"];
  /** Where a new one stands at first, if it isn't at the right. */
  place?: WidgetType["place"];
}
/** A file somebody sent, or one to store. */
export interface Upload { name: string; data: Buffer }
/** A form with files. `file` is the first one that was chosen. */
export interface Sent { text: (name: string) => string; file?: Upload }
/** What to write in the name of the member who is here. With `version`, the files are a version to download, whose downloads are counted. */
export interface Writing { text: string; files?: Upload[]; version?: string;
  /** Endings that are fine although the settings don't name them, because the extension checked the files itself. */
  types?: string[] }
/** `pending` means that a moderator has to approve it first. */
export interface Written { topicId: number; postId: number; pending: boolean }
export interface Release { postId: number; version: string; at: number; downloads: number; files: { name: string; href: string }[] }
/** Which topics to list, newest activity first. `sort` is active, new or votes, `limit` goes up to 50. */
export interface Wanted { forum?: number; author?: number; label?: number; sort?: "active" | "new" | "votes"; limit?: number }
/** What `about` returns: the same as the API of the forum, see https://docs.denofy.com/reference/connecting. */
export interface About { member: ReturnType<typeof memberJson>; topic: ReturnType<typeof topicJson>; post: ReturnType<typeof postJson>; forum: ReturnType<typeof forumJson> }

export interface Api {
  /** React to events, e.g. "post.created". */
  on: typeof on;
  /** Change the text of titles, posts and messages before saving. */
  filterText: typeof addFilter;
  /** Refuse a post before saving: return the reason, which the member sees. Not asked for the team. `where` has the numbers of the forum, and of the topic if there is one already. */
  check: typeof addCheck;
  /** Show something in a place of a page. Lower `order` comes first. */
  block: <K extends keyof Slots>(slot: K, fn: (c: Ctx, data: Slots[K]) => Raw | undefined | false | "", order?: number) => Undo;
  /** A kind of widget, which administrators place under Admin, Widgets. */
  widget: (name: string, widget: Widget) => Undo;
  /** Your own pages. POST requests are protected against CSRF; checking permissions is up to you (c.need(), c.needAdmin()). */
  get: typeof get;
  post: typeof post;
  /** Reads a form with enctype="multipart/form-data". Only for members, and up to the size their group may upload. */
  upload: (c: Ctx) => Promise<Sent>;
  /** Starts a topic as the member who is here. All rules of the forum apply; what is wrong is thrown as an HttpError. */
  topic: (c: Ctx, w: Writing & { forum: number; title: string }) => Written;
  /** Replies in the same way. Versions only come from the author of the topic, or from moderators. */
  reply: (c: Ctx, topicId: number, w: Writing) => Written;
  /** The versions of a topic, newest first. Who may see the topic is not checked here. */
  versions: (topicId: number) => Release[];
  /** Render content inside the forum layout. Below /admin/, the menu of the administration stands beside it. */
  page: (c: Ctx, title: string, body: Raw) => ReturnType<Ctx["html"]>;
  /** Entry in the main menu. */
  nav: (href: string, label: string) => Undo;
  /** Entry in the menu of the administration, for your own pages below /admin/. Only full administrators see it. */
  admin: (href: string, label: string) => Undo;
  /** Questions for administrators under Admin, Extensions. Read the answers with option(). */
  settings: (list: Setting[]) => void;
  option: (name: string) => string;
  /** Files from the folder public/ of the extension that every page loads. */
  style: (file: string) => Undo;
  script: (file: string) => Undo;
  /** Regular work, first after `minutes`. */
  every: (minutes: number, fn: () => void | Promise<void>) => Undo;
  /** Your own tables. Each entry runs once and in order, so only ever add new ones at the end. */
  tables: (steps: string[]) => void;
  /** Puts a member into a group or takes them out again. Returns whether they are in it now. Groups of the team stay with the administrators. */
  group: (userId: number, groupId: number, on: boolean) => boolean;
  /** Tell a member something. `text` is called in their language. */
  alert: (userId: number, text: () => string, link: string) => void;
  /** A member, topic, post or forum by its number, in the format of the API. Unlike the tables of the forum, that stays the same. Who may see it is not checked here. */
  about: <K extends keyof About>(kind: K, id: number) => About[K] | undefined;
  /** Topics that whoever is here may see, without those they have muted. In the format of the API. */
  topics: (c: Ctx, wanted?: Wanted) => About["topic"][];
  /** Whether whoever is here may see this topic, post or forum. */
  sees: (c: Ctx, kind: "topic" | "post" | "forum", id: number) => boolean;
  /** Whether whoever is here belongs to a group chosen in the setting `name` of the type "groups". Full administrators always do. */
  allowed: (c: Ctx, name: string) => boolean;
  /** Questions for every member, on a page of their own settings. They are part of their export and go with the account. */
  memberSettings: (list: MemberSetting[]) => void;
  /** What this member has chosen there, or the value it has at first. */
  memberOption: (userId: number, name: string) => string;
  /** Stops people who do something too often: true if `who` did it `times` in the last `minutes`. Otherwise this time counts. */
  tooOften: (what: string, who: string | number, times: number, minutes: number) => boolean;
  /** What you store about members: for the export of their data, and to delete it with their account. */
  personal: (p: Personal) => Undo;
  /** Bring a theme along, in the format of https://docs.denofy.com/reference/themes. */
  theme: (id: string, theme: unknown) => Undo;
  /** Persistent values of this extension that are not settings. */
  load: (key: string) => string;
  save: (key: string, value: string) => void;
  db: typeof db;
  /** Runs when the extension is switched off. Everything registered above ends by itself. */
  stop: (fn: () => void) => void;
}
/** Forums and groups are for administrators. */
export type MemberSetting = Setting & { type?: "text" | "long" | "number" | "yesno" | "choice" };
export interface Extension { setup: (api: Api) => void | Promise<void> }
export interface Manifest { name: string; description: string; version: string; author: string; homepage: string; denofy: number; needs: string[]; /** The oldest Denofy it works with, or empty. */ since: string }
export interface Info extends Manifest { id: string; enabled: boolean; running: boolean; error?: string; settings: boolean; /** Made and tested by Denofy, and updated together with it. */ official: boolean }

/** `about`: its extension.json when it started. The folder can be gone by now. */
interface Running { undo: Undo[]; settings: Setting[]; about?: Manifest }
const running = new Map<string, Running>();
const errors = new Map<string, string>();
export const enabledIds = (): string[] => { try { return JSON.parse(settings().extensions); } catch { return []; } };
const dir = (id: string) => folderOf("extensions", id);
const prefix = (id: string) => `ext.${id}.`;
/** Under these names the forum itself remembers how far the tables of an extension are, and whose data it has deleted. */
const free = (name: string) => { if (name === "tables" || name === "personal.erased") throw new Error(`The name “${name}” is taken by the forum. Choose another one.`); return name; };
const stored = (id: string, key: string): string | undefined => db.value("SELECT value FROM settings WHERE key = ?", prefix(id) + key);

const ids = () => foldersIn("extensions");
/** Those that come with Denofy. One of your own under the same name takes its place and is not official. */
const OFFICIAL = new Set(["copy-code", "info-box", "minecraft", "plugin-page", "word-filter"]);
const isOfficial = (id: string) => OFFICIAL.has(id) && dir(id) === join(config.extensionsDir, id);
const known = new Set<string>();
export function manifest(id: string): Manifest {
  if (!known.has(id)) { known.add(id); learn(join(dir(id), "languages")); }
  const m = JSON.parse(readFileSync(join(dir(id), "extension.json"), "utf8")), s = (x: unknown) => typeof x === "string" ? x : "";
  return { name: s(m.name) || id, description: s(m.description), version: s(m.version), author: s(m.author), homepage: /^https:\/\//.test(s(m.homepage)) ? m.homepage : "", denofy: Number(m.denofy) || 0, needs: Array.isArray(m.needs) ? m.needs.map(String) : [], since: s(m.since) };
}

async function upload(c: Ctx): Promise<Sent> {
  c.needConfirmed();
  const data = await c.raw(c.access.fileMb * files.MB + 200_000);
  let form: FormData;
  try { form = await new Response(new Uint8Array(data), { headers: { "Content-Type": String(c.req.headers["content-type"] ?? "") } }).formData(); } catch { throw new HttpError(400, "The form didn't arrive completely. Try again."); }
  const file = [...form.values()].find((x) => typeof x !== "string" && !!x.name) as File | undefined;
  return { text: (name) => { const x = form.get(name); return typeof x === "string" ? lines(x) : ""; }, ...(file ? { file: { name: file.name, data: Buffer.from(await file.arrayBuffer()) } } : {}) };
}
/** Stores the files, then writes. If something is wrong, nothing stays behind. */
function write(c: Ctx, w: Writing, go: (x?: Attached) => Written): Written {
  const stored: Row[] = [], me = String(c.user!.id);
  try {
    for (const f of w.files ?? []) {
      if (files.uploads.blocked(me)) throw new HttpError(429, "You've uploaded a lot in the last hour. Try again later.");
      files.uploads.hit(me);
      const r = files.store(c.access, f.name, f.data, false, undefined, w.types);
      if (typeof r === "string") throw new HttpError(422, r);
      stored.push(r);
    }
    const version = w.version === undefined ? {} : { version: { name: oneLine(w.version), link: "" } };
    return go(stored.length || w.version !== undefined ? { items: stored.map((f) => ({ key: f.key, note: "" })), ...version } : undefined);
  } catch (e) { for (const f of stored) files.remove(f, true); throw e; }
}
const check = (error: string) => { if (error) throw new HttpError(422, error); };
function writeTopic(c: Ctx, w: Writing & { forum: number; title: string }): Written {
  const u = c.needConfirmed(), a = c.access, kind = a.nodes.get(w.forum)?.kind, title = oneLine(w.title), text = lines(w.text);
  if (!a.can("topic", w.forum)) throw forbidden("You can't start topics in this forum.");
  if (kind === "gallery" || kind === "data") throw new HttpError(422, "This area needs more than a text. Choose another forum.");
  return write(c, w, (attached) => {
    // Questions of the forum are for people who write there themselves
    const v: P.NewTopic = { forum: w.forum, title, body: text, labels: [], answers: [], question: "", options: [], attached };
    check(P.topicProblem(a, v, text, []) || (attached ? P.attachedProblem(a, w.forum, attached.version ? "downloads" : "", attached) : ""));
    P.throttle(a);
    const pending = F.needsApproval(a, w.forum, P.allText(v, text)), topicId = F.createTopic(w.forum, u.id, title, text, { pending, attached });
    return { topicId, postId: db.value("SELECT first_post_id FROM topics WHERE id = ?", topicId), pending };
  });
}
function writeReply(c: Ctx, topicId: number, w: Writing): Written {
  const u = c.needConfirmed(), a = c.access, t = db.get("SELECT * FROM topics WHERE id = ?", topicId), text = lines(w.text);
  if (!t || t.deleted_at || !a.sees(t)) throw notFound("This topic doesn't exist, or you're not allowed to see it.");
  if (!P.mayReply(a, t)) throw forbidden(P.whyNoReply(a, t));
  if (w.version !== undefined && t.user_id !== u.id && !a.can("editall", t.forum_id)) throw forbidden("You can't publish versions here.");
  return write(c, w, (attached) => {
    check(P.replyProblem(a, t, text) || (attached?.version ? P.versionProblem(a, t, text, attached) : attached ? P.attachedProblem(a, t.forum_id, "", attached) : ""));
    P.throttle(a);
    const pending = F.needsApproval(a, t.forum_id, `${text} ${attached?.version?.name ?? ""}`);
    return { topicId, postId: F.createReply(t, u.id, text, pending, attached), pending };
  });
}
const releases = (topicId: number): Release[] => versionsOf(topicId).map((v) => ({ postId: v.post_id, version: v.name, at: v.created_at, downloads: Number(v.downloads), files: itemsOf(v.post_id).map((f) => ({ name: f.name, href: files.href(f) })) }));

const TOPIC = "SELECT t.*, u.username, lu.username last_username FROM topics t JOIN users u ON u.id = t.user_id JOIN users lu ON lu.id = t.last_user_id WHERE t.id = ?";
function about(kind: keyof About, id: number) {
  const find = (sql: string) => db.get(sql, Math.trunc(Number(id)) || 0);
  if (kind === "topic") { const t = find(TOPIC); return t && topicJson(t); }
  if (kind === "post") { const p = find("SELECT p.*, u.username FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?"); return p && postJson(p); }
  if (kind === "member") { const u = find("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL"); return u && memberJson(u); }
  const n = find("SELECT * FROM nodes WHERE id = ?"); return n && forumJson(n);
}
function sees(c: Ctx, kind: "topic" | "post" | "forum", id: number): boolean {
  const n = Math.trunc(Number(id)) || 0;
  if (kind === "forum") return c.access.can("view", n);
  const t = db.get(kind === "topic" ? "SELECT * FROM topics WHERE id = ? AND deleted_at IS NULL" : "SELECT t.* FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id = ? AND p.deleted_at IS NULL AND t.deleted_at IS NULL", n);
  return !!t && c.access.sees(t);
}
function topics(c: Ctx, w: Wanted = {}) {
  let where = F.wantedTopics(c.access);
  const add = (sql: string, id?: number) => { if (id !== undefined) where += sql.replace("?", String(Math.trunc(Number(id)) || 0)); };
  add(" AND t.forum_id = ?", w.forum); add(" AND t.user_id = ?", w.author); add(" AND EXISTS (SELECT 1 FROM topic_labels x WHERE x.topic_id = t.id AND x.label_id = ?)", w.label);
  return F.topicList(c.access, where, F.topicOrder(w.sort), Math.min(Math.max(1, Math.trunc(Number(w.limit ?? 10)) || 1), 50)).map((t) => topicJson(t, c.access));
}
/** Accounts can be deleted while an extension is off, or come back with a backup. What it knows about them goes at its next start. */
function eraseMissed(id: string) {
  const key = "personal.erased", now = Date.now();
  let ok = true;
  for (const u of db.all("SELECT id FROM users WHERE deleted_at >= ?", Number(stored(id, key) ?? 0))) ok = erasePersonal(u.id, id) && ok;
  if (ok) saveSettings({ [prefix(id) + key]: String(now) });
}
/** Only the first one with an address is ever asked, so the other one should hear why its page doesn't appear. */
const page = (id: string, add: typeof get | typeof post, method: string) => ((path: string, ...rest: [never]) => {
  if (hasRoute(method, path)) logError(`Extension ${id}`, new Error(`The address ${path} is taken by the forum or another extension, so this page never appears. Choose another one.`));
  return (add as (p: string, ...r: unknown[]) => Undo)(path, ...rest);
}) as typeof add;
function setGroup(userId: number, groupId: number, on: boolean): boolean {
  if (!db.get("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL", userId)) return false;
  if (on) joinGroup(userId, groupId); else leaveGroup(userId, groupId);
  return !!db.get("SELECT 1 FROM user_groups WHERE user_id = ? AND group_id = ?", userId, groupId);
}
function apiFor(id: string, r: Running): Api {
  const limits = new Map<string, Limiter>();
  const keep = <A extends unknown[]>(fn: (...a: A) => Undo) => (...a: A) => { const u = fn(...a); r.undo.push(u); return u; };
  const file = (list: string[]) => (name: string) => {
    if (!FILE.test(name) || !existsSync(join(dir(id), "public", name))) throw new Error(`public/${name} doesn't exist.`);
    return put(list, `/ext/${id}/${name}?v=${Math.round(statSync(join(dir(id), "public", name)).mtimeMs).toString(36)}`);
  };
  const api: Api = {
    on: keep(on) as typeof on, filterText: keep(addFilter), check: keep(addCheck), block: keep(addBlock) as Api["block"], get: keep(page(id, get, "GET")), post: keep(page(id, post, "POST")), db, group: setGroup,
    widget: keep((name, w) => addWidget(`${id}.${name}`, { label: w.label, description: w.description, settings: w.settings ?? [], show: w.show, pages: w.pages, place: w.place })),
    upload, topic: writeTopic, reply: writeReply, versions: releases,
    page: (c, title, body) => c.html(c.path.startsWith("/admin/") ? adminPage(c, title, body, false) : layout(c, { title, body })), admin: keep(addAdminPage),
    nav: keep((href, label) => put(navLinks, { href, label })),
    settings: (list) => { for (const x of list) free(x.name); r.settings = list; },
    option: (name) => { const v = stored(id, name); return v ?? r.settings.find((x) => x.name === name)?.value ?? ""; },
    style: keep(file(styles)), script: keep(file(scripts)),
    every: keep((minutes, fn) => every(minutes, fn, `${id}, regular work`)),
    tables: (steps) => {
      for (let v = Number(stored(id, "tables") ?? 0); v < steps.length; v++) db.tx(() => { db.exec(steps[v]); db.run("INSERT INTO extension_steps (extension, code) VALUES (?, ?)", id, steps[v]); saveSettings({ [`${prefix(id)}tables`]: String(v + 1) }); });
    },
    topics, sees,
    allowed: (c, name) => { const list = api.option(name).split(",").map(Number); return c.access.isAdmin || c.access.groups.some((g) => list.includes(Number(g.id))); },
    memberSettings: (list) => { if (!memberForms.has(id)) r.undo.push(() => void memberForms.delete(id)); memberForms.set(id, list); },
    memberOption: (userId, name) => memberValue(id, userId, name),
    about: about as Api["about"], personal: keep((p) => addPersonal(id, p)),
    tooOften: (what, who, times, minutes) => {
      const l = limits.get(what) ?? new Limiter(times, minutes * MIN), key = String(who);
      limits.set(what, l);
      if (l.blocked(key)) return true;
      l.hit(key); return false;
    },
    alert, theme: keep((name, theme) => addTheme(`${id}-${name}`, theme)),
    load: (key) => stored(id, key) ?? "", save: (key, value) => saveSettings({ [prefix(id) + free(key)]: value }),
    stop: (fn) => void r.undo.push(fn),
  };
  return api;
}
function stop(id: string) {
  const r = running.get(id);
  running.delete(id);
  // Backwards, so that whatever came last goes first
  for (const fn of r?.undo.reverse() ?? []) try { fn(); } catch (e) { logError(`Extension ${id}, stop`, e); }
}
const inTime = <T>(work: Promise<T>) => { let timer: NodeJS.Timeout; return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("It took longer than 10 seconds to start.")), 10_000); })]).finally(() => clearTimeout(timer)); };

/** Starts an extension while the forum runs. Returns an error message or an empty string. */
async function start(id: string): Promise<string> {
  if (running.has(id)) return "";
  const r: Running = { undo: [], settings: [] };
  errors.delete(id);
  try {
    if (!ids().includes(id)) throw new Error("The folder or its extension.json is missing.");
    const m = manifest(id);
    if (m.denofy !== API) throw new Error(tr`It was made for version ${m.denofy || "?"} of the extension interface, this forum has version ${API}.`);
    if (m.since && (!isVersion(m.since) || compare(m.since, VERSION) > 0)) throw new Error(tr`It needs Denofy ${m.since} or newer, this is ${VERSION}.`);
    r.about = m;
    const missing = m.needs.filter((x) => !running.has(x));
    if (missing.length) throw new Error(tr`It needs these extensions first: ${missing.join(", ")}.`);
    const broken = dir(id).startsWith(config.ownDir) ? linkSource() : "";
    if (broken) throw new Error(broken);
    running.set(id, r);
    const code = await inTime(import(pathToFileURL(join(dir(id), "index.ts")).href));
    await inTime(Promise.resolve(code.default.setup(apiFor(id, r))));
    if (personal.has(id)) eraseMissed(id);
    return "";
  } catch (e) {
    stop(id);
    const text = e instanceof Error ? e.message : String(e);
    errors.set(id, text);
    logError(`Extension ${id}, start`, e);
    return text;
  }
}

/** The id of an extension while it starts. If it is still there at the next start, that extension took the server down. */
const STARTING = "ext.starting";
export async function loadExtensions() {
  if (config.safeMode) return console.log("Safe mode: extensions, themes and own CSS are off.");
  const guilty: string = db.value("SELECT value FROM settings WHERE key = ?", STARTING) ?? "";
  // While somebody works on extensions, saving a file can stop the server in the middle of a start
  if (guilty && !config.dev) {
    remember(guilty, false);
    errors.set(guilty, "It stopped the server while starting and was switched off.");
    logError(`Extension ${guilty}`, new Error("It stopped the server while starting and was switched off."));
  }
  await startAll((id) => saveSettings({ [STARTING]: id }));
  db.run("DELETE FROM settings WHERE key = ?", STARTING);
}
/** For the command line: the extensions are there while `work` runs. The forum may be running at the same time, so nothing is noted down. */
export async function withExtensions<T>(work: () => T): Promise<T> {
  if (!config.safeMode) await startAll();
  try { return work(); } finally { for (const id of [...running.keys()].reverse()) stop(id); }
}
async function startAll(before?: (id: string) => void) {
  // Those that need others wait until these are there.
  const open = new Set(enabledIds());
  while (open.size) {
    const ready = [...open].find((id) => { try { return !manifest(id).needs.some((x) => open.has(x)); } catch { return true; } }) ?? [...open][0];
    open.delete(ready);
    before?.(ready);
    await start(ready);
  }
}
export function listExtensions(): Info[] {
  const enabled = enabledIds();
  return ids().map((id) => {
    const state = { id, enabled: enabled.includes(id), running: running.has(id), error: errors.get(id), settings: !!running.get(id)?.settings.length, official: isOfficial(id) };
    try { return { ...manifest(id), ...state }; }
    catch (e) { return { name: id, description: "", version: "", author: "", homepage: "", denofy: 0, needs: [], since: "", ...state, error: `extension.json: ${(e as Error).message}` }; }
  });
}
export function remember(id: string, on: boolean) { saveSettings({ extensions: JSON.stringify([...enabledIds().filter((x) => x !== id), ...(on ? [id] : [])]) }); }
export const exists = (id: string) => ids().includes(id);

let queue: Promise<unknown> = Promise.resolve();
/** One after the other: what is switched on can't be cleared away at the same moment. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}
/** Switches an extension on or off at once. Returns an error message or an empty string. */
export function setEnabled(id: string, on: boolean): Promise<string> {
  const work = async () => {
    if (on) {
      if (config.safeMode) return tr("The forum runs in safe mode. Restart it without SAFE_MODE first.");
      const error = await start(id);
      if (!error) remember(id, true);
      return error;
    }
    const others = [...running.keys()].filter((x) => x !== id && running.get(x)!.about?.needs.includes(id));
    if (others.length) return tr`Switch these off first, they need it: ${others.join(", ")}.`;
    stop(id); errors.delete(id); remember(id, false);
    return "";
  };
  return inTurn(work);
}

/* ---------- What stays behind ---------- */

/** The tables an extension has made. Never one of the forum or of another extension, whatever its steps say. */
function tablesOf(id: string): string[] {
  const steps = db.all("SELECT extension, code FROM extension_steps ORDER BY id"), others = new Set([...made(migrations.map((m) => typeof m === "string" ? m : m[db.kind])), ...made(steps.filter((s) => s.extension !== id).map((s) => s.code))]);
  return [...new Set(made(steps.filter((s) => s.extension === id).map((s) => s.code)))].filter((t) => !others.has(t));
}
/** Extensions that are off, or whose folder is gone, but of which something is still in the database. */
export function leftBehind(): { id: string; tables: string[] }[] {
  const on = new Set(enabledIds()), keys = db.all("SELECT key FROM settings WHERE key LIKE 'ext.%'").map((s) => /^ext\.([^.]+)\./.exec(s.key)?.[1]);
  const all = [...keys, ...["extension_steps", "extension_choices"].flatMap((t) => db.all(`SELECT DISTINCT extension FROM ${t}`).map((x) => x.extension as string))];
  return [...new Set(all)].filter((id): id is string => !!id && !on.has(id) && !running.has(id)).sort().map((id) => ({ id, tables: tablesOf(id) }));
}
/** Extensions with tables that don't run now, so nobody can ask them what they know about a member. */
export const asleep = (): string[] => db.all("SELECT DISTINCT extension FROM extension_steps ORDER BY extension").map((x) => x.extension as string).filter((id) => !running.has(id));
/** Deletes everything an extension has stored: its tables, settings, and what members have chosen. Only while it is off. Returns an error message or an empty string. */
export function forget(id: string): Promise<string> {
  const work = async () => {
    const x = leftBehind().find((l) => l.id === id);
    if (!x) return "Nothing of this extension is left, or it is on. Switch it off first.";
    // The latest one first: it can point to an earlier one. Its steps go last, so that this can be repeated if it stops half-way
    try { for (const t of x.tables.reverse()) db.exec(`DROP TABLE IF EXISTS "${t}"`); }
    catch (e) { logError(`Extension ${id}, deletion of its data`, e); return "Not all of its tables could be deleted, perhaps because another extension still needs them. Admin, System says more."; }
    db.tx(() => {
      db.run("DELETE FROM settings WHERE SUBSTR(key, 1, CHAR_LENGTH(?1)) = ?1", prefix(id));
      for (const t of ["extension_choices", "extension_steps"]) db.run(`DELETE FROM ${t} WHERE extension = ?`, id);
    });
    return "";
  };
  return inTurn(work);
}

/* ---------- Settings page ---------- */

export const settingsOf = (id: string): { list: Setting[]; value: (name: string) => string } | undefined => {
  const r = running.get(id);
  return r?.settings.length ? { list: r.settings, value: (name) => stored(id, name) ?? r.settings.find((x) => x.name === name)?.value ?? "" } : undefined;
};
/** Checks one answer. Returns what to store, or throws with a message for the administrator. */
export function cleanSetting(s: Setting, given: string): string {
  if (s.type === "yesno") return given === "1" ? "1" : "0";
  if (s.type === "choice") return s.choices?.some(([v]) => v === given) ? given : s.value ?? "";
  if (s.type === "groups") { const all = new Set(db.all("SELECT id FROM groups").map((g) => Number(g.id))); return [...new Set(given.split(",").map(Number))].filter((x) => all.has(x)).join(","); }
  if (s.type === "forum") return /^\d{1,15}$/.test(given) ? given : "0";
  if (s.type === "number") {
    const n = Number(given.trim() || NaN), min = s.min ?? 0, max = s.max ?? 1_000_000;
    if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(422, tr`“${tr(s.label)}” must be a number from ${min} to ${max}.`);
    return String(n);
  }
  return given.slice(0, s.max ?? (s.type === "long" ? 20_000 : 300));
}
/** What a form says about a setting. Several groups can be ticked. */
export const sentSetting = (s: Setting, f: Form) => s.type === "groups" ? f.all(`s-${s.name}`).join(",") : f.text(`s-${s.name}`);

const memberValue = (id: string, userId: number, name: string): string => db.value("SELECT value FROM extension_choices WHERE extension = ? AND user_id = ? AND name = ?", id, userId, name) ?? memberForms.get(id)?.find((x) => x.name === name)?.value ?? "";
/** Extensions that ask members something, for the page with their settings. */
export const askingMembers = () => [...memberForms].map(([id, list]) => ({ id, name: running.get(id)?.about?.name ?? id, list, value: (userId: number, name: string) => memberValue(id, userId, name) }));
export function saveMemberOptions(id: string, userId: number, values: Record<string, string>) {
  db.tx(() => { for (const [name, value] of Object.entries(values)) db.put("extension_choices", ["extension", "user_id", "name"], { extension: id, user_id: userId, name, value }); });
}
export const saveOptions = (id: string, values: Record<string, string>) => saveSettings(Object.fromEntries(Object.entries(values).map(([k, v]) => [prefix(id) + k, v])));

/* ---------- Files for browsers ---------- */

const TYPES: Record<string, string> = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", svg: "image/svg+xml", png: "image/png", webp: "image/webp", woff2: "font/woff2" };
const FILE = /^[\w-]+(?:\.[\w-]+)*\.(css|js|svg|png|webp|woff2)$/;
/** Whether browsers can get a file with this name from public/. */
export const isServed = (name: string) => FILE.test(name);
/** A file from the public folder of an extension that is switched on. */
export function publicFile(id: string, name: string): { type: string; path: string } | undefined {
  const m = FILE.exec(name), path = join(dir(id), "public", name);
  return m && running.has(id) && existsSync(path) ? { type: TYPES[m[1]], path } : undefined;
}
