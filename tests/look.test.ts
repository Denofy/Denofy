/** How the forum looks: folded parts, light and dark, lists with the reader's own picture. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const { signups } = await import("../src/auth.ts");
const { saveSettings, settings } = await import("../src/settings.ts");
const { countOnline } = await import("../src/who.ts");
const { renderMarkdown } = await import("../src/markdown.ts");
const { hang } = await import("../src/views/layout.ts");

const PW = "a-long-test-password", names = ["Anna", "Ben", "Cara"] as const;
const admin = new Browser(), guest = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
let open = 0, secret = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  const all = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"].map((r) => [`r-${r}`, "on"]));
  const group = db.run("INSERT INTO nodes (type, title, position) VALUES ('category', 'Workshop', 9)").id;
  await admin.post("/admin/forums/new", { type: "forum", title: "Wood", parent: String(group), ...all });
  await admin.post("/admin/forums/new", { type: "forum", title: "Secret" });
  [open, secret] = ["Wood", "Secret"].map((t) => db.value("SELECT id FROM nodes WHERE title = ?", t) as number);
});
after(() => { server.close(); server.closeAllConnections(); });

test("Themes can't hide that they load something from elsewhere", async () => {
  const { loadsForeign } = await import("../src/themes.ts"), rule = "body{background:url(http://evil.example/x)}";
  for (const css of [rule, `a{content:"/*\n}${rule}/*"*/`, `a{content:'/*\n}${rule}/*'*/`, `a{b:url(x\\)/*)}${rule}/**/`, `a{b:u\\72l(/*)}${rule}/**/`, "@im\\port 'x';", 'a{b:image-set("//evil.example/x" 1x)}']) assert.ok(loadsForeign(css), css);
  // Some addresses of the forum lead to other sites
  const away = "/picture?url=https%3A%2F%2Fevil.example%2Fx";
  for (const css of [`a{b:url("${away}")}`, `a{b:url(${away})}`, "a{b:url(download/3)}", `a{b:u\\72l( '\\2fpicture?url=x')}`, `a{b:url(/static/../picture?url=x)}`, `a{b:url("/static/)/%2E./picture?url=x")}`, `a{b:image-set("${away}" 1x)}`, `a{--x:"picture?url=x";b:image-set(var(--x) 1x)}`, `a{b:src("${away}")}`]) assert.ok(loadsForeign(css), css);
  for (const css of ["a{b:url(/ext/fun/x.png)}", "a{b:url( '/file/abc.png' )}", "a{b:url(#x)}", 'a{b:url("/asset/logo")}', 'a[href^="/download/"]{color:red}']) assert.ok(!loadsForeign(css), css);
  for (const css of ["", "/* MIT, https://example.org (thanks) */ a{b:url(/static/x.svg)}", 'a{content:"/* hello"} b{color:red}', "a{b:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E\")}"]) assert.ok(!loadsForeign(css), css);
});

test("Visitors find the way to a new topic where members can write", async () => {
  assert.match((await guest.get(`/forum/${open}`)).text, new RegExp(`class="btn" href="/new-topic\\?forum=${open}"`)); assert.match((await guest.get(`/new-topic?forum=${open}`)).location, /^\/login\?next=/);
  db.run("UPDATE permissions SET topic = 0 WHERE node_id = ? AND group_id = 2", open); assert.doesNotMatch((await guest.get(`/forum/${open}`)).text, /href="\/new-topic/);
  db.run("UPDATE permissions SET topic = 1 WHERE node_id = ? AND group_id = 2", open);
});

test("Folded parts stay folded, and a strange cookie changes nothing", async () => {
  const part = db.value("SELECT parent_id FROM nodes WHERE id = ?", open);
  const state = async () => new RegExp(`data-fold="${part}"( open)?>`).exec((await guest.get("/")).text);
  assert.equal((await state())![1], " open");
  guest.jar.set("folded", `x.${part}.999`); assert.equal((await state())![1], undefined);
  guest.jar.set("folded", '"><script>'); const text = (await guest.get("/")).text; assert.doesNotMatch(text, /"><script>/);
  guest.jar.delete("folded");
});

test("Light and dark can be chosen from every page", async () => {
  assert.match((await guest.get("/members")).text, /data-theme="auto"/);
  assert.equal((await guest.post("/look", { look: "dark", back: "/members?sort=new" })).location, "/members?sort=new");
  assert.match((await guest.get("/")).text, /data-theme="dark"/);
  await guest.post("/look", { look: "pink", back: "/" }); assert.match((await guest.get("/")).text, /data-theme="dark"/);
  assert.equal((await guest.post("/look", { look: "auto", back: "//evil.example" })).location, "/");
  assert.match((await guest.get("/")).text, /data-theme="auto"/);
  guest.jar.set("look", '"onload="x'); assert.match((await guest.get("/")).text, /data-theme="auto"/); guest.jar.delete("look");
  // Members keep it with their account
  await b.Anna.post("/look", { look: "light", back: "/" });
  assert.equal(db.value("SELECT theme FROM users WHERE id = ?", uid("Anna")), "light");
  assert.match((await b.Anna.get("/")).text, /data-theme="light"/);
});

test("The highest number of members at once is kept", () => {
  db.run("UPDATE users SET last_seen_at = ?", Date.now()); countOnline();
  const most = settings().onlineMost; assert.equal(most, "4");
  db.run("UPDATE users SET last_seen_at = 1"); countOnline(); assert.equal(settings().onlineMost, most);
});

test("Lists show where the reader has replied, and only to them", async () => {
  const t = F.createTopic(open, uid("Anna"), "Bench", "Which wood?"), r = F.createReply(db.get("SELECT * FROM topics WHERE id = ?", t)!, uid("Ben"), "Beech", false);
  const row = async (who: Browser) => /<li class="topic[^]*?<\/li>/.exec((await who.get(`/forum/${open}`)).text)![0];
  assert.match(await row(b.Ben), /You replied here/);
  for (const who of [b.Anna, b.Cara, guest]) assert.doesNotMatch(await row(who), /You replied here/);
  db.run("UPDATE posts SET deleted_at = 1 WHERE id = ?", r); assert.doesNotMatch(await row(b.Ben), /You replied here/);
});

test("Members can be sorted, and pages can be wide", async () => {
  const order = async (q: string) => [...(await guest.get(`/members${q}`)).text.matchAll(/class="user[^"]*"[^>]*>(\w+)<\/a>/g)].map((m) => m[1]);
  assert.deepEqual(await order("?sort=name"), ["Anna", "Ben", "Boss", "Cara"]);
  assert.deepEqual(await order("?sort=new"), ["Cara", "Ben", "Anna", "Boss"]);
  assert.equal((await guest.get("/members?sort=;DROP")).status, 200);
  await admin.post("/admin/style", { width: "wide" }); assert.match((await guest.get("/style.css")).text, /--page: 1440px/);
  await admin.post("/admin/style", { width: "9999px}" }); assert.doesNotMatch((await guest.get("/style.css")).text, /--page/);
});

test("The administration has its own frame, with one part of the menu open", async () => {
  const home = (await admin.get("/admin")).text, settings = (await admin.get("/admin/settings")).text, forum = (await admin.get("/")).text;
  assert.match(settings, /<body[^>]*data-area="admin"/); assert.doesNotMatch(settings, /<footer class="wrap/); assert.match(settings, /action="\/admin\/search"/);
  assert.doesNotMatch(forum, /data-area="admin"/); assert.match(forum, /action="\/search"/);
  const nav = /<nav class="side admin-nav"[\s\S]*?<\/nav>/.exec(settings)![0], open = [...nav.matchAll(/<details class="group[^"]*"([^>]*)>/g)];
  assert.ok(open.length >= 5); assert.equal(open.filter((m) => m[1].includes("open")).length, 1); assert.match(nav, /<a href="\/admin\/settings" aria-current="page"/);
  assert.match(settings, /class="savebar"[\s\S]*data-unsaved hidden/);
  for (const href of ["/admin/members", "/admin/announcements", "/admin/settings"]) assert.match(home, new RegExp(`class="doorway"[\\s\\S]*href="${href}"`));
  assert.equal((await b.Anna.get("/admin")).status, 403);
});

test("The overview shows what waits first, and the way of the numbers as decoration only", async () => {
  F.createTopic(open, uid("Anna"), "Trend", "Something new today"); const home = (await admin.get("/admin")).text;
  assert.ok(home.indexOf('class="panel box todo"') > 0 && home.indexOf('class="panel box todo"') < home.indexOf('class="doorway"'));
  const cards = /<ul class="kpis">[\s\S]*?<\/ul>/.exec(home)![0]; assert.equal(cards.match(/<b data-roll>[\d.,]+<\/b>/g)?.length, 4);
  const trends = cards.match(/<svg class="trend"[^>]*>/g) ?? []; assert.ok(trends.length > 0); for (const x of trends) assert.match(x, /aria-hidden="true"/);
  assert.doesNotMatch(cards, /NaN|undefined|Infinity/); assert.doesNotMatch(home, /<[^>]+ style="/, "the security policy would block it");
});

test("Settings with a few short answers show them side by side, and the search still finds them", async () => {
  const page = async (part = "join") => (await admin.get(`/admin/settings/${part}`)).text, on = async (name: string) => new RegExp(`<input type="radio" name="${name}" value="([^"]*)" id="f-${name}" checked>`).exec(await page(name === "signatures" ? "posts" : "join"))?.[1];
  assert.equal(await on("registration"), "1"); assert.match(await page(), /<label for="f-registration">Registration<\/label><span class="seg choice" role="radiogroup" aria-label="Registration">/);
  assert.match(await page("guard"), /<select id="f-staff2fa"/, "long answers stay a list");
  const now = settings().signatures; saveSettings({ signatures: "0" }); assert.equal(await on("signatures"), "0"); saveSettings({ signatures: now });
  assert.match((await admin.get("/admin/search?q=invitation")).text, /href="\/admin\/settings\/join#f-registration"/, "by its answers, too");
});

test("Forms for something new are folded up, unless the list is empty or something was wrong", async () => {
  const adder = async () => /<details class="adder"([^>]*)>/.exec((await admin.get("/admin/labels")).text)![1].trim();
  db.run("DELETE FROM labels"); assert.equal(await adder(), "open");
  await admin.post("/admin/labels", { name: "Question", color: "1" }); assert.equal(await adder(), "");
  assert.match((await admin.post("/admin/labels", { name: "", color: "1" })).text, /<details class="adder" open>/);
});

test("Messages about something that worked get a tick, others don't", async () => {
  const t = F.createTopic(open, uid("Ben"), "Which glue?", "For oak") as any, id = Number(t.id ?? t);
  await b.Anna.post(`/topic/${id}/reply`, { body: "Wood glue" });
  const answer = db.value("SELECT MAX(id) FROM posts WHERE topic_id = ?", id) as number, page = async () => (await b.Ben.get(`/topic/${id}`)).text;
  await b.Ben.post(`/post/${answer}/solution`); assert.match(await page(), /data-flash="done">Marked as the solution\.</);
  assert.doesNotMatch(await page(), /data-flash/);
  await b.Ben.post(`/post/${answer}/solution`); assert.doesNotMatch(await page(), /data-flash/);
  await b.Ben.post(`/post/${answer}/bookmark`, {});
  assert.match((await b.Ben.get("/bookmarks")).text, new RegExp(`action="/post/${answer}/bookmark/delete" data-away="li"`));
  await b.Ben.post(`/post/${answer}/bookmark/delete`); assert.match(await page(), /data-flash>Bookmark deleted\.</);
});

test("Small forms name the part of the page they belong to, and it is there afterwards", async () => {
  const t = F.createTopic(open, uid("Ben"), "Bench", "Which wood?") as any, id = Number(t.id ?? t), post = db.value("SELECT id FROM posts WHERE topic_id = ?", id) as number, at = `/topic/${id}`;
  const page = async () => (await b.Anna.get(at)).text, before = await page();
  assert.ok(before.includes(`action="/post/${post}/react" class="reactions" data-live="#p${post} .reactions"`)); assert.match(before, new RegExp(`id="p${post}"`));
  assert.match(before, /action="\/topic\/\d+\/follow" data-live="\[action\$=&#39;\/follow&#39;\]"|action="\/topic\/\d+\/follow" data-live="\[action\$='\/follow'\]"/);
  await b.Anna.post(`${at}/follow`, {}); assert.match(await page(), /<p class="note ok" role="status" data-flash>/);
  assert.match((await b.Anna.get(`/forum/${open}`)).text, new RegExp(`data-watch="forum-${open}"[\\s\\S]*data-live="\\[data-watch=forum-${open}\\]"`));
});

test("One's own settings belong together", async () => {
  for (const path of ["/account", "/account/security", "/account/notifications", "/account/privacy", "/account/name", "/account/keys"]) {
    const text = (await b.Anna.get(path)).text;
    assert.equal(text.match(/<h1[ >]/g)?.length, 1, path); assert.match(text, new RegExp(`<nav class="tabs" aria-label="Your settings">[\\s\\S]*<a href="${path}" aria-current="page"`), path);
  }
});

test("Profiles and bookmarks show plain text, not Markdown", async () => {
  F.createTopic(open, uid("Cara"), "Marks", "Some **bold** words and a [link](https://example.org)");
  const p = db.value("SELECT p.id FROM posts p JOIN topics t ON t.id = p.topic_id WHERE t.title = 'Marks'") as number;
  await b.Anna.post(`/post/${p}/bookmark`, {});
  for (const path of [`/member/${uid("Cara")}`, "/bookmarks"]) { const text = (await b.Anna.get(path)).text; assert.match(text, /Some bold words and a link/, path); assert.doesNotMatch(text, /\*\*bold/, path); }
});

test("What doesn't fit into the menu at the top is under \"More\"", async () => {
  const labels = ["Our workshop in town", "Tools to borrow", "Opening hours", "Price list"], before = settings().name;
  const seen = async () => { const nav = /<nav class="main"[\s\S]*?<\/nav>/.exec((await guest.get("/")).text)![0], [strip, rest] = nav.split("</div>"); return { strip, rest: rest! + nav.split("</div>").slice(2).join("") }; };
  saveSettings({ menuLinks: labels.map((l, i) => `${l} | /page/${i}`).join("\n") });
  const short = await seen(), room = [...short.strip!.matchAll(/>([^<]+)<\/a>/g)].reduce((sum, m) => sum + m[1]!.length * 8 + 28, 0);
  assert.ok(room <= 590, `${room}`); for (const l of labels) assert.ok((short.strip + short.rest).includes(l), l); assert.match(short.rest, /Price list/);
  saveSettings({ name: "The friends of old wood and tools" }); assert.ok((await seen()).strip!.split("</a>").length < short.strip!.split("</a>").length);
  saveSettings({ name: before, menuLinks: "" });
});

test("Movement is only for devices that didn't ask for less of it", () => {
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // Everything outside of the blocks for “no-preference”, by counting brackets
  let rest = "", at = 0;
  for (const head = /@media \(prefers-reduced-motion: no-preference\) \{/g; ;) {
    head.lastIndex = at;
    const m = head.exec(css);
    if (!m) { rest += css.slice(at); break; }
    rest += css.slice(at, m.index);
    let depth = 1; at = head.lastIndex;
    while (depth) { const ch = css[at++]; assert.ok(ch, "a block is never closed"); depth += ch === "{" ? 1 : ch === "}" ? -1 : 0; }
  }
  assert.ok(rest.length < css.length);
  assert.doesNotMatch(rest, /@keyframes|[{;\s]animation(-name)?:/);
  assert.match(rest, /@media \(prefers-reduced-motion: reduce\) \{ \*, ::before, ::after \{ transition: none !important; \} \}/);
});

test("Moving a forum answers with the list that the script puts in place", async () => {
  await admin.post("/admin/forums/new", { type: "forum", title: "Metal" });
  const metal = db.value("SELECT id FROM nodes WHERE title = 'Metal'") as number, order = (s: string) => [...s.matchAll(/data-node="(\d+)"/g)].map((m) => Number(m[1]));
  const before = order((await admin.get("/admin/forums")).text), r = await admin.post(`/admin/forums/${metal}/move`, { place: "0" });
  assert.equal(r.status, 303); assert.equal(r.location, "/admin/forums");
  const page = (await admin.get(r.location)).text;
  assert.match(page, /class="panel tree"/); assert.match(page, new RegExp(`action="/admin/forums/${metal}/move"[^>]*>.*?name="to" value="down"`, "s"));
  assert.equal(order(page)[0], metal); assert.notDeepEqual(order(page), before);
});

test("New posts are put into the list, not below the page: the body carries data-posts, too", async () => {
  assert.match((await guest.get("/")).text, /<body[^>]* data-posts="/);
  assert.doesNotMatch(readFileSync(new URL("../public/app.js", import.meta.url), "utf8"), /querySelector\("\[data-posts\]"\)/);
});

test("Fields show where one is with a line, which stays when the system sets the colours", () => {
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /(input|textarea)[^{}]*:focus[^{}]*\{[^}]*outline: 0/);
  assert.doesNotMatch(css, /\dvh\b/, "heights are in svh or dvh, so that nothing hides behind the bars of a phone");
});

test("Quotation marks at the start hang outside", () => {
  const render = (s: string) => renderMarkdown(s, () => undefined);
  assert.match(render("> “Measure twice”\n>\n> cut once").html, /<blockquote><p class="hang">“Measure twice”<\/p>\n<p>cut once<\/p>/);
  assert.match(render('> "Measure twice"').html, /<p class="hang">&quot;/); assert.doesNotMatch(render("“Not in a quote”").html, /hang/);
  assert.equal(String(hang("“Yes”")), ' class="hang"'); assert.equal(hang("No “quote”"), false);
});

test("A topic has one menu, and only the team finds the tools to moderate in it", async () => {
  const id = F.createTopic(open, uid("Anna"), "One menu", "Text"), title = async (x: Browser) => /<div class="title">[\s\S]*?<div class="thread/.exec((await x.get(`/topic/${id}`)).text)![0];
  const forTeam = await title(admin), forAnna = await title(b.Anna);
  for (const html of [forTeam, forAnna]) { assert.equal(html.match(/<details class="menu">/g)?.length, 1); assert.match(html, new RegExp(`/topic/${id}/print`)); }
  assert.match(forTeam, new RegExp(`action="/topic/${id}/moderate"`)); assert.doesNotMatch(forAnna, /\/moderate"/);
});
