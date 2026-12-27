/** What the Minecraft extension adds besides its theme: the status of servers, and levels. */
import "./database.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Browser, listen } from "./browser.ts";
import { FakeMinecraft } from "./minecraft-server.ts";

process.env.PRIVATE_NETWORK = "1";
const { server } = await import("../src/app.ts");
const { config } = await import("../src/config.ts");
const { db } = await import("../src/db.ts");
const { runJobs } = await import("../src/hooks.ts");
const { saveSettings } = await import("../src/settings.ts");
const { parseAddress, ping, read } = await import("../extensions/minecraft/ping.ts");
const { parseServers } = await import("../extensions/minecraft/servers.ts");
const { levelOf } = await import("../extensions/minecraft/levels.ts");

const guest = new Browser(), admin = new Browser(), mc = new FakeMinecraft();
let port = 0, minutes = 0;
const home = async () => (await guest.get("/")).text;
const tick = () => runJobs(Date.now() + ++minutes * 61_000);
const set = (o: Record<string, string>) => admin.post("/admin/extensions/minecraft/settings", { "s-servers": `Survival | 127.0.0.1:${port}`, "s-place": "home", "s-names": "0", "s-levels": "1", ...o });

before(async () => {
  await listen(server);
  port = await mc.start();
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: "a-long-test-password" });
  await admin.post("/admin/extensions/minecraft", { on: "1" });
});
after(async () => { await mc.stop(); server.close(); server.closeAllConnections(); });

test("Addresses of servers", () => {
  assert.deepEqual(parseAddress(" Play.Example.org "), { host: "play.example.org", port: 0 });
  assert.deepEqual(parseAddress("play.example.org:25566"), { host: "play.example.org", port: 25566 });
  assert.deepEqual(parseAddress("[2001:db8::1]:25566"), { host: "2001:db8::1", port: 25566 });
  for (const bad of ["", "http://play.example.org", "play.example.org:99999", "a b", "[nonsense]", "-x", "x/y"]) assert.equal(parseAddress(bad), undefined, bad);
  assert.deepEqual(parseServers("Survival | a.example\nb.example:1\n\nWrong | not an address\nAgain | a.example"), [{ name: "Survival", address: "a.example" }, { name: "b.example:1", address: "b.example:1" }]);
  assert.equal(parseServers(Array.from({ length: 9 }, (_, i) => `s${i}.example`).join("\n")).length, 5);
});

test("What a server says is cleaned", () => {
  const s = read(JSON.stringify({ version: { name: "§aPaper 1.21" }, players: { online: 3, max: 20, sample: [{ name: "Alex" }, { name: "§cBuy ranks!" }, {}, null] }, description: { text: "§lHello ", extra: [{ text: "big\n" }, "world"] } }));
  assert.deepEqual(s, { players: 3, max: 20, version: "Paper 1.21", text: "Hello big world", names: ["Alex"] });
  assert.deepEqual(read("{}"), { players: 0, max: 0, version: "", text: "", names: [] });
  assert.equal(read('{"players":{"online":-5,"max":"many"}}').players, 0);
  for (const bad of ["null", "5", "{"]) assert.throws(() => read(bad));
});

test("Asking a server", async () => {
  const at = `127.0.0.1:${port}`;
  assert.equal((await ping(at)).players, 12);
  mc.raw = Buffer.from("HTTP/1.1 400 Bad Request\r\n\r\n"); await assert.rejects(ping(at, 500));
  mc.raw = Buffer.from([255, 255, 255, 255, 7]); await assert.rejects(ping(at, 500), /too large/);
  mc.raw = Buffer.from([255, 255, 255, 255, 255, 255]); await assert.rejects(ping(at, 500), /not a Minecraft server/);
  mc.raw = undefined; mc.silent = true; await assert.rejects(ping(at, 200), /No answer/); mc.silent = false;
  // Without PRIVATE_NETWORK, nobody can look around in the network of the forum
  const asked = mc.asked, open = config.privateNetwork;
  (config as { privateNetwork: boolean }).privateNetwork = false;
  try { for (const a of [at, `localhost:${port}`]) await assert.rejects(ping(a), /not allowed/); } finally { (config as { privateNetwork: boolean }).privateNetwork = open; }
  assert.equal(mc.asked, asked);
});

test("The box shows whether the server is on, and how many are playing", async () => {
  assert.doesNotMatch(await home(), /mc-servers/);
  mc.status = { version: { name: "1.21.4" }, players: { online: 12, max: 100, sample: [{ name: "Alex" }] }, description: "<b>Hi</b>" };
  assert.equal((await set({})).status, 303);
  await home(); await tick();
  let page = await home();
  assert.match(page, /Survival<\/b> <span class="tag mc-on">Online/); assert.match(page, /<b>12<\/b> of 100 players/); assert.match(page, /&lt;b&gt;Hi&lt;\/b&gt;/);
  assert.match(page, /Most players in the last 24 hours: 12/); assert.match(page, /Version 1\.21\.4/); assert.doesNotMatch(page, /Alex/);
  await set({ "s-names": "1" }); assert.match(await home(), /Playing: Alex/);

  // One lost answer is forgiven, the second is not
  await mc.stop();
  await tick(); assert.match(await home(), /mc-on/);
  await tick(); page = await home(); assert.match(page, /tag bad">Offline/); assert.doesNotMatch(page, /of 100 players/);
  await mc.start(port); await tick(); assert.match(await home(), /mc-on/);

  await set({ "s-place": "widget" }); assert.doesNotMatch(await home(), /mc-servers/);
  await set({ "s-servers": "" }); assert.doesNotMatch(await home(), /mc-servers/);
});

test("Levels", async () => {
  assert.deepEqual([0, 1, 2, 3, 10, 100].map((n) => levelOf(n).level), [0, 1, 1, 2, 5, 23]);
  for (let n = 0; n < 3000; n++) { const { level, part } = levelOf(n); assert.ok(part >= 0 && part < 100 && level <= levelOf(n + 1).level, String(n)); }
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", "r-1-view": "on", "r-2-view": "on", "r-3-view": "on", "r-3-topic": "on" });
  const { location } = await admin.post("/new-topic", { forum: String(db.value("SELECT MAX(id) FROM nodes")), title: "A first topic here", body: "Something to read." });
  assert.match(location, /^\/topic\//);
  await set({}); let text = (await guest.get(location)).text; assert.match(text, /class="level"/); assert.doesNotMatch(text, /mc-level/, "never two levels side by side");
  saveSettings({ levels: "0" }); text = (await guest.get(location)).text; assert.match(text, /mc-level"><span>Level 1</); assert.doesNotMatch(text, /class="level"/);
  await set({ "s-levels": "0" }); assert.doesNotMatch((await guest.get(location)).text, /mc-level/);
});
