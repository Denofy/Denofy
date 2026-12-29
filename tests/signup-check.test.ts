/** Without riddles at sign-up: the calculation, reCAPTCHA with a stand-in for Google, and the question as the other way in. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Browser, listen } from "../src/testing.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const Check = await import("../src/signup-check.ts");
const { signups } = await import("../src/auth.ts");
const { settings } = await import("../src/settings.ts");
const { starter } = await import("../src/starters.ts");
const { begin } = await import(new URL("../public/calc.js", import.meta.url).href) as { begin: (text: string) => number };

const PW = "a-long-test-password", admin = new Browser();
const asked: URLSearchParams[] = [];
const google = createServer(async (req, res) => { let body = ""; for await (const x of req) body += x; const q = new URLSearchParams(body); asked.push(q); res.end(JSON.stringify({ success: q.get("response") === "good" && q.get("secret") === "the-secret" })); });
const exists = (n: string) => !!db.get("SELECT 1 FROM users WHERE username = ?", n);
const signUp = async (username: string, more: Record<string, string>) => { for (const k of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) signups.clear(k); const r = await new Browser().post("/register", { username, email: `${username}@x.example`, password: PW, ...more }); return r.status; };
const solve = (task: string) => { for (let n = 0; ; n++) if (begin(`${task}:${n}`) >>> (32 - Check.BITS) === 0) return `${task}:${n}`; };
const taskOn = (page: string) => /data-task="\d+:([^"]+)"/.exec(page)![1];
const SET = { name: "Test", approval: "0", signupQuestion: "Which animal barks?", signupAnswer: "dog, a dog" };

before(async () => {
  await listen(server);
  await new Promise<void>((ok) => google.listen(0, "127.0.0.1", ok));
  Check.GOOGLE.url = `http://127.0.0.1:${(google.address() as AddressInfo).port}/`;
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
});
after(() => { server.close(); server.closeAllConnections(); google.close(); google.closeAllConnections(); });

test("The hash of the browser is the one of the server", () => {
  for (const n of [0, 1, 54, 55, 56, 63, 64, 65, 119, 120, 200]) { const t = "a".repeat(n); assert.equal(begin(t), createHash("sha256").update(t).digest().readUInt32BE(0), String(n)); }
});

test("A new forum starts with the calculation, and whoever can't do it waits for a moderator", async () => {
  assert.deepEqual([settings().signupCheck, settings().approval, settings().holdLinks], ["calc", "1", "3"]);
  const page = (await new Browser().get("/register")).text, held = (n: string) => db.value("SELECT held FROM users WHERE username = ?", n);
  assert.match(page, /data-check="calc"/); assert.doesNotMatch(page, /name="answer"|google/);
  assert.equal(await signUp("Quick", { calc: solve(taskOn(page)) }), 303);
  assert.equal(await signUp("Plain", {}), 303); assert.equal(await signUp("Wrong", { calc: `${taskOn(page)}:1` }), 303);
  assert.deepEqual([held("Quick"), held("Plain"), held("Wrong")], [0, 1, 1]);
});

test("Google and Cloudflare never without a question", async () => {
  assert.equal((await admin.post("/admin", { ...SET, signupCheck: "" })).status, 303);
  assert.doesNotMatch((await new Browser().get("/register")).text, /data-check|google/);
  assert.equal((await admin.post("/admin", { ...SET, signupQuestion: "", signupAnswer: "", signupCheck: "turnstile", turnstileKey: "k", turnstileSecret: "s" })).status, 422);
  assert.equal((await admin.post("/admin", { ...SET, signupCheck: "recaptcha", recaptchaKey: "k" })).status, 422);
  assert.equal(settings().signupCheck, "");
});

test("A solved calculation counts once and instead of the question", async () => {
  await admin.post("/admin", { ...SET, signupCheck: "calc" });
  const page = await new Browser().get("/register"), task = taskOn(page.text), calc = solve(task);
  assert.match(page.text, /Which animal barks\?/, "For everyone without JavaScript");
  assert.doesNotMatch(String(page.headers["content-security-policy"]), /google/);
  assert.equal(await signUp("Nobody", {}), 422);
  assert.equal(await signUp("Nobody", { calc: `${task}:1` }), 422);
  assert.equal(await signUp("Nobody", { calc: solve(`${task.slice(0, -2)}xx`) }), 422, "Made up by somebody else");
  assert.equal(Check.solved(calc, Date.now() + 2 * 3600_000), false, "Too late");
  assert.equal(await signUp("x", { calc }), 422, "Another mistake doesn't use it up");
  assert.equal(await signUp("Anna", { calc }), 303);
  assert.equal(await signUp("Ben", { calc }), 422);
  assert.equal(await signUp("Ben", { answer: "Dog" }), 303);
  assert.deepEqual([exists("Nobody"), exists("Anna"), exists("Ben")], [false, true, true]);
});

test("reCAPTCHA only on the page for signing up, and the secret stays here", async () => {
  await admin.post("/admin", { ...SET, signupCheck: "recaptcha", recaptchaKey: "the-key", recaptchaSecret: "the-secret" });
  await admin.post("/admin", { ...SET, signupCheck: "recaptcha", recaptchaKey: "the-key", recaptchaSecret: "" });
  assert.equal(settings().recaptchaSecret, "the-secret", "An empty field keeps it");
  assert.doesNotMatch((await admin.get("/admin/settings/guard")).text, /the-secret/);
  const page = await new Browser().get("/register");
  assert.match(page.text, /data-check="recaptcha" data-task="the-key"/);
  assert.match(String(page.headers["content-security-policy"]), /script-src 'self' https:\/\/www\.google\.com\/recaptcha\//);
  for (const p of ["/", "/login"]) assert.doesNotMatch(String((await new Browser().get(p)).headers["content-security-policy"]), /google/);
  asked.length = 0;
  assert.equal(await signUp("Cara", { answer: "dog" }), 303);
  assert.equal(asked.length, 0, "Nothing goes to Google for whoever answers the question");
  assert.equal(await signUp("Dora", { "g-recaptcha-response": "bad" }), 422);
  assert.equal(await signUp("Dora", { "g-recaptcha-response": "good" }), 303);
  assert.deepEqual([...asked[1].keys()].sort(), ["response", "secret"], "No address of the visitor");
  assert.match(starter("privacy", "en"), /reCAPTCHA by Google/);
  Check.GOOGLE.url = "http://127.0.0.1:1/";
  assert.equal(await signUp("Emil", { "g-recaptcha-response": "good" }), 422, "If Google can't be reached, the question is left");
});

test("Turnstile by Cloudflare works the same way", async () => {
  assert.equal((await admin.post("/admin", { ...SET, signupCheck: "turnstile", turnstileKey: "cf-key" })).status, 422);
  await admin.post("/admin", { ...SET, signupCheck: "turnstile", turnstileKey: "cf-key", turnstileSecret: "the-secret" });
  const page = await new Browser().get("/register");
  assert.match(page.text, /data-check="turnstile" data-task="cf-key"/);
  assert.match(String(page.headers["content-security-policy"]), /script-src 'self' https:\/\/challenges\.cloudflare\.com;.*frame-src 'self' https:\/\/challenges\.cloudflare\.com /);
  Check.CLOUDFLARE.url = `http://127.0.0.1:${(google.address() as AddressInfo).port}/`;
  assert.equal(await signUp("Finn", { "cf-turnstile-response": "bad" }), 422);
  assert.equal(await signUp("Finn", { "cf-turnstile-response": "good" }), 303);
  assert.match(starter("privacy", "en"), /Turnstile by Cloudflare/);
});

test("The page gives the calculation its task, and asks the question if no answer comes", async (t) => {
  const el = (x: object = {}) => ({ dataset: {} as Record<string, string>, hidden: true, setAttribute() {}, addEventListener() {}, append() {}, remove() {}, replaceChildren() {}, focus() {}, ...x });
  const sent: string[] = [], made: { onmessage?: (e: { data: string }) => void }[] = [], old = { document: (globalThis as any).document, Worker: (globalThis as any).Worker };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(globalThis, { document: { createElement: () => el() }, Worker: class { constructor() { made.push(this as any); } postMessage(x: string) { sent.push(x); } terminate() {} } });
  try {
    const { start } = await import(new URL("../public/signup.js", import.meta.url).href), input = el({ required: true, disabled: false }) as any, question = el({ querySelector: () => input }) as any;
    const form = {} as any; start(form, { dataset: { check: "calc", task: "18:abc" }, querySelector: () => question, append() {} }, (x: string) => x);
    assert.deepEqual(sent, ["18:abc"]); assert.equal(question.hidden, true); assert.equal(input.disabled, true);
    made[0].onmessage!({ data: "abc:1" }); await form.ready; assert.equal(question.hidden, true);
    // Without a question there is nothing to come back to
    const none = el({ querySelector: () => null }) as any, bare = {} as any; start(bare, { dataset: { check: "calc", task: "18:ghi" }, querySelector: () => none, append() {} }, (x: string) => x);
    made.at(-1)!.onmessage!({ data: "ghi:1" }); await bare.ready;
    start(form, { dataset: { check: "calc", task: "18:def" }, querySelector: () => question, append() {} }, (x: string) => x);
    const ready = form.ready; t.mock.timers.tick(20000); await ready; assert.equal(question.hidden, false); assert.equal(input.disabled, false);
  } finally { Object.assign(globalThis, old); }
});
