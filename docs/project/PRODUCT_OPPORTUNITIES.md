# Ten opportunities for Denofy

As of 30 December 2026, from [COMPETITOR_ANALYSIS.md](COMPETITOR_ANALYSIS.md) and [COMPETITOR_FEATURE_MATRIX.md](COMPETITOR_FEATURE_MATRIX.md). Ranked by value for effort. All of them fit the promises in ROADMAP.md: no endless scrolling, no tracking, no hidden algorithm.

Value and effort are estimates. S: small and contained. M: several parts of the code. L: a project of its own.

**Before all of them** stand three points that the ROADMAP already names and that no feature replaces: the first signed release, a trial run with a real community, and a real large forum moved to Denofy. The key for the release needs the owner of the project. Until it exists, the update function has nothing to install (`src/release-key.ts`).

| # | Opportunity | Value | Effort |
|---|---|---|---|
| 1 | Trial run of the import, with a report (built) | high | S to M |
| 2 | Written support policy and security times | high | S |
| 3 | Importer for Invision Community 4 | high | M |
| 4 | API for administration, more webhook events | high | M |
| 5 | Import what is left out today, and a second run | high | M to L |
| 6 | Small versions of images made on the server | medium | M |
| 7 | More extension points, then signed installation | very high | L |
| 8 | Search that knows word forms | medium | M |
| 9 | Public demo and honest comparison pages | medium | S to M |
| 10 | Polls in any post, several per topic | medium | M |

## 1. Trial run of the import

**Built** on the same day: `--dry-run`. What follows is the reasoning from before.

**Today:** the import runs in one transaction, all or nothing, and each program only once (`src/import/run.ts:50`). There is no way to see beforehand what will be missing.
**Idea:** the same run, rolled back at the end, with a report: what was counted, what was skipped and why, which names or addresses collide.
**Why first:** moving is the largest fear of every owner of an existing forum, and nearly all of them have one. The transaction already exists, so much of the work is the report. It also makes the first real move safer.

## 2. Support policy

**Today:** SECURITY.md says how to report a problem and that only the latest version is supported. That is honest for a beta, but an owner who plans for years learns nothing about the time after 1.0.
**Idea:** one page: how long each version is supported, how quickly security problems are answered, what "stable interface" means, no dates for features.
**Why:** Discourse has versions with longer support, Flarum has proposed a period of three years, XenForo has just written its periods into the licence. It costs little time and no code. Only promise what one person can keep.

## 3. Importer for Invision Community 4

**Today:** eight programs, Invision is not among them (`src/import/sources.ts`, `more-sources.ts`).
**Why now:** version 4 is reported to end on 31 December 2026, the next version drops old plugins, and self-hosting costs $199 a year. These owners have to decide now anyway.
**Needs:** a real dump, with the owner's permission. Without one this would again be tested only with handmade data.

## 4. API for administration and more webhook events

**Today:** about 40 calls for reading, writing and moderating. None creates or changes members, groups or forums, and none handles reports, the calendar, bookmarks or polls (`src/routes/api.ts`). Webhooks know ten events (`src/webhooks.ts`).
**Idea:** members, groups, group membership, forums, bans and reports, each behind a scope of its own that only administrators can give; events for bans, changed groups and deleted members.
**Why:** connecting a shop, a club administration or a game server needs exactly this. It also softens the lack of SCIM.
**Care:** every new right here is a new way in. Limits of limited administrators (`src/admin-rights.ts`) must apply.

## 5. Import what is left out, and a second run

**Today:** members, passwords, forums, posts, files, messages, polls, likes and bans come along. Groups, rights, own fields, warnings, badges and the content of galleries or blogs don't (`src/import/shape.ts`). Different reactions all become a like.
**Idea:** groups and own fields first, then kinds of reactions. After that a second run that only brings what is new since the first, so that a large forum is closed for minutes and not for hours.
**Why not higher:** the second run is hard to get right. Do it with the first real forum, not before.

## 6. Small versions of images made on the server

**Today:** the browser makes a small copy when somebody uploads a picture (`public/app.js:434`). Pictures from an import or the API never get one, so old topics full of photos load the originals.
**Idea:** make them in the background, in a thread or process of its own.
**Decision needed:** Node can't do this itself. It takes a dependency or a program on the server, and the project has been very careful with both. An optional program that is used if present would fit best.

## 7. More extension points, then signed installation

**Today:** events, slots, widgets, settings, tables, jobs and pages exist (`src/extension.ts`, `src/hooks.ts`). An extension can't add API calls, tools for assistants or kinds of notifications, and can't change a template. Themes install with one click, extensions by hand, because they can do everything the server can. The catalogue has three entries, all by the project owner.
**Idea:** first the missing points, then signatures (the ROADMAP names this decision), then ten to fifteen extensions of our own from the list under "Later": chat, formulas, own banners, free tags.
**Why:** the lack of extensions is the reason against Denofy that appears with nearly every competitor. Highest value of all, but only in seventh place because of the effort, and because authors come only when there are forums.

## 8. Search that knows word forms

**Today:** exact words and beginnings of words, phrases, exclusion, accents (`src/search.ts`, `src/words.ts`). "Houses" does not find "house", typing errors find nothing, and Chinese or Japanese is not split into words.
**Idea:** word stems for the four languages that come with it, pairs of characters for Chinese, Japanese and Korean, a suggestion when nothing was found. No outside service.
**Why:** "Knowledge stays findable" is a promise, and search is where members notice the difference to Discourse.

## 9. Public demo and honest comparison pages

**Today:** whoever wants to see the administration has to install Denofy.
**Idea:** a demo with sample content that resets itself every hour, without email and uploads; pages "from phpBB, WoltLab, XenForo, Invision to Denofy" that also say what is missing.
**Why:** it replaces a part of the free hosted start that Discourse offers.
**Care:** NodeBB had to stop posts by new members in its demo because of spam. Shared accounts and resets avoid that.

## 10. Polls in any post

**Today:** one poll per topic, in the first post (`poll` belongs to a topic in `src/migrations.ts:138`).
**Idea:** polls as a block inside a post, an article or an event, several if needed.
**Why:** WoltLab brings this with 6.3, and Discourse has it. Useful for clubs that decide several things in one topic.

## Considered and left out

- **Chat, federation, reply by email:** wanted by some, but large and with lasting work. NodeBB shows how much federation takes. Right as extensions, after number 7.
- **Paid memberships:** already ROADMAP 1.7 and needs legal advice first. For XenForo and WoltLab owners it is a real reason to stay.
- **AI summaries and search by meaning:** need another company or strong hardware, and touch the promise about data. Access for assistants that members connect themselves is already there.
- **Several servers, object storage:** wait for a forum that needs them, as the ROADMAP says.
- **Courses, shop, tickets:** another product.
