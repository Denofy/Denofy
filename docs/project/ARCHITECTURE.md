# Architecture

How Denofy works inside, and why. The rules for changing it are in [CONTRIBUTING.md](../../CONTRIBUTING.md).

## A request

1. `src/http.ts` takes the request. Forms are read completely before anything else, so that rights and topics are looked up when the text has arrived. Then it finds the member behind the session or key, and refuses forms from other sites.
2. `src/guard.ts` turns away blocked networks and programs, and too many pages in a short time.
3. The handler in `src/routes/` asks `c.access` (`src/access.ts`) what this person may do. What they may not see answers with 404.
4. It calls the logic, for example `src/forum.ts` or `src/posting.ts`, which knows nothing about HTTP.
5. It returns HTML made with the `html` template, which escapes every value.

There is no framework, no build step, and no page that needs JavaScript to work.

## The database

- One connection in a thread of its own (`src/db-thread.ts`). The forum **waits** for every answer. A change is never interrupted by another request, and permission checks stay plain code.
- The price: **a slow query stops everybody.** So no question of a page may take long. The database cancels what takes over 60 seconds. If even that answer doesn't come, `src/db-thread.ts` gives up the connection and takes a new one. `db.within` sets a shorter limit, `db.slowly` lifts it for rare work such as counting everything again.
- One SQL for PostgreSQL, MySQL and MariaDB, translated in `src/dialect.ts`.
- `src/migrations.ts` is a list that only grows. MySQL can't take back changes of tables, so there is a backup before every update.

## Work in the background

`src/jobs.ts`, in the same process: scheduled topics, reminders, mails, webhooks, feeds, backups, cleaning up. What has to survive a restart is in the database. Waiting for other servers never blocks the forum, waiting for the database does.

## Extensions

`src/extension.ts` gives them a small interface, `src/hooks.ts` holds what they have registered. They run in the same process with all rights of the server. An error in one is caught and noted, an endless loop isn't. See [PLUGIN_ECOSYSTEM_AUDIT.md](PLUGIN_ECOSYSTEM_AUDIT.md).

## What others rely on

`tests/contract.json` records the API, the events, the functions for extensions and the format of themes. It may grow, but nothing in it may change.

## Limits by design

| Limit | What it means | When to change it |
| --- | --- | --- |
| One process | A single processor core makes all pages. No second server | When a real forum reaches it. The roadmap names it under "Later" |
| Files on the disk of the server | Backups must include them. No S3 for uploads | Together with several servers |
| Limits for logins and uploads in memory | A restart forgets them | Together with several servers |
| Extensions are trusted | No protection against a hostile one | Signatures come before one-click installation |
