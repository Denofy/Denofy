/** The main menu that the administration puts together. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { saveSettings, settings } = await import("../src/settings.ts");
const { signups } = await import("../src/auth.ts");

const PW = "a-long-test-password", guest = new Browser(), admin = new Browser(), b: Record<string, Browser> = {};
const nav = async (x: Browser, path = "/") => /<nav class="main"[\s\S]*?<\/nav>/.exec((await x.get(path)).text)![0];
/** Without "More", which repeats what only fits on wide screens. */
const words = (nav: string) => ((part: string) => [...part.matchAll(/<(?:a|summary)[^>]*>([^<]+)</g)].map((m) => m[1]))(nav.split('<details class="menu rest')[0]!);
const dock = async (x: Browser) => /<nav class="dock"[\s\S]*?<\/nav>/.exec((await x.get("/")).text)![0];
/** The form as the page shows it, with changes. */
async function form(change: Record<string, string | string[] | undefined> = {}) {
  const text = (await admin.get("/admin/menu")).text, keys = [...text.matchAll(/name="key" value="([^"]+)"/g)].map((m) => m[1]!), out: [string, string][] = keys.map((k) => ["key", k]);
  const saved = settings().mainMenu ? JSON.parse(settings().mainMenu) as any[] : [];
  const now: Record<string, string | string[] | undefined> = {};
  keys.forEach((k, i) => { const e = saved.find((x) => x.key === k); now[`at-${k}`] = String(i + 1); if (e?.show ?? true) now[`show-${k}`] = "on"; for (const f of ["label", "sign", "href", "under", "who"]) if (e?.[f]) now[`${f}-${k}`] = e[f]; if (e) now[`group-${k}`] = e.groups.map(String); });
  if (!saved.length && settings().menuLinks) { const [label, href] = settings().menuLinks.split(" | "); now["label-own:1"] = label; now["href-own:1"] = href; }
  for (const [name, v] of Object.entries({ ...now, ...change })) for (const one of v === undefined ? [] : [v].flat()) { const m = /^(\w+)-(.+)$/.exec(name); out.push([m && keys.includes(m[2]!) ? `${m[1]}-${keys.indexOf(m[2]!)}` : name, one]); }
  return out as any;
}
const save = async (change = {}) => admin.post("/admin/menu", await form(change));

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const n of ["Mod", "Anna"]) { b[n] = new Browser(); await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); for (const k of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) signups.clear(k); }
  await admin.post(`/admin/members/${db.value("SELECT id FROM users WHERE username = 'Mod'")}/group`, { group: "3" });
  saveSettings({ calendar: "all", menuLinks: "Shop | /shop" });
});
after(() => { server.close(); server.closeAllConnections(); });

test("The order, names and symbols of all entries can be changed", async () => {
  assert.deepEqual(words(await nav(guest)), ["Forums", "Latest", "Members", "Calendar", "Shop"]);
  assert.equal((await b.Anna.get("/admin/menu")).status, 403); assert.equal((await b.Mod.post("/admin/menu", { do: "reset" })).status, 403);
  assert.match((await admin.get("/admin/menu")).text, /value="Shop"/, "What was written as a line before comes along");
  assert.equal((await save({ "at-members": "1", "label-members": "People <3", "sign-calendar": "game", "show-new": undefined })).status, 303);
  const menu = await nav(guest);
  assert.deepEqual(words(menu), ["Forums", "People &lt;3", "Calendar", "Shop"]);
  await save({ "at-calendar": "1", "at-forums": "2", "at-new": "5", "at-members": "4" });
  assert.deepEqual(words(await nav(guest)), ["Calendar", "Forums", "People &lt;3", "Shop"]);
  assert.equal((await guest.get("/new")).status, 200, "Hidden isn't forbidden");
  const page = (await admin.get("/admin/menu")).text; assert.equal(page.match(/ aria-current="page">(?:Main menu|Layout)</g)?.length, 3, "Layout in the menu, and its tab");
});

test("Buttons move an entry without saving, and the preview shows the menu first", async () => {
  const stored = settings().mainMenu, moved = await admin.post("/admin/menu", await form({ do: "down:calendar" }));
  assert.equal(moved.status, 200); assert.equal(settings().mainMenu, stored);
  assert.deepEqual([...moved.text.matchAll(/name="key" value="([^"]+)"/g)].map((m) => m[1]).slice(0, 2), ["forums", "calendar"]);
  const seen = await admin.post("/admin/menu", await form({ do: "preview", "label-forums": "Boards", "who-members": "members" }));
  assert.equal(settings().mainMenu, stored);
  const [, forGuests, forMe] = /id="preview"[\s\S]*?<\/section>/.exec(seen.text)![0].split(/<h3[^>]*>/);
  assert.match(forGuests!, /Boards/); assert.doesNotMatch(forGuests!, /People/); assert.match(forMe!, /People/);
});

test("Entries of one's own, with others below them, one level deep", async () => {
  assert.equal((await save({ "label-fresh": "Help", "who-fresh": "all" })).status, 303);
  assert.doesNotMatch(await nav(guest), /Help/, "Nothing stands below it yet");
  const help = "own:2";
  await save({ "label-fresh": "Wiki", "href-fresh": "https://wiki.example/?a=1&b=2", "under-fresh": help }); await save({ [`under-members`]: help });
  const menu = await nav(guest), group = /<details class="menu more[\s\S]*?<\/details>/.exec(menu)![0];
  assert.deepEqual(words(group), ["Help", "People &lt;3", "Wiki"]); assert.match(group, /href="https:\/\/wiki\.example\/\?a=1&amp;b=2"/);
  assert.match(await nav(guest, "/members"), /<summary class="on">Help/);
  assert.match(await dock(guest), /aria-label="Help"[\s\S]*class="deep"/, "On phones, too");
  for (const [bad, why] of [[{ "under-own:2": "forums" }, /one that isn&#39;t below|needs an address/], [{ "label-fresh": "x", "href-fresh": "javascript:alert(1)" }, /address starts/], [{ "href-fresh": "/x" }, /needs a name/], [{ "under-calendar": "members" }, /isn&#39;t below another/], [{ "under-calendar": "calendar" }, /isn&#39;t below another/], [{ "who-calendar": "groups" }, /at least one group/]] as const) {
    const r = await save(bad); assert.equal(r.status, 422, JSON.stringify(bad)); assert.match(r.text, why);
  }
  saveSettings({ calendar: "0" }); await save({ "under-calendar": help }); assert.doesNotMatch(await nav(guest), /Calendar/); saveSettings({ calendar: "all" }); assert.match(await nav(guest), /Calendar/);
  await save({ "gone-own:2": "on" });
  assert.deepEqual(words(await nav(guest)).sort(), ["Calendar", "Forums", "People &lt;3", "Shop", "Wiki"], "What stood below it moves up");
});

test("Everyone, guests, members or groups see an entry", async () => {
  await save({ "who-own:1": "groups", "group-own:1": ["3"], "who-calendar": "guests", "who-members": "members" });
  assert.doesNotMatch(await nav(guest), /Shop|People/); assert.match(await nav(guest), /Calendar/);
  assert.match(await nav(b.Anna!), /People/); assert.doesNotMatch(await nav(b.Anna!), /Shop|Calendar/);
  assert.match(await nav(b.Mod!), /Shop/); assert.doesNotMatch(await dock(b.Anna!), /Shop/);
  assert.match((await admin.get("/")).text, /href="\/admin"/, "The way back to the administration is no entry");
});

test("One click leads back to the standard menu", async () => {
  await admin.post("/admin/menu", { do: "reset" });
  assert.equal(settings().mainMenu, ""); assert.deepEqual(words(await nav(guest)), ["Forums", "Latest", "Members", "Calendar", "Shop"]);
});
