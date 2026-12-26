/** Forums from the time of SQLite had their database in a file, forum.db. This opens a copy of it and brings that up to the last version with SQLite. The file itself stays as it is. */
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Part } from "../backup-files.ts";
import { config } from "../config.ts";
import { connect, type Param } from "../db-driver.ts";
import type { Source } from "../load.ts";
import { columnsOf, ours, q } from "../tables.ts";
import { migrations } from "./old-migrations.ts";

/** Copies of pictures from other sites can be fetched again, and the words for the search are built anew. */
const LEFT = /^(sqlite_|posts_fts|outside_pictures$)/;

export function openOld(path: string): Source {
  mkdirSync(config.dataDir, { recursive: true });
  // Not in the folder for temporary files, which is small on some servers, and which others can read
  const dir = mkdtempSync(join(config.dataDir, "moving-")), file = join(dir, "forum.db"), done = () => { try { d?.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); };
  let d: DatabaseSync | undefined;
  try {
    copyFileSync(path, file);
    if (existsSync(`${path}-wal`)) copyFileSync(`${path}-wal`, `${file}-wal`);
    d = new DatabaseSync(file);
    const db = d, one = (sql: string) => Object.values(db.prepare(sql).get() as object)[0];
    if (one("PRAGMA integrity_check") !== "ok") throw new Error("The file is damaged.");
    const version = Number(one("PRAGMA user_version"));
    if (!version || !one("SELECT COUNT(*) FROM sqlite_master WHERE name = 'users'")) throw new Error("This is not a database of Denofy.");
    if (version > migrations.length) throw new Error("This database comes from a newer version of Denofy.");
    for (const sql of migrations.slice(version)) db.exec(sql);
    if (existsSync(config.oldDb)) db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(MOVED, `${look()} ${sum()}`);

    const known = new DatabaseSync(":memory:");
    for (const sql of migrations) known.exec(sql);
    const things = "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid";
    const forum = new Set(known.prepare(things).all().map((x) => x.name));
    known.close();
    // Tables of extensions: nobody wrote down how they were made, but the database knows
    const steps = db.prepare(things).all().filter((x) => !forum.has(x.name) && !LEFT.test(String(x.tbl_name)) && (x.type === "table" || x.type === "index")).map((x) => ({ extension: "", code: readable(String(x.sql)) }));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY rowid").all().map((x) => String(x.name)).filter((t) => !LEFT.test(t));
    async function* rows(table: string, columns: string[], sql: string): AsyncGenerator<Part> {
      let part: Part = { table, columns, rows: [] };
      for (const r of db.prepare(sql).iterate()) if (part.rows.push(columns.map((c) => (r as Record<string, Param>)[c])) >= 500) { yield part; part = { table, columns, rows: [] }; await new Promise(setImmediate); }
      if (part.rows.length) yield part;
    }
    return { head: { schema: 2, steps }, loose: true, done, async *parts() {
      if (steps.length) yield { table: "extension_steps", columns: ["extension", "code"], rows: steps.map((s) => [s.extension, s.code]) };
      for (const t of tables) {
        const columns = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => String(c.name));
        yield* rows(t, columns, `SELECT ${columns.map((c) => `"${c}"`).join(", ")} FROM "${t}"`);
      }
      yield* rows("post_search", ["post_id", "title", "body"], "SELECT f.rowid AS post_id, COALESCE(f.title, '') AS title, COALESCE(f.body, '') AS body FROM posts_fts f JOIN posts p ON p.id = f.rowid");
    } };
  } catch (e) { done(); throw e; }
}
/** Names in SQLite may have other quotes. */
const readable = (sql: string) => sql.replace(/[`[](\w+)[`\]]/g, '"$1"').replace(/^create\s+(unique\s+)?(table|index)/i, (_, u, x) => `CREATE ${u ? "UNIQUE " : ""}${x.toUpperCase()}`);

/* ---------- The move ---------- */

/** The setting that says what the old file looked like back then. */
const MOVED = "moved_from";
const files = () => [config.oldDb, `${config.oldDb}-wal`].filter((f) => existsSync(f) && statSync(f).size);
const look = () => files().map((f) => { const s = statSync(f); return `${s.size}:${s.mtimeMs}`; }).join("+");
function sum(): string {
  const h = createHash("sha256"), part = Buffer.alloc(1 << 20);
  for (const f of files()) { const fd = openSync(f, "r"); try { for (let n: number; (n = readSync(fd, part)) > 0;) h.update(part.subarray(0, n)); } finally { closeSync(fd); } }
  return h.digest("hex");
}
/** Undefined if the forum in the database didn't come from the old file. */
async function unchanged(d: Awaited<ReturnType<typeof connect>>): Promise<boolean | undefined> {
  if (!(await columnsOf(d)).has("settings")) return undefined;
  const then: string | undefined = (await d.query(`SELECT value FROM settings WHERE ${d.dialect.kind === "postgres" ? "key" : "`key`"} = '${MOVED}'`)).rows[0]?.value;
  if (!then) return undefined;
  const [looked, summed] = then.split(" ");
  return looked === look() || summed === sum(); // a copy of the folder has other times
}
/** Has an old version of the forum changed its file after the move? */
export async function usedSince(): Promise<boolean> {
  const d = await connect(config.databaseUrl);
  try { return await unchanged(d) === false; } finally { await d.close(); }
}
/** Deletes what was moved, but only while the old file still has all of it. */
export async function forget(): Promise<boolean> {
  if (!config.databaseUrl || !existsSync(config.oldDb)) return false;
  const d = await connect(config.databaseUrl);
  try {
    if (!await unchanged(d)) return false;
    if (d.dialect.kind === "mysql") await d.query("SET foreign_key_checks = 0");
    await d.query(`DROP TABLE ${[...(await ours(d)).keys()].map(q).join(", ")}`);
    return true;
  } finally { await d.close(); }
}
/** At the first start with a database server. */
export async function moveOld(): Promise<void> {
  const { load } = await import("../load.ts"), source = openOld(config.oldDb);
  try {
    console.log(`Moving the forum from ${config.oldDb} to the database server. This takes a while with many posts.`);
    const { left } = await load(source, { fresh: true, keep: false });
    for (const [t, n] of Object.entries(left)) console.log(`Left out because it didn't fit: ${n} from ${t}`);
    console.log(`Done. ${config.oldDb} isn't used anymore. Keep it until you are sure that everything is there.`);
  } finally { source.done?.(); }
}
