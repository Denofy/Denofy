/** Articles, blogs, databases and own pages. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const A = await import("../src/areas.ts");
const { Access } = await import("../src/access.ts");
const { signups } = await import("../src/auth.ts");
const { saveSettings, settings } = await import("../src/settings.ts");
const { publish } = await import("../src/drafts.ts");
const { exportUser, deleteUser } = await import("../src/privacy.ts");
const { mayOpen } = await import("../src/files.ts");
const stats = await import("../src/stats.ts");

const PW = "a-long-test-password", names = ["Mod", "Anna", "Ben"] as const;
const guest = new Browser(), admin = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const access = (n?: string) => new Access(n ? db.get("SELECT * FROM users WHERE username = ?", n)! : null);
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!;
const newest = () => db.get("SELECT * FROM topics ORDER BY id DESC LIMIT 1")!;
const find = (q: string) => F.search(access(), { q }, 10, 0).hits.map((h) => h.title);
const rights = (o: string[]) => Object.fromEntries(o.map((r) => [`r-${r}`, "on"]));
const ALL = ["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"];
const area = async (kind: string, title: string, on = ALL, x = {}) => { const r = await admin.post("/admin/forums/new", { type: "forum", kind, title, ...rights(on), ...x }); assert.equal(r.status, 303, r.text); return db.value("SELECT MAX(id) FROM nodes") as number; };
const page = (x: Record<string, string>, id: number | "new" = "new") => admin.post(`/admin/pages/own/${id}`, x);
let open = 0, news = 0, blogs = 0, data = 0, price = 0, town = 0, isNew = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); signups.clear("127.0.0.1"); }
  db.run("UPDATE users SET email_verified_at = 1"); db.run("UPDATE users SET group_id = 3 WHERE username = 'Mod'");
  saveSettings({ holdLinks: "0" });
  open = await area("", "Open"); news = await area("articles", "Magazine", ALL.filter((r) => r !== "2-topic"), { menu: "on" }); blogs = await area("blogs", "Blogs"); data = await area("data", "Shops");
});
after(() => { server.close(); server.closeAllConnections(); });

test("Members can't write articles unless they may, and the form says so before", async () => {
  assert.match((await admin.get("/admin/forums/new?kind=articles")).text, /<option value="news" selected>/);
  assert.match((await admin.get("/admin/forums/new?kind=blogs")).text, /name="access"><option value="" selected>/);
  assert.equal((await b.Anna.post("/new-topic", { forum: String(news), title: "Not allowed", body: "Text" })).status, 403);
  assert.doesNotMatch((await b.Anna.get(`/forum/${news}`)).text, /New article/);
});

test("An article with summary, comments of its own count and no solution", async () => {
  assert.equal((await b.Mod.post("/new-topic", { forum: String(news), title: "Long summary", body: "Text", summary: "x".repeat(301) })).status, 422);
  const r = await b.Mod.post("/new-topic", { forum: String(news), title: "Better light", body: "First paragraph about lamps.", summary: "Everything about zirconium lamps" });
  assert.equal(r.status, 303);
  const t = newest();
  assert.equal(t.summary, "Everything about zirconium lamps");
  assert.deepEqual(find("zirconium"), ["Better light"], "the summary can be found");
  const c = F.createReply(t, uid("Anna"), "Nice read");
  const seen = await guest.get(`/topic/${t.id}`);
  assert.match(seen.text, /<p class="summary">Everything about zirconium lamps/); assert.match(seen.text, /"@type":"Article"/); assert.match(seen.text, /name="description" content="Everything about zirconium/);
  assert.match(seen.text, /<h2 id="comments">1 comment</); assert.match(seen.text, new RegExp(`href="/post/${c}" aria-label="Link to post 1"`));
  assert.match((await guest.get(`/forum/${news}`)).text, /<ul class="cards/);
  assert.match((await guest.get(`/forum/${news}/feed`)).text, /<summary>Everything about zirconium/);
  assert.equal((await b.Mod.post(`/post/${c}/solution`)).status, 403);
  // Editing keeps what isn't changed and the search follows
  await b.Mod.post(`/post/${t.first_post_id}/edit`, { title: t.title, body: "Now about candles.", summary: "All about beryllium" });
  assert.deepEqual([find("zirconium"), find("beryllium"), find("candles")], [[], ["Better light"], ["Better light"]]);
});

test("Articles don't wait for answers", async () => {
  const before = stats.read("30").asked;
  F.createTopic(news, uid("Mod"), "No comment yet", "Text"); const q = F.createTopic(open, uid("Anna"), "A real question", "Text");
  db.run("UPDATE topics SET created_at = created_at - 90000000 WHERE id >= ?", q - 1);
  const page = (await guest.get("/unanswered")).text;
  assert.match(page, /A real question/); assert.doesNotMatch(page, /No comment yet/);
  assert.equal(stats.read("30").asked, before + 1);
});

test("A blog belongs to its author, who decides about comments", async () => {
  await b.Anna.post("/new-topic", { forum: String(blogs), title: "Anna writes", body: "Text", summary: "" }); const t = newest();
  F.createTopic(blogs, uid("Ben"), "Ben writes", "Text");
  const all = (await guest.get(`/forum/${blogs}`)).text, hers = (await guest.get(`/forum/${blogs}?by=${uid("Anna")}`)).text;
  assert.match(all, /Anna writes/); assert.match(all, /Ben writes/); assert.match(hers, /Anna writes/); assert.doesNotMatch(hers, /Ben writes/);
  assert.match((await guest.get(`/member/${uid("Anna")}`)).text, new RegExp(`\\?by=${uid("Anna")}"`)); assert.equal((await guest.get(`/forum/${blogs}?by=999`)).status, 404);
  assert.equal((await b.Ben.post(`/topic/${t.id}/comments`, { on: "0" })).status, 403);
  assert.equal((await b.Anna.post(`/topic/${t.id}/comments`, { on: "0" })).status, 303);
  assert.equal((await b.Ben.post(`/topic/${t.id}/reply`, { body: "Hello" })).status, 403);
  assert.match((await b.Ben.get(`/topic/${t.id}`)).text, /Comments are closed/);
  await b.Anna.post(`/topic/${t.id}/comments`, { on: "1" });
  assert.equal((await b.Ben.post(`/topic/${t.id}/reply`, { body: "Hello" })).status, 303);
  // A lock by moderators is not for the author to lift, and in a normal forum there is no such button
  await b.Mod.post(`/topic/${t.id}/moderate`, { action: "lock" });
  assert.equal((await b.Anna.post(`/topic/${t.id}/comments`, { on: "1" })).status, 403);
  assert.equal((await b.Anna.post(`/topic/${F.createTopic(open, uid("Anna"), "Forum topic", "Text")}/comments`, { on: "0" })).status, 403);
});

test("Fields of a database are defined by administrators only", async () => {
  const add = (x: Record<string, string>, who = admin) => who.post(`/admin/forums/${data}/fields`, { listed: "on", ...x });
  assert.equal((await add({ title: "Price", type: "number" }, b.Mod)).status, 403);
  for (const x of [{ title: "", type: "text" }, { title: "X", type: "magic" }, { title: "X", type: "choice", options: " \n " }] as Record<string, string>[]) assert.equal((await add(x)).status, 422, JSON.stringify(x));
  for (const x of [{ title: "Price", type: "number", position: "1" }, { title: "Town", type: "choice", options: "Bonn\nKiel\nBonn", must: "on", position: "2" }, { title: "New", type: "check", position: "3" }, { title: "Site", type: "link", position: "4" }, { title: "Since", type: "date", position: "5" }] as Record<string, string>[]) assert.equal((await add(x)).status, 303);
  assert.equal((await add({ title: "Price", type: "text" })).status, 422);
  const f = A.fieldsOf(data); [price, town, isNew] = f.map((x) => x.id);
  assert.deepEqual(A.optionsOf(f[1]), ["Bonn", "Kiel"]);
  assert.equal((await admin.get(`/admin/forums/${open}/fields`)).status, 404);
});

test("Entries are checked, found, sorted and narrowed down", async () => {
  const write = (title: string, x: Record<string, string>) => b.Ben.post("/new-topic", { forum: String(data), title, body: "About it", extras: "1", ...x });
  assert.match((await b.Ben.post("/new-topic", { forum: String(data), title: "Without fields", body: "Text" })).text, /asks for a few more things/);
  const site = A.fieldsOf(data)[3].id, since = A.fieldsOf(data)[4].id;
  for (const x of [{}, { [`d${town}`]: "Rome" }, { [`d${town}`]: "Bonn", [`d${price}`]: "cheap" }, { [`d${town}`]: "Bonn", [`d${site}`]: "javascript:alert(1)" }, { [`d${town}`]: "Bonn", [`d${since}`]: "2026-02-30" }]) assert.equal((await write("Wrong entry", x)).status, 422, JSON.stringify(x));
  for (const [name, t, p] of [["Alpha", "Bonn", "9,5"], ["Beta", "Kiel", "100"], ["Gamma", "Bonn", ""]]) assert.equal((await write(name, { [`d${town}`]: t, [`d${price}`]: p, ...(name === "Beta" ? { [`d${isNew}`]: "1" } : {}) })).status, 303, name);
  db.run("DELETE FROM drafts");
  const names = async (q: string) => [...(await guest.get(`/forum/${data}?${q}`)).text.matchAll(/<b>(Alpha|Beta|Gamma)<\/b>/g)].map((m) => m[1]).join();
  assert.equal(await names("sort=title"), "Alpha,Beta,Gamma"); assert.equal(await names(`sort=${price}`), "Alpha,Beta,Gamma", "as a number, and without one last"); assert.equal(await names(`sort=-${price}`), "Beta,Alpha,Gamma");
  assert.equal(await names(`d${town}=Bonn&sort=title`), "Alpha,Gamma"); assert.equal(await names(`d${isNew}=1`), "Beta"); assert.equal(await names("f=kie"), "Beta"); assert.equal(await names("f=%25"), "");
  assert.equal((await guest.get(`/forum/${data}?d${town}=${encodeURIComponent("' OR 1=1 --")}&sort=${encodeURIComponent("1;DROP")}&f='`)).status, 200);
  assert.deepEqual(find("Kiel"), ["Beta"]);
  assert.match((await guest.get(`/topic/${db.value("SELECT id FROM topics WHERE title = 'Alpha'")}`)).text, /<dt>Price<\/dt><dd>9\.5<\/dd>/);
  // The kind of a field in use is fixed
  assert.equal((await admin.post(`/admin/forums/${data}/fields`, { id: String(price), title: "Price", type: "text" })).status, 422);
});

test("Entries change, move and wait for their time with their fields", async () => {
  const t = topic(db.value("SELECT id FROM topics WHERE title = 'Beta'"));
  const edit = (x: Record<string, string>) => b.Ben.post(`/post/${t.first_post_id}/edit`, { title: "Beta", body: "About it", extras: "1", ...x });
  assert.equal((await edit({})).status, 422, "town is required");
  await edit({ [`d${town}`]: "Bonn" });
  assert.deepEqual(A.valuesOf([t.id]).get(t.id), { [town]: "Bonn" }); assert.deepEqual(find("Kiel"), []);
  F.moveTopic(topic(t.id), open);
  assert.equal(A.valuesOf([t.id]).size, 0, "another place doesn't know these fields"); assert.ok(!find("Bonn").includes("Beta"));
  F.moveTopic(topic(t.id), data); assert.ok(find("Bonn").includes("Beta"), "they come back with it");
  const at = new Date(Date.now() + 86400_000).toISOString().slice(0, 16);
  assert.equal((await b.Mod.post("/new-topic", { forum: String(data), title: "Later", body: "Text", extras: "1", [`d${town}`]: "Kiel", at, tz: "0" })).location, "/drafts");
  const s = db.get("SELECT * FROM scheduled")!;
  assert.match((await b.Mod.get(`/scheduled/${s.id}`)).text, /<option selected>Kiel/);
  assert.equal(A.valuesOf([publish(s)]).size, 1);
});

test("The API knows summary and fields", async () => {
  const body = new URLSearchParams([["name", "Test"], ["days", "0"], ["current", PW], ["scope", "write"]]).toString();
  const key = /dnf_[\w-]+/.exec((await b.Anna.send("POST", "/account/keys", Buffer.from(body))).text)![0];
  const call = async (method: string, path: string, x?: unknown) => { const r = await new Browser().send(method, "/api/v1" + path, x === undefined ? undefined : Buffer.from(JSON.stringify(x)), { authorization: `Bearer ${key}` }); return { status: r.status, json: JSON.parse(r.text) }; };
  const forum = (await call("GET", `/forums/${data}`)).json;
  assert.equal(forum.kind, "data"); assert.deepEqual(forum.fields[1], { id: town, name: "Town", type: "choice", required: true, options: ["Bonn", "Kiel"] });
  assert.equal((await call("POST", "/topics", { forum: data, title: "From the API", text: "Text" })).status, 422);
  assert.equal((await call("POST", "/topics", { forum: data, title: "From the API", text: "Text", fields: { Town: "Bonn", Nothing: 1 } })).status, 422);
  const made = await call("POST", "/topics", { forum: data, title: "From the API", text: "Text", fields: { Town: "Bonn", [price]: 12 } });
  assert.equal(made.status, 201, JSON.stringify(made.json)); assert.deepEqual(made.json.fields.map((f: any) => f.value), ["12", "Bonn"]);
  const changed = await call("PATCH", `/topics/${made.json.id}`, { fields: { Town: "Kiel" } });
  assert.deepEqual(changed.json.fields.map((f: any) => f.value), ["12", "Kiel"], "what isn't sent stays");
});

test("Rules against spam read summaries and fields, too", async () => {
  await admin.post("/admin/rules", { kind: "word", pattern: "casinoword", action: "refuse" });
  assert.equal(db.value("SELECT COUNT(*) FROM rules"), 1);
  assert.equal((await b.Ben.post("/new-topic", { forum: String(blogs), title: "Harmless", body: "Text", summary: "Best casinoword" })).status, 422);
});

test("Own pages are put together without JavaScript", async () => {
  let r = await page({ title: "Start", slug: "", do: "add", add: "banner" });
  assert.equal(r.status, 200); assert.match(r.text, /name="b0-type" value="banner"/); assert.equal(db.value("SELECT COUNT(*) FROM own_pages"), 0, "nothing is saved yet");
  r = await page({ title: "Start", "b0-type": "banner", "b0-title": "Hello", "b1-type": "text", "b1-text": "Some **words**", do: "down-0" });
  assert.match(r.text, /name="b0-type" value="text"[\s\S]*name="b1-type" value="banner"[\s\S]*value="Hello"/);
  assert.doesNotMatch((await page({ title: "Start", "b0-type": "text", "b0-text": "Gone", do: "remove-0" })).text, /Gone/);
  assert.equal((await page({ title: "" })).status, 422);
  assert.equal((await page({ title: "Start", "b0-type": "banner", "b0-title": "x", "b0-button": "Go", "b0-href": "javascript:alert(1)" })).status, 422);
  assert.equal((await page({ title: "Start", "b0-type": "links", "b0-lines": "Bad | javascript:alert(1)" })).status, 422);
  r = await page({ title: "Start here", "b0-type": "text", "b0-text": "Some **words** <script>x</script>", "b1-type": "topics", "b1-forum": String(news), "b1-title": "Fresh articles", "b1-look": "cards", "b2-type": "links", "b2-lines": "Rules | /rules | scroll", "b3-type": "numbers", "b4-type": "forums", "b5-type": "online", "b6-type": "topics", "b6-look": "list", "b6-title": "All" });
  assert.equal(r.status, 303, r.text);
  assert.equal((await b.Mod.post("/admin/pages/own/1", { title: "Mine" })).status, 403);
  assert.equal((await guest.get("/page/start-here")).status, 404, "not published"); assert.match((await admin.get("/page/start-here")).text, /isn't published yet/);
  assert.equal((await page({ title: "Start here" })).status, 422, "the address is taken");
});

test("A page shows everyone only what they may see", async () => {
  const id = db.value("SELECT id FROM own_pages") as number, secret = await area("", "Board room", ["3-view", "3-topic"]);
  F.createTopic(secret, uid("Mod"), "Secret plans", "Text");
  const x = { title: "Start here", live: "on", menu: "on", "b0-type": "text", "b0-text": "Some **words** <script>x</script>", "b1-type": "topics", "b1-forum": String(secret), "b1-title": "From the board room", "b2-type": "topics", "b2-forum": "0", "b2-look": "list", "b2-count": "20", "b2-title": "Everything" };
  await page(x, id);
  const g = (await guest.get("/page/start-here")).text, m = (await b.Mod.get("/page/start-here")).text;
  assert.match(g, /<strong>words<\/strong>/); assert.doesNotMatch(g, /<script>x/); assert.match(g, /Everything/);
  assert.doesNotMatch(g, /Secret plans|board room/i); assert.match(m, /Secret plans/); assert.match(m, /From the board room/);
  assert.match((await guest.get("/members")).text, /href="\/page\/start-here"/); assert.match((await guest.get("/sitemap/0")).text, /\/page\/start-here/);
  await page({ ...x, group: "3" }, id);
  assert.equal((await guest.get("/page/start-here")).status, 404); assert.equal((await b.Anna.get("/page/start-here")).status, 404); assert.equal((await b.Mod.get("/page/start-here")).status, 200);
  assert.doesNotMatch((await b.Anna.get("/members")).text + (await guest.get("/sitemap/0")).text, /start-here/);
  // Pictures follow the page they are on
  const key = "A".repeat(22), file = db.run("INSERT INTO files (key, ext, user_id, name, mime, size, created_at, used_at) VALUES (?, 'png', ?, 'a.png', 'image/png', 1, 1, 1)", key, uid("Boss")).id, f = () => db.get("SELECT * FROM files WHERE id = ?", file)!;
  await page({ title: "Start here", live: "on", group: "3", "b0-type": "banner", "b0-title": "Hi", "b0-image": `/file/${key}.png` }, id);
  assert.deepEqual([mayOpen(access(), f()), mayOpen(access("Anna"), f()), mayOpen(access("Mod"), f())], [false, false, true]);
  await page({ title: "Start here", live: "on", "b0-type": "banner", "b0-title": "Hi", "b0-image": `/file/${key}.png` }, id);
  assert.equal(mayOpen(access(), f()), true);
});

test("An own page can be the first page, and the forums stay in reach", async () => {
  const id = db.value("SELECT id FROM own_pages") as number;
  assert.equal((await guest.get("/forums")).location, "/");
  await page({ title: "Start here", first: "on", "b0-type": "text", "b0-text": "Front words" }, id);
  assert.equal(settings().frontPage, String(id));
  const first = (await guest.get("/")).text;
  assert.match(first, /Front words/); assert.match(first, /<link rel="canonical" href="[^"]*\/">/); assert.match(first, /href="\/forums"/); assert.match((await guest.get("/forums")).text, /Board|Open/);
  assert.match((await guest.get(`/forum/${open}`)).text, /aria-label="Breadcrumb"><a href="\/forums">/);
  // Those who can't see it get the forums as always
  await page({ title: "Start here", first: "on", group: "3", "b0-type": "text", "b0-text": "Front words" }, id);
  assert.doesNotMatch((await guest.get("/")).text, /Front words|href="\/forums"/);
  await admin.post(`/admin/pages/own/${id}/delete`);
  assert.equal(settings().frontPage, "0"); assert.equal((await guest.get("/")).status, 200);
});

test("Export and deletion include entries, summaries and their fields", async () => {
  F.createTopic(blogs, uid("Ben"), "With a summary", "Text", { summary: "Short and good" });
  const out = JSON.stringify(exportUser(db.get("SELECT * FROM users WHERE username = 'Ben'")!));
  assert.match(out, /Short and good/); assert.match(out, /"name":"Town","value":"Bonn"/);
  const id = uid("Ben");
  await deleteUser(db.get("SELECT * FROM users WHERE id = ?", id)!, true);
  assert.equal(db.value("SELECT COUNT(*) FROM topics WHERE user_id = ? AND summary <> ''", id), 0);
  assert.equal(db.value("SELECT COUNT(*) FROM data_values WHERE topic_id IN (SELECT id FROM topics WHERE user_id = ?)", id), 0);
});

test("Numbers of a database are shown as they were entered", async () => {
  const { showValue } = await import("../src/routes/areas.ts"), { inLanguage } = await import("../src/i18n.ts"), field = { type: "number" } as any;
  for (const [entered, shown] of [["0.0004", "0.0004"], ["1.23456", "1.23456"], ["1998", "1998"], ["0.1", "0.1"], ["-1234567.25", "-1234567.25"], ["1e-7", "0.0000001"], ["0", "0"]]) assert.equal(showValue(field, entered), shown);
  inLanguage("de", () => assert.equal(showValue(field, "1234.5"), "1234,5"));
});

test("Numbers in addresses that no topic can have find nothing, and don't fail", async () => {
  const t = F.createTopic(open, uid("Anna"), "Numbers", "Hello numbers"), entry = F.createTopic(blogs, uid("Anna"), "Numbered entry", "Text");
  for (const n of ["1.5", "1e30", "Infinity", "-1", "99999999999999999999"]) for (const [who, path] of [
    [guest, `/topic/${t}?by=${n}`], [guest, `/forum/${blogs}?by=${n}`], [guest, `/search?q=hello&label=${n}&forum=${n}`], [guest, `/new?page=${n}`], [admin, `/topic/${t}/stops?member=${n}`], [admin, `/member/${uid("Ben")}/warn?post=${n}`], [admin, `/admin/members?group=${n}`], [admin, `/admin/forums/new?parent=${n}`],
    [b.Anna, `/new-topic?forum=${n}`], [b.Anna, `/topic/${t}?quote=${n}`], [b.Anna, `/api/status?topic=${n}`], [b.Anna, `/api/posts/${t}?after=${n}`], [guest, `/api/v1/topics?forum=${n}`], [guest, `/api/v1/topics?author=${n}&label=${n}`], [guest, `/api/v1/topics/${t}/posts?after=${n}`], [guest, `/api/v1/search?q=hello&label=${n}`], [guest, `/report?post=${n}`]] as const)
    assert.ok((await who.get(path)).status < 500, path);
  const far = "99999999999999999999";
  assert.equal((await b.Anna.post("/watch", { kind: "forum", ref: far, level: "1" })).status, 404); assert.equal((await b.Anna.post("/api/position", { post: far })).status, 200);
  for (const path of ["/sitemap/2", "/sitemap/999999999999999"]) assert.equal((await guest.get(path)).status, 404, path);
  assert.equal(topic(entry).id, entry);
});

test("The API sends programs on to a merged topic with everything they asked for", async () => {
  const from = F.createTopic(open, uid("Anna"), "Merged away", "Text"), to = F.createTopic(open, uid("Anna"), "Still here", "Text"); F.mergeTopics(topic(from), topic(to));
  const r = await guest.get(`/api/v1/topics/${from}/posts?after=5&per_page=2`); assert.equal(r.status, 308); assert.equal(r.location, `/api/v1/topics/${to}/posts?after=5&per_page=2`);
});

test("Texts that are too long for a page are refused, not cut", async () => {
  const count = () => db.value("SELECT COUNT(*) FROM own_pages"), before = count(), long = `${"word ".repeat(5000)}THE END`;
  for (const x of [{ "b0-type": "text", "b0-text": long }, { "b0-type": "links", "b0-lines": `${"Rules | /rules | scroll\n".repeat(130)}THE END | /rules` }] as Record<string, string>[]) { const r = await page({ title: "Long page", ...x }); assert.equal(r.status, 422); assert.match(r.text, /too long/); assert.match(r.text, /THE END/); }
  assert.match((await page({ title: "Long page", "b0-type": "text", "b0-text": long, do: "add", add: "text" })).text, /THE END/); assert.equal(count(), before);
  assert.equal((await page({ title: "Long page", "b0-type": "text", "b0-text": "x".repeat(20_000) })).status, 303);
});
