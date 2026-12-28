/** Reports of the mail provider about emails that came back later, in the forms of several providers. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

process.env.MAIL_DIR = `${process.env.DATA_DIR}/mails`;
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const R = await import("../src/returned.ts");
const { settings } = await import("../src/settings.ts");
const { REFUSALS } = await import("../src/mail.ts");
const { signups } = await import("../src/auth.ts");

const PW = "a-long-test-password", admin = new Browser(), b: Record<string, Browser> = {};
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!;
const report = (key: string, body: unknown) => new Browser().send("POST", `/mail/returned/${key}`, Buffer.from(typeof body === "string" ? body : JSON.stringify(body)), { origin: "https://provider.example" }).then((r) => r.status);
before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const n of ["Anna", "Ben"]) { b[n] = new Browser(); await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); for (const k of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) signups.clear(k); }
  db.run("UPDATE users SET email_verified_at = 1, news_at = 1, mail_replies = 1");
});
after(() => { server.close(); server.closeAllConnections(); });

test("The forms of the providers, and only what is final", () => {
  const gone = (why = "") => [{ kind: "gone", address: "a@x.example", why }], spam = [{ kind: "spam", address: "a@x.example", why: "" }], email = "A@x.example";
  const ses = { notificationType: "Bounce", bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: email, diagnosticCode: "550 no" }] } };
  assert.deepEqual(R.read(ses), gone("550 no"));
  assert.deepEqual(R.read({ Type: "Notification", Message: JSON.stringify(ses) }), gone("550 no"));
  assert.deepEqual(R.read({ eventType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: email }] } }), spam);
  assert.deepEqual(R.read({ RecordType: "Bounce", Type: "HardBounce", Email: email, Description: "x" }), gone("x"));
  assert.deepEqual(R.read({ "event-data": { event: "failed", severity: "permanent", recipient: email } }), gone());
  assert.deepEqual(R.read([{ event: "bounce", type: "bounce", email, reason: "x" }, { event: "spamreport", email }]), [...gone("x"), ...spam]);
  assert.deepEqual(R.read({ event: "hard_bounce", email }), gone());
  assert.deepEqual(R.read([{ event: "bounce", hard_bounce: true, email, error: "x" }]), gone("x"));
  for (const x of [{ ...ses, bounce: { ...ses.bounce, bounceType: "Transient" } }, { RecordType: "Bounce", Type: "SoftBounce", Email: email }, { "event-data": { event: "failed", severity: "temporary", recipient: email } }, { event: "bounce", type: "blocked", email }, { event: "bounce", hard_bounce: false, email }, { event: "delivered", email }, null, 5, "x", [null], { event: "bounce" }]) assert.deepEqual(R.read(x), []);
});

test("Only Amazon's own servers are asked back", () => {
  const at = (SubscribeURL: string) => R.confirmAt({ Type: "SubscriptionConfirmation", SubscribeURL });
  assert.ok(at("https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription"));
  for (const u of ["http://sns.eu-west-1.amazonaws.com/", "https://sns.eu-west-1.amazonaws.com.evil.example/", "https://evil.example/", "https://sns.eu-west-1.amazonaws.com:8443/", "x"]) assert.equal(at(u), "");
});

test("Only with the secret address, which only administrators see", async () => {
  assert.equal(await report("x", []), 404);
  assert.equal((await b.Anna.post("/admin/mail/returned")).status, 403);
  await admin.post("/admin/mail/returned");
  const key = settings().returnedKey;
  assert.match((await admin.get("/admin/mail")).text, new RegExp(key));
  assert.equal(await report("wrong", { event: "hard_bounce", email: "anna@x.example" }), 404);
  assert.equal(user("Anna").mail_refused, 0);
  assert.equal(await report(key, "{"), 400);
  db.run("INSERT INTO mail_queue (user_id, recipient, subject, body, unsubscribe, next_at) VALUES (?, 'anna@x.example', 'x', 'x', '', ?)", user("Anna").id, Date.now() + 1e7);
  assert.equal(await report(key, { event: "hard_bounce", email: "Anna@x.example", reason: "550 <anna@x.example> unknown" }), 200);
  assert.deepEqual([user("Anna").mail_refused, user("Anna").mail_answer], [REFUSALS, "550 <(address)> unknown"]);
  assert.equal(db.value("SELECT COUNT(*) FROM mail_queue WHERE recipient = 'anna@x.example' AND subject = 'x'"), 0);
  assert.match((await b.Anna.get("/")).text, /could not be delivered/);
  assert.equal(await report(key, { event: "spam", email: "ben@x.example" }), 200);
  assert.deepEqual([user("Ben").news_at, user("Ben").mail_replies, user("Ben").mail_refused], [null, 0, 0]);
  assert.match((await b.Ben.get("/notifications")).text, /marked as spam/);
  await report(key, { event: "spam", email: "ben@x.example" });
  assert.equal(db.value("SELECT COUNT(*) FROM alerts WHERE user_id = ?", user("Ben").id), 1, "Said once");
  await admin.post("/admin/mail/returned", { off: "1" });
  assert.equal(await report(key, []), 404);
});
