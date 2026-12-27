/** How the forum looks: folded parts, light and dark, what stands beside the forums, lists with the reader's own picture. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const { signups } = await import("../src/auth.ts");
const { saveSettings, settings } = await import("../src/settings.ts");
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

test("The administration has its own frame, with one part of the menu open", async () => {
  const home = (await admin.get("/admin")).text, settings = (await admin.get("/admin/settings")).text, forum = (await admin.get("/")).text;
  assert.match(settings, /<body[^>]*data-area="admin"/); assert.doesNotMatch(settings, /<footer class="wrap/); assert.match(settings, /action="\/admin\/search"/);
  assert.doesNotMatch(forum, /data-area="admin"/); assert.match(forum, /action="\/search"/);
  const nav = /<nav class="side admin-nav"[\s\S]*?<\/nav>/.exec(settings)![0], open = [...nav.matchAll(/<details class="group[^"]*"([^>]*)>/g)];
  assert.ok(open.length >= 5); assert.equal(open.filter((m) => m[1].includes("open")).length, 1); assert.match(nav, /<a href="\/admin\/settings" aria-current="page"/);
  assert.match(settings, /class="savebar"[\s\S]*data-unsaved hidden/);
  for (const href of ["/admin/members", "/admin/announcements", "/admin/settings"]) assert.match(home, new RegExp(`class="doorway"[\\s\\S]*href="${href}"`));
  assert.equal((await b.Anna.get("/admin")).status, 403);
});

test("Forms for something new are folded up, unless the list is empty or something was wrong", async () => {
  const adder = async () => /<details class="adder"([^>]*)>/.exec((await admin.get("/admin/labels")).text)![1].trim();
  db.run("DELETE FROM labels"); assert.equal(await adder(), "open");
  await admin.post("/admin/labels", { name: "Question", color: "1" }); assert.equal(await adder(), "");
  assert.match((await admin.post("/admin/labels", { name: "", color: "1" })).text, /<details class="adder" open>/);
});

test("Messages about something that worked get a tick, others don't", async () => {
  const t = F.createTopic(open, uid("Ben"), "Which glue?", "For oak") as any, id = Number(t.id ?? t);
  await b.Anna.post(`/topic/${id}/reply`, { body: "Wood glue" });
  const answer = db.value("SELECT MAX(id) FROM posts WHERE topic_id = ?", id) as number, page = async () => (await b.Ben.get(`/topic/${id}`)).text;
  await b.Ben.post(`/post/${answer}/solution`); assert.match(await page(), /data-flash="done">Marked as the solution\.</);
  assert.doesNotMatch(await page(), /data-flash/);
  await b.Ben.post(`/post/${answer}/solution`); assert.doesNotMatch(await page(), /data-flash/);
  await b.Ben.post(`/post/${answer}/bookmark`, {});
  assert.match((await b.Ben.get("/bookmarks")).text, new RegExp(`action="/post/${answer}/bookmark/delete" data-away="li"`));
  await b.Ben.post(`/post/${answer}/bookmark/delete`); assert.match(await page(), /data-flash>Bookmark deleted\.</);
});

test("Small forms name the part of the page they belong to, and it is there afterwards", async () => {
  const t = F.createTopic(open, uid("Ben"), "Bench", "Which wood?") as any, id = Number(t.id ?? t), post = db.value("SELECT id FROM posts WHERE topic_id = ?", id) as number, at = `/topic/${id}`;
  const page = async () => (await b.Anna.get(at)).text, before = await page();
  assert.ok(before.includes(`action="/post/${post}/react" class="reactions" data-live="#p${post} .reactions"`)); assert.match(before, new RegExp(`id="p${post}"`));
  assert.match(before, /action="\/topic\/\d+\/follow" data-live="\[action\$=&#39;\/follow&#39;\]"|action="\/topic\/\d+\/follow" data-live="\[action\$='\/follow'\]"/);
  await b.Anna.post(`${at}/follow`, {}); assert.match(await page(), /<p class="note ok" role="status" data-flash>/);
  assert.match((await b.Anna.get(`/forum/${open}`)).text, new RegExp(`data-watch="forum-${open}"[\\s\\S]*data-live="\\[data-watch=forum-${open}\\]"`));
});

test("One's own settings belong together", async () => {
  for (const path of ["/account", "/account/security", "/account/notifications", "/account/privacy", "/account/name", "/account/keys"]) {
    const text = (await b.Anna.get(path)).text;
    assert.equal(text.match(/<h1[ >]/g)?.length, 1, path); assert.match(text, new RegExp(`<nav class="tabs" aria-label="Your settings">[\\s\\S]*<a href="${path}" aria-current="page"`), path);
  }
});

test("Profiles and bookmarks show plain text, not Markdown", async () => {
  F.createTopic(open, uid("Cara"), "Marks", "Some **bold** words and a [link](https://example.org)");
  const p = db.value("SELECT p.id FROM posts p JOIN topics t ON t.id = p.topic_id WHERE t.title = 'Marks'") as number;
  await b.Anna.post(`/post/${p}/bookmark`, {});
  for (const path of [`/member/${uid("Cara")}`, "/bookmarks"]) { const text = (await b.Anna.get(path)).text; assert.match(text, /Some bold words and a link/, path); assert.doesNotMatch(text, /\*\*bold/, path); }
});

test("What doesn't fit into the menu at the top is under \"More\"", async () => {
  const labels = ["Our workshop in town", "Tools to borrow", "Opening hours", "Price list"], before = settings().name;
  const seen = async () => { const nav = /<nav class="main"[\s\S]*?<\/nav>/.exec((await guest.get("/")).text)![0], [strip, rest] = nav.split("</div>"); return { strip, rest: rest! + nav.split("</div>").slice(2).join("") }; };
  saveSettings({ menuLinks: labels.map((l, i) => `${l} | /page/${i}`).join("\n") });
  const short = await seen(), room = [...short.strip!.matchAll(/>([^<]+)<\/a>/g)].reduce((sum, m) => sum + m[1]!.length * 8 + 28, 0);
  assert.ok(room <= 590, `${room}`); for (const l of labels) assert.ok((short.strip + short.rest).includes(l), l); assert.match(short.rest, /Price list/);
  saveSettings({ name: "The friends of old wood and tools" }); assert.ok((await seen()).strip!.split("</a>").length < short.strip!.split("</a>").length);
  saveSettings({ name: before, menuLinks: "" });
});
