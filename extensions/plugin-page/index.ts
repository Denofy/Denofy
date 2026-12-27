import { editor, field, html, HttpError, icon, plain, problem, raw, select, tr, userLink, when, type Ctx, type Extension } from "../../src/extension.ts";
import { readPackage, type Kind, type Package } from "./package.ts";

/**
 * A page where members share plugins and themes.
 * Every package is a topic in the forum the administrators chose, and every version a post in it. So approval, reports, removal,
 * notifications, search and permissions work as everywhere, and what is removed there disappears here.
 */
const PAGE = 20;
/** Topics somebody else could read, or that wait for a moderator. */
const LIVE = "(t.deleted_at IS NULL OR t.pending = 1) AND t.merged_into IS NULL";
/** The post with the newest version. */
const NEWEST = "(SELECT MAX(v.post_id) FROM versions v JOIN posts p ON p.id = v.post_id WHERE p.topic_id = t.id AND p.deleted_at IS NULL)";
const LOADS = "(SELECT COALESCE(SUM(a.downloads), 0) FROM attachments a JOIN versions v ON v.post_id = a.post_id JOIN posts p ON p.id = v.post_id WHERE p.topic_id = t.id AND p.deleted_at IS NULL)";
const ORDER: Record<string, string> = { "": `${NEWEST} DESC`, downloads: `${LOADS} DESC, t.id DESC`, title: "LOWER(t.title), t.id" };
const kindTag = (kind: Kind) => html`<span class="tag">${kind === "plugin" ? tr("Plugin") : tr("Theme")}</span>`;
const short = (s: string, max = 180) => s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;

export default {
  setup(api) {
    api.settings([
      { name: "plugins", label: "Forum for plugins", type: "forum", hint: "Every plugin gets a topic here. Who may start topics and attach files there may also upload plugins." },
      { name: "themes", label: "Forum for themes", type: "forum", hint: "The same for themes. It can be the same forum." },
      { name: "intro", label: "Text at the top of the page", type: "long", max: 1000, value: "" },
    ]);
    api.tables([
      "CREATE TABLE shared_packages (topic_id INTEGER PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE, kind VARCHAR(10) NOT NULL, slug VARCHAR(60) NOT NULL)",
      "CREATE INDEX shared_packages_slug ON shared_packages(kind, slug)",
    ]);
    api.style("page.css");
    api.nav("/plugins", "Plugins and themes");

    /** The forum for this kind, or 0. Areas such as galleries have forms of their own. */
    const forumFor = (c: Ctx, kind: Kind): number => { const n = c.access.nodes.get(Number(api.option(kind === "plugin" ? "plugins" : "themes"))); return n?.type === "forum" && !n.kind ? n.id : 0; };
    const maySend = (c: Ctx, kind: Kind) => { const id = forumFor(c, kind); return !!id && c.access.can("topic", id) && c.access.fine("attach", id) && c.access.fileMb > 0; };
    const mayRelease = (c: Ctx, t: { user_id: number; forum_id: number; locked: number; deleted_at: number | null }) =>
      !!c.user && !t.deleted_at && (c.access.can("editall", t.forum_id) || (t.user_id === c.user.id && !t.locked && c.access.can("reply", t.forum_id)));
    const open = (c: Ctx) => (["plugin", "theme"] as const).filter((k) => forumFor(c, k));

    /* ---------- The page ---------- */

    api.get("/plugins", (c) => {
      const kind = ["plugin", "theme"].includes(c.q("kind")) ? c.q("kind") : "", find = c.q("f").slice(0, 100), sort = Object.hasOwn(ORDER, c.q("sort")) ? c.q("sort") : "";
      const like = `%${find.replace(/[\\%_]/g, "\\$&")}%`;
      const from = `FROM shared_packages k JOIN topics t ON t.id = k.topic_id JOIN posts f ON f.id = t.first_post_id WHERE t.deleted_at IS NULL AND ${c.access.topics} AND ${NEWEST} IS NOT NULL${find ? " AND (t.title LIKE ? ESCAPE '\\' OR k.slug LIKE ? ESCAPE '\\' OR f.body LIKE ? ESCAPE '\\')" : ""}`, values = find ? [like, like, like] : [];
      const counts = new Map(api.db.all(`SELECT k.kind, COUNT(*) n ${from} GROUP BY k.kind`, ...values).map((r) => [r.kind as string, Number(r.n)]));
      const total = kind ? counts.get(kind) ?? 0 : [...counts.values()].reduce((a, b) => a + b, 0);
      const list = api.db.all(`SELECT k.kind, t.id, t.title, t.user_id, (SELECT username FROM users u WHERE u.id = t.user_id) username, f.html ${from}${kind ? " AND k.kind = ?" : ""} ORDER BY ${ORDER[sort]} LIMIT ? OFFSET ?`, ...values, ...(kind ? [kind] : []), PAGE, (c.page - 1) * PAGE);
      const here = (more: Record<string, string>) => { const q = new URLSearchParams(Object.entries({ kind, f: find, sort, ...more }).filter(([, v]) => v)).toString(); return `/plugins${q && `?${q}`}`; };
      const ready = open(c), share = !c.user ? ready.length > 0 : ready.some((k) => maySend(c, k));
      const tab = (k: string, label: string, n: number) => html`<a href="${here({ kind: k })}"${k === kind && raw(' aria-current="page"')}>${label} <span class="hint">${n}</span></a>`;
      return api.page(c, tr("Plugins and themes"), html`<div class="head"><div><h1>Plugins and themes</h1><p>${api.option("intro") || tr("New functions and new looks for Denofy, made by members.")}</p></div>${share && html`<div class="row"><a class="btn" href="/plugins/new">${icon("plus")}Upload</a></div>`}</div>
        ${ready.length < 2 && c.access.isAdmin && html`<p class="note">Choose in which forums the topics for plugins and themes begin. Until then, they can't be uploaded. <a href="/admin/extensions/plugin-page">Open the settings</a></p>`}
        <nav class="tabs" aria-label="${tr("Kind")}">${tab("", tr("All"), [...counts.values()].reduce((a, b) => a + b, 0))}${tab("plugin", tr("Plugins"), counts.get("plugin") ?? 0)}${tab("theme", tr("Themes"), counts.get("theme") ?? 0)}</nav>
        <form class="panel form filter" action="/plugins">${kind && html`<input type="hidden" name="kind" value="${kind}">`}${field({ label: tr("Search"), name: "f", type: "search", value: find })}${select(tr("Order"), "sort", [["", tr("Latest update")], ["downloads", tr("Most downloads")], ["title", tr("By name")]], sort)}<button class="btn quiet">Show</button></form>
        ${list.length ? html`<ul class="offers panel">${list.map((t) => {
          const all = api.versions(t.id), now = all[0], file = now.files[0], picture = /<img src="([^"]+)"/.exec(t.html)?.[1];
          return html`<li>${picture ? raw(`<img class="face" src="${picture}" alt="" loading="lazy">`) : html`<span class="face none c${t.id % 5}" aria-hidden="true">${icon(t.kind === "plugin" ? "code" : "sun")}</span>`}
            <div class="what"><h3><a href="/topic/${t.id}">${t.title}</a> <span class="ver">${now.version}</span></h3><p>${short(plain(t.html))}</p><p class="hint">${kindTag(t.kind)} ${userLink(t.user_id, t.username)}, updated ${when(now.at)}</p></div>
            <p class="num">${file && html`<a class="btn quiet small" href="${file.href}" download>${icon("load")}Download<span class="sr">: ${t.title}</span></a>`}<span><b>${all.reduce((n, v) => n + v.downloads, 0)}</b> downloads</span></p></li>`; })}</ul>`
          : html`<p class="empty panel">${find ? tr("Nothing fits. Try it with less.") : tr("Nothing here yet.")}</p>`}
        ${(c.page > 1 || total > c.page * PAGE) && html`<nav class="row" aria-label="${tr("Pages")}">${c.page > 1 && html`<a class="btn quiet" rel="prev" href="${here({ page: String(c.page - 1) })}">Previous page</a>`}${total > c.page * PAGE && html`<a class="btn quiet" rel="next" href="${here({ page: String(c.page + 1) })}">Next page</a>`}</nav>`}`);
    });

    /* ---------- Uploading ---------- */

    const fileField = (c: Ctx) => html`<div class="field"><label for="f-file">File</label><input id="f-file" name="file" type="file" accept=".zip,.json" required aria-describedby="h-file"><small id="h-file">${tr`Up to ${c.access.fileMb} MB.`} A plugin is its folder as a ZIP file. A theme can be a ZIP file, too, or the file from “Download” under Admin, Themes. Name, version and description are read from it.</small></div>`;
    const textField = (body: string, label: string, must = true) => html`<p class="shared-label" aria-hidden="true">${label}</p>${editor(body, "", label, "body", true, must)}`;
    const status = (e: unknown): string => { if (e instanceof HttpError && e.status === 422) return e.message; throw e; };

    const newPage = (c: Ctx, body = "", error = "") => {
      const kinds = open(c).filter((k) => maySend(c, k));
      if (!kinds.length) throw new HttpError(403, "You can't upload plugins or themes here.");
      return api.page(c, tr("Upload a plugin or theme"), html`<p class="up-link"><a href="/plugins">Plugins and themes</a></p><h1>Upload a plugin or theme</h1>${problem(error)}
        <form method="post" action="/plugins/new" enctype="multipart/form-data" class="panel form">${fileField(c)}${textField(body, tr("Tell people about it (optional)"), false)}
        <p class="hint">A topic for it begins in ${kinds.map((k) => c.access.nodes.get(forumFor(c, k))!.title).filter((t, i, all) => all.indexOf(t) === i).map((t, i) => html`${i > 0 && html` ${tr("or")} `}<b>${t}</b>`)}, where people can ask questions. New versions appear there, too.</p><button class="btn">Upload</button></form>`);
    };
    /** One plugin per folder, so that nobody passes off something else under a known name. */
    const refuseTaken = (c: Ctx, p: Package) => {
      const old = api.db.get(`SELECT t.id, t.user_id FROM shared_packages k JOIN topics t ON t.id = k.topic_id WHERE k.kind = ? AND k.slug = ? AND ${LIVE}`, p.kind, p.slug);
      if (old) throw new HttpError(422, old.user_id === c.user!.id ? tr`You already share “${p.slug}” here. Open its topic and choose “New version”.` : tr`Somebody else already shares “${p.slug}” here. Give yours another name.`);
    };
    api.get("/plugins/new", (c) => { c.needConfirmed(); return newPage(c); });
    api.post("/plugins/new", async (c) => {
      c.needConfirmed();
      const f = await api.upload(c), body = f.text("body");
      try {
        if (!f.file) throw new HttpError(422, "Choose a file.");
        const p = readPackage(f.file), forum = forumFor(c, p.kind);
        if (!forum) throw new HttpError(422, p.kind === "plugin" ? "Plugins can't be uploaded here at the moment." : "Themes can't be uploaded here at the moment.");
        refuseTaken(c, p);
        const text = [p.description, body, p.homepage && !body.includes(p.homepage) && p.homepage].filter(Boolean).join("\n\n");
        const t = api.topic(c, { forum, title: p.name, text, version: p.version, files: [p.file], types: ["zip", "json"] });
        api.db.run("INSERT INTO shared_packages (topic_id, kind, slug) VALUES (?, ?, ?)", t.topicId, p.kind, p.slug);
        return t.pending ? c.redirect("/plugins", "Thanks! It will appear once a moderator has approved it.") : c.redirect(`/topic/${t.topicId}`, "Uploaded. This is the topic for it.");
      } catch (e) { return { ...newPage(c, body, status(e)), status: 422 }; }
    });

    const own = (c: Ctx) => {
      c.needConfirmed();
      const t = api.db.get("SELECT t.*, k.kind, k.slug FROM shared_packages k JOIN topics t ON t.id = k.topic_id WHERE t.id = ? AND t.deleted_at IS NULL", c.id);
      if (!t || !c.access.sees(t)) throw new HttpError(404, "This page doesn't exist.");
      if (!mayRelease(c, t as any)) throw new HttpError(403, "You can't publish versions here.");
      return t;
    };
    const versionPage = (c: Ctx, t: ReturnType<typeof own>, body = "", error = "") => api.page(c, tr("New version"), html`<p class="up-link"><a href="/topic/${t.id}">${t.title}</a></p><h1>${tr`New version of ${t.title}`}</h1>
      ${api.versions(t.id).slice(0, 1).map((v) => html`<p>${tr`The current one is ${v.version}.`}</p>`)}${problem(error)}
      <form method="post" enctype="multipart/form-data" class="panel form">${fileField(c)}${textField(body, tr("What's new"))}<button class="btn">Publish version</button></form>`);
    api.get("/plugins/:id/version", (c) => versionPage(c, own(c)));
    api.post("/plugins/:id/version", async (c) => {
      const t = own(c), f = await api.upload(c), body = f.text("body");
      try {
        if (!f.file) throw new HttpError(422, "Choose a file.");
        const p = readPackage(f.file);
        if (p.kind !== t.kind || p.slug !== t.slug) throw new HttpError(422, tr`This file contains “${p.slug}”, but this topic is about “${t.slug}”.`);
        const r = api.reply(c, t.id, { text: body, version: p.version, files: [p.file], types: ["zip", "json"] });
        return r.pending ? c.redirect(`/topic/${t.id}`, "Thanks! It will appear once a moderator has approved it.") : c.redirect(`/post/${r.postId}`, "The new version is published.");
      } catch (e) { return { ...versionPage(c, t, body, status(e)), status: 422 }; }
    });

    /* ---------- In the topic ---------- */

    api.block("topic.top", (c, { topic }) => {
      const k = api.db.get("SELECT kind, slug FROM shared_packages WHERE topic_id = ?", topic.id);
      if (!k) return;
      const now = api.versions(topic.id)[0], file = now?.files[0];
      return html`<section class="panel form shared" aria-label="${k.kind === "plugin" ? tr("Plugin") : tr("Theme")}"><p>${kindTag(k.kind)} ${now ? html`<b>${tr`Version ${now.version}`}</b> <span class="hint">${when(now.at)}</span>` : tr("No version is available at the moment.")}</p>
        <div class="row">${file && html`<a class="btn" href="${file.href}" download>${icon("load")}Download</a>`}${mayRelease(c, topic as any) && html`<a class="btn quiet" href="/plugins/${topic.id}/version">${icon("plus")}New version</a>`}<a class="btn quiet" href="/plugins">All plugins and themes</a></div>
        <details><summary>How to install it</summary>${k.kind === "plugin" ? html`<ol><li>Unpack the file on your server into the folder <code>own/extensions</code>. Afterwards, there has to be a file <code>own/extensions/${k.slug}/extension.json</code>.</li><li>Switch it on under Admin, Extensions.</li></ol><p class="hint">Plugins can do everything your server can, and nobody has checked this one. Only install it if you trust its author or have read the code.</p>`
          : html`<p>Open Admin, Themes, and choose this file under “Add a theme”. Themes contain no programs.</p>`}</details></section>`;
    });
  },
} satisfies Extension;
