import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateRawSync } from "node:zlib";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const E = await import("../src/extension.ts");
const { signups } = await import("../src/auth.ts");
const { readPackage } = await import("../extensions/plugin-page/package.ts");
const { split, join: put, TABLES } = await import("../extensions/plugin-page/store.ts");
const { HttpError } = E;
const { theme } = await import("../src/themes.ts");
const { missingIn } = await import("../src/texts.ts");

/** A ZIP file with these contents. `edit` can change the entry in the table of contents. */
function zip(files: Record<string, string>, edit: (central: Buffer) => void = () => {}): Buffer {
  const parts: Buffer[] = [], table: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = deflateRawSync(raw), local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc32(raw), 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(at, 42);
    edit(central);
    parts.push(local, n, data); table.push(central, n); at += 30 + n.length + data.length;
  }
  const t = Buffer.concat(table), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(t.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, t, end]);
}
const manifest = (more: object = {}) => JSON.stringify({ denofy: 1, name: "Hello bar", description: "Greets everyone", version: "1.0", homepage: "https://plugin.example/a", ...more });
const plugin = (more: object = {}, files: Record<string, string> = {}) => zip({ "hello-bar/extension.json": manifest(more), "hello-bar/index.ts": 'export default { setup(api) { api.get("/hi", () => fetch("https://x.example")); } };', ...files });
const look = (more: object = {}) => Buffer.from(JSON.stringify({ denofy: 1, name: "Deep sea", description: "Blue all over", version: "2.0", light: { accent: "#0b5fa5" }, ...more }));

const PW = "a-long-test-password";
const admin = new Browser(), anna = new Browser(), ben = new Browser(), guest = new Browser();
const count = (sql: string, ...x: any[]) => Number(db.value(sql, ...x));
const json = { accept: "application/json", "content-type": "application/octet-stream" };
const send = async (b: Browser, name: string, data: Buffer, more = "") => { const r = await b.send("POST", `/plugins/new?name=${encodeURIComponent(name)}${more}`, data, json); return { status: r.status, ...JSON.parse(r.text) as { to?: string; error?: string } }; };
const publish = async (b: Browser, name: string, data: Buffer, form: Record<string, string> = {}) => { const { to, error } = await send(b, name, data); assert.ok(to, error); return b.post(to!, { title: "Hello bar", summary: "Greets everyone", version: "1.0", body: "It shows a bar above the forums.", ...form }); };

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const [n, b] of [["Anna", anna], ["Ben", ben]] as const) { await b.post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  db.run("UPDATE users SET email_verified_at = 1");
});
after(() => { server.close(); server.closeAllConnections(); });

test("Packages are recognised, and it shows what the code does", () => {
  const read = (name: string, data: Buffer) => readPackage({ name, data }), p = read("x.zip", plugin());
  assert.deepEqual([p.kind, p.slug, p.name, p.version, p.homepage, p.facts.files], ["plugin", "hello-bar", "Hello bar", "1.0", "https://plugin.example/a", 2]);
  assert.deepEqual([p.facts.signs, p.warnings], [["network", "pages"], []]);
  assert.match(read("x.zip", plugin({}, { "hello-bar/node_modules/x/index.js": "eval('1')" })).warnings.join(), /node_modules/);
  const packed = read("x.zip", zip({ "sea/theme.json": look().toString(), "sea/theme.css": ".panel { border-width: 2px }", "__MACOSX/sea/._x": "" }));
  assert.equal(packed.kind, "theme"); assert.match(packed.file.data.toString(), /border-width: 2px/); assert.equal(packed.facts.look!.css, ""); assert.equal(packed.facts.files, 2);
  for (const bad of ["hello-bar/.env", "hello-bar/.git/config", "hello-bar/server.key", "hello-bar/data/forum.db"]) assert.throws(() => read("a.zip", plugin({}, { [bad]: "x" })), (e) => e instanceof HttpError && /passwords or private data/.test(e.message));
});

test("Pictures at the end of a text are found again", () => {
  const list = [{ key: "a".repeat(22), ext: "png", note: "One" }, { key: "b".repeat(22), ext: "jpg", note: "" }], inside = `Look:\n\n![x](/file/${"c".repeat(22)}.png)\n\nNice`;
  assert.deepEqual(split(put(inside, list)), { text: inside, pictures: list });
  assert.deepEqual(split("Nothing"), { text: "Nothing", pictures: [] });
});

test("It is official, off at first, and creates its forums", async () => {
  assert.equal((await admin.get("/plugins")).status, 404); assert.equal(E.listExtensions().filter((x) => x.name === "Plugins and themes").length, 1);
  assert.match((await admin.get("/admin/extensions")).text, /Plugins and themes[^]*?Official/);
  assert.ok(E.listExtensions().filter((x) => x.official).length >= 4);
  // As a forum has it that ran the first version of this page
  for (const step of TABLES.slice(0, 2)) { db.exec(step); db.run("INSERT INTO extension_steps (extension, code) VALUES (?, ?)", "plugin-page", step); }
  db.run("INSERT INTO settings (key, value) VALUES ('ext.plugin-page.tables', '2')");
  assert.equal(await E.setEnabled("plugin-page", true), "");
  assert.equal(count("SELECT COUNT(*) FROM extension_steps WHERE extension = 'plugin-page'"), TABLES.length);
  assert.match((await guest.get("/")).text, /href="\/plugins"/);
  assert.match((await anna.get("/plugins/new")).text, /You can&#39;t upload|You can't upload/);
  assert.match((await admin.get("/admin/plugins")).text, /Create the forums/);
  assert.equal((await anna.post("/admin/plugins/forums")).status >= 400, true);
  await admin.post("/admin/plugins/forums"); await admin.post("/admin/plugins/forums");
  assert.deepEqual(db.all("SELECT title, icon FROM nodes ORDER BY id").map((n) => [n.title, n.icon]), [["Plugins", "plug"], ["Themes", "palette"]]);
  assert.match((await anna.get("/plugins/new")).text, /data-ad-drop/);
  assert.equal((await guest.get("/plugins/new")).status, 303);
});

let bar = 0, topic = 0;
test("An upload opens a topic in the forum that fits", async () => {
  const { to } = await send(anna, "hello.zip", plugin()), page = (await anna.get(to!)).text;
  assert.match(page, /This is a plugin/); assert.match(page, /Connects to other servers/); assert.match(page, /value="Hello bar"/); assert.match(page, /value="1\.0"/);
  assert.equal((await ben.get(to!)).status, 404); // somebody else's
  assert.match((await anna.post(to!, { title: "Hello bar", summary: "", version: "1.0", body: "Text" })).text, /one sentence/);
  assert.equal(count("SELECT COUNT(*) FROM topics"), 0);
  const r = await anna.post(to!, { title: "Hello bar", summary: "Greets everyone", version: "1.0", body: "It shows a **bar**." });
  assert.equal(r.status, 303); bar = Number(/\/plugins\/(\d+)/.exec(r.location)![1]);
  const t = db.get("SELECT * FROM topics")!; topic = t.id;
  assert.equal(t.title, "Hello bar"); assert.equal(count("SELECT COUNT(*) FROM nodes WHERE id = ? AND title = 'Plugins'", t.forum_id), 1);
  assert.equal((await anna.get(to!)).status, 404); // published already
  const seen = (await guest.get(`/plugins/${bar}`)).text;
  assert.match(seen, /<strong>bar<\/strong>/); assert.match(seen, /Greets everyone/); assert.match(seen, /own\/extensions\/hello-bar/); assert.match(seen, new RegExp(`/topic/${topic}`));
  assert.match((await guest.get(`/topic/${topic}`)).text, /ad-banner/);
  assert.match((await guest.get(`/forum/${t.forum_id}`)).text, /All plugins at a glance/);
  const shared = JSON.parse((await guest.get("/plugins/list.json")).text); assert.equal(shared.denofy, 1); assert.deepEqual(shared.items.filter((x: any) => x.id === "hello-bar").map((x: any) => [x.kind, x.version, x.file]), [["plugin", "1.0", undefined]]);
  assert.match((await guest.get("/plugins?q=greet")).text, /Hello bar/); assert.doesNotMatch((await guest.get("/plugins?kind=theme")).text, /Hello bar/);
  assert.match((await guest.get(`/member/${t.user_id}`)).text, /ad-card/);
});

test("Themes go to their own forum, also without a script, and administrators add them with a click", async () => {
  const body = Buffer.concat([Buffer.from('--XX\r\nContent-Disposition: form-data; name="file"; filename="sea.json"\r\nContent-Type: application/json\r\n\r\n'), look(), Buffer.from("\r\n--XX--\r\n")]);
  const r = await anna.send("POST", "/plugins/new", body, { "content-type": "multipart/form-data; boundary=XX" });
  assert.equal(r.status, 303);
  const done = await anna.post(r.location, { title: "Deep sea", summary: "Blue all over", version: "2.0", body: "A theme." }), id = /\/plugins\/(\d+)/.exec(done.location)![1];
  assert.equal(count("SELECT COUNT(*) FROM topics t JOIN nodes n ON n.id = t.forum_id WHERE n.title = 'Themes'"), 1);
  assert.equal((await anna.post(`/plugins/${id}/install`)).status >= 400, true);
  assert.equal((await admin.post(`/plugins/${id}/install`)).location, "/admin/themes");
  assert.equal(theme("own-deep-sea")?.name ?? db.value("SELECT COUNT(*) FROM themes"), theme("own-deep-sea") ? "Deep sea" : 1);
  assert.equal((await admin.post(`/plugins/${bar}/install`)).status, 404); // plugins contain programs
});

test("The same folder becomes a new version, and followers of the topic hear of it", async () => {
  await ben.post(`/topic/${topic}/follow`, { on: "1" });
  const { to } = await send(anna, "hello.zip", plugin({ version: "1.1" })), page = (await anna.get(to!)).text;
  assert.match(page, /New version of Hello bar/);
  assert.match((await anna.post(to!, { version: "1.0", body: "Same name" })).text, /note bad|role="alert"/);
  assert.equal((await anna.post(to!, { version: "1.1", body: "Faster now." })).status, 303);
  assert.equal(count("SELECT COUNT(*) FROM notifications WHERE user_id = (SELECT id FROM users WHERE username = 'Ben') AND post_id = (SELECT MAX(post_id) FROM shared_versions)"), 1);
  assert.equal(count("SELECT COUNT(*) FROM topics WHERE title = 'Hello bar'"), 1); assert.equal(count("SELECT COUNT(*) FROM shared_versions WHERE topic_id = ?", bar), 2);
  assert.match((await guest.get(`/plugins/${bar}`)).text, /Version 1\.1[^]*Faster now/);
  assert.match((await send(ben, "hello.zip", plugin())).error!, /Somebody else already shares/);
  assert.match((await send(ben, "hello.zip", plugin(), `&for=${bar}`)).error!, /Somebody else already shares/); // not Ben's entry
  assert.match((await send(admin, "hello.zip", plugin())).error!, /Somebody else already shares/); // moderators have to say which entry they mean
  assert.ok((await send(admin, "hello.zip", plugin(), `&for=${bar}`)).to);
  assert.match((await send(anna, "sea.json", look(), `&for=${bar}`)).error!, /contains “deep-sea”, but this entry is about “hello-bar”/);
});

test("Visits and downloads count once a day, without the author and programs", async () => {
  const file = db.get("SELECT f.* FROM files f JOIN file_uses u ON u.file_id = f.id JOIN shared_versions v ON v.post_id = u.post_id WHERE v.topic_id = ? ORDER BY v.post_id DESC", bar)!, href = `/file/${file.key}.${file.ext}`;
  db.run("DELETE FROM shared_days");
  assert.match((await anna.get(`/plugins/${bar}/stats`)).text, /Highest: 0</);
  for (const b of [anna, ben, ben]) { await b.get(`/plugins/${bar}`); await b.get(href); }
  for (const path of [`/plugins/${bar}`, href]) await guest.send("GET", path, undefined, { "user-agent": "Googlebot/2.1" });
  assert.deepEqual([count("SELECT SUM(views) FROM shared_days WHERE topic_id = ?", bar), count("SELECT SUM(downloads) FROM shared_days WHERE topic_id = ?", bar)], [1, 1]);
  const stats = await anna.get(`/plugins/${bar}/stats`); assert.equal(stats.status, 200); assert.match(stats.text, /data-chart/);
  assert.match((await anna.get(`/plugins/${bar}/stats.csv`)).text, /^day,visits,downloads\r\n\d{4}-\d\d-\d\d,1,1\r\n$/);
  for (const more of ["stats", "stats.csv", "edit"]) { assert.equal((await ben.get(`/plugins/${bar}/${more}`)).status, 403); assert.equal((await guest.get(`/plugins/${bar}/${more}`)).status >= 300, true); }
  assert.match((await anna.get("/plugins/mine?range=90")).text, /Hello bar/);
  assert.match((await admin.get("/admin/plugins")).text, /Most downloaded/);
});

test("Ratings are replies with stars", async () => {
  assert.equal((await anna.post(`/plugins/${bar}/rate`, { stars: "5", body: "Mine!" })).status, 403);
  assert.equal((await ben.post(`/plugins/${bar}/rate`, { body: "No stars" })).status, 422);
  assert.equal((await ben.post(`/plugins/${bar}/rate`, { stars: "4", body: "Useful." })).status, 303);
  assert.equal((await ben.post(`/plugins/${bar}/rate`, { stars: "1", body: "Again" })).status, 403);
  assert.match((await guest.get(`/plugins/${bar}`)).text, /Useful\./); assert.match((await guest.get(`/topic/${topic}`)).text, /Useful\./);
});

test("Authors change, hide and withdraw what is theirs, and nobody else does", async () => {
  for (const [path, body] of [["edit", { title: "Mine now", summary: "x", body: "y" }], ["state", { hidden: "1" }], ["withdraw", { version: "1" }]] as const) assert.equal((await ben.post(`/plugins/${bar}/${path}`, body as any)).status, 403);
  assert.equal((await anna.post(`/plugins/${bar}/edit`, { title: "Hello bar 2", summary: "Greets nearly everyone", body: "New text" })).status, 303);
  assert.equal(db.value("SELECT title FROM topics WHERE id = ?", topic), "Hello bar 2");
  assert.match((await anna.post(`/plugins/${bar}/state`, { hidden: "1", back: "https://evil.example/" })).location, /^\/(?!\/)/);
  assert.equal((await guest.get(`/plugins/${bar}`)).status, 404); assert.doesNotMatch((await guest.get("/plugins")).text, /Hello bar/); assert.equal((await anna.get(`/plugins/${bar}`)).status, 200);
  await anna.post(`/plugins/${bar}/state`, { hidden: "0" });
  await admin.post(`/plugins/${bar}/state`, { hidden: "1" });
  assert.equal((await anna.post(`/plugins/${bar}/state`, { hidden: "0" })).status, 403);
  await admin.post(`/plugins/${bar}/state`, { hidden: "0" });
  const newest = count("SELECT MAX(post_id) FROM shared_versions WHERE topic_id = ?", bar);
  assert.equal((await anna.post(`/plugins/${bar}/withdraw`, { version: String(newest) })).status, 303);
  const page = (await guest.get(`/plugins/${bar}`)).text; assert.match(page, /Withdrawn/); assert.match(page, /Version 1\.0/);
  await admin.post(`/admin/plugins/${bar}/feature`, { on: "1" }); assert.match((await guest.get("/plugins")).text, /<h2>Recommended/);
  assert.equal((await ben.post(`/admin/plugins/${bar}/feature`, { on: "0" })).status >= 400, true);
});

test("Plugins can wait for approval, and leave the catalogue with their topic", async () => {
  const node = (t: string) => String(count("SELECT id FROM nodes WHERE title = ?", t));
  await admin.post("/admin/extensions/plugin-page/settings", { "s-plugins": node("Plugins"), "s-themes": node("Themes"), "s-review": "1" });
  assert.equal(db.value("SELECT value FROM settings WHERE key = 'ext.plugin-page.review'"), "1");
  const r = await publish(ben, "wait.zip", zip({ "wait/extension.json": manifest({ name: "Wait" }), "wait/index.ts": "" }), { title: "Waiting one" }), at = r.location.split("?")[0];
  assert.equal((await guest.get(at)).status, 404); assert.equal((await anna.get(at)).status, 404); assert.match((await ben.get(at)).text, /Awaiting approval/);
  assert.doesNotMatch((await anna.get("/plugins")).text, /Waiting one/);
  const t = db.get("SELECT * FROM topics WHERE title = 'Waiting one'")!; assert.ok(t.pending > 0);
  // A new version waits as well, and until then nobody can load it
  const { to } = await send(anna, "hello.zip", plugin({ version: "9.9" }));
  await anna.post(to!, { version: "9.9", body: "Not looked at yet." });
  assert.equal(count("SELECT pending > 0 FROM posts ORDER BY id DESC LIMIT 1"), 1);
  assert.doesNotMatch((await ben.get(`/plugins/${bar}`)).text, /\b9\.9\b/); // not a time such as 13:00:39.941
  assert.equal((await ben.get(`/file/${/check\/([\w-]+)/.exec(to!)![1]}.zip`)).status, 404);
  db.run("UPDATE topics SET deleted_at = 1 WHERE id = ?", topic);
  assert.equal((await guest.get(`/plugins/${bar}`)).status, 404);
  db.run("UPDATE topics SET deleted_at = NULL WHERE id = ?", topic);
});

test("Private forums stay private in the catalogue", async () => {
  const forum = count("SELECT forum_id FROM topics WHERE id = ?", topic);
  for (const g of db.all("SELECT id FROM groups WHERE is_admin = 0")) db.put("permissions", ["node_id", "group_id"], { node_id: forum, group_id: g.id, view: 0, topic: 0, reply: 0, moderate: 0 });
  assert.equal((await guest.get(`/plugins/${bar}`)).status, 404); assert.doesNotMatch((await guest.get("/plugins")).text, /Hello bar/);
  db.run("DELETE FROM permissions WHERE node_id = ?", forum);
});

test("Entries of the first version get what they are missing", async () => {
  assert.equal(await E.setEnabled("plugin-page", false), "");
  const before = count("SELECT COUNT(*) FROM shared_versions WHERE topic_id = ?", bar); assert.ok(before > 1);
  db.run("UPDATE shared_packages SET summary = '' WHERE topic_id = ?", bar); db.run("DELETE FROM shared_versions WHERE topic_id = ?", bar);
  assert.equal(await E.setEnabled("plugin-page", true), "");
  // The newest comes first and still waits for approval, so one alone isn't enough for the page
  for (let i = 0; i < 250 && count("SELECT COUNT(*) FROM shared_versions WHERE topic_id = ?", bar) < before; i++) await new Promise((ok) => setTimeout(ok, 20));
  const page = (await guest.get(`/plugins/${bar}`)).text;
  assert.match(page, /Connects to other servers/); assert.match(page, /<p class="ad-lead">New text/);
  assert.equal((await anna.get(`/plugins/${bar}/version`)).location, `/plugins/new?for=${bar}`);
});

test("Everything is translated into German", () => {
  for (const code of ["de", "fr", "es"]) assert.deepEqual(missingIn("plugin-page", code), { missing: [], unused: [], broken: [] }, code);
});
