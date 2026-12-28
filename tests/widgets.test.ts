/** Widgets: what stands around the content, who sees it, and kinds that extensions bring. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Browser, listen } from "./browser.ts";

const folder = mkdtempSync(join(tmpdir(), "denofy-widgets-"));
mkdirSync(join(folder, "garden"));
writeFileSync(join(folder, "garden", "extension.json"), JSON.stringify({ denofy: 1, name: "Garden" }));
writeFileSync(join(folder, "garden", "index.ts"), `import { html } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "../src/extension.ts")).href)};
export default { setup(api) {
  api.widget("plant", { label: "Plant of the day", settings: [{ name: "plant", label: "Plant", value: "Fern" }, { name: "size", label: "Size", type: "number", value: "3", min: 1, max: 9 }], show: (c, option) => html\`<p id="plant">\${option("plant")} \${option("size")} for \${c.user?.username ?? "guests"}</p>\` });
  api.widget("broken", { label: "Broken one", show: () => { throw new Error("Withered"); } });
} };`);
process.env.FORUM_EXTENSIONS = folder;
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const E = await import("../src/extension.ts");
const W = await import("../src/widgets.ts");
const { Access } = await import("../src/access.ts");
const { saveSettings } = await import("../src/settings.ts");
const { url } = await import("../src/util.ts");

const PW = "a-long-test-password", admin = new Browser(), anna = new Browser(), guest = new Browser();
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
let open = 0, secret = 0, topic = 0, article = 0;
const add = async (type: string, more: Record<string, string> = {}) => {
  const r = await admin.post("/admin/widgets/new", { type, place: "side", page: "home", on: "on", ...more });
  assert.equal(r.location.split("?")[0], "/admin/widgets", r.text);
  return W.all().at(-1)!.id;
};
const clear = () => { for (const w of W.all()) W.remove(w.id); };
const part = (page: string, mark: string) => { const i = page.indexOf(mark); return i < 0 ? "" : page.slice(i, page.indexOf("</aside>", i)); };
const side = async (b: Browser, path = "/") => part((await b.get(path)).text, "<aside aria-label");
const below = async (b: Browser, path = "/") => part((await b.get(path)).text, '<aside class="widgets"');

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  await anna.post("/register", { username: "Anna", email: "anna@mail.example", password: PW });
  const all = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply"].map((r) => [`r-${r}`, "on"]));
  await admin.post("/admin/forums/new", { type: "forum", title: "Wood", ...all });
  await admin.post("/admin/forums/new", { type: "forum", title: "Secret" });
  await admin.post("/admin/forums/new", { type: "forum", kind: "articles", title: "News", ...all });
  const [o, s, n] = ["Wood", "Secret", "News"].map((t) => db.value("SELECT id FROM nodes WHERE title = ?", t) as number);
  [open, secret] = [o, s];
  topic = F.createTopic(open, uid("Anna"), "Shelf", "Oak or pine?"); F.createTopic(secret, uid("Boss"), "Hidden plans", "Nobody knows");
  article = F.createTopic(n, uid("Boss"), "An article", "Long text", { summary: "Short" });
});
after(() => { server.close(); server.closeAllConnections(); });

test("A forum from before keeps what stood beside the forums", async () => {
  saveSettings({ homeSide: "newest,community" });
  const page = await side(guest);
  assert.ok(page.indexOf("New members") > 0 && page.indexOf("New members") < page.indexOf("Our community")); assert.doesNotMatch(page, /Latest posts/);
  await admin.post("/admin/widgets/1/move", { to: "down" });
  assert.deepEqual(W.all().map((w) => w.type), ["community", "newest", "similar"]);
  assert.doesNotMatch((await guest.get(url("topic", topic, "Shelf"))).text, /Our community/);
});

test("Only those who look after the design may change widgets", async () => {
  const count = W.all().length;
  for (const b of [anna, guest]) {
    for (const path of ["", "/new?type=text", "/1"]) assert.notEqual((await b.get(`/admin/widgets${path}`)).status, 200);
    for (const path of ["/new", "/1", "/1/move", "/1/switch", "/1/delete"]) await b.post(`/admin/widgets${path}`, { type: "text", page: "home", on: "on", to: "down" });
  }
  assert.deepEqual([W.all().length, W.all().map((w) => w.type)], [count, ["community", "newest", "similar"]]);
  assert.equal((await admin.get("/admin/widgets/99")).status, 404);
  assert.equal((await admin.get("/admin/widgets/new?type=constructor")).status, 404);
});

test("Widgets appear on the chosen pages, beside or below the content", async () => {
  clear(); assert.equal(await side(guest), "");
  await add("text", { "s-text": "**Hi** <script>alert(1)</script>", title: "Hello <b>", page: "topics" });
  assert.equal(await side(guest), ""); assert.equal(await side(guest, `/forum/${open}`), "");
  const page = await side(guest, url("topic", topic, "Shelf"));
  assert.match(page, /<h2>Hello &lt;b&gt;<\/h2>/); assert.match(page, /<strong>Hi<\/strong>/); assert.doesNotMatch(page, /<script>/);
  // Articles have a column of their own already
  assert.equal(await side(guest, url("topic", article, "An article")), ""); assert.match(await below(guest, url("topic", article, "An article")), /<strong>Hi/);
  await add("links", { "s-lines": "Rules | /rules | scroll\nWiki | https://wiki.example.org", page: "forums", place: "below" });
  assert.equal(await side(guest, `/forum/${open}`), "");
  assert.match(await below(guest, `/forum/${open}`), /href="\/rules"[\s\S]*href="https:\/\/wiki\.example\.org"/);
});

test("Nobody sees through a widget what they may not read", async () => {
  clear();
  for (const type of ["latest", "topics", "trending", "highlights"]) await add(type);
  const hidden = await add("latest", { "s-forum": String(secret), title: "Behind the door" });
  assert.match(await side(guest), /Shelf/);
  for (const b of [guest, anna]) assert.doesNotMatch(await side(b), /Hidden plans|Behind the door/);
  assert.match(await side(admin), /Behind the door[\s\S]*Hidden plans/);
  assert.equal(W.byId(hidden)!.values.count, "6");
});

test("Trending topics count people, and fresh ones more", () => {
  const boss = uid("Boss"), ann = uid("Anna"), guests = new Access(null), DAY = 86400_000, now = Date.now();
  const row = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!;
  const made = (title: string, days: number[], who = [ann, boss]) => {
    const id = F.createTopic(open, ann, title, "First");
    days.slice(1).forEach((_, i) => F.createReply(row(id), who[(i + 1) % who.length], `Reply ${i}`));
    db.all("SELECT id FROM posts WHERE topic_id = ? ORDER BY id", id).forEach((p, i) => db.run("UPDATE posts SET created_at = ? WHERE id = ?", now - days[i] * DAY, p.id));
    return id;
  };
  const list = (days = 7, where = `t.forum_id = ${open}`) => F.trending(guests, `${F.wantedTopics(guests)} AND ${where}`, days, 10).map((t) => [t.title, t.people]);
  made("Older talk", [5, 5]); made("Fresh talk", [1, 1]); made("Only me", [1, 1, 1, 1], [ann]); made("Long ago", [20, 20]);
  assert.deepEqual(list(), [["Fresh talk", 2], ["Older talk", 2]]);
  assert.deepEqual(list(30).map(([t]) => t), ["Fresh talk", "Older talk", "Long ago"]);
  // A reaction counts as well, but the same person not twice
  const mine = db.get("SELECT p.*, t.title FROM posts p JOIN topics t ON t.id = p.topic_id WHERE t.title = 'Only me' LIMIT 1")!;
  F.react(mine, boss, "like"); assert.deepEqual(list()[0], ["Only me", 2]);
  F.createReply(row(mine.topic_id), boss, "Me too"); assert.deepEqual(list()[0], ["Only me", 2]);
  F.createReply(row(F.createTopic(secret, boss, "Hidden trend", "Psst")), ann, "Yes");
  assert.ok(!list(7, "1 = 1").some(([t]) => t === "Hidden trend"));
});

test("Trending topics as a widget", async () => {
  clear(); await add("trending", { "s-forum": String(open) });
  assert.match(await side(guest), /Trending topics[\s\S]*Only me[\s\S]*2 people/);
  assert.doesNotMatch(await side(admin), /Hidden trend/);
});

test("New members are only shown once they are welcome", async () => {
  clear(); await add("newest"); await add("community");
  db.run("UPDATE users SET held = 1 WHERE id = ?", uid("Anna"));
  assert.doesNotMatch(await side(guest), /Anna/);
  db.run("UPDATE users SET held = 0 WHERE id = ?", uid("Anna"));
  assert.match(await side(guest), /Newest member:.*Anna/);
});

test("A widget can be for some groups only", async () => {
  clear();
  const id = await add("text", { "s-text": "Come in", group: "1" });
  assert.match(await side(guest), /Come in/); assert.equal(await side(anna), ""); assert.equal(await side(admin), "");
  await admin.post(`/admin/widgets/${id}`, { place: "side", page: "home", on: "on", "s-text": "Come in" });
  assert.match(await side(anna), /Come in/);
  await admin.post(`/admin/widgets/${id}/switch`, { on: "0" }); assert.equal(await side(anna), "");
  assert.match((await admin.get("/admin/widgets")).text, /class="tag">Off/);
  await admin.post(`/admin/widgets/${id}/switch`, { on: "1" }); assert.match(await side(anna), /Come in/);
});

test("Mistakes are named and nothing is saved", async () => {
  clear();
  const wrong = async (values: Record<string, string>, why: RegExp) => { const r = await admin.post("/admin/widgets/new", { page: "home", on: "on", ...values }); assert.equal(r.status, 422); assert.match(r.text, why); };
  await wrong({ type: "latest", "s-count": "99" }, /must be a number from 1 to 20/);
  await wrong({ type: "links", "s-lines": "Bad | javascript:alert(1)" }, /This line doesn(?:'|&#39;)t work: “Bad/);
  await wrong({ type: "text", page: "nowhere", "s-text": "Kept text" }, /Choose at least one page[\s\S]*Kept text/);
  assert.equal(W.all().length, 0);
});

test("The order counts for each place", async () => {
  clear();
  const [a, b, c, d] = [await add("text", { title: "A" }), await add("text", { title: "B" }), await add("text", { title: "C" }), await add("text", { title: "D", place: "below" })];
  const order = () => W.all().filter((w) => w.place === "side").map((w) => w.title).join("");
  await admin.post(`/admin/widgets/${c}/move`, { place: "0" }); assert.equal(order(), "CAB");
  await admin.post(`/admin/widgets/${a}/move`, { to: "up" }); assert.equal(order(), "ACB");
  await admin.post(`/admin/widgets/${a}/move`, { to: "up" }); assert.equal(order(), "ACB");
  await admin.post(`/admin/widgets/${b}/delete`); assert.equal(order(), "AC"); assert.equal(W.byId(d)!.title, "D");
});

test("Widgets are dropped at a place, also in the other one and as new ones", async () => {
  clear();
  const a = await add("text", { title: "A" }); await add("text", { title: "B" }); await add("text", { title: "C", place: "below" });
  const order = () => ["side", "below"].map((p) => W.all().filter((w) => w.place === p).map((w) => w.title || w.type).join("")).join("|");
  await admin.post(`/admin/widgets/${a}/move`, { zone: "below", place: "1" }); assert.equal(order(), "B|CA");
  await admin.post(`/admin/widgets/${a}/move`, { zone: "nowhere", place: "0" }); assert.equal(order(), "B|AC");
  const r = await admin.post("/admin/widgets/drop", { type: "newest", zone: "side", place: "0" });
  assert.equal(order(), "newestB|AC"); assert.equal(r.location.split("?")[0], `/admin/widgets/${W.all().find((w) => w.type === "newest")!.id}`);
  assert.equal((await admin.post("/admin/widgets/drop", { type: "nothing", zone: "side" })).status, 404);
  await anna.post("/admin/widgets/drop", { type: "text", zone: "side", place: "0" }); await anna.post(`/admin/widgets/${a}/move`, { zone: "side", place: "0" }); assert.equal(order(), "newestB|AC");
});

test("Widgets can stand on every side of the content", async () => {
  clear();
  for (const [title, place] of [["Up", "top"], ["West", "left"], ["East", "side"], ["Down", "below"]]) await add("text", { title, place, "s-text": "x", page: "topics" });
  const page = (await guest.get(url("topic", topic, "Shelf"))).text, order = (html: string) => [...html.matchAll(/<h2>(Up|West|East|Down)<\/h2>/g)].map((m) => m[1]).join(" ");
  // The content comes before both columns, for those who hear the page or read it on a phone
  assert.equal(order(page), "Up East West Down"); assert.match(page, /<aside class="widgets first"[\s\S]*<div class="split both"><div>[\s\S]*Oak or pine\?[\s\S]*<h2>East/);
  // An article has a column of its own, so what stands at the sides goes below
  const read = (await guest.get(url("topic", article, "An article"))).text; assert.doesNotMatch(read, /class="split/);
  assert.match(part(read, 'class="widgets first"'), /Up/); assert.equal(order(part(read, '<aside class="widgets" ')), "West East Down");
  W.remove(W.all().find((w) => w.title === "East")!.id); assert.match((await guest.get(url("topic", topic, "Shelf"))).text, /<div class="split start">/);
});

test("Each page is arranged by itself, and widgets of other pages keep their order", async () => {
  clear();
  const make = (title: string, ...pages: string[]) => W.save(W.widget({ type: "text", title, place: "side", pages, on: true })), order = () => W.all().map((w) => w.title || w.type).join("");
  const a = make("A", "home"), b = make("B", "topics"), c = make("C", "home", "topics"), d = make("D", "home");
  const list = (await admin.get("/admin/widgets?page=topics")).text; assert.match(list, />B<\/a>/); assert.match(list, />C<\/a>[\s\S]*?Also: Overview/); assert.doesNotMatch(list, />[AD]<\/a>/);
  const r = await admin.post(`/admin/widgets/${d}/move?page=home`, { zone: "side", place: "1" }); assert.equal(order(), "ABDC"); assert.equal(r.location, "/admin/widgets");
  assert.equal((await admin.post(`/admin/widgets/${c}/move?page=topics`, { to: "up" })).location, "/admin/widgets?page=topics"); assert.equal(order(), "ACBD");
  await admin.post(`/admin/widgets/${a}/move?page=home`, { zone: "side", place: "9" }); assert.equal(order(), "CBDA");
  await admin.post(`/admin/widgets/${b}/move?page=nowhere`, { zone: "left", place: "0" }); assert.equal(W.byId(b)!.place, "left");
  // New ones belong to the page that is being arranged, unless they only work on another one
  await admin.post("/admin/widgets/drop?page=forums", { type: "newest", zone: "top", place: "0" });
  const fresh = W.all().find((w) => w.type === "newest")!; assert.deepEqual([fresh.pages, fresh.place], [["forums"], "top"]);
  await admin.post("/admin/widgets/drop?page=forums", { type: "similar", zone: "below", place: "0" }); assert.deepEqual(W.all().find((w) => w.type === "similar")!.pages, ["topics"]);
  assert.doesNotMatch((await admin.get("/admin/widgets")).text, /data-kind="similar"/);
  // One that is on no page can still be found
  const lost = make("Lost"); assert.match((await admin.get("/admin/widgets")).text, new RegExp(`data-widget="${lost}"`));
});

test("Extensions bring kinds of their own, and one that fails does no harm", async () => {
  clear();
  assert.equal(await E.setEnabled("garden", true), "");
  assert.match((await admin.get("/admin/widgets")).text, /Plant of the day/);
  const id = await add("garden.plant", { "s-plant": "Ivy <i>", "s-size": "4" });
  await add("garden.broken"); await add("text", { "s-text": "Still here" });
  assert.match(await side(anna), /<h2>Plant of the day<\/h2><p id="plant">Ivy &lt;i&gt; 4 for Anna[\s\S]*Still here/); assert.doesNotMatch(await side(anna), /Broken one|Withered/);
  assert.equal(await E.setEnabled("garden", false), "");
  assert.doesNotMatch(await side(anna), /Plant/); assert.match(await side(anna), /Still here/);
  assert.match((await admin.get("/admin/widgets")).text, /Its extension is off/); assert.equal((await admin.get(`/admin/widgets/${id}`)).status, 200);
  assert.equal(await E.setEnabled("garden", true), ""); assert.match(await side(anna), /Ivy/);
});

test("Below a topic stand similar ones, only those this visitor may and wants to see", async () => {
  saveSettings({ widgets: "" }); // as in a forum where nobody has changed them
  const make = (forum: number, title: string, who = "Boss") => F.createTopic(forum, uid(who), title, "Text");
  const read = make(open, "Kettle leaks from the bottom"), solved = make(open, "Leaking kettle, what now?"), other = make(open, "From the attic"), gone = make(open, "Kettle, removed");
  make(secret, "Kettle for the team only"); make(open, "Kettle by Anna", "Anna");
  const reply = F.createReply(db.get("SELECT * FROM topics WHERE id = ?", solved)!, uid("Anna"), "New seal");
  db.run("UPDATE topics SET solution_id = ? WHERE id = ?", reply, solved);
  const at = url("topic", read, "Kettle leaks from the bottom"), page = await below(guest, at);
  assert.match(page, /<h2>Similar topics<\/h2>/); assert.match(page, /Leaking kettle[\s\S]*?Solved<\/span>[\s\S]*?1 reply/); assert.match(page, /Kettle by Anna/);
  assert.doesNotMatch(page, /Kettle leaks from|From the attic|team only/);
  assert.match(await below(admin, at), /team only/);
  // What changes afterwards counts at once, although the choice is kept for a while
  db.run("UPDATE topics SET deleted_at = 1 WHERE id = ?", gone);
  db.run("INSERT INTO watches (user_id, kind, ref, level) VALUES (?, 'member', ?, -1)", uid("Boss"), uid("Anna"));
  assert.match(page, /Kettle, removed/); assert.doesNotMatch(await below(guest, at), /Kettle, removed/);
  assert.doesNotMatch(await below(admin, at), /Kettle by Anna/); assert.match(await below(guest, at), /Kettle by Anna/);
  db.run("DELETE FROM watches");
  assert.equal(await below(guest, url("topic", other, "From the attic")), "");
  // Only topics can have it
  assert.doesNotMatch((await admin.get("/admin/widgets/new?type=similar")).text, /name="page" value="(home|forums)"/);
  assert.equal((await admin.post("/admin/widgets/new", { type: "similar", page: "home", on: "on" })).status, 422);
});
