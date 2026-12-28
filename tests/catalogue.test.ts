/** Looking into the catalogue of another forum, themes from there, and finding the extension that breaks something. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const folder = mkdtempSync(join(tmpdir(), "denofy-ext-"));
Object.assign(process.env, { FORUM_EXTENSIONS: folder, PRIVATE_NETWORK: "1" });
await import("./database.ts");
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Browser, listen } from "./browser.ts";

const make = (id: string, needs: string[] = [], version = "1.0") => { mkdirSync(join(folder, id), { recursive: true }); writeFileSync(join(folder, id, "extension.json"), JSON.stringify({ denofy: 1, name: `The ${id}`, description: "x", version, needs })); writeFileSync(join(folder, id, "index.ts"), "export default { setup() {} };\n"); };
make("base"); make("child", ["base"]); for (const x of ["one", "two", "three"]) make(x);

const { server } = await import("../src/app.ts");
const { config } = await import("../src/config.ts");
const { db } = await import("../src/db.ts");
const Cat = await import("../src/catalogue.ts");
const Find = await import("../src/find-extension.ts");
const E = await import("../src/extension.ts");
const { settings } = await import("../src/settings.ts");
const { theme, themes } = await import("../src/themes.ts");
const { DAY } = await import("../src/util.ts");

const PW = "a-long-test-password", admin = new Browser(), anna = new Browser();
const asked: { url: string; headers: string }[] = [], pages = new Map<string, string>();
const other = createServer((req, res) => { asked.push({ url: req.url!, headers: JSON.stringify(req.headers) }); const x = pages.get(req.url!); if (x === undefined) res.writeHead(404).end(); else res.end(x); });
const sea = (more: object = {}) => ({ denofy: 1, name: "Deep sea", description: "Blue", version: "2.0", light: { accent: "#0b5fa5" }, ...more });
const item = (more: object = {}) => ({ kind: "theme", id: "deep-sea", name: "Deep sea", summary: "Blue all over", author: "Kim", version: "2.0", url: "/plugins/1-deep-sea", file: "/file/sea.json", ...more });
const offer = (...items: object[]) => pages.set("/plugins/list.json", JSON.stringify({ denofy: 1, items }));

before(async () => {
  await listen(server); await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  config.catalogueUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/plugins`;
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  await anna.post("/register", { username: "Anna", email: "anna@x.example", password: PW });
});
after(() => { server.close(); server.closeAllConnections(); other.close(); other.closeAllConnections(); rmSync(folder, { recursive: true }); });

test("Versions are compared number by number", () => {
  for (const [a, b] of [["1.10", "1.9"], ["2", "1.9.9"], ["1.0.1", "1.0"], ["1.0", "1.0-beta"], ["1.0-beta2", "1.0-beta1"]]) { assert.ok(Cat.newer(a, b), `${a} > ${b}`); assert.ok(!Cat.newer(b, a), `${b} < ${a}`); }
  assert.ok(!Cat.newer("1.0", "1.0.0"));
});

test("What another server says is checked", () => {
  const read = (x: object) => Cat.readList(JSON.stringify(x));
  assert.throws(() => read({ items: [] }), /not a catalogue/); assert.throws(() => Cat.readList("<html>"), SyntaxError);
  assert.deepEqual(read({ denofy: 1, items: [null, 5, {}, item({ id: "../x" }), item({ url: "javascript:alert(1)" }), item({ url: "https://evil.example/" }), item({ version: "new" })] }), []);
  assert.equal(read({ denofy: 1, items: [item({ file: "https://evil.example/x" })] })[0].file, "");
  assert.equal(read({ denofy: 1, items: Array(1500).fill(item()) }).length, 1000);
});

test("Nobody is asked before an administrator wants it", async () => {
  offer(item());
  assert.equal(await Cat.daily(), false);
  await admin.get("/admin/themes"); await admin.get("/admin/extensions");
  assert.equal(asked.length, 0);
  for (const x of ["look", "daily"]) assert.equal((await anna.post(`/admin/catalogue/${x}`, { daily: "1" })).status, 403);
  assert.equal((await anna.post("/admin/themes/catalogue", { id: "deep-sea" })).status, 403);
  assert.equal(asked.length, 0);
});

test("A theme from the catalogue is added with one click, and updated in its place", async () => {
  await admin.post("/admin/catalogue/look", { back: "themes" });
  assert.equal(asked.length, 1); assert.doesNotMatch(asked[0].headers, /referer|cookie/i);
  assert.match((await admin.get("/admin/themes")).text, /From the catalogue[^]*Deep sea[^]*Version 2\.0 by Kim/);
  pages.set("/file/sea.json", JSON.stringify(sea({ name: "Standard blue" })));
  assert.match((await admin.post("/admin/themes/catalogue", { id: "deep-sea" })).text, /another theme/);
  pages.set("/file/sea.json", JSON.stringify(sea({ css: "a { background: url(https://evil.example/x) }" })));
  assert.equal((await admin.post("/admin/themes/catalogue", { id: "deep-sea" })).status, 422);
  assert.equal((await admin.post("/admin/themes/catalogue", { id: "unknown" })).status, 422);
  pages.set("/file/sea.json", JSON.stringify(sea()));
  assert.equal((await admin.post("/admin/themes/catalogue", { id: "deep-sea" })).status, 303);
  assert.equal(theme("own-deep-sea").version, "2.0"); assert.deepEqual(Cat.updates(), []);
  assert.doesNotMatch((await admin.get("/admin/themes")).text, /From the catalogue/);
  offer(item({ version: "2.1" })); pages.set("/file/sea.json", JSON.stringify(sea({ version: "2.1" })));
  await admin.post("/admin/catalogue/look", { back: "themes" });
  assert.match((await admin.get("/admin/themes")).text, /New version[^]*Update/);
  await admin.post("/admin/themes/catalogue", { id: "deep-sea" });
  assert.equal(theme("own-deep-sea").version, "2.1"); assert.equal(themes().filter((t) => t.theme.name === "Deep sea").length, 1);
});

test("Administrators hear of every new version once", async () => {
  offer(item({ version: "2.1" }), item({ kind: "plugin", id: "one", name: "The one", version: "1.1" }), item({ kind: "plugin", id: "unknown", name: "Not here", version: "9" }));
  await admin.post("/admin/catalogue/daily", { daily: "1", back: "extensions" });
  const now = Date.now() + 2 * DAY, told = () => db.all("SELECT u.username, a.text FROM alerts a JOIN users u ON u.id = a.user_id WHERE a.text LIKE '%new version%'");
  assert.equal(await Cat.daily(now), true);
  assert.deepEqual(told().map((x) => [x.username, x.text]), [["Boss", "“The one” has a new version: 1.1"]]);
  assert.equal(await Cat.daily(Date.now()), false);
  assert.equal(await Cat.daily(now + 2 * DAY), true); assert.equal(told().length, 1);
  assert.match((await admin.get("/admin/extensions")).text, /The one[^]*Version 1\.1 is available/);
  pages.delete("/plugins/list.json");
  await admin.post("/admin/catalogue/look", { back: "extensions" });
  assert.match((await admin.get("/admin/extensions")).text, /didn&#39;t work|didn't work/); assert.equal(Cat.offers().length, 3, "the old list stays");
  config.catalogueUrl = ""; assert.doesNotMatch((await admin.get("/admin/extensions")).text, /<h2>Catalogue/); assert.equal((await admin.post("/admin/catalogue/look")).status, 404);
});

const ALL = ["base", "child", "one", "two", "three"], on = () => E.enabledIds().sort();
test("The broken extension is found, whichever it is", async () => {
  for (const id of ALL) assert.equal(await E.setEnabled(id, true), "");
  for (const guilty of ALL) {
    await Find.begin(); assert.deepEqual(on(), []);
    let who = await Find.answer(false), steps = 1;
    while (who === undefined) { assert.ok(++steps < 6); who = await Find.answer(on().includes(guilty)); }
    assert.equal(who, guilty); assert.equal(Find.search(), undefined);
    assert.deepEqual(on(), ALL.filter((x) => x !== guilty && !(guilty === "base" && x === "child")).sort());
    for (const id of ALL) await E.setEnabled(id, true);
  }
});

test("The search on the page: only for administrators, and everything comes back", async () => {
  assert.equal((await anna.post("/admin/extensions/search", { begin: "1" })).status, 403); assert.deepEqual(on(), [...ALL].sort());
  await admin.post("/admin/extensions/search", { begin: "1" });
  assert.match((await admin.get("/admin/extensions")).text, /All extensions are off now/);
  assert.equal((await admin.post("/admin/extensions/one", { on: "1" })).status, 409);
  await admin.post("/admin/extensions/search", { still: "0" });
  assert.match((await admin.get("/admin/extensions")).text, /5 extensions could still be it/);
  await admin.post("/admin/extensions/search", { stop: "1" });
  assert.deepEqual(on(), [...ALL].sort()); assert.equal(settings().extensionSearch, "");
  await admin.post("/admin/extensions/search", { begin: "1" }); await admin.post("/admin/extensions/search", { still: "1" });
  assert.deepEqual(on(), [...ALL].sort()); assert.equal(Find.search(), undefined);
});
