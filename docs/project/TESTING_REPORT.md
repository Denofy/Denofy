# Tests

State of 30 December 2026, after the changes in [PROGRESS.md](PROGRESS.md).

| What | Result |
| --- | --- |
| All automated tests (Node 22.24, PostgreSQL 17, macOS) | 739 passed, 0 failed, 11 skipped: the installer needs Linux |
| Types (`tsc`) | no errors |
| Before the audit | 715 passed, 11 skipped |

`npm test` runs them all, see [CONTRIBUTING.md](../../CONTRIBUTING.md), also for a way without Docker.

## By hand and by script

- **Security:** private content as guest and member through pages, API, feeds and search; forms from other sites; paths; uploads that aren't what they claim; huge inputs
- **Members:** 47 pages in three widths, sign-up to deletion of the account, drafts, private messages, calendar, gallery, downloads
- **Administration:** 571 links as five kinds of people, more than 800 addresses with odd values, limited administrators
- **Speed:** one million posts, up to 200 readers at once, parallel replies, lost and silent connections, backup during use and on a full disk
- **Imports:** eight kinds of software with made-up content, 500,000 posts on PostgreSQL and MySQL 8.4. The tests for imports and updates also on MySQL 8.4, those for imports on Node 26, both before step 18 of the database
- **In the browser, after the changes:** the bin of one member with “Choose all”, the filters of the log on desktop and phone, the notice when two people edit, the question before a shorter ban, tables on phones, sending twice

## Not tested

- **All changes together on MySQL, MariaDB, Deno, Docker, Node 24 and 26, and Linux.** GitHub tests them as soon as the branch is pushed
- Speed on MySQL and MariaDB, on a small server, and with a slow disk
- In the browser: clearing away an extension, withdrawing a warning. The automated tests cover them
- Real phones, other browsers, screen readers, web push, installing on a public server
- Deleting a member with very many posts, memory over several days
