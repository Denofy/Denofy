/** Statistics and ads by others: nothing before a yes, only on public pages, never for the team. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { settings, saveSettings } = await import("../src/settings.ts");
const { starter } = await import("../src/starters.ts");
const PW = "a-long-test-password", admin = new Browser(), anna = new Browser();
const csp = (r: { headers: Record<string, unknown> }) => String(r.headers["content-security-policy"]);
const data = (text: string) => JSON.parse((/data-services="([^"]*)"/.exec(text)?.[1] ?? "null").replaceAll("&quot;", '"').replaceAll("&#34;", '"'));
const save = (values: Record<string, string>) => admin.post("/admin/services", values);

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  await anna.post("/register", { username: "Anna", email: "anna@x.example", password: PW });
});
after(() => { server.close(); server.closeAllConnections(); });

test("All off at first", async () => {
  const r = await new Browser().get("/");
  assert.doesNotMatch(r.text, /services\.js|Cookie settings|adsense/); assert.doesNotMatch(csp(r), /google|https:\/\/\*/);
  assert.match(r.text, /No tracking, no advertising/); assert.equal((await new Browser().get("/ads.txt")).status, 404);
  assert.match(starter("privacy", "en"), /There is no tracking and no advertising\./);
});

test("Only full administrators set it up, and nothing odd gets into the rules for the browser", async () => {
  assert.equal((await anna.get("/admin/services")).status, 403); assert.equal((await anna.post("/admin/services", { on_ga: "on", gaId: "G-ABC1234567" })).status, 403);
  assert.equal((await save({ on_ga: "on" })).status, 422, "without its ID");
  for (const matomoUrl of ["http://m.example/", "https://m.example; script-src *", "https://m.example/?a=1", "https://a@m.example/", "javascript:alert(1)"]) assert.equal((await save({ matomoUrl })).status, 422, matomoUrl);
  assert.equal(settings().services, "");
});

test("Google Analytics waits for a yes, which can be taken back", async () => {
  assert.equal((await save({ on_ga: "on", gaId: "G-ABC1234567" })).status, 303);
  const b = new Browser(), first = await b.get("/");
  assert.match(first.text, /May we use Google Analytics/); assert.doesNotMatch(first.text, /services\.js/); assert.doesNotMatch(csp(first), /google/);
  await b.post("/cookies", { all: "0" });
  const no = await b.get("/"); assert.doesNotMatch(no.text, /services\.js|May we use/); assert.match(no.text, /href="\/cookies">Cookie settings/);
  await b.post("/cookies", { all: "1" });
  const yes = await b.get("/"); assert.deepEqual(data(yes.text), { ids: ["ga"], joined: false, gaId: "G-ABC1234567" });
  assert.match(csp(yes), /script-src 'self' https:\/\/www\.googletagmanager\.com;/);
  for (const p of ["/login", "/contact", "/report", "/search", "/cookies"]) { const r = await b.get(p); assert.doesNotMatch(r.text, /services\.js/, p); assert.doesNotMatch(csp(r), /googletag/, p); }
  b.jar.set("_ga", "GA1.1.2"); const back = await b.post("/cookies", { all: "0" });
  assert.match(String(back.headers["set-cookie"]), /_ga=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0/); assert.doesNotMatch((await b.get("/")).text, /services\.js/);
  // A yes to one service is none to the next
  await b.post("/cookies", { all: "1" }); await save({ on_ga: "on", gaId: "G-ABC1234567", on_ads: "on", adsId: "AW-123456789" });
  const more = await b.get("/"); assert.match(more.text, /May we use Google Analytics, Google Ads/); assert.deepEqual(data(more.text).ids, ["ga"]);
});

test("Never for the team, and a new account is counted once", async () => {
  await admin.post("/cookies", { all: "1" }); assert.doesNotMatch((await admin.get("/")).text, /services\.js|May we use/);
  const b = new Browser(); await b.post("/cookies", { all: "1" });
  await b.post("/register", { username: "Ben", email: "ben@x.example", password: PW });
  assert.equal(data((await b.get("/")).text).joined, true); assert.equal(data((await b.get("/")).text).joined, false);
});

test("Without cookies, the operator may decide not to ask", async () => {
  await save({ on_plausible: "on", plausibleUrl: "https://plausible.io/js/script.js", servicesAsk: "1" });
  assert.match((await new Browser().get("/")).text, /May we use Plausible/);
  await save({ on_plausible: "on", plausibleUrl: "https://plausible.io/js/script.js", on_ga: "on", gaId: "G-ABC1234567", servicesAsk: "0" });
  const r = await new Browser().get("/"); assert.deepEqual(data(r.text).ids, ["plausible"]); assert.match(r.text, /May we use Google Analytics for/);
  assert.match(csp(r), /connect-src 'self' https:\/\/plausible\.io;/);
});

test("AdSense: a rule of its own for scripts, the ad unit, and ads.txt", async () => {
  await save({ on_adsense: "on", adsenseId: "pub-1234567890123456", adsenseSlot: "1234567890", adsensePlace: "top" });
  assert.equal((await new Browser().get("/ads.txt")).text, "google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n");
  const b = new Browser(), before = await b.get("/"); assert.doesNotMatch(before.text, /<ins/); assert.doesNotMatch(csp(before), /unsafe/);
  await b.post("/cookies", { all: "1" });
  const r = await b.get("/"), nonce = /'nonce-([^']+)' 'strict-dynamic'/.exec(csp(r))![1];
  assert.equal(r.text.match(/<ins class="adsbygoogle"/g)?.length, 1);
  for (const [tag] of r.text.matchAll(/<script src[^>]*>/g)) assert.ok(tag.includes(`nonce="${nonce}"`), tag);
  assert.notEqual(/'nonce-([^']+)'/.exec(csp(await b.get("/")))![1], nonce); assert.doesNotMatch(csp(await b.get("/login")), /unsafe|nonce/);
  assert.match(starter("privacy", "en"), /loads Google AdSense from Google/); assert.match(starter("privacy", "de"), /Mit deiner Einwilligung kommen Google AdSense dazu/); assert.doesNotMatch(starter("privacy", "en"), /no tracking|\{\{/);
  await save({}); assert.doesNotMatch((await b.get("/")).text, /services\.js|<ins/);
  saveSettings({ services: "" });
});
