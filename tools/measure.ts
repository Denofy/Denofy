/**
 * Measures the forum with a lot of content. Fills an empty database once, then measures the pages. Never use it with the database of your forum.
 * DATABASE_URL=postgres://… node tools/measure.ts [posts]
 */
import { mkdtempSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Worker } from "node:worker_threads";

const POSTS = Number(process.argv[2] ?? 1_000_000);
if (!process.env.DATABASE_URL || !POSTS) { console.error("Usage: DATABASE_URL=postgres://… node tools/measure.ts [posts]"); process.exit(1); }
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "denofy-measure-")); process.env.BACKUP_DIR = "off"; process.env.GUEST_LIMIT = "0";
const { isEmpty, load } = await import("../src/load.ts"), { migrations } = await import("../src/migrations.ts"), { renderMarkdown } = await import("../src/markdown.ts");
const { connect } = await import("../src/db-driver.ts");
const MEMBERS = Math.max(100, Math.round(POSTS / 20)), FORUMS = 30;

// The same numbers in every run
let seed = 42;
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
/** Few items are common, most are rare, as in real forums and languages. */
const skewed = (n: number) => Math.floor(n * random() ** 3);

if (await isEmpty()) {
  const start = performance.now(), syllables = "ba be bi bo bu da de di do du ka ke ki ko ku la le li lo lu ma me mi mo mu na ne ni no nu ra re ri ro ru sa se si so su ta te ti to tu".split(" ");
  const words = Array.from({ length: 40_000 }, (_, i) => { let w = "", n = i + 45; while (n) { w += syllables[n % 45]; n = Math.floor(n / 45); } return w; });
  const text = (n: number) => Array.from({ length: n }, () => words[skewed(words.length)]).join(" ");
  const began = Date.now() - 5 * 365 * 86_400_000, time = (i: number) => Math.round(began + (i / POSTS) * 5 * 365 * 86_400_000);
  type Part = import("../src/backup-files.ts").Part;
  const part = (table: string, columns: string, rows: Part["rows"]): Part => ({ table, columns: columns.split(" "), rows }), count = <T>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i + 1));
  async function* parts(): AsyncGenerator<Part> {
    yield part("groups", "id name is_staff is_admin builtin file_mb quota_mb", [[1, "Guests", 0, 0, 1, 0, 0], [2, "Members", 0, 0, 1, 8, 200], [3, "Moderators", 1, 0, 1, 25, 2000], [4, "Administrators", 1, 1, 1, 25, 2000]]);
    yield part("users", "id username username_key email pass_hash group_id created_at last_seen_at email_verified_at", count(MEMBERS, (i) => [i, `Member${i}`, `member${i}`, `m${i}@mail.example`, "x", i === 1 ? 4 : 2, began, Date.now(), 1]));
    yield part("nodes", "id parent_id type title position", count(FORUMS, (i) => [i, i % 6 === 1 ? null : i - ((i - 1) % 6), i % 6 === 1 ? "category" : "forum", `Forum ${i}`, i]));
    const forums = count(FORUMS, (i) => i).filter((i) => i % 6 !== 1);
    yield part("permissions", "node_id group_id view topic reply moderate", forums.flatMap((i) => [1, 2].map((g) => [i, g, 1, g - 1, g - 1, 0])));
    yield part("labels", "id name color", count(5, (i) => [i, `Label ${i}`, i]));
    const topics: { id: number; forum: number; by: number; title: string; from: number; first: number; last: number; at: number; user: number; count: number }[] = [], labels: Part["rows"] = [];
    for (let i = 0; i < POSTS; i += 5000) {
      const posts: Part["rows"] = [], found: Part["rows"] = [];
      for (let k = i; k < Math.min(POSTS, i + 5000); k++) {
        const user = 1 + skewed(MEMBERS), at = time(k), body = `${text(8 + Math.floor(random() * 50))}\n\n${text(20)}`, isNew = k === 0 || random() < 0.08, id = k + 1;
        let t = isNew ? undefined : topics[Math.max(0, topics.length - 1 - (random() < 0.003 ? 0 : skewed(Math.min(topics.length, 5000))))], title = "";
        if (random() < 0.1 && !isNew) t = topics[0]; // one very long topic
        if (!t) {
          title = text(5);
          t = { id: topics.length + 1, forum: forums[skewed(forums.length)], by: user, title, from: at, first: id, last: id, at, user, count: -1 };
          topics.push(t);
          if (random() < 0.3) labels.push([t.id, 1 + Math.floor(random() * 5)]);
        }
        posts.push([id, t.id, user, body, renderMarkdown(body, () => undefined).html, at]); found.push([id, title, body]);
        t.last = id; t.at = at; t.user = user; t.count++;
      }
      yield part("posts", "id topic_id user_id body html created_at", posts);
      yield part("post_search", "post_id title body", found);
      process.stdout.write(`\r${Math.min(POSTS, i + 5000).toLocaleString("en")} posts`);
    }
    for (let i = 0; i < topics.length; i += 5000) yield part("topics", "id forum_id user_id title created_at first_post_id last_post_id last_post_at last_user_id reply_count solution_id", topics.slice(i, i + 5000).map((t) => [t.id, t.forum, t.by, t.title, t.from, t.first, t.last, t.at, t.user, t.count, t.count > 2 && t.id % 4 === 0 ? t.last : null]));
    yield part("topic_labels", "topic_id label_id", labels);
  }
  await load({ head: { schema: migrations.length, steps: [] }, parts }, { keep: false });
  console.log(`\nFilled in ${Math.round((performance.now() - start) / 1000)} s`);
}

const { server } = await import("../src/app.ts"), { db } = await import("../src/db.ts");
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const { startSession } = await import("../src/auth.ts"), { searches } = await import("../src/routes/forums.ts");
const long = db.get("SELECT id, reply_count FROM topics ORDER BY reply_count DESC LIMIT 1")!, busy = db.value("SELECT forum_id FROM topics GROUP BY forum_id ORDER BY COUNT(*) DESC LIMIT 1");
const recent = db.value("SELECT id FROM topics ORDER BY last_post_id DESC LIMIT 1"), author = db.value("SELECT u.username FROM posts p JOIN users u ON u.id = p.user_id GROUP BY u.id ORDER BY COUNT(*) DESC LIMIT 1");
const word = (at: number) => { let n = at + 45, w = ""; const y = "ba be bi bo bu da de di do du ka ke ki ko ku la le li lo lu ma me mi mo mu na ne ni no nu ra re ri ro ru sa se si so su ta te ti to tu".split(" "); while (n) { w += y[n % 45]; n = Math.floor(n / 45); } return w; };
const pages: [string, string][] = [
  ["First page", "/"], ["Forum", `/forum/${busy}`], ["Forum, page 200", `/forum/${busy}?page=200`], ["Topic", `/topic/${recent}`], ["Longest topic", `/topic/${long.id}`], ["Longest topic, last page", `/topic/${long.id}?page=${Math.ceil((long.reply_count + 1) / 20)}`],
  ["Latest", "/new"], ["Members", "/members"], ["Profile", "/member/1"],
  ["Search, rare word", `/search?q=${word(30_000)}`], ["Search, common word", `/search?q=${word(0)}`], ["Search, two common words", `/search?q=${word(0)}+${word(1)}`], ["Search, common word, newest", `/search?q=${word(0)}&sort=new`],
  ["Search, all filters", `/search?q=${word(0)}&author=${author}&label=1&state=solved&from=2020-01-01`], ["Search, author only", `/search?author=${author}`],
];
const forAdmins: [string, string][] = [["Statistics, 30 days", "/admin/stats"], ["Statistics, 12 months", "/admin/stats?range=365"]];
const cookies = [["guest", ""], ["member", `sid=${startSession(2)}`], ["administrator", `sid=${startSession(1)}`]];
const size = Number(db.value(db.kind === "postgres" ? "SELECT pg_database_size(current_database())" : "SELECT SUM(data_length + index_length) FROM information_schema.tables WHERE table_schema = DATABASE()"));
console.log(`\n${db.kind}, ${db.value("SELECT COUNT(*) FROM posts").toLocaleString("en")} posts, ${db.value("SELECT COUNT(*) FROM topics").toLocaleString("en")} topics, ${db.value("SELECT COUNT(*) FROM users").toLocaleString("en")} members, database ${(size / 1e9).toFixed(1)} GB, longest topic ${long.reply_count.toLocaleString("en")} replies`);
console.log(`Node ${process.version}, ${cpus()[0].model}\n\n| Page | Who | First | Median | Slowest of the rest |\n| --- | --- | ---: | ---: | ---: |`);
for (const [who, cookie] of cookies) for (const [name, path] of who === "administrator" ? [...pages, ...forAdmins] : pages) {
  const times: number[] = []; let status = 0; searches.clear("m1"); searches.clear("m2");
  for (let i = 0; i < 7; i++) { const s = performance.now(), r = await fetch(base + path, { headers: cookie ? { cookie } : {} }); await r.text(); times.push(performance.now() - s); status = r.status; if (times.reduce((a, b) => a + b) > 1500) break; }
  const rest = times.slice(1).sort((a, b) => a - b), ms = (n: number | undefined) => n === undefined ? "" : `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;
  console.log(`| ${name}${status === 200 ? "" : ` (${status})`} | ${who} | ${ms(times[0])} | ${ms(rest[Math.floor(rest.length / 2)])} | ${ms(rest.at(-1))} |`);
}

/* Many at once. Each visitor opens the next page as soon as the last one is there, which nobody does who reads. In a thread of its own, or they would wait for themselves. */
const visitors = `const { workerData: w, parentPort } = require("node:worker_threads"), times = [], ends = Date.now() + w.ms; let bad = 0;
const one = async (i) => { for (let n = i; Date.now() < ends; n += 7) { const s = performance.now(), r = await fetch(w.base + w.paths[n % w.paths.length], { headers: w.cookies[i] ? { cookie: w.cookies[i] } : {} }); await r.text(); times.push(performance.now() - s); if (r.status !== 200) bad++; } };
Promise.all(w.cookies.map((_, i) => one(i))).then(() => parentPort.postMessage({ times, bad }));`;
const usual = [...pages.slice(0, 5).map(([, path]) => path), "/new", "/member/1", ...db.all("SELECT id FROM topics ORDER BY last_post_id DESC LIMIT 12").map((t) => `/topic/${t.id}`)], ms = 6000;
console.log("\n| At once | Pages | Pages a second | Median | 95 of 100 within | Slowest | Not answered |\n| ---: | --- | ---: | ---: | ---: | ---: | ---: |");
for (const [what, paths] of [["usual pages", usual], ["one in twenty a search", [...usual, `/search?q=${word(0)}`]]] as const) for (const many of [1, 20, 50]) {
  // Every second one is a member
  const { times, bad } = await new Promise<{ times: number[]; bad: number }>((ok, no) => new Worker(visitors, { eval: true, workerData: { base, paths, ms, cookies: Array.from({ length: many }, (_, i) => i % 2 ? `sid=${startSession(i + 2)}` : "") } }).once("message", ok).once("error", no));
  times.sort((a, b) => a - b); const at = (part: number) => `${Math.round(times[Math.min(times.length - 1, Math.floor(times.length * part))])} ms`;
  console.log(`| ${many} | ${what} | ${Math.round(times.length / ms * 1000)} | ${at(0.5)} | ${at(0.95)} | ${at(1)} | ${bad} |`);
}
server.close(); server.closeAllConnections(); db.close(); process.exit(0);
