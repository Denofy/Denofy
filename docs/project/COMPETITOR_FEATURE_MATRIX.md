# Feature matrix: Denofy and seven other forum programs

As of 30 December 2026. 69 features. The reasoning, the sources and the prices are in [COMPETITOR_ANALYSIS.md](COMPETITOR_ANALYSIS.md), what follows from it is in [PRODUCT_OPPORTUNITIES.md](PRODUCT_OPPORTUNITIES.md).

## How to read it

- **Missing**: not there, or only by programming it. **Basic**: works for simple cases. **Functional**: enough for most forums. **Advanced**: also for demanding forums. **Best-in-class**: the strongest of these eight, or level with the strongest. **N.a.**: does not apply (not needed in this version).
- **¹** needs an extension, a separate application or a certain plan. The level describes the program with it; "Missing ¹" means that only extensions by others might offer it, and none was checked.
- **²** assumed: no source found or opened for this cell.
- The other cells of the competitors rest on the release notes, feature pages, price pages and repositories listed in the analysis, together with general knowledge of these programs. They were not checked one by one, and the exact level is a judgement: nothing was installed or used with an account. Treat neighbouring levels as close, and check a cell again before quoting it in public.
- **Denofy was rated from its source code** (0.10.1 beta, commit 683f71a), not from its README. The code was read, not run.
- Versions compared: XenForo 2.3.14, WoltLab Suite 6.2.10, Invision Community 5.1.2, Flarum 2.1.2, Discourse 2026.12, NodeBB 4.17.4, phpBB 3.3.20. What is only announced (XenForo 2.4, WoltLab 6.3, phpBB 4.0) does not count, unless the last column says so.

## Reading and writing

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Forum tree, sub-forums, topic lists with filters | Advanced | Advanced | Advanced | Advanced | Functional | Advanced | Functional | Advanced ² | `src/forum-tree.ts`, `src/routes/forums.ts` |
| Numbered pages instead of endless scrolling | Best-in-class | Best-in-class | Best-in-class | Advanced ² | Missing | Basic | Functional | Best-in-class | `pager()` in `src/routes/forums.ts`. A ROADMAP promise |
| Use without JavaScript, also writing | Best-in-class | Basic ² | Basic ² | Basic ² | Basic | Basic | Basic ² | Best-in-class ² | Forms are plain POST; scripts only add comfort (ROADMAP promise, not re-tested here) |
| Editor showing the finished text | Functional | Advanced | Advanced | Advanced | Functional | Advanced | Functional | Basic | `public/rich.js`, `public/markdown.js` |
| Drafts on the server, scheduled topics and replies | Advanced | Functional | Functional ² | Functional ² | Functional ¹ | Advanced | Functional ¹ | Basic | `src/drafts.ts` |
| Mentions, quotes, multi-quote | Advanced | Advanced | Advanced | Advanced | Functional | Advanced | Functional | Basic | `public/suggest.js`, `public/app.js:570`. phpBB: mentions only in 4.0 alpha |
| Polls | Functional | Advanced ² | Advanced | Advanced | Functional ¹ | Advanced | Functional ¹ | Functional | `src/routes/forums.ts`; one poll per topic |
| Reactions | Advanced | Advanced | Advanced | Advanced | Basic ¹ | Advanced | Basic | Basic ¹ | Own reactions: `src/forum.ts:34` |
| Solved topics and votes for answers | Advanced | Advanced | Functional ² | Advanced | Functional ¹ | Advanced | Functional ¹ | Missing ¹ | `votePost` `src/forum.ts:749`; topic votes for ideas |
| Labels, prefixes, free tags | Functional | Advanced | Advanced | Advanced | Advanced | Advanced | Advanced | Basic ² | `setLabels` `src/forum.ts:732`; several labels, no free tags (ROADMAP: later) |
| Forms for new topics | Advanced | Advanced | Advanced | Functional ² | Missing ¹ | Advanced | Missing ² | Missing ¹ | `src/questions.ts` |
| Wiki posts, edit history | Functional | Advanced | Advanced ² | Advanced ² | Basic ¹ | Best-in-class | Functional ¹ | Basic ² | `src/posting.ts:40`, `src/forum.ts:299`; whole versions, no view of differences found |
| Image handling (small versions, formats) | Basic | Advanced | Advanced | Advanced | Functional ¹ | Advanced | Basic ¹ | Basic | Browser makes a 640 px copy, `public/app.js:434`; none for imported files or files sent by the API |
| Video upload | Basic | Functional | Advanced | Advanced | Missing ¹ | Functional | Basic ¹ | Basic ¹ | `src/videos.ts`; MP4/WebM as they are, no conversion. XenForo: conversion arrives with 2.4 |

## Finding things

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Full-text search | Functional | Advanced | Advanced | Advanced | Functional | Advanced | Functional ¹ | Functional | `src/search.ts`, `src/words.ts`; phrases, exclusion, prefix; no word stems, typing errors or CJK |
| Search filters | Advanced | Advanced | Advanced | Advanced | Functional | Best-in-class | Functional | Advanced ² | `src/routes/api.ts`, `searchFor` in `src/routes/forums.ts:758` |
| Search by meaning, similar topics | Basic | Basic ² | Basic ² | Basic ² | Missing ¹ | Best-in-class | Missing ² | Basic ² | `src/forum.ts:601` similar topics by words; nothing by meaning |
| Search engines: structured data, sitemap | Advanced | Advanced | Advanced | Advanced | Functional | Advanced | Basic | Basic ² | `src/seo.ts`, `src/routes/feeds.ts` |

## Community

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Private messages with several people | Advanced | Advanced | Advanced | Advanced | Functional | Functional | Advanced | Functional | `src/messages.ts`; reactions, search, read marks |
| Chat or rooms | Missing | Missing | Missing | Advanced ¹ | Missing ¹ | Best-in-class | Advanced | Missing | ROADMAP: later, or as an extension |
| Live updates | Functional | Basic | Advanced | Advanced | Functional | Best-in-class | Best-in-class | Missing | `src/live.ts`; no typing display, no presence in a topic. WoltLab: cloud only |
| Notifications, choice per kind | Advanced | Advanced | Advanced | Advanced | Functional | Advanced | Functional | Functional | `src/notices.ts` |
| Browser push | Functional | Functional | Functional | Functional ² | Functional ¹ | Functional | Functional ¹ | Missing | `src/push.ts`. phpBB: only in 4.0 alpha |
| Email digest | Functional | Advanced ² | Functional ² | Advanced | Missing ¹ | Advanced | Functional | Missing ¹ | `src/letter.ts` |
| Reply by email, mailing list | Missing | Missing ² | Missing ² | Missing ² | Missing ¹ | Best-in-class | Missing ² | Missing | ROADMAP: later, or as an extension |
| Badges, ranks, automatic groups | Functional | Advanced | Advanced | Best-in-class | Basic ¹ | Advanced | Basic ¹ | Basic | `src/community.ts`; five badge rules |
| Profile fields, follow, ignore | Advanced | Advanced | Advanced | Advanced | Functional ¹ | Advanced | Functional | Basic | `src/community.ts` |
| Bookmarks with reminders | Advanced | Functional | Functional ² | Functional ² | Missing ¹ | Advanced | Basic | Basic | `src/community.ts` |
| Paid memberships | Missing | Advanced | Advanced | Advanced | Missing ¹ | Advanced ¹ | Missing ¹ | Missing ¹ | ROADMAP 1.7 |
| Advertising places of your own | Missing | Advanced | Advanced | Advanced | Basic ¹ | Advanced ¹ | Basic ¹ | Basic ¹ | `src/services.ts` only knows Google's ads; ROADMAP: later |
| Federation (ActivityPub) | Missing | Missing | Missing ² | Missing ² | Missing ¹ | Advanced ¹ | Best-in-class | Missing | ROADMAP: later, or as an extension |

## Beyond the forum

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Articles, blogs, own pages | Functional | Functional | Advanced | Best-in-class | Basic ¹ | Basic | Basic ¹ | Missing ¹ | `src/areas.ts`, `src/own-pages.ts`; seven kinds of blocks |
| Gallery and downloads | Functional | Advanced ¹ | Advanced ¹ | Advanced ¹ | Missing ¹ | Missing | Missing | Missing ¹ | `src/areas.ts` |
| Calendar and events | Functional | Missing ¹ | Advanced ¹ | Best-in-class | Missing ¹ | Advanced ¹ | Missing ¹ | Missing ¹ | `src/calendar.ts`; no tickets, no sign-in at the door |
| Forum below articles of other sites | Functional | Missing ² | Missing ² | Functional ² | Missing ¹ | Advanced | Basic ¹ | Missing | `src/routes/articles.ts:27` |

## Moderation and safety

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Queue, reports, team notes | Advanced | Advanced | Advanced | Advanced | Functional | Advanced | Functional | Functional | `src/routes/queue.ts`, `src/team.ts` |
| Warnings with points, reasons, objections | Best-in-class | Advanced | Advanced | Advanced | Basic ¹ | Basic | Basic ² | Functional | `src/moderation.ts`; the member can object |
| Reports of illegal content without an account (EU rules) | Best-in-class | Basic ² | Basic ² | Basic ² | Missing ² | Functional ² | Missing ² | Missing ² | `src/cases.ts` |
| Split, merge, bulk actions, bin | Advanced | Advanced | Advanced | Advanced | Basic ¹ | Advanced | Functional | Advanced | `src/forum.ts:394`, `:419`, `src/bin.ts` |
| Levels of trust | Functional | Functional | Functional ² | Functional ² | Missing ¹ | Best-in-class | Functional | Functional | `src/trust.ts`; three levels |
| Spam defence | Functional | Advanced | Advanced | Advanced | Functional ¹ | Advanced | Functional ¹ | Basic | `src/rules.ts`, `src/signup-check.ts`, `src/spamcheck.ts`; nothing judges the text itself |
| AI-supported moderation | Missing | Missing ² | Missing ² | Basic ² | Basic ¹ | Best-in-class | Missing ² | Missing | Nothing found; member data would go to others |
| Rights per forum and group | Advanced | Advanced | Advanced | Advanced | Functional | Functional | Functional | Advanced | `src/access.ts`; `src/explain.ts` says why somebody may do something |
| Limited administrators | Functional | Advanced | Advanced | Advanced | Missing ² | Basic | Advanced | Advanced | `src/admin-rights.ts` |

## Accounts and privacy

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Two-factor login and passkeys | Advanced | Advanced | Advanced | Functional ² | Basic ¹ | Advanced | Functional | Basic ¹ | `src/twofactor.ts`, `src/passkeys.ts`. NodeBB: bundled plugin |
| Login with OpenID Connect or OAuth | Advanced | Advanced | Advanced | Advanced | Functional ¹ | Advanced | Functional ¹ | Basic | `src/oidc.ts`, also as the provider |
| SAML, LDAP, SCIM | Missing | Missing ¹ | Functional ¹ | Functional ¹ | Missing ¹ | Advanced | Functional ¹ | Basic | Nothing found in `src/`. phpBB: LDAP |
| Export and deletion by the member | Advanced | Basic ² | Advanced ² | Advanced ² | Functional | Advanced | Functional | Basic ² | `src/privacy.ts:18`, `:104` |
| No outside services by default | Advanced | Advanced ² | Advanced ² | Functional ² | Advanced | Advanced | Advanced | Advanced | `src/services.ts`, all off at first |

## Running it

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Installation | Functional | Functional | Functional | Functional | Functional | Functional | Functional | Functional | `install.sh`, `compose.yaml`; needs own server with Node, no shared hosting |
| Hosting by the maker | Missing | Advanced | Advanced | Best-in-class | Missing | Best-in-class | Advanced | Missing | None |
| Updates from the administration | Basic | Advanced | Advanced | Advanced | Functional | Advanced | Functional | Functional | `src/updates.ts`, `server/update.ts` are complete, but `src/release-key.ts` holds no key, so nothing can be installed (ROADMAP 1.0) |
| Backups, copies elsewhere | Advanced | Basic ¹ ² | Functional ¹ ² | Functional ¹ ² | Missing ¹ | Advanced | Missing ² | Basic | `src/backup.ts`, `src/elsewhere.ts`; encrypted, WebDAV and S3 |
| Several servers, files in object storage | Missing | Advanced ² | Advanced ² | Advanced ¹ | Basic ¹ | Best-in-class | Advanced | Basic ² | One process, files on the disk; later by design (ROADMAP) |
| Statistics | Functional | Advanced | Advanced | Advanced | Basic ¹ | Advanced | Functional | Basic | `src/stats.ts`; no download of the numbers found |
| Several languages of the interface | Functional | Advanced | Advanced | Advanced | Advanced | Best-in-class | Best-in-class | Advanced | `languages/`: English, German, French, Spanish; right-to-left |
| Content in several languages | Missing | Functional ² | Advanced | Advanced ² | Missing ¹ | Advanced | Missing ² | Missing | Only the interface; own texts per language in `src/own-texts.ts` |

## Building on it

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| REST API | Functional | Advanced | Missing ² | Advanced | Advanced | Best-in-class | Advanced | Missing | `src/routes/api.ts`, OpenAPI; no calls for administration, reports, calendar, polls |
| Webhooks | Functional | Advanced | Missing ² | Advanced | Missing ¹ | Advanced | Missing ¹ | Missing | `src/webhooks.ts`; six events, signed, repeated |
| Access for AI assistants (MCP) | Functional | Missing ² | Missing ² | Missing ² | Functional | Advanced | Missing ² | Missing | `src/routes/mcp.ts`; nine tools |
| Technical interface for extensions | Functional | Best-in-class | Best-in-class | Advanced | Advanced | Best-in-class | Advanced | Advanced | `src/extension.ts`, `src/hooks.ts`; no API or MCP calls and no templates from extensions; full access to the server |
| Theme system | Functional | Best-in-class | Best-in-class | Advanced | Advanced | Advanced | Advanced | Advanced | `src/themes.ts`, `src/style.ts`; colours and CSS, no templates |
| Choice of extensions and themes | Missing | Best-in-class | Advanced | Functional | Advanced | Best-in-class | Functional | Best-in-class | Catalogue on 30 Dec 2026: three entries, all by the project owner |
| Import from other software | Functional | Functional | Advanced | Advanced ² | Basic ¹ | Best-in-class | Basic ¹ | Functional | `src/import/`: eight programs; no Invision, NodeBB or Vanilla; one run, no second one for the rest; only small handmade dumps so far |

## Proof and trust

| Feature | Denofy | XenForo | WoltLab | Invision | Flarum | Discourse | NodeBB | phpBB | Denofy: where, and what limits it |
|---|---|---|---|---|---|---|---|---|---|
| Use in large real communities | Missing | Best-in-class | Advanced | Best-in-class | Advanced | Best-in-class | Advanced | Best-in-class | forum.denofy.com on 30 Dec 2026: 13 topics, two authors |
| Community that helps, outside contributors | Missing | Best-in-class | Advanced | Advanced | Advanced | Best-in-class | Functional | Best-in-class | GitHub on 30 Dec 2026: 2 stars, 0 forks |
| Stable releases and stated support time | Missing | Advanced | Advanced | Advanced | Functional | Best-in-class | Functional | Functional | 0.10.1 beta, no published release |
| Independent security review, record of fixes | Basic | Advanced | Advanced | Functional ² | Functional | Best-in-class | Advanced | Advanced | `SECURITY.md`: own review only; an outside one is open in the ROADMAP |
| Price and licence | Best-in-class | Functional | Functional | Basic | Best-in-class | Advanced | Advanced | Best-in-class | MIT, no paid parts |

## What it shows

Denofy's levels: Best-in-class 5, Advanced 20, Functional 25, Basic 5, Missing 14.

- **Strong**: writing and reading, moderation with reasons and objections, rights, private messages, privacy, backups. The code can stand beside the established programs here.
- **Weak where code alone does not help**: choice of extensions, real communities, helpers, releases, outside review.
- **Weak in the code**: image processing on the server, administration through the API, extension points, a search that understands word forms, SAML/LDAP, imports with a trial run and from Invision.
- **Missing on purpose or for later** (see ROADMAP.md): chat, federation, reply by email, several servers, paid memberships, advertising. These are gaps in the comparison, not mistakes.
