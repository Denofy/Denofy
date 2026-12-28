/** The page for moderators: everything that waits for a decision, in tabs, and the log. */
import { tr } from "../i18n.ts";
import { forbidden, get, notFound, post, type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { idList } from "../access.ts";
import * as Cases from "../cases.ts";
import * as F from "../forum.ts";
import * as M from "../moderation.ts";
import * as Rep from "../reports.ts";
import * as T from "../team.ts";
import { fmt } from "../util.ts";
import { layout, topicRows, userLink, when } from "../views/layout.ts";
import { SHOWS, logView, modAt, more, ownLog, showField, showOf, standing, type Show } from "../views/cases.ts";
import { attachedTo } from "./attached.ts";
import { caseCard } from "./public.ts";
import { otherCard } from "./reports.ts";
import { teamBox, workloadView } from "./tools.ts";

/** So many of a kind stand on the page at once. */
const AT_ONCE = 50;
type About = Map<number, M.Standing>;

const KINDS = (kind: string) => ({ warning: tr("Warning"), ban: tr("Ban"), post: tr("Post removed"), topic: tr("Topic removed"), reply: tr("Replies stopped in a topic") } as Record<string, string>)[kind];
const objectionCard = (c: Ctx, d: Row, about: About) => html`<article class="panel form report"><h3>${userLink(d.user_id, d.username)}: ${KINDS(d.kind)}</h3>${standing(c, about.get(d.user_id))}
  <p class="hint">Decided by ${d.by_name}, ${when(d.created_at)}. Reason: ${d.reason}</p>${d.body && html`<blockquote>${d.body.slice(0, 400)}</blockquote>`}<p class="pre">${d.objection}</p>${teamBox(c, `objection:${d.id}`)}
  <form method="post" action="/mod/objection/${d.id}">${showField(c)}<div class="field"><label for="a-${d.id}">Answer to the member</label><textarea id="a-${d.id}" name="answer" rows="3" maxlength="3000" required></textarea></div>
    <div class="row"><button class="btn" name="action" value="withdraw">Withdraw the decision</button><button class="btn quiet" name="action" value="keep">Keep the decision</button></div></form></article>`;

const waitingCard = (c: Ctx, w: Row, about: About) => html`<article class="panel form report"><h3><a href="/post/${w.id}">${w.title}</a></h3>
  <p class="hint">${userLink(w.user_id, w.username)}, ${when(w.created_at)}</p>${standing(c, about.get(w.user_id))}<div class="prose">${raw(w.html)}</div>${attachedTo(c, w.id)}${teamBox(c, `post:${w.id}`)}
  <div class="row">${w.topic_pending ? html`<form method="post" action="/topic/${w.topic_id}/moderate"><button class="btn" name="action" value="restore">Approve</button></form><a class="btn quiet" href="/topic/${w.topic_id}/remove">Reject</a>`
    : html`<form method="post" action="/post/${w.id}/restore"><button class="btn">Approve</button></form><a class="btn quiet" href="/post/${w.id}/remove">Reject</a>`}</div></article>`;

const reportCard = (c: Ctx, all: Row[], about: About) => { const r = all[0]; return html`<article class="panel form report"><h3><a href="/post/${r.post_id}">${r.title}</a>${!!r.hidden && html` <span class="tag bad">Hidden after reports</span>`}</h3>
  ${all.map((x) => html`<p><b>${x.reporter}</b> reports: ${x.reason}</p>`)}${r.body && html`<blockquote>${r.body.slice(0, 400)}</blockquote>`}${attachedTo(c, r.post_id)}
  <p class="hint">Written by ${userLink(r.author_id, r.author)}, reported ${when(r.created_at)}.${!!r.hidden && tr(" Hidden until you decide, because several regular members reported it.")}</p>${standing(c, about.get(r.author_id))}${teamBox(c, `report:${r.id}`)}
  <form method="post" action="/mod/report/${r.id}">${showField(c)}<div class="field"><label for="n-${r.id}">Note to ${all.length > 1 ? tr("everyone who reported it") : r.reporter} (optional)</label><input id="n-${r.id}" name="note" maxlength="300"></div><button class="btn">Leave the post online</button></form>
  <div class="row">${c.access.can("remove", r.forum_id) && html`<a class="btn quiet" href="/post/${r.post_id}/remove">Remove post</a>`}${c.access.team("warn") && html`<a class="btn quiet" href="/member/${r.author_id}/warn?post=${r.post_id}">Warn ${r.author}</a>`}</div></article>`; };

/** One kind of cases with its heading. */
interface Part { show: Show; title: string; item: (x: any) => string; author: (x: any) => number | null; list: any[]; card: (x: any, about: About) => Raw }
function parts(c: Ctx): Part[] {
  const a = c.access, cases = Cases.waiting(a);
  const first = (all: Row[]) => all[0], grouped = (list: Row[], key: (r: Row) => string) => [...Map.groupBy(list, key).values()];
  return [
    { show: "reports", title: tr("Reports of illegal content"), list: cases.filter((x) => x.kind === "illegal"), item: (x) => `case:${x.id}`, author: (x) => x.author_id, card: (x, about) => caseCard(c, x, standing(c, about.get(x.author_id))) },
    // Hidden posts keep somebody from being read, and what many report is more likely to be bad
    { show: "reports", title: tr("Reported posts"), list: grouped(M.openReports(a), (r) => String(r.post_id)).sort((x, y) => Number(!!y[0].hidden) - Number(!!x[0].hidden) || y.length - x.length || x[0].id - y[0].id), item: (x) => `report:${first(x).id}`, author: (x) => first(x).author_id, card: (x, about) => reportCard(c, x, about) },
    { show: "reports", title: tr("Reported messages and events"), list: grouped(Rep.open(a), (r) => `${r.kind} ${r.ref}`), item: (x) => `other:${first(x).id}`, author: (x) => first(x).author_id, card: (x, about) => otherCard(c, x, standing(c, about.get(first(x).author_id))) },
    { show: "objections", title: tr("Objections"), list: M.objections(a), item: (x) => `objection:${x.id}`, author: (x) => x.user_id, card: (x, about) => objectionCard(c, x, about) },
    { show: "approval", title: tr("Awaiting approval"), list: M.waitingPosts(a), item: (x) => `post:${x.id}`, author: (x) => x.user_id, card: (x, about) => waitingCard(c, x, about) },
    { show: "messages", title: tr("Contact form"), list: cases.filter((x) => x.kind === "contact"), item: (x) => `case:${x.id}`, author: () => null, card: (x) => caseCard(c, x) },
  ];
}

get("/mod", (c) => {
  const me = c.need(), a = c.access;
  if (!a.moderatesAny) throw forbidden();
  const show = showOf(c.q("show")), who = ["mine", "free"].includes(c.q("who")) ? c.q("who") : "", lonely = F.lonely(a), counts = M.caseCounts(a);
  const n: Record<Show, number> = { ...counts, "": Object.values(counts).reduce((x, y) => x + y, 0) + lonely.length, unanswered: lonely.length, log: 0 };
  const tabs = (Object.keys(SHOWS) as Show[]).filter((k) => k !== "messages" || a.isAdmin);
  const head = html`<div class="head"><h1>Moderation</h1>${a.forums("remove").length > 0 && html`<a class="btn quiet" href="/mod/bin">Bin</a>`}</div>
    <nav class="tabs" aria-label="What to show">${tabs.map((k) => html`<a href="${modAt(k)}"${k === show && raw(' aria-current="page"')}>${tr(SHOWS[k])}${n[k] > 0 && ` (${fmt(n[k])})`}</a>`)}</nav>`;
  const page = (body: unknown) => c.html(layout(c, { title: tr("Moderation"), body: html`${head}${body}` }));
  if (show === "log") return page(html`${logView(c, ownLog(a, idList(a.moderated)), html`<input type="hidden" name="show" value="log">`)}${c.page === 1 && !c.q("q") && workloadView(c)}`);

  const held = T.holders(), mine = (item: string) => held.get(item) === me.id;
  const fits = (item: string) => !who || (who === "mine" ? mine(item) : !held.has(item));
  const all = parts(c).filter((p) => !show || p.show === show), any = all.some((p) => p.list.length);
  const chosen = all.map((p) => { const list = p.list.filter((x) => fits(p.item(x))); return { ...p, total: list.length, list: list.slice(0, AT_ONCE) }; }).filter((p) => p.list.length);
  const about = M.standings(chosen.flatMap((p) => p.list.map(p.author)).filter((id): id is number => !!id));
  const alone = (!show || show === "unanswered") && !who ? lonely : [];
  return page(html`
    ${any && html`<nav class="row who-works" aria-label="Who looks after it">${([["", tr("All")], ["mine", tr("Mine")], ["free", tr("Nobody looks after it")]]).map(([k, l]) => html`<a class="btn quiet small" href="/mod?${new URLSearchParams({ ...(show ? { show } : {}), ...(k ? { who: k } : {}) })}"${k === who && raw(' aria-current="true"')}>${l}</a>`)}</nav>`}
    ${chosen.map((p) => html`<section><h2>${p.title}</h2>${p.list.map((x) => p.card(x, about))}${more(p.list.length, p.total)}</section>`)}
    ${alone.length > 0 && html`<section><h2>First topics without a reply</h2><p>These people are new here, and nobody has answered them for 12 hours.</p>${topicRows(alone, "", true)}</section>`}
    ${!chosen.length && !alone.length && html`<p class="empty panel">${who && any ? tr("Nothing fits this choice.") : tr("All done.")}</p>`}`);
});
post("/mod/report/:id", async (c) => {
  const u = c.need();
  const r = db.get("SELECT r.*, t.title, t.forum_id, p.topic_id FROM reports r JOIN posts p ON p.id = r.post_id JOIN topics t ON t.id = p.topic_id WHERE r.id = ?", c.id);
  if (!r || !c.access.can("approve", r.forum_id)) throw notFound("This report doesn't exist.");
  const f = await c.form(), back = modAt(f.str("show"));
  if (r.handled_at) return c.redirect(back, "Someone else was faster. This report is already closed.");
  if (!M.mayHandleReport(c.access, r.id)) throw notFound("This report doesn't exist.");
  M.keepPost(db.get("SELECT * FROM posts WHERE id = ?", r.post_id)!, db.get("SELECT * FROM topics WHERE id = ?", r.topic_id)!, u.id, f.str("note", 300));
  return c.redirect(back, tr`Report closed. ${db.value("SELECT username FROM users WHERE id = ?", r.user_id)} will be told.`);
});
