import { avatar, field, html, HttpError, problem, tr, userLink, when, type Ctx, type Extension } from "../../../src/extension.ts";

const MAX = 300, PER_PAGE = 20;

export default {
  setup(api) {
    // 2 are members, 3 moderators and 4 administrators
    api.settings([{ name: "who", label: "Who may sign?", type: "groups", value: "2,3,4" }]);
    // Every step runs once. Later changes are new steps at the end
    api.tables([
      "CREATE TABLE guestbook (id ID, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, created_at INTEGER NOT NULL)",
      "CREATE INDEX guestbook_user ON guestbook(user_id)",
    ]);
    // What we know about members is part of their export, and goes with their account
    api.personal({
      export: (id) => api.db.all("SELECT text, created_at FROM guestbook WHERE user_id = ? ORDER BY id", id),
      erase: (id) => { api.db.run("DELETE FROM guestbook WHERE user_id = ?", id); },
    });

    const show = (c: Ctx, error = "", text = "") => {
      const list = api.db.all("SELECT g.*, u.username, u.avatar_at FROM guestbook g JOIN users u ON u.id = g.user_id ORDER BY g.id DESC LIMIT ? OFFSET ?", PER_PAGE + 1, (c.page - 1) * PER_PAGE);
      return api.page(c, tr("Guestbook"), html`<h1>Guestbook</h1>${problem(error)}
        ${c.user && api.allowed(c, "who") && html`<form method="post" action="/guestbook" class="panel form">
          ${field({ label: tr("Your greeting"), name: "text", value: text, attrs: `required maxlength="${MAX}"` })}
          <button class="btn">Sign</button>
        </form>`}
        ${list.length === 0 && html`<p class="empty panel">Nobody has written anything yet.</p>`}
        ${list.slice(0, PER_PAGE).map((g) => html`<article class="panel box">
          <p>${avatar({ id: g.user_id, username: g.username, avatar_at: g.avatar_at }, "s")} ${userLink(g.user_id, g.username)} · ${when(g.created_at)}</p>
          <p>${g.text}</p>
          ${(c.access.isAdmin || c.user?.id === g.user_id) && html`<form method="post" action="/guestbook/${g.id}/delete"><button class="btn quiet small">Delete</button></form>`}
        </article>`)}
        ${list.length > PER_PAGE && html`<p><a href="/guestbook?page=${c.page + 1}">Older greetings</a></p>`}`);
    };
    api.nav("/guestbook", "Guestbook");
    api.get("/guestbook", (c) => show(c));
    api.post("/guestbook", async (c) => {
      const me = c.needConfirmed(), text = (await c.form()).str("text", MAX);
      if (!api.allowed(c, "who")) throw new HttpError(403, "You can't sign here.");
      if (text.length < 3) return show(c, "Please write a little more.", text);
      if (api.tooOften("sign", me.id, 5, 60)) return show(c, "That was a lot at once. Try again later.", text);
      api.db.run("INSERT INTO guestbook (user_id, text, created_at) VALUES (?, ?, ?)", me.id, text, Date.now());
      return c.redirect("/guestbook", "Thank you for your greeting!");
    });
    api.post("/guestbook/:id/delete", (c) => {
      const me = c.need(), entry = api.db.get("SELECT user_id FROM guestbook WHERE id = ?", c.id);
      // The same answer for both, so that nobody learns what exists
      if (!entry || (entry.user_id !== me.id && !c.access.isAdmin)) throw new HttpError(404, "This greeting doesn't exist.");
      api.db.run("DELETE FROM guestbook WHERE id = ?", c.id);
      return c.redirect("/guestbook", "Deleted.");
    });
  },
} satisfies Extension;
