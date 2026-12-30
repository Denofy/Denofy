<div align="center">

<img src="public/icon.svg" width="76" height="76" alt="">

# Denofy

**The forum software for communities that want to keep what they know.**

**Beta:** for trying out, not yet for a forum you depend on. [Where it stands](#where-it-stands)

Fast, calm and complete. One process, your MySQL, MariaDB or PostgreSQL, no framework, no build step.

[![Tests](https://github.com/Denofy/Denofy/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/Denofy/Denofy/actions/workflows/test.yml)
[![CodeQL](https://github.com/Denofy/Denofy/actions/workflows/github-code-scanning/codeql/badge.svg?branch=main)](https://github.com/Denofy/Denofy/actions/workflows/github-code-scanning/codeql)
[![Dependencies](https://github.com/Denofy/Denofy/actions/workflows/audit.yml/badge.svg?branch=main)](https://github.com/Denofy/Denofy/actions/workflows/audit.yml)

[![Version](https://img.shields.io/github/package-json/v/Denofy/Denofy?label=version)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/github/license/Denofy/Denofy)](LICENSE)
[![Node.js 22.20 or later](https://img.shields.io/badge/Node.js-22.20%2B-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![PostgreSQL 14 or later](https://img.shields.io/badge/PostgreSQL-14%2B-4169E1?logo=postgresql&logoColor=white)](#try-it-in-a-minute)
[![MySQL 8.0 or later](https://img.shields.io/badge/MySQL-8.0%2B-4479A1?logo=mysql&logoColor=white)](#try-it-in-a-minute)
[![MariaDB 10.6 or later](https://img.shields.io/badge/MariaDB-10.6%2B-003545?logo=mariadb&logoColor=white)](#try-it-in-a-minute)

[Website](https://denofy.com) · [Forum](https://forum.denofy.com) · [Try it](#try-it-in-a-minute) · [Install](https://docs.denofy.com/guide/install) · [Manual](https://docs.denofy.com/reference/manual) · [Themes](https://docs.denofy.com/guide/theme) · [Plugins](https://docs.denofy.com/guide/plugin) · [API](https://docs.denofy.com/reference/connecting) · [Roadmap](ROADMAP.md) · [Changes](CHANGELOG.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/forum-dark.webp">
  <img src="docs/images/forum.webp" alt="First page of the forum: menu at the top, the forums in their categories with the latest posts, the community at the right">
</picture>

## Why Denofy

- **It is all there.** Forums, articles, blogs, a gallery, downloads, small databases and your own pages use the same members, permissions, search and moderation. What you don't need never appears.
- **It is easy to run.** Your whole forum is one database and a folder with uploads. It runs with PostgreSQL, MySQL or MariaDB, and the installer can set one up. No cache server, and only the two packages that talk to the databases. Backups are made and checked every day, and encrypted copies can go to another place.
- **It respects people.** No trackers, no cookies except for the login and notices, nothing loaded from other servers by the forum itself. If you need analytics or ads, you turn them on yourself, and visitors are asked first. Members can take their data with them, or have it deleted.
- **It is fair.** Whoever is moderated sees why, and can object. Even while banned.
- **It works for everyone.** On a phone, with a keyboard, and without JavaScript. It is built for screen readers, too, but nobody has tried it with one yet.

## Where it stands

**Denofy is in beta.** This is version 0.10. Everything described here is built and covered by automated tests, but no real community has used it yet, nobody independent has reviewed its security, and neither the installer nor `compose.yaml` has been tried on a public server. [What's missing](#whats-missing)

## A look around

| | |
| --- | --- |
| ![A solved question with its answers](docs/images/topic.webp) **Topics** with solutions, reactions and quotes. A post shows who wrote it, above the text or in a column beside it | ![Albums with large pictures](docs/images/gallery.webp) **Gallery** with albums. Place, time and camera are removed from photos |
| ![Overview of the administration](docs/images/admin.webp) **Administration** that tells you what waits for you, with a search across all settings | ![A download with version and rating](docs/images/download.webp) **Downloads** with versions, notes about what is new, and ratings |
| ![A start page with articles](docs/images/home.webp) **Your own start page,** put together from blocks | ![Three pages on a phone](docs/images/phone.webp) **On the phone** it feels like an app, and can be installed like one |

## Try it in a minute

You need [Node.js](https://nodejs.org) 22.20 or later, and an empty database in PostgreSQL 14, MySQL 8.0 or MariaDB 10.6, or anything later. With Docker, this starts one to try it:

```bash
docker run -d --name denofy-try -p 127.0.0.1:5432:5432 -e POSTGRES_USER=denofy -e POSTGRES_PASSWORD=try postgres:17-alpine
```

```bash
git clone https://github.com/Denofy/Denofy
cd Denofy
npm ci --omit=peer
npm start
```

Open the address in the terminal. An installer in the browser asks for the database, here user `denofy`, password `try`, and for your account, which administers the forum.

With sample content instead:

```bash
export DATABASE_URL=postgres://denofy:try@localhost/denofy
npm run seed
npm start
```

The demo accounts are listed in [src/seed.ts](src/seed.ts). Their password is public, so never use them on a real server.

[Deno](https://deno.com) 2.9 or later works, too: `deno task start`. All tests run on both.

## Put it online

On a Linux server with a domain:

```bash
git clone https://github.com/Denofy/Denofy
sudo sh Denofy/install.sh
```

The installer asks a few questions and shows what it will do before it does it. For Docker, add `--docker`. [Installation in detail](https://docs.denofy.com/reference/install) explains both, and how to do it by hand. Everything you can set is in [Server settings](https://docs.denofy.com/reference/settings), including [email](https://docs.denofy.com/reference/settings#email).

**Moving from another forum?** Denofy brings members, topics, posts, private messages and files along, with most passwords and old links: from phpBB, MyBB, Flarum, XenForo, Discourse, WoltLab, Simple Machines and vBulletin. So far this was only tested with small, handmade data. See [Moving from another forum](https://docs.denofy.com/reference/import).

## What it can do

<details open>
<summary><b>Writing and reading</b></summary>

- An editor that shows the finished text, stored as Markdown. Mentions, quotes, tables, spoilers, coloured code, emoji
- Polls, solutions, votes for answers, several labels, scheduled topics, drafts on all devices, edit history
- Similar topics below a topic and while typing a title, hints and questions per forum
- Files by dragging, pasting or choosing. Only people who can read a post can open its files
- New replies appear without reloading, also for guests. Continue where you stopped on another device
- Search across every forum a person may see, unanswered topics, highlights, filters. Also from the address bar of the browser
</details>

<details>
<summary><b>More than a forum</b></summary>

- **Articles** by the editors and **blogs** by members, with comments
- **Gallery** with albums and captions, **downloads** with versions, ratings and a topic for questions
- **Databases** with your own fields, as a table or cards
- **Calendar** with repeated events, places, answers and reminders, also in the calendar of your phone
- **Own pages** from blocks, one of them as the first page of your site
- **Comments elsewhere:** your blog or website shows comments from the forum [below its articles](https://docs.denofy.com/admin/extending#comments-below-your-articles)
</details>

<details>
<summary><b>Members</b></summary>

- Profiles with your own fields and a cover, badges and ranks, reactions, private messages with reactions
- Follow or mute forums, labels and members. Bookmarks with reminders, an optional weekly letter
- For every kind of notification: here, by email, on the device, or not at all
- Groups that people join openly, on request, or automatically by rules everyone can read. Groups can be mentioned
- Visitors can write a reply first and sign up afterwards
- A [bot](https://docs.denofy.com/admin/members#the-bot) that welcomes new members and shows them around, if you want one
- First steps for newcomers, invitations, and a hint to the team when a first topic stays unanswered
</details>

<details>
<summary><b>Moderation</b></summary>

- Pin, lock, move, split and merge, many at once. Prepared replies, notes for the team, locking later, slow mode, reports, approval, warnings with points, bans, log
- Cases the team shares and discusses where only it can read
- A bin from which everything removed can come back, merging of posts, official answers
- Trusted members can improve wiki posts, and their reports hide a post until a moderator decides
- Against spam: a question or a small calculation at sign-up, reCAPTCHA or Cloudflare Turnstile if you want it, rules for words, links, names and address ranges, a spammer removed in one step
</details>

<details>
<summary><b>Administration</b></summary>

- Permissions per group, category, forum and member, with “Never”, single rights for moderators, an overview, and an explanation of why somebody may do something
- Limited administrators, who look after the design but don't see the members, for example
- Two themes in blue and green, each light and dark, a style editor for colours, fonts, logo and CSS, and [your own themes](https://docs.denofy.com/reference/themes) as a single file
- Your own main menu with submenus, your own words for every text of the interface, your own reactions, announcements for certain groups, pages or times
- Statistics without tracking: how fast questions get replies, whether new members stay
- Rules with consent, privacy policy, imprint, reports of illegal content without an account
- Updates with one click that go back by themselves if the new version doesn't start. Works as soon as releases are signed
</details>

<details>
<summary><b>Security and other software</b></summary>

- Two-factor login, passkeys, list of devices, email on new logins, accounts from other services (OpenID Connect), with the groups people have there
- REST API with personal keys, signed webhooks, Discord and Slack, Atom feeds. See [API and webhooks](https://docs.denofy.com/reference/connecting)
- [Extensions](https://docs.denofy.com/reference/extensions) through a stable interface, switched on without a restart. If one breaks something, the forum helps to find it. An official one is a [catalogue for plugins and themes](https://docs.denofy.com/reference/manual#plugins-and-themes)
- English, German, French and Spanish, [more can be added](https://docs.denofy.com/reference/translating), also those written from right to left
- Checked against WCAG 2.2 AA by ourselves, see [Accessibility](https://docs.denofy.com/reference/accessibility)
</details>

How fast it is, measured with 200,000 posts on PostgreSQL and MySQL, is in [Speed](https://docs.denofy.com/reference/performance).

## Commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start the forum |
| `npm run dev` | Start and reload on changes |
| `npm run seed` | Fill an empty database with samples |
| `npm run backup` | Make a backup now, also while the forum is running |
| `npm run fetch-copy -- latest` | Fetch the backup from [another place](https://docs.denofy.com/reference/backups#a-copy-in-another-place) |
| `npm run restore -- <file>` | Restore a backup, see [Backups and updates](https://docs.denofy.com/reference/backups) |
| `npm run reset-2fa -- <name>` | Turn off two-factor login for a locked-out account |
| `npm run denofy` | Members, settings, import and more, see [Command line](https://docs.denofy.com/reference/command-line) |
| `npm test` | Run the tests |

## What's missing

An independent security review and a trial run with a real community, among others. [ROADMAP.md](ROADMAP.md) lists everything with its order and the reasons behind it.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report vulnerabilities as described in [SECURITY.md](SECURITY.md).

[MIT license](LICENSE)
