/**
 * Backup files: naming, writing, checking, tidying up. Must not import db.ts, which would change the tables of an older forum.
 *
 * A backup doesn't depend on the kind of database, so it can also move a forum from one to another. It is a packed text file with one
 * line of JSON for each row: first what it is, then every table with its columns and rows, at last how many rows there are.
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { config } from "./config.ts";
import { connect, type Param } from "./db-driver.ts";
import { migrations } from "./migrations.ts";
import { keyOf, ours, q, stepsOf } from "./tables.ts";
import { DAY } from "./util.ts";

/** Ending in .db: from the time of SQLite, a database of SQLite. */
const NAME = /^forum-(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)(\d\d)(-[a-z0-9-]+)?\.(jsonl\.gz|db)$/;
export interface BackupFile { name: string; path: string; at: number; size: number; note: string }

/** forum-2026-12-24-113000.jsonl.gz, in UTC. `note` says why it was made. */
export const fileName = (at = Date.now(), note = "") => `forum-${new Date(at).toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "")}${note && "-" + note}.jsonl.gz`;

export function list(dir = config.backupDir): BackupFile[] {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const m = NAME.exec(name);
    if (!m) return [];
    const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
    return [{ name, path: join(dir, name), at: Date.UTC(y, mo - 1, d, h, mi, s), size: statSync(join(dir, name)).size, note: (m[7] ?? "").slice(1) }];
  }).sort((a, b) => b.at - a.at);
}

/** Everything from the last week, then one per calendar week for four more weeks. The newest one always stays, not counting databases someone replaced. */
export function outdated(files: BackupFile[], now = Date.now()): BackupFile[] {
  const weeks = new Set<number>();
  const newest = files.filter((f) => f.note !== "before-restore").sort((a, b) => b.at - a.at)[0];
  return [...files].sort((a, b) => a.at - b.at).filter((f) => {
    const age = now - f.at;
    if (f === newest || age <= 7 * DAY) return false;
    if (age > 35 * DAY) return true;
    // The oldest of a week stays. Its week never changes, so it can't be replaced later.
    const week = Math.floor(f.at / (7 * DAY));
    if (weeks.has(week)) return true;
    weeks.add(week);
    return false;
  });
}
export function tidy(now = Date.now()) {
  for (const f of outdated(list(), now)) rmSync(f.path, { force: true });
  if (!existsSync(config.backupDir)) return;
  // Left over when the server stopped in the middle of a backup
  for (const name of readdirSync(config.backupDir)) if (/^forum-.*\.part$/.test(name)) { const path = join(config.backupDir, name); if (statSync(path).mtimeMs < now - DAY) rmSync(path, { force: true }); }
}

/* ---------- Writing ---------- */

const FORMAT = 1, VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
export interface Head { denofy: "backup"; format: number; version: string; /** How many steps of migrations.ts. */ schema: number; at: string; steps: { extension: string; code: string }[] }
/** Rows of one table that belong together, in the order of the columns. */
export interface Part { table: string; columns: string[]; rows: Param[][] }

const pack = (v: unknown) => v instanceof Uint8Array ? { b: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") } : v;
const unpack = (v: any): Param => v !== null && typeof v === "object" ? Buffer.from(v.b, "base64") : v;

/** Everything as it was in one moment, while the forum goes on. */
async function* lines(url: string): AsyncGenerator<string> {
  const d = await connect(url), pg = d.dialect.kind === "postgres";
  try {
    if (!pg) await d.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await d.query(pg ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const tables = await ours(d), keys = await keyOf(d);
    const schema: number = tables.size ? (await d.query("SELECT version FROM schema_version")).rows[0]?.version ?? 0 : 0;
    if (!schema) throw new Error("There is no forum in this database.");
    yield JSON.stringify({ denofy: "backup", format: FORMAT, version: VERSION, schema, at: new Date().toISOString(), steps: await stepsOf(d, tables) } satisfies Head);
    let count = 0;
    for (const [table, all] of tables) {
      if (table === "schema_version") continue;
      // How the words are stored depends on the database
      const columns = all.map((c) => c.name).filter((c) => table !== "post_search" || ["post_id", "title", "body"].includes(c));
      yield JSON.stringify({ table, columns });
      for await (const rows of d.each(`SELECT ${columns.map(q).join(", ")} FROM ${q(table)}${keys.has(table) ? ` ORDER BY ${keys.get(table)!.map(q).join(", ")}` : ""}`)) {
        count += rows.length;
        yield rows.map((r) => JSON.stringify(columns.map((c) => pack(r[c])))).join("\n");
      }
    }
    await d.query("COMMIT");
    yield JSON.stringify({ end: count });
  } finally { await d.close().catch(() => {}); }
}

/** Makes a backup, readable only by the user running the server, and checks it from front to back. */
export async function save(note = "", dir = config.backupDir, url = config.databaseUrl): Promise<string> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, fileName(Date.now(), note)), temp = path + ".part";
  rmSync(temp, { force: true });
  try {
    await pipeline(Readable.from((async function* () { for await (const l of lines(url)) yield l + "\n"; })()), createGzip(), createWriteStream(temp, { mode: 0o600 }));
    await verify(temp, true);
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
  return path;
}

/* ---------- Reading ---------- */

export function isSqlite(path: string): boolean {
  const f = openSync(path, "r"), b = Buffer.alloc(16);
  try { readSync(f, b, 0, 16, 0); } finally { closeSync(f); }
  return b.toString("latin1") === "SQLite format 3\0";
}
async function* read(path: string): AsyncGenerator<any> {
  const file = createReadStream(path), text = createGunzip();
  file.on("error", (e) => text.destroy(e)); file.pipe(text);
  let rest: Buffer[] = [];
  try {
    for await (const chunk of text as AsyncIterable<Buffer>) {
      let from = 0;
      for (let to: number; (to = chunk.indexOf(10, from)) >= 0; from = to + 1) {
        rest.push(chunk.subarray(from, to));
        const line = rest.length > 1 ? Buffer.concat(rest) : rest[0];
        rest = [];
        yield JSON.parse(line.toString("utf8"));
      }
      if (from < chunk.length) rest.push(chunk.subarray(from));
    }
  } finally { file.destroy(); text.destroy(); }
}
/** The parts of a backup. Throws if it is damaged, but only when it gets there: check it first. `newer`: also from a newer version, to look at but not to restore. */
export async function open(path: string, newer = false): Promise<{ head: Head; parts: () => AsyncGenerator<Part> }> {
  if (!existsSync(path)) throw new Error(`${path} doesn't exist.`);
  let head: Head | undefined;
  try { for await (const x of read(path)) { head = x; break; } } catch { /* said below */ }
  if (head?.denofy !== "backup" || !head.schema) throw new Error("This is not a backup of Denofy.");
  if (head.format > FORMAT || (!newer && head.schema > migrations.length)) throw new Error("This backup comes from a newer version of Denofy. Update first.");
  return { head, async *parts() {
    let part: Part | undefined, count = 0, first = true, end = -1;
    try {
      for await (const x of read(path)) {
        if (first) { first = false; continue; }
        if (Array.isArray(x)) {
          count++;
          if (x.length !== part!.columns.length) throw new Error();
          if (part!.rows.push(x.map(unpack)) >= 500) { yield part!; part = { ...part!, rows: [] }; }
          continue;
        }
        if (part?.rows.length) yield part;
        part = undefined;
        if ("end" in x) end = x.end; else part = { table: x.table, columns: x.columns, rows: [] };
      }
    } catch (e) { if (e instanceof Error && "damaged" in e) throw e; throw new Error("The file is damaged."); }
    if (end !== count) throw new Error("The file is damaged.");
  } };
}
/** Reads a backup from front to back. Throws if it can't be used. */
export async function verify(path: string, newer = false) { for await (const _ of (await open(path, newer)).parts()); }
