/** Comments of the forum below the articles of another website. */
process.env.PRIVATE_NETWORK = "1";
await import("./database.ts");
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const A = await import("../src/articles.ts");
const F = await import("../src/forum.ts");
const { signups } = await import("../src/auth.ts");
const { saveSettings, settings } = await import("../src/settings.ts");

const PW = "a-long-test-password", admin = new Browser(), anna = new Browser(), guest = new Browser();
const count = (table: string) => Number(db.value(`SELECT COUNT(*) FROM ${table}`));
let site = "", open = 0, secret = 0, asked = 0;
const blog = createServer((req, res) => {
  asked++;
  const path = req.url!.split("?")[0];
  if (path === "/none") return res.writeHead(404).end();
  res.setHeader("Content-Type", "text/html");
  res.end(`<html><head><title>How to *bake* bread &amp; rolls</title><meta name="description" content="Flour, water [and](https://evil.example) time">${path === "/amp" ? `<link href="/bread" rel="canonical">` : ""}</head></html>`);
});
const uid = (n: string): number => db.value("SELECT id FROM users WHERE username = ?", n);
const at = (path: string, page = "below") => `/comments/${page}?url=${encodeURIComponent(site + path)}`;
const write = (b: Browser, path: string, body = "My first comment") => b.post("/comments/start", { url: site + path, body });

before(async () => {
  await listen(server); await new Promise<void>((ok) => blog.listen(0, "127.0.0.1", ok));
  site = `http://127.0.0.1:${(blog.address() as AddressInfo).port}`;
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  await anna.post("/register", { username: "Anna", email: "anna@x.example", password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k));
  db.run("UPDATE users SET email_verified_at = 1"); saveSettings({ holdLinks: "0", approval: "0" });
  open = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Articles here')").id; secret = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Secret')").id;
  for (const g of [1, 2]) db.run("INSERT INTO permissions VALUES (?, ?, 0, 0, 0, 0)", secret, g);
});
after(() => { server.close(); server.closeAllConnections(); blog.close(); blog.closeAllConnections(); });

test("Off at first, and only for websites the administration names", async () => {
  assert.equal((await guest.get(at("/bread"))).status, 404); assert.equal((await write(anna, "/bread")).status, 404);
  assert.equal((await anna.post("/admin/articles", { sites: site, forum: String(open), name: "Boss" })).status, 403);
  const save = (x: object) => admin.post("/admin/articles", { sites: site, forum: String(open), name: "Boss", ...x });
  for (const x of [{ sites: "javascript:alert(1)" }, { sites: "https://a.example;b" }, { name: "Nobody" }, { forum: String(secret) }, { forum: "0" }]) assert.equal((await save(x)).status, 422, JSON.stringify(x));
  assert.equal(settings().articleSites, "");
  assert.equal((await save({ sites: `${site}/blog/\nhttps://second.example` })).status, 303);
  assert.deepEqual(A.sites(), [site, "https://second.example"]);
  assert.match((await admin.get("/admin/articles")).text, /static\/comments\.js/);
});

test("Only those websites may put the page in a frame, and every other page stays closed", async () => {
  const r = await guest.get(at("/bread"));
  assert.equal(r.status, 200); assert.match(r.text, /No comments yet/); assert.match(String(r.headers["content-security-policy"]), new RegExp(`frame-ancestors ${site} https://second\\.example;`));
  assert.match(String((await guest.get("/")).headers["content-security-policy"]), /frame-ancestors 'none'/);
  assert.equal((await guest.get(`/comments/below?url=${encodeURIComponent("https://evil.example/x")}`)).status, 404);
  assert.equal(count("topics"), 0); assert.equal(asked, 0, "looking makes nothing and asks nobody");
});

test("The first comment makes the topic, and only a member can write it", async () => {
  assert.match((await guest.get(at("/bread", "start"))).location, /login/); assert.match((await write(guest, "/bread")).location, /login/);
  assert.equal((await write(anna, "/none")).status, 422); assert.equal((await write(anna, "/bread", "")).status, 422); assert.equal(count("topics"), 0);
  assert.match((await anna.get(at("/bread", "start"))).text, /Write the first comment/);
  const r = await write(anna, "/bread?utm_source=mail#top"); assert.match(r.location, /^\/post\//);
  const t = A.topicFor(`${site}/bread`)!; assert.deepEqual([t.title, t.forum_id, t.user_id, t.reply_count], ["How to *bake* bread & rolls", open, uid("Boss"), 1]);
  const first = db.value("SELECT html FROM posts WHERE id = ?", t.first_post_id); assert.match(first, new RegExp(`href="${site}/bread"`)); assert.doesNotMatch(first, /evil\.example"/, "the description is only text");
  const page = (await guest.get(at("/bread"))).text; assert.match(page, /1 comment</); assert.match(page, /Anna[^]*My first comment/); assert.doesNotMatch(page, /<form|csrf/);
  assert.match((await anna.get(at("/bread", "start"))).location, new RegExp(`^/topic/${t.id}`));
  await write(anna, "/amp", "From the other address"); assert.equal(count("topics"), 1, "the same article under another address"); assert.equal(A.comments(`${site}/bread`).total, 2);
  await write(anna, "/bread", "Again here"); assert.equal(count("topics"), 1); assert.equal(count("articles"), 1);
});

test("Below the article stands only what guests may read, also for the team", async () => {
  const t = A.topicFor(`${site}/bread`)!, seen = async () => (await admin.get(at("/bread"))).text, post = (text: string, pending = false) => F.createReply(db.get("SELECT * FROM topics WHERE id = ?", t.id)!, uid("Anna"), text, pending);
  post("Waits for approval", true); const gone = post("Taken away"); F.setPostDeleted(db.get("SELECT * FROM posts WHERE id = ?", gone)!, db.get("SELECT * FROM topics WHERE id = ?", t.id)!, uid("Boss"), true);
  assert.doesNotMatch(await seen(), /Waits for approval|Taken away/);
  db.run("UPDATE topics SET locked = 1 WHERE id = ?", t.id); assert.match(await seen(), /Comments are closed/); assert.doesNotMatch(await seen(), /Join in/); assert.equal((await write(anna, "/bread")).status, 422);
  db.run("UPDATE topics SET locked = 0, forum_id = ? WHERE id = ?", secret, t.id); assert.doesNotMatch(await seen(), /My first comment/); assert.equal((await write(anna, "/bread")).status, 404); assert.equal((await anna.get(at("/bread", "start"))).status, 404);
  db.run("UPDATE topics SET forum_id = ? WHERE id = ?", open, t.id);
  F.setTopicDeleted(db.get("SELECT * FROM topics WHERE id = ?", t.id)!, true); assert.doesNotMatch(await seen(), /My first comment/);
});
