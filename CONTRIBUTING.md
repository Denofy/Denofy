# Contributing

Glad you want to help! For larger changes, please open an issue first so nobody works for nothing.

## Structure

| Path | Contents |
| --- | --- |
| `src/http.ts` | Server, router, request context, CSRF protection, security headers |
| `src/access.ts` | Every permission question: `access.can("reply", forumId)` |
| `src/forum.ts` | Domain logic without HTTP |
| `src/routes/` | Pages and forms |
| `src/views/layout.ts` | Page frame and shared components |
| `src/migrations.ts` | Database schema |
| `src/db.ts`, `src/dialect.ts` | The connection to the database, and one SQL for all of them |
| `server/`, `install.sh` | Installer and updater, run as root |
| `tools/release.ts` | Builds and signs releases, see [Making releases](https://docs.denofy.com/reference/releasing) |
| `public/` | CSS and the small browser script |
| `docs/` | Pictures for the README, licences of what comes with Denofy, and the texts that releases and tests need: `INSTALL.md`, `BACKUPS.md` and `EXTENSIONS.md` |

The documentation at [docs.denofy.com](https://docs.denofy.com) is in [Denofy/docs](https://github.com/Denofy/docs), and the website at [denofy.com](https://denofy.com) in [Denofy/website](https://github.com/Denofy/website). The three texts in `docs/` are there, too: whoever changes one here also changes it there.

## Rules

- **No runtime dependencies** except `pg` and `mysql2`, which talk to the databases. If the platform can do it, we use it directly.
- **SQL for three databases:** write it as described at the top of `src/dialect.ts`. It works with PostgreSQL, MySQL and MariaDB, and the tests run on all of them.
- **HTML only through the `html` template.** It escapes every value. `raw()` is only for markup the code created itself.
- **Check permissions in every route.** Content someone may not see answers with 404, not 403.
- **Never change migrations**, always append a new one.
- **Everything important works without JavaScript.** `public/app.js` is convenience.
- **No third-party code without a compatible license.** Ideas from other forums are welcome, source code from commercial products is not.
- Every change in behaviour needs a test. `npm test` must pass.

## Running the tests

They need a database server and a user who may create databases. Every test file makes its own and deletes it afterwards. With Docker:

```bash
npm ci --omit=peer
```

```bash
sh tests/server-for-tests.sh postgres:18
```

```bash
TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:5432/postgres npm test
```

The script also takes `mysql:8.4` and `mariadb:11.8`, and prints the address to use.

Without Docker, any PostgreSQL, MySQL or MariaDB on your computer will do. Put its address into `TEST_DATABASE_URL`. To run only one file:

```bash
TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:5432/postgres node --test tests/forum.test.ts
```

By contributing you agree that your work is released under the [MIT License](LICENSE).
