# Moving here from other software

As of 30 December 2026. The code is in `src/import/`, the guide at [docs.denofy.com](https://docs.denofy.com/reference/import).

**Still true:** no real forum has been moved with it yet. The tests use the published table definitions of phpBB, MyBB, Flarum, Discourse and Simple Machines, and dumps made by the real `mysqldump` and `pg_dump`, but the content is made up. XenForo, vBulletin and the forum tables of WoltLab have no public definition, so those are less certain.

## What comes along

| | phpBB | MyBB | Flarum | Discourse | XenForo | WoltLab | SMF | vBulletin |
|---|---|---|---|---|---|---|---|---|
| Members, bans, dates | yes | yes | yes | yes | yes | yes | yes | yes |
| Passwords | most ¹ | yes | yes | yes | yes | yes | yes | yes |
| Forums, topics, posts | yes | yes | yes | yes | yes | yes | yes | yes |
| Likes | – | no | yes | yes | yes | yes | yes | no |
| Labels, prefixes | – | no | yes | no | no | no | – | no |
| Old addresses lead to the new place | yes | yes | to the topic | to the topic | yes | yes | yes | yes |
| Groups, rights, follows, bookmarks | no | no | no | no | no | no | no | no |

Files, pictures, private messages, polls and solutions come along where the old software has them. Not each of them was tried with each software.

¹ Argon2 only if the Node in use supports it. Otherwise these members set a new password.

## Found and repaired

- Large imports on PostgreSQL ended at a limit of 60 seconds, after everything had been written. Tried again with 500,000 posts: 4 minutes on PostgreSQL, 5 on MySQL
- With Docker, an import couldn't start, because the container allows no writing in its folder for temporary files. The old database is now unpacked in the data folder. **Not tried in a container**
- Two old members with the same address became one, and one read the messages of the other. Now they stay apart, and are listed
- Combined passwords of phpBB 3.3 weren't recognised
- With several forums in one file, one was chosen without a word. Now `--prefix` says which
- Tables and long posts of WoltLab lost their content, and some markup of other software stayed as code
- `--open` opened forums that had been closed. Those of Discourse, Flarum and Simple Machines now stay closed
- `--dry-run` tries everything and takes it back, with the same report

## Good to know

- Members whose address belonged to somebody else already log in with their name. The report lists them
- The data folder needs room for the unpacked database. In Docker, the file has to be copied into `/data` first
- An import that was killed can leave files without a post. The next import tidies up the old database, not these files
- Versions before this one unpacked into the system's folder for temporary files. If an import was killed there, a folder `denofy-import-…` with addresses and passwords of members can still exist. Delete it by hand
- Two databases in one file whose tables have the same names are mixed up. Export only one

## Updates of Denofy itself

Every version since 0.3 is tested with every change. A step that fails now makes only one backup, however often the server starts again, and the message says how to get back. That matters on MySQL and MariaDB, which can't take back half a step.

## Open

1. A real, large forum. Everything else is second to that
2. Groups and own fields, then kinds of reactions
3. A second run that only brings what is new
4. Invision Community
