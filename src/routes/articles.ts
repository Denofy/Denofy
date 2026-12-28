/** Comments below articles elsewhere: what the other website shows, writing the first one, and the settings. */
import * as A from "../articles.ts";
import { nameKey } from "../auth.ts";
import { needsFiles } from "../areas.ts";
import { config } from "../config.ts";
import { db } from "../db.ts";
import { logAction } from "../forum.ts";
import { html, raw, spoken } from "../html.ts";
import { get, HttpError, notFound, post, type Ctx } from "../http.ts";
import { tr } from "../i18n.ts";
import { saveSettings, settings } from "../settings.ts";
import { fileLink, styleLink } from "../style.ts";
import { plural, url } from "../util.ts";
import { avatar, editor, field, layout, problem, select, themeOf, when } from "../views/layout.ts";
import { adminPage } from "./admin.ts";
import { WAITING } from "./forums.ts";

const asked = (c: Ctx, given: string): string => { const x = A.isOn() ? A.clean(given) : ""; if (!x) throw notFound("This website doesn't show comments of this forum."); return x; };
const start = (address: string) => `/comments/start?url=${encodeURIComponent(address)}`;

/** Stands in a frame on the other website. Nobody is logged in there, whatever the browser says, and there is nothing to press but links. */
get("/comments/below", (c) => {
  const address = asked(c, c.q("url")), { topic, total, list, closed } = A.comments(address), look = ["light", "dark"].includes(c.q("look")) ? c.q("look") : "auto";
  c.policy = (csp) => csp.replace("frame-ancestors 'none'", `frame-ancestors ${A.sites().join(" ")}`);
  const own = styleLink(themeOf(c)), at = topic && url("topic", topic.id, topic.title);
  return c.html(html`<html ${spoken()} data-theme="${look}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${tr`Comments in ${settings().name}`}</title><base target="_blank">
    <link rel="stylesheet" href="${fileLink("style.css")}">${own && html`<link rel="stylesheet" href="${own}">`}<script src="${fileLink("embed.js")}" defer></script></head>
    <body class="embed"><main><div class="head"><h1>${total ? plural(total, "comment", "comments") : tr("No comments yet")}</h1>${!closed && html`<a class="btn" href="${at ? `${at}?last=1` : start(address)}">${total ? tr("Join in") : tr("Write the first comment")}</a>`}</div>
    ${total > list.length && html`<p class="hint"><a href="${at}">${tr`Show all ${total} in the forum`}</a></p>`}
    ${list.length > 0 && html`<ol class="panel said">${list.map((p) => html`<li><div class="by">${avatar({ id: p.user_id, username: p.username, avatar_at: p.avatar_at }, "s")}<b>${p.username}</b><a href="/post/${p.id}">${when(p.created_at)}</a></div><div class="prose">${raw(p.html)}</div></li>`)}</ol>`}
    <p class="hint">${closed && tr("Comments are closed.")} <a href="${at || "/"}">${settings().name}</a></p></main></body></html>`);
});

const writing = (c: Ctx, address: string, body = "", error = "") => layout(c, { title: tr("Write the first comment"), narrow: true, meta: { hide: true }, body: html`<h1>Write the first comment</h1>${problem(error)}
  <p>Your comment stands in the forum and below this article: <a href="${address}" rel="noopener">${address.replace(/^https?:\/\/(www\.)?/, "")}</a></p>
  <form method="post" action="/comments/start" class="panel form"><input type="hidden" name="url" value="${address}">${editor(body, "", tr("Your comment"))}<button class="btn">Publish</button></form>` });
get("/comments/start", (c) => {
  const address = asked(c, c.q("url")), t = A.topicFor(address);
  if (t && c.access.sees(t)) return c.redirect(`${url("topic", t.id, t.title)}?last=1`);
  if (t) throw notFound("This topic doesn't exist, or you're not allowed to see it.");
  c.needConfirmed();
  if (!c.access.can("reply", Number(settings().articleForum))) throw new HttpError(403, "You can't write in this forum.");
  return c.html(writing(c, address));
});
post("/comments/start", async (c) => {
  c.needConfirmed();
  const f = await c.form(), address = asked(c, f.str("url", 1500)), body = f.text("body"), t = A.topicFor(address);
  if (t && !c.access.sees(t)) throw notFound("This topic doesn't exist, or you're not allowed to see it.");
  if (!c.access.can("view", Number(settings().articleForum))) throw notFound();
  try {
    const { topic, pending, postId } = await A.begin(c.access, address, body);
    return pending ? c.redirect(url("topic", topic.id, topic.title), WAITING) : c.redirect(`/post/${postId}`);
  } catch (e) { if (!(e instanceof HttpError)) throw e; return c.html(writing(c, address, body, e.message), e.status); }
});

/* ---------- Settings ---------- */

function form(c: Ctx, v: { sites: string; forum: number; name: string }, error = "") {
  const forums = [...c.access.nodes.values()].filter((n) => n.type === "forum" && n.kind !== "data" && !needsFiles(n.kind) && !n.private_topics).map((n): [string, string] => [String(n.id), n.title]);
  const list = db.all("SELECT a.address, a.topic_id, t.title, t.reply_count FROM articles a JOIN topics t ON t.id = a.topic_id WHERE t.deleted_at IS NULL ORDER BY a.created_at DESC LIMIT 20");
  return adminPage(c, tr("Comments elsewhere"), html`<p>Your blog or website can show comments of this forum below its articles. With the first comment, an article gets a topic here. Everybody reads the comments there, and writes them here as a member.</p>${problem(error)}
    <form method="post" class="panel form"><div class="field"><label for="f-sites">Websites that may show them</label><textarea id="f-sites" name="sites" rows="3" maxlength="5000" spellcheck="false" aria-describedby="h-sites">${"\n"}${v.sites}</textarea><small id="h-sites">One per line, for example https://blog.example. Leave it empty to turn this off.</small></div>
      ${select(tr("Forum for the topics"), "forum", [["0", tr("None")], ...forums], v.forum)}${field({ label: tr("Topics are written by"), name: "name", value: v.name, hint: tr("Name of a member who may start topics there. An account just for this makes clear where the topics come from."), attrs: 'maxlength="24" autocapitalize="off" spellcheck="false"' })}
      <button class="btn">Save</button></form>
    ${A.isOn() && html`<section class="panel form"><h2>For the website</h2><p>Put this where the comments should stand:</p><pre class="key">${`<div data-denofy-comments></div>\n<script src="${config.siteUrl}/static/comments.js" async></script>`}</pre>
      <p>The article is recognised by its address. If it has several, name the main one: <code>${'<div data-denofy-comments data-url="https://…">'}</code>. With <code>data-look="light"</code> or <code>data-look="dark"</code>, the colours don't follow the visitor's device.</p></section>`}
    ${list.length > 0 && html`<h2>Articles with comments</h2><ul class="panel hits">${list.map((x) => html`<li><a href="${url("topic", x.topic_id, x.title)}">${x.title}</a> <span class="hint">${plural(x.reply_count, "comment", "comments")}, <a href="${x.address}" rel="noopener">${new URL(x.address).host}</a></span></li>`)}</ul>`}`);
}
get("/admin/articles", (c) => { c.needAdmin(); const s = settings(); return c.html(form(c, { sites: s.articleSites, forum: Number(s.articleForum), name: db.value("SELECT username FROM users WHERE id = ?", Number(s.articleUser)) ?? "" })); });
post("/admin/articles", async (c) => {
  const me = c.needAdmin(), f = await c.form(), v = { sites: f.text("sites"), forum: f.int("forum"), name: f.str("name", 60) };
  let list: string[];
  try { list = A.readSites(v.sites); } catch (e) { return c.html(form(c, v, (e as Error).message), 422); }
  const u = db.get("SELECT id FROM users WHERE username_key = ? AND deleted_at IS NULL", nameKey(v.name));
  const error = !list.length ? "" : !u ? "There is no member with this name." : A.whyNot({ forum_id: v.forum, user_id: u.id });
  if (error) return c.html(form(c, v, error), 422);
  saveSettings({ articleSites: list.join("\n"), articleForum: String(v.forum), articleUser: String(u?.id ?? 0) });
  logAction(me.id, "Settings changed", tr("Comments elsewhere"), "/admin/articles");
  return c.redirect("/admin/articles", "Saved.");
});
