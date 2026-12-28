/** The mail server from the administration, in a forum that was started without one. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { Browser, listen } from "./browser.ts";
import { FakeSmtp } from "./smtp-server.ts";

process.env.BASE_URL = "http://forum.example";
for (const k of ["SMTP_URL", "MAIL_FROM", "MAIL_DIR"]) delete process.env[k];
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { config } = await import("../src/config.ts");
const { mailServer, saveSettings, settings } = await import("../src/settings.ts");
const { flush } = await import("../src/mail.ts");

const smtp = new FakeSmtp(), other = new FakeSmtp();
await smtp.start(); await other.start();
const PW = "a-long-test-password", SECRET = "p@ss:w/ örd%";
const admin = new Browser(), anna = new Browser(), guest = new Browser();
const form = (more = {}) => ({ smtpHost: "127.0.0.1", smtpPort: String(smtp.port), smtpTls: "start", smtpUser: "forum@mail.example", smtpSecret: SECRET, mailFrom: "forum@mail.example", act: "test", ...more });

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  await anna.post("/register", { username: "Anna", email: "anna@mail.example", password: PW });
});
after(() => { server.close(); server.closeAllConnections(); smtp.server.close(); other.server.close(); });

test("Only full administrators get to the mail server", async () => {
  await admin.post("/admin/groups", { name: "Limited" });
  assert.equal((await admin.post(`/admin/groups/${db.value("SELECT id FROM groups WHERE name = 'Limited'")}/rights`, { areas: "1", area: "general" })).status, 303);
  db.run("UPDATE users SET group_id = (SELECT id FROM groups WHERE name = 'Limited') WHERE username = 'Anna'");
  assert.match((await anna.get("/admin/settings/mail")).text, /A full administrator can do that/);
  assert.doesNotMatch((await anna.get("/admin/settings/mail")).text, /href="\/admin\/mail"/);
  assert.equal((await anna.get("/admin/mail")).status, 403);
  for (const p of ["/admin/mail", "/admin/mail/test", "/admin/mail/remove"]) assert.equal((await anna.post(p, form())).status, 403, p);
  assert.equal((await admin.get("/admin/mail")).status, 200);
  assert.match((await admin.get("/admin/settings/mail")).text, /href="\/admin\/mail"/);
  assert.equal((await guest.get("/forgot")).status, 404);
});

test("Mistakes are explained, and nothing is saved", async () => {
  for (const [wrong, says] of [[{ smtpHost: "https://mail.example" }, /only the name/], [{ smtpHost: "a@b" }, /only the name/], [{ smtpPort: "70000" }, /port has to be/], [{ mailFrom: "Forum <a@b.example>" }, /plain address/], [{ smtpSecret: "" }, /Enter the password/]] as const) {
    const r = await admin.post("/admin/mail", form(wrong));
    assert.equal(r.status, 422); assert.match(r.text, says);
  }
  const r = await admin.post("/admin/mail", form({ smtpPort: "1" }));
  assert.equal(r.status, 422);
  assert.match(r.text, /doesn&#39;t answer|doesn't answer/); assert.match(r.text, /Nothing was saved/);
  assert.ok(!r.text.includes(SECRET));
  assert.equal(settings().smtpHost, ""); assert.equal(config.smtpUrl, "");
});

test("Tested, saved and in use at once, without a restart", async () => {
  smtp.inbox = [];
  assert.equal((await admin.post("/admin/mail", form())).status, 303);
  assert.equal(smtp.inbox.length, 1);
  assert.equal(smtp.inbox[0].to, "boss@mail.example"); assert.equal(smtp.inbox[0].from, "forum@mail.example");
  assert.match(smtp.inbox[0].login, /p@ss:w\/ örd%/);
  assert.equal((await guest.get("/forgot")).status, 200);
  await guest.post("/forgot", { name: "Boss" }); await flush();
  assert.equal(smtp.inbox.length, 2);
  assert.match(smtp.inbox[1].raw, /^From: .*<forum@mail\.example>/m);
});

test("The password is never shown and only goes to its own server", async () => {
  const page = (await admin.get("/admin/mail")).text;
  assert.match(page, /value="forum@mail\.example"/); assert.ok(!page.includes("p@ss"));
  assert.doesNotMatch(execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "../src/cli.ts"), "settings"], { timeout: 20_000, encoding: "utf8" }), /p@ss|smtpSecret/);
  assert.equal((await admin.post("/admin/mail", form({ smtpSecret: "", mailFrom: "new@mail.example" }))).status, 303);
  assert.equal(settings().smtpSecret, SECRET); assert.equal(config.mailFrom, "new@mail.example");
  assert.equal((await admin.post("/admin/mail", form({ smtpSecret: "", smtpHost: "localhost", smtpPort: String(other.port) }))).status, 422);
  assert.equal(other.inbox.length, 0);
});

test("Saving without a test, and turning email off", async () => {
  assert.equal((await admin.post("/admin/mail", form({ smtpHost: "MAIL.example.", smtpPort: "", act: "save" }))).status, 422);
  assert.equal((await admin.post("/admin/mail", form({ smtpHost: "MAIL.example", smtpPort: "", smtpTls: "full", act: "save" }))).status, 303);
  assert.equal(new URL(config.smtpUrl).host, "mail.example:465"); assert.equal(new URL(config.smtpUrl).protocol, "smtps:");
  await guest.post("/forgot", { name: "Boss" });
  assert.equal(db.value("SELECT COUNT(*) FROM mail_queue"), 1);
  assert.equal((await admin.post("/admin/mail/remove")).status, 303);
  assert.equal(config.smtpUrl, ""); assert.equal(settings().smtpSecret, "");
  assert.equal(db.value("SELECT COUNT(*) FROM mail_queue"), 0);
  assert.equal((await guest.get("/forgot")).status, 404);
});

test("What is saved counts before SMTP_URL, but never when MAIL_DIR collects the emails", () => {
  saveSettings({ smtpHost: "own.example", mailFrom: "own@own.example" });
  const start = (env: Record<string, string>) => execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "mail-start.ts")], { encoding: "utf8", timeout: 20_000, env: { ...process.env, ...env } }).trim();
  const SERVER = { SMTP_URL: "smtp://server.example", MAIL_FROM: "server@server.example" };
  assert.equal(start(SERVER), "smtp://own.example:587 own@own.example true");
  assert.equal(start({ MAIL_DIR: "/tmp/nowhere" }), "forum@localhost true");
  saveSettings({ smtpHost: "" });
  assert.equal(start(SERVER), "smtp://server.example server@server.example true");
  assert.equal(mailServer({ smtpHost: "::1", smtpPort: "25", smtpTls: "start", smtpUser: "", smtpSecret: "", mailFrom: "a@b.example" })!.url, "smtp://[::1]:25");
});
