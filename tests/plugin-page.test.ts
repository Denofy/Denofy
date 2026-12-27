import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { Browser, listen, type Answer } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const T = await import("../src/themes.ts");
const { saveSettings } = await import("../src/settings.ts");
const { removeTopic } = await import("../src/moderation.ts");
const { signups } = await import("../src/auth.ts");
const { entries } = await import("../extensions/plugin-page/zip.ts");

const PW = "a-long-test-password", guest = new Browser(), admin = new Browser(), anna = new Browser(), ben = new Browser();
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const files = () => Number(db.value("SELECT COUNT(*) FROM files")), topics = () => Number(db.value("SELECT COUNT(*) FROM topics"));

interface Extra { link?: boolean; locked?: boolean; stored?: boolean }
/** A ZIP file like the ones other programs make. */
function zip(all: [name: string, text: string, x?: Extra][]): Buffer {
  const parts: Buffer[] = [], table: Buffer[] = [];
  let at = 0;
  for (const [name, text, x = {}] of all) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = x.stored ? raw : deflateRawSync(raw), local = Buffer.alloc(30), c = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(x.stored ? 0 : 8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(x.locked ? 1 : 0, 8); c.writeUInt16LE(x.stored ? 0 : 8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE((x.link ? 0o120777 : 0o100644) * 65536, 38); c.writeUInt32LE(at, 42);
    parts.push(local, n, data); table.push(c, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(table), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(all.length, 8); end.writeUInt16LE(all.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
const about = (more: object = {}) => JSON.stringify({ denofy: 1, name: "Dice", description: "Throws dice in posts.", version: "1.0.0", author: "Anna", ...more });
const dice = (more: object = {}, folder = "dice/") => zip([[`${folder}extension.json`, about(more)], [`${folder}index.ts`, "globalThis.wasRun = true; export default { setup() {} };"]]);
const THEME = { denofy: 1, name: "Deep sea", description: "Dark blue.", version: "2.0", light: { accent: "#114488" } };

/** Sends a form with a file, as browsers do. */
function send(b: Browser, path: string, name: string, data: Buffer, body = ""): Promise<Answer> {
  const mark = "----form1234", text = `--${mark}\r\nContent-Disposition: form-data; name="body"\r\n\r\n${body}\r\n`;
  const file = name ? [Buffer.from(`--${mark}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/zip\r\n\r\n`), data, Buffer.from("\r\n")] : [];
  return b.send("POST", path, Buffer.concat([Buffer.from(text), ...file, Buffer.from(`--${mark}--\r\n`)]), { "content-type": `multipart/form-data; boundary=${mark}` });
}
/** The second step: what the forum read from the file, sent as it is. */
async function confirm(b: Browser, r: Answer, body: string): Promise<Answer> {
  if (!r.location?.startsWith("/plugins/check/")) return r;
  const page = (await b.get(r.location)).text, value = (name: string) => /value="([^"]*)"/.exec(new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(page)?.[0] ?? "")?.[1] ?? "";
  return b.post(r.location, { title: value("title"), summary: value("summary"), version: value("version"), body });
}
const upload = async (b: Browser, name: string, data: Buffer, body = "Have fun with it") => confirm(b, await send(b, "/plugins/new", name, data), body);
const update = async (b: Browser, id: number, name: string, data: Buffer, body = "") => confirm(b, await send(b, `/plugins/new?for=${id}`, name, data), body);
const idOf = (r: Answer) => Number(/^\/plugins\/(\d+)/.exec(r.location)?.[1]);

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const [n, b] of [["Anna", anna], ["Ben", ben]] as const) { await b.post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  const all = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply"].map((r) => [`r-${r}`, "on"]));
  for (const title of ["Plugins forum", "Themes forum"]) await admin.post("/admin/forums/new", { type: "forum", title, ...all });
  db.run("UPDATE groups SET file_mb = 1 WHERE id = 2");
  saveSettings({ approval: "0", holdLinks: "0" });
});
after(() => { server.close(); server.closeAllConnections(); });
const forum = (title: string) => db.value("SELECT id FROM nodes WHERE title = ?", title) as number;
/** Members can write six posts a minute, tests need more. */
const patient = async <R>(fn: () => Promise<R>): Promise<R> => { const now = Date.now; const later = now() + (patience += 61_000); Date.now = () => later + 1; try { return await fn(); } finally { Date.now = now; } };
let patience = 0;

test("Without a forum nothing can be uploaded, and administrators read why", async () => {
  assert.equal((await admin.post("/admin/extensions/plugin-page", { on: "1" })).location, "/admin/extensions/plugin-page");
  assert.match((await guest.get("/")).text, /href="\/plugins"/);
  assert.match((await admin.get("/plugins")).text, /Choose the forums where topics open first/);
  const page = (await anna.get("/plugins")).text;
  assert.doesNotMatch(page, /Choose the forums/); assert.match(page, /Nothing here yet\./);
  assert.match((await anna.get("/plugins/new")).text, /can(&#39;|')t upload plugins or themes at the moment/);
  assert.equal((await upload(anna, "dice.zip", dice())).status, 403);
  assert.equal((await admin.post("/admin/extensions/plugin-page/settings", { "s-plugins": String(forum("Plugins forum")), "s-themes": String(forum("Themes forum")) })).status, 303);
});

test("A plugin gets a topic in its forum, with the file as a version", async () => {
  assert.match((await guest.get("/plugins/new")).location, /^\/login/);
  assert.match((await upload(guest, "dice.zip", dice())).location, /^\/login/);
  const form = (await anna.get("/plugins/new")).text;
  assert.match(form, /enctype="multipart\/form-data"/); assert.match(form, /“Plugins forum”[\s\S]*“Themes forum”/);

  const data = dice({ homepage: "https://dice.example/" }), id = idOf(await upload(anna, "dice.zip", data, "Write **/dice** in a post."));
  const t = db.get("SELECT * FROM topics WHERE id = ?", id)!;
  assert.equal(t.title, "Dice"); assert.equal(t.forum_id, forum("Plugins forum")); assert.equal(t.user_id, uid("Anna"));
  const topic = (await guest.get(`/topic/${id}`)).text;
  assert.match(topic, /Throws dice in posts\.[\s\S]*<strong>\/dice<\/strong>/);
  const page = (await guest.get(`/plugins/${id}`)).text;
  assert.match(page, /https:\/\/dice\.example\//); assert.match(page, /own\/extensions\/dice/); assert.doesNotMatch(page, /\/plugins\/new\?for=/);
  assert.match((await anna.get(`/plugins/${id}`)).text, new RegExp(`href="/plugins/new\\?for=${id}"`));
  assert.match((await guest.get(`/forum/${t.forum_id}`)).text, /Dice/);

  const list = (await guest.get("/plugins")).text, href = /href="(\/file\/[^"]+\.zip)"/.exec(page)![1];
  assert.match(list, new RegExp(`href="/plugins/${id}-dice">Dice</a> <span class="ad-ver">1\\.0\\.0<`)); assert.match(list, /title="0 downloads"/);
  const file = await guest.send("GET", href, undefined, { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" });
  assert.equal(file.status, 200); assert.equal(Number(file.headers["content-length"] ?? data.length), data.length); assert.match(file.headers["content-disposition"], /attachment; filename\*=UTF-8''dice-1\.0\.0\.zip/);
  assert.match((await guest.get("/plugins")).text, /title="1 download"/);
  assert.equal((globalThis as any).wasRun, undefined, "uploaded code is never run");
});

test("A theme is checked, and stored as the file that forums can add", async () => {
  const css = ".note { color: var(--accent); }", asZip = zip([["__MACOSX/deep/._theme.json", "x"], ["deep/theme.json", JSON.stringify({ ...THEME, evil: "<script>" })], ["deep/theme.css", css]]);
  const id = idOf(await patient(() => upload(anna, "deep.zip", asZip)));
  assert.equal(db.value("SELECT forum_id FROM topics WHERE id = ?", id), forum("Themes forum"));
  const href = /href="(\/file\/[^"]+\.json)"/.exec((await guest.get(`/plugins/${id}`)).text)![1], file = JSON.parse((await guest.get(href)).text);
  assert.equal(file.css, css); assert.equal(file.evil, undefined); assert.equal(T.parseTheme(file).light.accent, "#114488");
  // As one file, without a version, as “Download my style as a theme” makes it
  const own = idOf(await patient(() => upload(ben, "my-style.theme.json", Buffer.from(JSON.stringify({ ...THEME, name: "My forum", version: "" })), "The look of my forum")));
  assert.equal(db.value("SELECT name FROM versions v JOIN posts p ON p.id = v.post_id WHERE p.topic_id = ?", own), "1.0.0");
  assert.match((await patient(() => upload(ben, "x.json", Buffer.from(JSON.stringify({ ...THEME, name: "Spy", css: "a { background: url(https://spy.example/x) }" }))))).text, /can&#39;t load anything from other sites/);
});

test("What can't be used is refused with a reason, and leaves nothing behind", async () => {
  const before = [files(), topics()];
  const bomb = zip([["bomb/extension.json", " ".repeat(5_000_000)], ["bomb/index.ts", ""]]);
  const cases: [string, Buffer, RegExp][] = [
    ["", Buffer.alloc(0), /Choose a file\./], ["x.zip", Buffer.from("no zip"), /Choose a plugin as a ZIP file/], ["x.zip", Buffer.from("PK\x03\x04 broken"), /or it is damaged/], ["x.zip", dice().subarray(0, -30), /or it is damaged/],
    ["x.zip", bomb, /or it is damaged/], ["x.zip", zip([["readme.md", "Hello"]]), /neither an extension\.json nor a theme\.json/],
    ["x.zip", zip([["a/extension.json", about()], ["a/index.ts", ""], ["b/extension.json", about()]]), /There are several/],
    ["x.zip", zip([["dice/extension.json", about()]]), /index\.ts is missing/], ["x.zip", zip([["dice/extension.json", "{,}"], ["dice/index.ts", ""]]), /isn&#39;t valid JSON/],
    ["x.zip", dice({ denofy: 9 }), /made for version 9/], ["x.zip", dice({ version: "" }), /Enter a version/], ["x.zip", dice({ description: "" }), /Enter a name and a description/], ["x.zip", dice({}, "My Dice/"), /small letters, digits and hyphens/],
    ["x.zip", zip([["dice/extension.json", about()], ["dice/index.ts", ""], ["../../src/main.ts", "evil"]]), /could end up in other folders/],
    ["x.zip", zip([["dice/extension.json", about()], ["dice/index.ts", "/etc/passwd", { link: true }]]), /could end up in other folders/],
    ["x.zip", zip([["dice/extension.json", about(), { locked: true }], ["dice/index.ts", ""]]), /with a password/],
    ["x.json", Buffer.from('{"name":"No theme"}'), /made for another version of Denofy/],
  ];
  for (const [name, data, why] of cases) { const r = await upload(ben, name, data); assert.equal(r.status, 422, String(why)); assert.match(r.text, why); }
  assert.match((await upload(ben, "x.zip", dice({}, "dice/"))).text, /Somebody else already shares “dice”/);
  // Just above the limit of 1 MB and 200 kB: with more, the connection could close while the rest is still being sent
  assert.equal((await upload(ben, "big.zip", Buffer.alloc(1_048_576 + 200_000))).status, 413);
  assert.deepEqual([files(), topics()], before);
  // The second step keeps what was written
  const short = await upload(ben, "x.zip", dice({ name: "Di" }, "other/"), "My text <b>stays</b>");
  assert.equal(short.status, 422); assert.match(short.text, /at least 3 characters/); assert.match(short.text, /My text &lt;b&gt;stays/); assert.equal(topics(), before[1]);
  assert.match((await anna.get((await send(anna, "/plugins/new", "x.zip", dice({ version: "1.0.5" }, "dice-main/"))).location)).text, /New version of Dice/);
});

test("ZIP files are read as other programs write them", () => {
  const list = entries(Buffer.concat([zip([["a.txt", "Hello"], ["b/", ""], ["b/c.txt", "stored", { stored: true }]])]));
  assert.deepEqual(list.map((e) => [e.name, e.read(100).toString()]), [["a.txt", "Hello"], ["b/c.txt", "stored"]]);
  assert.throws(() => list[0].read(3), /damaged/); assert.throws(() => list[1].read(3), /damaged/);
  for (let i = 0; i < 400; i++) { const x = zip([["a/extension.json", about()], ["a/index.ts", "1"]]); x[(i * 7) % x.length] ^= 1 << (i % 8); try { for (const e of entries(x)) e.read(1000); } catch (e) { assert.equal((e as Error).constructor.name, "ZipError"); } }
});

test("New versions are posts in the topic, and only come from the author", async () => {
  const id = db.value("SELECT topic_id FROM shared_packages WHERE slug = 'dice'") as number, path = `/plugins/${id}/version`;
  assert.equal((await ben.get(path)).status, 403); assert.equal((await update(ben, id, "dice.zip", dice({ version: "6.6.6" }), "Evil")).status, 422);
  assert.match((await guest.get(path)).location, /^\/login/); assert.equal((await anna.get("/plugins/999/version")).status, 404);
  assert.match((await anna.get((await anna.get(path)).location)).text, /New version of Dice/);
  assert.match((await patient(() => update(anna, id, "dice.zip", dice(), "Again"))).text, /This version already exists/);
  assert.match((await patient(() => update(anna, id, "dice.zip", dice({ version: "1.1.0" }, "cards/"), "Cards"))).text, /contains “cards”, but this entry is about “dice”/);
  assert.match((await patient(() => update(anna, id, "dice.zip", dice({ version: "1.1.0" })))).text, /Write something/);
  await ben.post(`/topic/${id}/follow`, { on: "1" });
  const r = await patient(() => update(anna, id, "dice.zip", dice({ version: "1.1.0" }), "With twenty sides"));
  assert.equal(idOf(r), id);
  assert.match((await guest.get("/plugins")).text, /Dice<\/a> <span class="ad-ver">1\.1\.0</);
  assert.match((await guest.get(`/topic/${id}`)).text, /With twenty sides/);
  // Removing the post of a version brings back the one before
  db.run("UPDATE posts SET deleted_at = 1 WHERE id = ?", db.value("SELECT MAX(post_id) FROM shared_versions WHERE topic_id = ?", id));
  assert.match((await guest.get("/plugins")).text, /Dice<\/a> <span class="ad-ver">1\.0\.0</);
});

test("Search, order and tabs", async () => {
  const names = async (q: string) => [...(await guest.get(`/plugins?${q}`)).text.matchAll(/<h3><a href="\/plugins\/\d+[^"]*">([^<]+)/g)].map((m) => m[1]);
  assert.deepEqual(await names("sort=title"), ["Deep sea", "Dice", "My forum"]); assert.equal((await names("sort=downloads")).length, 3);
  assert.deepEqual(await names("kind=plugin"), ["Dice"]); assert.deepEqual(await names("f=DARK+blue&sort=title"), ["Deep sea", "My forum"]); assert.deepEqual(await names("f=100%25"), []);
  assert.deepEqual(await names("kind=evil&sort=constructor&page=2"), []);
});

test("What the forum hides doesn't appear, and approval works as everywhere", async () => {
  saveSettings({ approval: "50" });
  const r = await patient(() => upload(ben, "cards.zip", dice({ name: "Cards" }, "cards/")));
  assert.match(r.location, /^\/plugins\/\d+/);
  assert.doesNotMatch((await guest.get("/plugins")).text, /Cards/);
  assert.match((await upload(anna, "cards.zip", dice({ name: "Cards" }, "cards/"))).text, /Somebody else already shares “cards”/);
  const id = db.value("SELECT topic_id FROM shared_packages WHERE slug = 'cards'") as number;
  assert.equal((await guest.get(`/topic/${id}`)).status, 404);
  removeTopic(db.get("SELECT * FROM topics WHERE id = ?", id)!, uid("Boss"), "No");
  saveSettings({ approval: "0" });
  assert.ok(idOf(await patient(() => upload(anna, "cards.zip", dice({ name: "Cards" }, "cards/")))), "the name is free again");

  // Nobody without access to the forum sees what is in there
  db.run("UPDATE permissions SET view = 0 WHERE group_id = 1 AND node_id = ?", forum("Plugins forum"));
  const dices = db.value("SELECT topic_id FROM shared_packages WHERE slug = 'dice'") as number, href = /href="(\/file\/[^"]+\.zip)"/.exec((await anna.get(`/plugins/${dices}`)).text)![1];
  assert.doesNotMatch((await guest.get("/plugins")).text, /Cards|Dice/); assert.equal((await guest.get(href)).status, 404);
  // No topics there means no uploads
  db.run("UPDATE permissions SET topic = 0 WHERE group_id = 2 AND node_id = ?", forum("Plugins forum"));
  assert.match((await patient(() => upload(ben, "third.zip", dice({ name: "Third" }, "third/")))).text, /can&#39;t (upload plugins or themes|be uploaded here) at the moment/);
});

test("German, and nothing left when it is switched off", async () => {
  db.run("UPDATE users SET language = 'de' WHERE id = ?", uid("Anna"));
  assert.match((await anna.get("/plugins/new")).text, /Plugin oder Theme hochladen[\s\S]*Eröffnet ein Thema in/);
  await admin.post("/admin/extensions/plugin-page", { on: "0" });
  assert.equal((await guest.get("/plugins")).status, 404);
  assert.doesNotMatch((await anna.get(`/topic/${db.value("SELECT topic_id FROM shared_packages WHERE slug = 'dice'")}`)).text, /ad-banner/);
});
