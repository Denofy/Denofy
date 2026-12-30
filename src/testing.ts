/**
 * For tests of extensions: a forum of their own with an empty database, and members who click through it. See https://docs.denofy.com/guide/testing.
 * The tests of Denofy use the same browser and database. Nothing here runs in a forum that people visit.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { connect } from "./db-driver.ts";

/* ---------- Browser ---------- */

let port = 0;
export async function listen(server: Server, wanted = 0) {
  await new Promise<void>((ok, fail) => server.once("error", fail).listen(wanted, "127.0.0.1", ok));
  port = (server.address() as AddressInfo).port;
}
/** For a forum that runs in a process of its own. */
export const usePort = (p: number) => { port = p; };

export interface Answer { status: number; location: string; text: string; headers: Record<string, any> }
/** A tiny browser: keeps cookies and sends forms like a real one. */
export class Browser {
  jar = new Map<string, string>();
  /** The last one that was typed. The administration asks for it again after a while, and this browser answers like a person would. */
  password = "";
  /** Off for tests about that question itself. */
  confirms = true;
  send(method: string, path: string, body?: Record<string, string> | Buffer, headers: Record<string, string> = {}): Promise<Answer> {
    const data = body instanceof Buffer ? body : body && new URLSearchParams(body as Record<string, string>).toString();
    return new Promise((ok, fail) => {
      const req = request({ port, method, path, headers: {
        cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(data === undefined ? {} : { "content-length": String(Buffer.byteLength(data)) }), ...(method === "POST" ? { origin: `http://localhost:${port}`, host: `localhost:${port}` } : {}), ...headers } }, (res) => {
        let text = "";
        res.setEncoding("utf8").on("data", (d) => (text += d)).on("end", () => {
          for (const c of res.headers["set-cookie"] ?? []) { const [k, v] = c.split(";")[0].split("="); v ? this.jar.set(k, v) : this.jar.delete(k); }
          ok({ status: res.statusCode!, location: res.headers.location ?? "", text, headers: res.headers });
        });
      });
      req.on("error", fail);
      req.end(data);
    });
  }
  async get(path: string) { return this.again(await this.send("GET", path), () => this.send("GET", path)); }
  private async again(r: Answer, once: () => Promise<Answer>): Promise<Answer> {
    if (!this.confirms || !this.password || !(r.location.startsWith("/admin/confirm?") || (r.status === 403 && r.text.includes('action="/admin/confirm"')))) return r;
    const answer = await this.send("POST", "/admin/confirm", { next: "/admin", current: this.password });
    return answer.status === 303 ? once() : r;
  }
  async post(path: string, body: Record<string, string> = {}, headers = {}) {
    if (body.password) this.password = body.password;
    return this.again(await this.send("POST", path, body, headers), () => this.send("POST", path, body, headers));
  }
}

/* ---------- Database ---------- */

const made: string[] = [], name = () => `denofy_test_${process.pid}_${randomBytes(4).toString("hex")}`;
function server(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is missing. Tests need a database server and a user who may create databases, for example postgres://postgres:password@localhost/postgres.");
  return url;
}
const at = (n: string) => { const u = new URL(server()); u.pathname = `/${n}`; return u.href; };
async function ask(...list: string[]) { const d = await connect(server()); try { for (const sql of list) await d.query(sql); } finally { await d.close(); } }
const postgres = () => server().startsWith("postgres");
/** An empty database, which is gone after the tests. */
export async function newDatabase(n = name()): Promise<string> {
  made.push(n);
  await ask(postgres() ? `CREATE DATABASE ${n} TEMPLATE template0 ENCODING 'UTF8'` : `CREATE DATABASE ${n}`);
  return at(n);
}
/** Gives this process a database and a folder of its own, and removes both afterwards. Has to come before anything that reads config.ts. */
export async function useNewDatabase() {
  const first = name(), folder = mkdtempSync(join(tmpdir(), "denofy-test-"));
  // Right away, because other modules can be loaded while this one waits
  process.env.DATABASE_URL = at(first);
  process.env.DATA_DIR = folder;
  after(async () => {
    await ask(...made.map((n) => postgres() ? `DROP DATABASE IF EXISTS ${n} WITH (FORCE)` : `DROP DATABASE IF EXISTS ${n}`));
    rmSync(folder, { recursive: true, force: true });
  });
  await newDatabase(first);
}

/* ---------- A forum for tests of extensions ---------- */

const PASSWORD = "a-long-test-password";
export interface Member extends Browser { id: number; name: string }
export type TestForum = Awaited<ReturnType<typeof forum>>;
/** Starts a forum with this extension switched on. Call it once per file. Those it needs are switched on before. */
export async function forum(id = process.env.EXTENSION ?? "") {
  if (!id) throw new Error("Say which extension to test: npm run denofy -- extension:test my-extension");
  // Whatever this computer is set up for must not change the result
  for (const k of ["BASE_URL", "SMTP_URL", "MAIL_DIR", "SAFE_MODE", "FILES_DIR", "BACKUP_DIR", "FORUM_DB"]) delete process.env[k];
  await useNewDatabase();
  const { server } = await import("./app.ts"), { db } = await import("./db.ts"), F = await import("./forum.ts"), E = await import("./extension.ts"), { createUser, startSession } = await import("./auth.ts"), { runJobs } = await import("./hooks.ts"), { deleteUser, exportUser } = await import("./privacy.ts");
  await listen(server);
  after(() => { server.close(); server.closeAllConnections(); });
  const person = (b: Browser, id: number, name: string): Member => Object.assign(b, { id, name }), row = (table: "users" | "topics" | "posts", id: number) => {
    const r = db.get(`SELECT * FROM ${table} WHERE id = ?`, id);
    if (!r) throw new Error(`There is no number ${id} in ${table}.`);
    return r;
  };
  const boss = new Browser();
  await boss.post("/setup", { username: "Admin", email: "admin@mail.example", password: PASSWORD });
  // New members can sign up and post right away here
  (await import("./settings.ts")).saveSettings({ approval: "0", signupCheck: "" });
  const admin = person(boss, db.value("SELECT id FROM users WHERE username = 'Admin'"), "Admin");
  const on = async (x: string): Promise<void> => {
    if (E.enabledIds().includes(x)) return;
    if (E.exists(x)) for (const n of E.manifest(x).needs) await on(n);
    const error = await E.setEnabled(x, true);
    if (error) throw new Error(`${x} doesn't start: ${error}`);
  };
  await on(id);
  let later = Date.now();
  /** Waits until events have reached the extension. */
  const settled = () => new Promise<void>((ok) => setTimeout(ok, 20));
  return {
    admin, guest: new Browser(), db, settled,
    /** A new member who is logged in. `group` is the number of their main group. */
    async member(name: string, group = 2): Promise<Member> {
      const r = await createUser(name, `${randomBytes(6).toString("hex")}@mail.example`, PASSWORD);
      if (!r.id) throw new Error(`${name}: ${r.error}`);
      db.run("UPDATE users SET email_verified_at = 1, group_id = ? WHERE id = ?", group, r.id);
      const b = new Browser();
      b.password = PASSWORD; b.jar.set("sid", startSession(r.id, "Test"));
      return person(b, r.id, name);
    },
    /** A forum in which everybody reads and members write. With `hidden`, only administrators see it. */
    area(title: string, hidden = false): number {
      const area = db.run("INSERT INTO nodes (type, title) VALUES ('forum', ?)", title).id;
      for (const g of db.all("SELECT id FROM groups")) db.run("INSERT INTO permissions (node_id, group_id, view, topic, reply) VALUES (?1, ?2, ?3, ?4, ?4)", area, g.id, hidden ? 0 : 1, hidden || Number(g.id) === 1 ? 0 : 1);
      return area;
    },
    /** Starts a topic without the rules for forms, and returns its number. */
    async topic(by: Member, area: number, title: string, text = "Some text"): Promise<number> { const t = F.createTopic(area, by.id, title, text); await settled(); return t; },
    async reply(by: Member, topic: number, text = "An answer"): Promise<number> { const p = F.createReply(row("topics", topic), by.id, text); await settled(); return p; },
    async solve(topic: number, post: number) { const t = row("topics", topic); F.setSolution(t, row("posts", post), t.user_id); await settled(); },
    async react(by: Member, post: number, type = "like") { F.react(row("posts", post), by.id, type); await settled(); },
    /** Answers to the settings of the extension, as administrators give them. */
    set(values: Record<string, string>) { E.saveOptions(id, values); },
    /** Runs all regular work now, whenever it would be due. */
    jobs: () => runJobs(later += 400 * 86_400_000),
    /** Messages from extensions to this member, newest first. */
    alerts: (who: Member): string[] => db.all("SELECT text FROM alerts WHERE user_id = ? ORDER BY id DESC", who.id).map((a) => a.text),
    /** What this member gets when downloading their data, only the part of the extension. */
    exported: (who: Member): any => (exportUser(row("users", who.id)).from_extensions as Record<string, unknown>)[id],
    async deleteAccount(who: Member) { await deleteUser(row("users", who.id), false); await settled(); },
    async restart() { await E.setEnabled(id, false); await on(id); },
  };
}
