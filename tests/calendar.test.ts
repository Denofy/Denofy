import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const K = await import("../src/calendar.ts");
const F = await import("../src/forum.ts");
const { signups } = await import("../src/auth.ts");
const { deleteUser, exportUser } = await import("../src/privacy.ts");
const { saveSettings } = await import("../src/settings.ts");

const PW = "a-long-test-password", HOUR = 3600_000, DAY = 24 * HOUR, names = ["Mod", "Anna", "Ben", "Cara"] as const;
const admin = new Browser(), guest = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const base = { title: "Meeting", place: "", body: "", starts: "", ends: "", allDay: false, repeats: "", until: "", seats: 0, topicId: null };
const soon = (h: number) => K.stamp(K.clock(Date.now()) + h * HOUR);
const alerts = (n: string) => db.all("SELECT text FROM alerts WHERE user_id = ? ORDER BY id", uid(n)).map((a) => a.text as string);
const form = (over: Record<string, string> = {}) => ({ title: "Summer party", from: soon(48).slice(0, 10), "from-time": "19:00", "to-time": "22:00", place: "At the lake", body: "Bring **cake**", ...over });

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  await admin.post(`/admin/members/${uid("Mod")}/group`, { group: "3" });
});
after(() => { server.close(); server.closeAllConnections(); });

test("The calendar is off at first, and then shows itself only to those it is for", async () => {
  assert.equal((await admin.get("/calendar")).status, 404);
  assert.doesNotMatch((await admin.get("/")).text, /href="\/calendar"/);
  assert.equal((await b.Anna.post("/admin/calendar", { calendar: "all", calendarAdd: "members", timeZone: "UTC" })).status, 403);
  assert.equal((await admin.post("/admin/calendar", { calendar: "members", calendarAdd: "regular", timeZone: "Mars/Olympus" })).status, 422);
  assert.equal((await admin.post("/admin/calendar", { calendar: "members", calendarAdd: "regular", timeZone: "Europe/Berlin" })).status, 303);
  for (const p of ["/calendar", "/calendar.ics"]) { assert.equal((await guest.get(p)).status, 404); assert.equal((await b.Anna.get(p)).status, 200); }
  // New members can't add anything yet, the team can
  assert.equal((await b.Anna.get("/calendar/new")).status, 403);
  assert.equal((await b.Anna.post("/calendar/new", form())).status, 403);
  assert.equal((await b.Mod.get("/calendar/new")).status, 200);
  saveSettings({ calendar: "all", calendarAdd: "members" });
  assert.equal((await guest.get("/calendar")).status, 200);
  assert.notEqual((await guest.get("/calendar/new")).status, 200);
});

test("Days repeat as people mean it, and the clock stays the same in summer", () => {
  const days = (x: object, from = "2027-01-01", to = "2028-12-31") => { const id = K.add(1, { ...base, ...x } as any), r = K.datesOf(K.find(id)!, K.wall(from), K.wall(to)).map((d) => d.day); db.run("DELETE FROM events WHERE id = ?", id); return r; };
  assert.deepEqual(days({ starts: "2027-03-01T19:00", ends: "2027-03-01T21:00", repeats: "week", until: "2027-03-22" }), ["2027-03-01", "2027-03-08", "2027-03-15", "2027-03-22"]);
  assert.deepEqual(days({ starts: "2027-01-31", ends: "2027-01-31", allDay: true, repeats: "month" }, "2027-01-01", "2027-06-01"), ["2027-01-31", "2027-03-31", "2027-05-31"]);
  assert.deepEqual(days({ starts: "2024-02-29", ends: "2024-02-29", allDay: true, repeats: "year" }), ["2028-02-29"]);
  assert.deepEqual(days({ starts: "2027-03-01T19:00", ends: "2027-03-01T21:00", repeats: "weeks" }, "2027-06-01", "2027-07-01"), ["2027-06-07", "2027-06-21"]);
  // 19:00 in Berlin is 18:00 in winter and 17:00 in summer, and the hour that is skipped doesn't break anything
  for (const [w, real] of [["2027-01-10T19:00", "2027-01-10T18:00"], ["2027-07-10T19:00", "2027-07-10T17:00"], ["2027-03-28T03:00", "2027-03-28T01:00"]]) assert.equal(K.stamp(K.moment(K.wall(w), "Europe/Berlin")), real);
  assert.ok(Number.isFinite(K.moment(K.wall("2027-03-28T02:30"), "Europe/Berlin")));
});

test("Adding an event checks what was written", async () => {
  const day = form().from;
  for (const bad of [{ title: "ab" } as Record<string, string>, { from: "2027-02-31" }, { "to-time": "18:00" }, { to: "2020-01-01" }, { repeats: "week", until: "2020-01-01" }, { repeats: "week", to: soon(48 + 24 * 9).slice(0, 10) }, { from: "1999-01-01" }, { topic: "/topic/999" }]) assert.equal((await b.Anna.post("/calendar/new", form(bad))).status, 422, JSON.stringify(bad));
  const r = await b.Anna.post("/calendar/new", form({ title: "<b>Party</b>" }));
  const page = (await guest.get(r.location)).text;
  for (const x of [/&lt;b&gt;Party/, /<strong>cake<\/strong>/, /At the lake/, /19:00/, /Log in/]) assert.match(page, x);
  assert.match((await guest.get(`/calendar?month=${day.slice(0, 7)}`)).text, /&lt;b&gt;Party/);
  assert.match((await guest.get("/calendar?view=list")).text, /&lt;b&gt;Party/);
  // Without a time it lasts all day
  const all = await b.Anna.post("/calendar/new", form({ title: "Holiday", "from-time": "", "to-time": "", to: soon(96).slice(0, 10) }));
  const e = db.get("SELECT * FROM events WHERE title = 'Holiday'")!;
  assert.deepEqual([e.all_day, e.starts, e.ends, all.status], [1, day, soon(96).slice(0, 10), 303]);
  db.run("INSERT INTO rules (kind, pattern, action, created_at) VALUES ('word', 'casino', 'refuse', 0)");
  (await import("../src/rules.ts")).changed();
  assert.equal((await b.Anna.post("/calendar/new", form({ place: "Casino" }))).status, 422);
  // A held member adds nothing
  db.run("UPDATE users SET held = 1 WHERE id = ?", uid("Cara"));
  assert.equal((await b.Cara.post("/calendar/new", form())).status, 403);
  db.run("UPDATE users SET held = 0 WHERE id = ?", uid("Cara"));
});

test("Topics that are linked stay hidden from those who can't see them", async () => {
  await admin.post("/admin/forums/new", { type: "forum", title: "Secret" });
  const t = F.createTopic(db.value("SELECT MAX(id) FROM nodes"), 1, "Secret plans", "Text");
  assert.equal((await b.Anna.post("/calendar/new", form({ topic: `/topic/${t}` }))).status, 422);
  const at = (await admin.post("/calendar/new", form({ title: "Team evening", topic: `/topic/${t}-secret-plans` }))).location;
  assert.match((await admin.get(at)).text, /Secret plans/);
  assert.doesNotMatch((await b.Anna.get(at)).text, /Secret plans/);
});

test("Members answer for each day, and places run out", async () => {
  const id = K.add(uid("Mod"), { ...base, starts: soon(30), ends: soon(32), repeats: "week", seats: 1 }), day = soon(30).slice(0, 10), next = K.dayOf(K.wall(day) + 7 * DAY);
  assert.notEqual((await guest.post(`/event/${id}/answer`, { day, answer: "yes" })).status, 200);
  assert.equal((await b.Anna.post(`/event/${id}/answer`, { day, answer: "yes" })).status, 303);
  assert.equal((await b.Ben.post(`/event/${id}/answer`, { day, answer: "yes" })).status, 422);
  assert.equal((await b.Ben.post(`/event/${id}/answer`, { day, answer: "maybe" })).status, 303);
  assert.equal((await b.Ben.post(`/event/${id}/answer`, { day: next, answer: "yes" })).status, 303);
  assert.equal((await b.Ben.post(`/event/${id}/answer`, { day: K.dayOf(K.wall(day) + DAY), answer: "yes" })).status, 404);
  assert.match((await b.Ben.get(`/event/${id}?day=${day}`)).text, /Will be there \(1\)[\s\S]*Anna[\s\S]*1 of 1 taken|1 of 1 taken[\s\S]*Anna/);
  assert.doesNotMatch((await guest.get(`/event/${id}?day=${day}`)).text, />Anna</); // guests see only how many
  assert.equal((await b.Anna.post(`/event/${id}/answer`, { day, answer: "" })).status, 303);
  assert.equal((await b.Ben.post(`/event/${id}/answer`, { day, answer: "yes" })).status, 303);
  // One day is cancelled, the others stay
  assert.equal((await b.Anna.post(`/event/${id}/cancel`, { day })).status, 403);
  await b.Mod.post(`/event/${id}/cancel`, { day });
  assert.equal(alerts("Ben").filter((x) => x.includes("is cancelled")).length, 1);
  assert.equal((await b.Anna.post(`/event/${id}/answer`, { day, answer: "yes" })).status, 422);
  assert.equal((await b.Anna.post(`/event/${id}/answer`, { day: K.dayOf(K.wall(next) + 7 * DAY), answer: "yes" })).status, 303);
  await b.Mod.post(`/event/${id}/cancel`, { day, undo: "1" });
  assert.equal(K.dateOf(K.find(id)!, day)!.off, false);
  const over = K.add(uid("Mod"), { ...base, starts: soon(-5), ends: soon(-3) });
  assert.equal((await b.Anna.post(`/event/${over}/answer`, { day: soon(-5).slice(0, 10), answer: "yes" })).status, 422);
});

test("A reminder comes once, a day before, and not to those who only said maybe", () => {
  const id = K.add(uid("Mod"), { ...base, title: "Reading circle", starts: soon(40), ends: soon(41) }), d = K.dateOf(K.find(id)!)!, mine = () => alerts("Anna").filter((x) => x.includes("Reading circle")).length;
  K.answer(d, uid("Anna"), "yes"); K.answer(d, uid("Ben"), "maybe");
  K.remindDue(); assert.equal(mine(), 0);
  K.remindDue(Date.now() + 20 * HOUR); K.remindDue(Date.now() + 21 * HOUR); assert.equal(mine(), 1);
  assert.equal(alerts("Ben").filter((x) => x.includes("Reading circle")).length, 0);
  // Said yes only hours before: not right after that, but shortly before it begins
  const late = K.add(uid("Mod"), { ...base, title: "Late talk", starts: soon(10), ends: soon(11) }), n = () => alerts("Anna").filter((x) => x.includes("Late talk")).length;
  K.answer(K.dateOf(K.find(late)!)!, uid("Anna"), "yes");
  K.remindDue(); assert.equal(n(), 0);
  K.remindDue(Date.now() + 8 * HOUR); assert.equal(n(), 1);
});

test("Changing and deleting is for the author and the team, and those who come are told", async () => {
  const id = K.add(uid("Anna"), { ...base, title: "Walk in the park", starts: soon(50), ends: soon(51) }), day = soon(50).slice(0, 10);
  await b.Ben.post(`/event/${id}/answer`, { day, answer: "yes" });
  for (const p of ["edit", "remove", "cancel"]) assert.equal((await b.Cara.post(`/event/${id}/${p}`, form())).status, 403);
  await b.Anna.post(`/event/${id}/edit`, form({ title: "Walk in the park", from: soon(100).slice(0, 10) }));
  assert.equal(alerts("Ben").filter((x) => /Changed: .*Walk/.test(x)).length, 1);
  assert.equal(db.value("SELECT day FROM event_answers WHERE event_id = ?", id), soon(100).slice(0, 10)); // the answer moves with it
  // Reports reach the team, and members only once
  assert.equal((await b.Anna.get(`/event/${id}/report`)).status, 403);
  await b.Ben.post(`/event/${id}/report`, { reason: "Not a real walk" });
  assert.match((await b.Mod.get("/mod")).text, /Event by Anna[\s\S]*Not a real walk|Not a real walk/);
  assert.equal((await b.Mod.post(`/event/${id}/remove`, {})).status, 422);
  assert.equal((await b.Mod.post(`/event/${id}/remove`, { reason: "Advertising" })).status, 303);
  assert.ok(alerts("Anna").some((x) => /removed your event.*Advertising/.test(x)));
  assert.equal((await b.Ben.get(`/event/${id}`)).status, 404);
  assert.match((await admin.get("/admin/log")).text, /Event deleted/);
});

test("The file for other calendars has safe text, short lines and real times", async () => {
  const id = K.add(uid("Mod"), { ...base, title: "Line; with, signs\\ " + "ä".repeat(60), body: "One\n\nTwo", place: "A\r\nBEGIN:VEVENT", starts: "2027-07-10T19:00", ends: "2027-07-10T21:00" });
  const r = await guest.get(`/event/${id}/ics?day=2027-07-10`), lines = r.text.split("\r\n");
  assert.match(r.headers["content-type"], /text\/calendar/);
  assert.ok(lines.every((l) => Buffer.byteLength(l) <= 75));
  assert.ok(lines.includes("DTSTART:20270710T170000Z")); assert.equal(lines.filter((l) => l === "BEGIN:VEVENT").length, 1);
  assert.match(r.text, /SUMMARY:Line\\; with\\, signs\\\\/);
});

const answersOf = (id: number) => db.all("SELECT day, reminded FROM event_answers WHERE event_id = ? ORDER BY day, user_id", id).map((x) => [x.day, x.reminded]);
const input = (id: number, over: object = {}) => { const e = K.find(id)!; return { title: e.title, place: e.place, body: e.body, starts: e.starts, ends: e.ends, allDay: !!e.all_day, repeats: e.repeats, until: e.repeat_until, seats: e.seats, topicId: e.topic_id, ...over }; };
const edit = (id: number, over: object) => K.change(K.find(id)!, input(id, over), uid("Mod"));

test("An event that stops repeating keeps the answers for its day, and can be edited again and again", () => {
  const id = K.add(uid("Mod"), { ...base, title: "Choir", starts: soon(30), ends: soon(31), repeats: "week" }), day = soon(30).slice(0, 10), next = K.dayOf(K.wall(day) + 7 * DAY);
  for (const d of [day, next]) K.answer(K.dateOf(K.find(id)!, d)!, uid("Anna"), "yes");
  edit(id, { repeats: "" });
  assert.deepEqual(answersOf(id), [[day, 0]]);
  // Forums that already have answers for several days, from before this was repaired
  db.run("INSERT INTO event_answers VALUES (?, ?, ?, 'yes', 0, 0)", id, "2020-01-01", uid("Anna"));
  edit(id, { title: "Big choir" });
  assert.deepEqual(answersOf(id), [[day, 0]]);
});

test("Only a new time starts the reminder over", () => {
  const id = K.add(uid("Mod"), { ...base, title: "Quiz", starts: soon(60), ends: soon(61) });
  K.answer(K.dateOf(K.find(id)!)!, uid("Anna"), "yes");
  db.run("UPDATE event_answers SET reminded = 1 WHERE event_id = ?", id);
  edit(id, { body: "A typo less" });
  assert.deepEqual(answersOf(id), [[soon(60).slice(0, 10), 1]]);
  edit(id, { starts: soon(90), ends: soon(91) });
  assert.deepEqual(answersOf(id), [[soon(90).slice(0, 10), 0]]);
});

test("A cancelled day stays cancelled when the event stops repeating, until it takes place after all", async () => {
  const add = () => K.add(uid("Mod"), { ...base, title: "Market", starts: soon(30), ends: soon(31), repeats: "week" }), day = soon(30).slice(0, 10), off = (id: number) => K.dateOf(K.find(id)!)!.off;
  const id = add();
  K.callOff(K.find(id)!, uid("Mod"), day);
  edit(id, { repeats: "" });
  assert.equal(off(id), true);
  edit(id, { starts: soon(90), ends: soon(91) }); // moving it doesn't bring it back
  assert.equal(off(id), true);
  await b.Mod.post(`/event/${id}/cancel`, { undo: "1" });
  assert.equal(off(id), false);
  // The same with a day that was stored before this was repaired
  const old = add();
  db.run("UPDATE events SET repeats = '' WHERE id = ?", old);
  db.run("INSERT INTO events_off VALUES (?, ?)", old, day);
  assert.equal(off(old), true);
  await b.Mod.post(`/event/${old}/cancel`, { undo: "1" });
  assert.equal(off(old), false);
});

test("Those who come to an event that is going on hear that it is cancelled", async () => {
  const id = K.add(uid("Mod"), { ...base, title: "Festival", starts: soon(-50), ends: soon(40) }), done = K.add(uid("Mod"), { ...base, title: "Matinee", starts: soon(-50), ends: soon(-49) });
  assert.equal(K.answer(K.dateOf(K.find(id)!)!, uid("Anna"), "yes"), "");
  db.run("INSERT INTO event_answers VALUES (?, ?, ?, 'yes', 0, 0)", done, soon(-50).slice(0, 10), uid("Anna"));
  await b.Mod.post(`/event/${id}/cancel`, {});
  assert.equal(alerts("Anna").filter((x) => /Festival.*is cancelled/.test(x)).length, 1);
  await b.Mod.post(`/event/${done}/remove`, {});
  assert.equal(alerts("Anna").filter((x) => x.includes("Matinee")).length, 0);
});

test("An event that began years ago can be changed, but not moved to another day so long ago", async () => {
  const year = new Date().getUTCFullYear() - 3, id = K.add(uid("Mod"), { ...base, title: "Old circle", starts: `${year}-10-02T19:00`, ends: `${year}-10-02T21:00`, repeats: "week" });
  const send = (from: string) => b.Mod.post(`/event/${id}/edit`, form({ title: "Old circle", from, repeats: "week", place: "New place" }));
  assert.equal((await send(`${year}-10-02`)).status, 303);
  assert.equal(K.find(id)!.place, "New place");
  assert.equal((await send(`${year}-10-03`)).status, 422);
});

test("An event that is over shows the last day it took place", () => {
  const from = K.wall(soon(0).slice(0, 10)) - 200 * DAY, day = (n: number) => K.dayOf(from + n * 7 * DAY), id = K.add(uid("Mod"), { ...base, starts: day(0) + "T19:00", ends: day(0) + "T20:00", repeats: "week", until: day(9) });
  assert.equal(K.dateOf(K.find(id)!)!.day, day(9));
  db.run("INSERT INTO events_off VALUES (?, ?)", id, day(9));
  assert.equal(K.dateOf(K.find(id)!)!.day, day(8));
});

test("Events that repeat leave room for others on the first page", async () => {
  const { nextEvents } = await import("../src/routes/calendar.ts");
  db.run("DELETE FROM events");
  for (const title of ["Weekly one", "Weekly two", "Weekly three"]) K.add(uid("Mod"), { ...base, title, starts: soon(30), ends: soon(31), repeats: "week" });
  K.add(uid("Mod"), { ...base, title: "Far away", starts: soon(80 * 24), ends: soon(80 * 24 + 1) });
  const text = String(nextEvents({ access: { user: db.get("SELECT * FROM users WHERE username = 'Mod'") } } as any));
  for (const x of ["Weekly one", "Weekly two", "Weekly three", "Far away"]) assert.equal(text.split(x).length, 2, x);
});

test("Without an end, the calendar file names none", async () => {
  const id = K.add(uid("Mod"), { ...base, starts: "2027-07-10T19:00", ends: "2027-07-10T19:00" }), text = (await guest.get(`/event/${id}/ics?day=2027-07-10`)).text;
  assert.match(text, /DTSTART:20270710T170000Z/);
  assert.doesNotMatch(text, /DTEND/);
});

test("Many who aren't due yet don't hold up the reminder of somebody who is", () => {
  const many = Array.from({ length: 201 }, (_, i) => db.run("INSERT INTO users (username, username_key, email, pass_hash, created_at, last_seen_at) VALUES (?, ?, ?, '', 0, 0)", `Many${i}`, `many${i}`, `many${i}@mail.example`).id);
  const first = K.add(uid("Mod"), { ...base, title: "Soon", starts: soon(5), ends: soon(6) }), second = K.add(uid("Mod"), { ...base, title: "Later", starts: soon(6), ends: soon(7) });
  const say = (id: number, user: number, at: number) => db.run("INSERT INTO event_answers VALUES (?, ?, ?, 'yes', ?, 0)", id, K.find(id)!.starts.slice(0, 10), user, at);
  for (const u of many) say(first, u, Date.now());
  say(second, uid("Ben"), Date.now() - 5 * DAY);
  K.remindDue();
  assert.equal(alerts("Ben").filter((x) => x.includes("Later")).length, 1);
  assert.equal(db.value("SELECT COUNT(*) FROM event_answers WHERE event_id = ? AND reminded = 1", first), 0);
});

test("Export and deletion cover events and answers", async () => {
  const cara = () => db.get("SELECT * FROM users WHERE username = 'Cara'")!, id = K.add(uid("Cara"), { ...base, title: "Cara's day", starts: soon(60), ends: soon(61) }), u = cara();
  K.answer(K.dateOf(K.find(id)!)!, u.id, "yes");
  const x = exportUser(u) as any;
  assert.deepEqual([x.events[0].title, x.answers_to_events[0].answer], ["Cara's day", "yes"]);
  await deleteUser(u, true);
  assert.deepEqual([db.value("SELECT COUNT(*) FROM events WHERE user_id = ?", u.id), db.value("SELECT COUNT(*) FROM event_answers WHERE user_id = ?", u.id)], [0, 0]);
});
