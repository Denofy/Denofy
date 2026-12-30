# Progress

Read this first when you continue the work. As of 30 December 2026. Points 1 to 8 are merged and live, point 9 is on the branch `claude/web-installer`. What changes for users is in [CHANGELOG.md](../../CHANGELOG.md) under “Next version”.

## Done

1. The tests no longer hang when another one takes their port. Forms for issues and pull requests
2. Five weaknesses from the security review closed
3. Waiting posts are noticed, nothing written gets lost, nothing is sent twice
4. Extensions: texts are safe from broken filters, more events for webhooks, `group` and the place for checks, clearing away what is left behind
5. Administration: the log, bans, warnings, the bin by member, safer settings
6. Reliability: silent database, forms on slow lines, two editors, faster feeds and similar topics, step 18 of the database
7. Imports and failed updates, see [MIGRATION_AUDIT.md](MIGRATION_AUDIT.md)
8. The documents in this folder
9. An installer in the browser, `src/installer.ts`. Tested with PostgreSQL 17, not yet with MySQL and MariaDB. Importing an old forum there could follow

## Next step

Look at the tests on MySQL, MariaDB and Deno as soon as GitHub runs them again. The three new indexes and the new way of ending a silent connection have not run there yet.

## After that, in this order

1. Members in the administration: filter by date, posts and last visit, more actions for many at once
2. The next points for extensions: finished HTML, kinds of notifications, writing as a chosen member. See [PLUGIN_ECOSYSTEM_AUDIT.md](PLUGIN_ECOSYSTEM_AUDIT.md)
3. Drafts for events, comments on articles and mailings
4. Searches for common words on PostgreSQL. Measure words, phrases and authors separately before changing anything
5. Merging two accounts
6. Then [PRODUCT_OPPORTUNITIES.md](PRODUCT_OPPORTUNITIES.md)

## Only the owner can do this

- Bring the current version to forum.denofy.com
- Make the key for signed releases. Until then, nobody can update with one click
- Choose a code of conduct and an address for it, and say how long versions are supported
- Decide where mistakes are reported: GitHub or the forum. Today the website and the forum say different things

## Outside this repository

- **Denofy/docs:** take over `docs/EXTENSIONS.md`. Add `--dry-run` and `--prefix` to the page about imports, with what stays behind, and how the file gets into a container. Add `members:alike` to the command line. Say in the installation guide that Denofy is in beta and the installer hasn't been tried on a public server
- **Denofy/website:** the same note about the beta, “so far tested with small, handmade data” at the imports, and the still picture before the large recordings load
