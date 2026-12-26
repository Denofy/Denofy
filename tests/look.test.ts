/** How the forum looks: folded parts, light and dark, what stands beside the forums, lists with the reader's own picture. */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

process.env.FORUM_DB = ":memory:";
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const { signups } = await import("../src/auth.ts");
const { settings } = await import("../src/settings.ts");
const { countOnline } = await import("../src/who.ts");
const { chosenParts, PARTS } = await import("../src/views/side.ts");

const PW = "a-long-test-password", names = ["Anna", "Ben", "Cara"] as const;
const admin = new Browser(), guest = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
let open = 0, secret = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  const all = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"].map((r) => [`r-${r}`, "on"]));
  const group = db.run("INSERT INTO nodes (type, title, position) VALUES ('category', 'Workshop', 9)").id;
  await admin.post("/admin/forums/new", { type: "forum", title: "Wood", parent: String(group), ...all });
  await admin.post("/admin/forums/new", { type: "forum", title: "Secret" });
  [open, secret] = ["Wood", "Secret"].map((t) => db.value("SELECT id FROM nodes WHERE title = ?", t) as number);
});
after(() => { server.close(); server.closeAllConnections(); });

test("Folded parts stay folded, and a strange cookie changes nothing", async () => {
  const part = db.value("SELECT parent_id FROM nodes WHERE id = ?", open);
  const state = async () => new RegExp(`data-fold="${part}"( open)?>`).exec((await guest.get("/")).text);
  assert.equal((await state())![1], " open");
  guest.jar.set("folded", `x.${part}.999`); assert.equal((await state())![1], undefined);
  guest.jar.set("folded", '"><script>'); const text = (await guest.get("/")).text; assert.doesNotMatch(text, /"><script>/);
  guest.jar.delete("folded");
});

test("Light and dark can be chosen from every page", async () => {
  assert.match((await guest.get("/members")).text, /data-theme="auto"/);
  assert.equal((await guest.post("/look", { look: "dark", back: "/members?sort=new" })).location, "/members?sort=new");
  assert.match((await guest.get("/")).text, /data-theme="dark"/);
  await guest.post("/look", { look: "pink", back: "/" }); assert.match((await guest.get("/")).text, /data-theme="dark"/);
  assert.equal((await guest.post("/look", { look: "auto", back: "//evil.example" })).location, "/");
  assert.match((await guest.get("/")).text, /data-theme="auto"/);
  guest.jar.set("look", '"onload="x'); assert.match((await guest.get("/")).text, /data-theme="auto"/); guest.jar.delete("look");
  // Members keep it with their account
  await b.Anna.post("/look", { look: "light", back: "/" });
  assert.equal(db.value("SELECT theme FROM users WHERE id = ?", uid("Anna")), "light");
  assert.match((await b.Anna.get("/")).text, /data-theme="light"/);
});

test("Administrators choose what stands beside the forums", async () => {
  const save = (parts: string[]) => admin.post("/admin/home", { tagline: "Hello", newsForum: "0", ...Object.fromEntries(Object.keys(PARTS).map((k) => [`at-${k}`, String(parts.indexOf(k) + 1 || 50)])), ...Object.fromEntries(parts.map((k) => [`part-${k}`, "on"])) });
  assert.equal((await b.Anna.post("/admin/home", { "at-latest": "1" })).status, 403);
  await save(["newest", "community", "latest"]);
  assert.deepEqual(chosenParts(), ["newest", "community", "latest"]);
  F.createTopic(open, uid("Anna"), "Shelf", "Oak or pine?"); F.createTopic(secret, uid("Boss"), "Hidden plans", "Nobody knows");
  db.run("UPDATE users SET held = 1 WHERE id = ?", uid("Cara"));
  const text = (await guest.get("/")).text, side = text.slice(text.indexOf("<aside"), text.indexOf("</aside>"));
  assert.ok(side.indexOf("New members") < side.indexOf("Our community") && side.indexOf("Our community") < side.indexOf("Latest posts"));
  assert.match(side, /Newest member:.*Ben/); assert.doesNotMatch(side, /Cara|Hidden plans|Online now/); assert.match(side, /Shelf/);
  db.run("UPDATE users SET held = 0 WHERE id = ?", uid("Cara"));
  await save([]); assert.doesNotMatch((await guest.get("/")).text, /<aside/);
  // A form without this section leaves it alone
  await save(["online"]); await admin.post("/admin/home", { tagline: "Hello", newsForum: "0" }); assert.deepEqual(chosenParts(), ["online"]);
});

test("The highest number of members at once is kept", () => {
  db.run("UPDATE users SET last_seen_at = ?", Date.now()); countOnline();
  const most = settings().onlineMost; assert.equal(most, "4");
  db.run("UPDATE users SET last_seen_at = 1"); countOnline(); assert.equal(settings().onlineMost, most);
});

test("Lists show where the reader has replied, and only to them", async () => {
  const t = F.createTopic(open, uid("Anna"), "Bench", "Which wood?"), r = F.createReply(db.get("SELECT * FROM topics WHERE id = ?", t)!, uid("Ben"), "Beech", false);
  const row = async (who: Browser) => /<li class="topic[^]*?<\/li>/.exec((await who.get(`/forum/${open}`)).text)![0];
  assert.match(await row(b.Ben), /You replied here/);
  for (const who of [b.Anna, b.Cara, guest]) assert.doesNotMatch(await row(who), /You replied here/);
  db.run("UPDATE posts SET deleted_at = 1 WHERE id = ?", r); assert.doesNotMatch(await row(b.Ben), /You replied here/);
});

test("Members can be sorted, and pages can be wide", async () => {
  const order = async (q: string) => [...(await guest.get(`/members${q}`)).text.matchAll(/class="user[^"]*"[^>]*>(\w+)<\/a>/g)].map((m) => m[1]);
  assert.deepEqual(await order("?sort=name"), ["Anna", "Ben", "Boss", "Cara"]);
  assert.deepEqual(await order("?sort=new"), ["Cara", "Ben", "Anna", "Boss"]);
  assert.equal((await guest.get("/members?sort=;DROP")).status, 200);
  await admin.post("/admin/style", { width: "wide" }); assert.match((await guest.get("/style.css")).text, /--page: 1440px/);
  await admin.post("/admin/style", { width: "9999px}" }); assert.doesNotMatch((await guest.get("/style.css")).text, /--page/);
});
