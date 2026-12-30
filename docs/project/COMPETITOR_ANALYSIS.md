# Denofy and its competitors

As of 30 December 2026. Compared with Denofy 0.10.1 beta (commit 683f71a). The single features are in [COMPETITOR_FEATURE_MATRIX.md](COMPETITOR_FEATURE_MATRIX.md), what follows for the product is in [PRODUCT_OPPORTUNITIES.md](PRODUCT_OPPORTUNITIES.md).

## How this was made

- **TESTED**: a public demo or an official running forum was opened and read as a guest. Nobody registered and no form was sent.
- **DOCUMENTED**: stated on the linked page.
- **ASSUMED**: from general knowledge or a conclusion, not confirmed by a source.

A tag covers the statement or the paragraph it stands in. Voices of users are single opinions, not surveys, and are given in our own words.

**Limits.** The websites of XenForo, Invision Community and phpBB refuse automated reading. For them we used feeds, search results, repositories and articles by others, so prices and details there are less certain. Nothing was installed, no administration area of a competitor was seen, and nothing was measured under load.

## In short

1. **The features of Denofy are not the main reason against it.** In reading, writing, moderation, rights and privacy its code stands beside programs that are many years older.
2. **What is missing is proof.** No published release, no real community, no large forum moved to it, no outside review, almost no extensions. The established competitors have releases, large communities and extensions.
3. **December 2026 is a good moment.** Invision 4 reaches its end of life, XenForo 2.4 is more than a year and a half late, WoltLab 6.2 made owners replace or update many plugins, and MyBB and phpBB owners wait for major versions.
4. **The strongest free competitor changed this autumn.** Flarum 2 is stable since October and brings messages, live updates, an audit log and access for AI assistants as free parts of its own. "Modern, light and free" alone no longer sets Denofy apart.
5. **What sets Denofy apart**: complete without extensions, works without JavaScript, numbered pages, reasons and objections in moderation, no outside services by default, MIT licence without paid parts.

| | Licence | Current version | Self-hosted | Hosted by the maker |
|---|---|---|---|---|
| Denofy | MIT | 0.10.1 beta | free | no |
| XenForo | proprietary | 2.3.14, 28 Nov 2026 | $195 once, updates for one year | from $60 a month |
| WoltLab Suite | core LGPL-2.1, apps commercial | 6.2.10, 15 Dec 2026 | from €129.99 once, updates for one year | from €35.95 a month, paid yearly |
| Invision Community | proprietary | 5.1.2, Dec 2026 | $499, then $199 a year | from $99 a month |
| Flarum | MIT | 2.1.2, 30 Dec 2026 | free | by others |
| Discourse | GPL-2.0 | 2026.12.0, 22 Dec 2026 | free | free plan, then from $100 a month |
| NodeBB | GPL-3.0 | 4.17.4, 28 Dec 2026 | free | from $20 a month |
| phpBB | GPL-2.0 | 3.3.20, Dec 2026 | free | no |
| MyBB | LGPL-3.0 | 1.8.41, 16 Sep 2026 | free | no |
| Vanilla (Higher Logic) | service only | no public versions | no | on request |

Sources for prices and versions are in the sections below.

---

## XenForo

**Positioning and audience.** The classic paid forum for owners of large hobby and interest communities who want an established program and a wide choice of add-ons. ASSUMED from its market; one voice calls it [the choice for a real forum](https://news.ycombinator.com/item?id=50944371) (DOCUMENTED, December 2026).

**Price and licence.** Proprietary. $195 once with one year of updates; hosted at $60, $100 or $250 a month depending on page views; removing the maker's name costs extra. DOCUMENTED by [a third party that quotes the price page](https://dbotmaker.io/review/xenforo), not checked on XenForo's own page. A renewal is reported at about $60 a year; older sources say $40 to $55, so this is uncertain. Since 27 November the licence states that it does not expire and that updates last twelve months. DOCUMENTED ([announcements](https://xenforo.com/community/forums/announcements/index.rss)).

**Version.** 2.3.14 of 28 November 2026, a security release. DOCUMENTED (same feed).

**Strengths**
- Moderation, prefixes, trophies, rights and a large market of add-ons and styles. ASSUMED, not checked in detail.
- API with keys and OAuth 2. DOCUMENTED ([developer docs](https://docs.xenforo.com/api)). [Webhooks](https://xenforo.com/community/threads/automate-workflows-with-webhooks.217128/) and [passkeys](https://xenforo.com/community/threads/passwordless-logins-with-passkeys.220458) since 2.3. DOCUMENTED.

**Weaknesses**
- 2.4 was announced on 13 September 2024 for the turn of that year and is still not released. XenForo's own community has been running it since 24 December 2026. DOCUMENTED ([overview](https://dcstyle.info/blog/xenforo-2-4-features), [feed](https://xenforo.com/community/forums/announcements/index.rss)). Customers complain about the delay and about lost trust ([thread](https://xenforo.com/community/threads/xf-2-4-general-discussion-feedback-complaints-random-off-topic-posts-etc.225303/)).
- In September 2026 one release closed 14 vulnerabilities in the versions 2.2.0 to 2.3.12. DOCUMENTED (feed). That speaks for open handling as much as against the code.

**Extensions and themes.** Add-ons in PHP with a developer mode, templates that styles can change, style properties. ASSUMED in detail. In December an open-source command line tool appeared. DOCUMENTED (feed).

**Moving in.** Importers come as a free add-on. The help page names XenForo 2, vBulletin 3.6 to 5.3 and IPS 4; an older list also names phpBB, MyBB and SMF. DOCUMENTED ([help](https://xenforo.com/help/importing), [older list](https://xenforo.com/community/threads/pre-sales-faq.4951)). No importer from Discourse, Flarum or WoltLab was found.

**Install and update.** PHP and MySQL, also on shared hosting; updates from the administration. ASSUMED.

**2026.** Better behaviour under swarms of bots, and for 2.4: a new editor with tables and task lists, video upload with conversion, storage limits with an overview, labels for private messages, search in own fields. DOCUMENTED ([feature series](https://xenforo.com/community/forums/have-you-seen/index.rss)).

**What Denofy can learn.** Image and video processing on the server, an overview of storage, search in own profile and topic fields. And: do not announce dates.

**Why an owner picks it instead of Denofy today**

| Reason | What removes it |
|---|---|
| Proven in many large forums (ASSUMED, not counted) | One documented move of a real forum with a million posts, with numbers and problems |
| Add-ons and styles for nearly everything | One-click installation of signed extensions, more extension points, ten to fifteen well-kept extensions of our own |
| A company answers for it | A written support time per version, a security contact with stated reaction times, later paid help by partners |
| Paid memberships and advertising places | ROADMAP 1.7, and places for own banners without tracking |

---

## WoltLab Suite

**Positioning and audience.** Forum plus matching applications, strongest in German-speaking countries. The maker names more than 5,000 communities. DOCUMENTED as the maker's own claim ([website](https://www.woltlab.com/en/)). For Denofy, with German as its second language, it is the closest paid competitor. ASSUMED.

**Price and licence.** Core under LGPL-2.1 ([repository](https://github.com/WoltLab/WCF)), applications commercial. From €129.99 once with one year of updates; hosted from €35.95 a month if paid yearly, €39.95 if paid monthly. SAML and OpenID Connect only in the Enterprise plan. DOCUMENTED ([prices](https://www.woltlab.com/de/cloud/)).

**Version.** 6.2.10 of 15 December 2026; 6.1 and 6.0 still get fixes. TESTED ([official forum opened](https://www.woltlab.com/community/)).

**Strengths**
- Forum, gallery, calendar, files, blog and, new in 6.2, a database application fit together. DOCUMENTED ([features](https://www.woltlab.com/en/features/)).
- Paid memberships, advertising, trophies, forms for topics, content in several languages. DOCUMENTED (same page).
- Hosted forums can move in from nine programs, and WoltLab does the work for free with a fitting plan. DOCUMENTED ([prices](https://www.woltlab.com/de/cloud/)).

**Weaknesses**
- Live updates, typing display, image optimisation and included Elasticsearch exist only in the hosted version. DOCUMENTED (same page).
- Major versions break plugins. More than 150 had to be prepared for 6.2, with criticism from users ([thread 314476](https://www.woltlab.com/community/thread/314476/)), and one plugin maker charges for the change ([article](https://darkwood.design/article/100-woltlab-suite-6-2-modern-views-more-convenience-and-powerful-plugin-updates/)). DOCUMENTED.
- No REST API for other programs was found; the documented [RPC API](https://docs.woltlab.com/6.2/php/api/rpc_api/) serves its own interface. ASSUMED missing.

**Extensions and themes.** Packages in PHP, a store, a style editor. DOCUMENTED ([docs](https://docs.woltlab.com/6.2/)).

**Install and update.** PHP 8.1.2 and MySQL 8.0.30 or MariaDB 10.5.15 at least; also on shared hosting. DOCUMENTED ([requirements](https://manual.woltlab.com/en/requirements/)).

**2026.** Version 6.3 is being presented in articles since October, without a date: header and footer layouts in the style editor, polls anywhere and several per post, several labels per group, a new gallery upload, shared albums, text snippets, reactions in conversations, answers to events from a post. DOCUMENTED ([blog](https://www.woltlab.com/de/blog/)). Denofy already has snippets for the team, several labels and reactions in messages.

**What Denofy can learn.** Polls as a building block for any text. Announcing a version as a series of short articles with pictures. Moving forums in as a service.

**Why an owner picks it instead of Denofy today**

| Reason | What removes it |
|---|---|
| Runs on cheap shared hosting | Nothing in the code: Denofy needs Node. A tested guide for the cheapest suitable servers, or hosting by a partner |
| Help and contract in German | German manual, German support area in the own forum, a named partner |
| Paid memberships | ROADMAP 1.7 |
| Moving in is done for them | A trial run of the import with a report, and a guide "from WoltLab to Denofy" tested with a real forum |

---

## Invision Community

**Positioning and audience.** Community suite for brands and large communities, with courses, shop, events and automation. DOCUMENTED ([overview by a third party, August 2026](https://www.stylesfactory.pl/blog/ips/what-is-invision-community/)).

**Price and licence.** Proprietary. Hosted: $99, $169, $259 and $619 a month, Enterprise on request. Self-hosted "Classic": $499, then $199 a year. DOCUMENTED (same source, not checked on Invision's own page).

**Version.** 5.1.2 of December 2026. DOCUMENTED ([release notes](https://invisioncommunity.com/release-notes-v5/), read through search results). Version 4 reaches its end of life on 31 December 2026. DOCUMENTED by the third party above; confirm it before using it in public.

**Strengths.** The widest range of applications of all programs here. Page and theme editors, limited views of content, courses. In 5.1: events with registration, guest lists, paid tickets and check-in with a QR code. DOCUMENTED ([news](https://invisioncommunity.com/news/)).

**Weaknesses**
- Self-hosting comes second: live topics, summaries and other features exist only in the hosted version, and Classic has no server support. DOCUMENTED (search results from its forum).
- Version 5 dropped the old plugins. Some customers report lost functions and higher prices and leave for XenForo, others say they need fewer add-ons now ([Trustpilot](https://www.trustpilot.com/review/invisioncommunity.com)). DOCUMENTED, small sample.

**API.** REST, webhooks and GraphQL from the second plan upwards. DOCUMENTED (third party above).

**Moving in, install, update.** PHP and MySQL for Classic, updates from the administration. ASSUMED.

**What Denofy can learn.** Events that grow with their use. And as a warning: features that only the hosted version gets cost the trust of those who host themselves.

**Why an owner picks it instead of Denofy today**

| Reason | What removes it |
|---|---|
| Shop, courses, paid tickets | Not worth copying. Paid memberships (ROADMAP 1.7) cover the most common case |
| Hosting with support and contracts | A partner; not a matter of code |
| The own forum already runs on it | **An importer. Denofy has none for Invision**, although version 4 ends now |

---

## Flarum

**Positioning and audience.** Light, modern, free forum for smaller communities and developers. DOCUMENTED ([website](https://flarum.org)).

**Price and licence.** MIT, free. 6,776 stars on GitHub.

**Version.** 2.0.0 stable on 9 October 2026 after 1,234 days of work ([announcement](https://discuss.flarum.org/d/40026)); 2.1.2 on 30 December 2026, a security release ([releases](https://github.com/flarum/framework/releases)). DOCUMENTED.

**Strengths**
- Free first-party extensions for messages, live updates with a typing display, audit log, data protection, login provider, AI and MCP. DOCUMENTED ([changelog](https://github.com/flarum/framework/blob/v2.1.0/CHANGELOG.md)).
- PHP 8.3 with MySQL, MariaDB, PostgreSQL or SQLite; installation with an archive or Composer; extension manager in the browser. DOCUMENTED ([installation](https://docs.flarum.org/2.x/install)).
- A real ecosystem: 416 repositories on GitHub carry its topic. DOCUMENTED (count on 30 December 2026).

**Weaknesses**
- Reading works without JavaScript, writing and login don't. TESTED for reading ([official forum](https://discuss.flarum.org)); voice on [writing](https://news.ycombinator.com/item?id=44683983).
- The front page of its official forum loads about 905 kB of compressed scripts. TESTED, 30 December 2026.
- Core functions are extensions, so updates depend on them. Users report trouble with updates and the extension manager ([one thread](https://discuss.flarum.org/d/40797), [another](https://discuss.flarum.org/d/40788)). DOCUMENTED.
- No importer from the makers was found, but [one by a community developer](https://discuss.flarum.org/d/39527). DOCUMENTED.

**2026.** Minor versions about every three months. A [proposal](https://discuss.flarum.org/d/40786) promises support for version 2 until October 2029. DOCUMENTED.

**What Denofy can learn.** Extensions of its own as examples and as a guarantee. A public promise how long a version is supported.

**Why an owner picks it instead of Denofy today**

| Reason | What removes it |
|---|---|
| Runs on shared hosting | See WoltLab |
| Hundreds of extensions and a helping community | Extension installation, documentation with complete examples, answers in the own forum within a day |
| Stable version and stated support | The first signed release and a one-page support policy |
| Better known, same licence | A page "Denofy or Flarum" that shows what is included without extensions |

---

## Discourse

**Positioning and audience.** Community platform for software projects, companies and larger communities; the reference for open-source forums. ASSUMED.

**Price and licence.** GPL-2.0. Hosted: a free plan (2 team members, 10 categories, 5 GB), $100, $500, Enterprise on request. DOCUMENTED ([prices](https://www.discourse.org/pricing)).

**Version.** 2026.12.0 of 22 December 2026: 961 changes, 125 of them features, 16 security fixes. Versions with longer support every six months. DOCUMENTED ([releases](https://releases.discourse.org/)).

**Strengths**
- Development speed, complete API, trust levels, reply by email, about 55 import scripts in the [repository](https://github.com/discourse/discourse/tree/main/script/import_scripts). DOCUMENTED.
- AI functions for summaries, spam and search by meaning; workflows; voice and video rooms since September. DOCUMENTED (releases).
- One command installs it, even without an own domain or email. DOCUMENTED ([guide](https://github.com/discourse/discourse/blob/main/docs/INSTALL-cloud.md)).

**Weaknesses**
- Topics scroll endlessly (ASSUMED for the current version; guests without JavaScript get numbered pages, TESTED). Some users want [pages with numbers](https://news.ycombinator.com/item?id=43284226) or find it [too focused on what is new](https://news.ycombinator.com/item?id=42588686). DOCUMENTED.
- Too complex for members without technical knowledge, says [one owner](https://meta.discourse.org/t/421159). DOCUMENTED.
- PostgreSQL, Redis and Docker; 1 GB of memory with swap at least, 2 GB or more recommended. DOCUMENTED (guide above).
- Some functions need a language model that owners have to provide themselves when they host it. DOCUMENTED (releases).
- Changing to the long-supported version has a trap: it can jump to the newest one without a way back ([report](https://meta.discourse.org/t/408779)). DOCUMENTED.

**Extensions and themes.** Plugins with a rebuild of the container, theme components from the administration, 48 plugins delivered with it. DOCUMENTED (repository).

**What Denofy can learn.** Showing changes to owners before they become the default. The number of importers as a way to grow. Checked long-term versions.

**Why an owner picks it instead of Denofy today**

| Reason | What removes it |
|---|---|
| Proven with very large communities | Measurement with a million posts and many visitors at once (open in the ROADMAP), then a real case |
| API for everything, automation | API for members, groups, forums and reports; more webhook events |
| Reply by email, chat, federation | As extensions, which needs more extension points first |
| SAML for companies | Only if companies ask; OpenID Connect covers most newer login services |
| Free hosted start | A public demo that resets itself lowers the barrier at much lower cost |

---

## NodeBB

**Positioning and audience.** Live forum on Node.js, today with a focus on connecting to the Fediverse. DOCUMENTED ([website](https://nodebb.org)). Technically the closest relative of Denofy.

**Price and licence.** GPL-3.0. Hosted for $20, $100, $250 or $750 a month. DOCUMENTED ([prices](https://nodebb.org/pricing)).

**Version.** 4.17.4 of 28 December 2026. TESTED ([official forum](https://community.nodebb.org) opened, runs this version). 15,270 stars on GitHub.

**Strengths.** Chat, live updates, federation with ActivityPub, API with a description for programs, several processes with Redis. Two-factor login, push and search come as bundled plugins. DOCUMENTED ([repository](https://github.com/NodeBB/NodeBB)). One hosted customer is [very satisfied](https://news.ycombinator.com/item?id=48257008).

**Weaknesses**
- Import plugins are old: the main one was last changed in September 2023. DOCUMENTED ([repository](https://github.com/akhoury/nodebb-plugin-import)).
- The demo scrolls endlessly by default, pages are an option, and new members can't post there at the moment because of spam. TESTED ([demo](https://try.nodebb.org/)).
- Needs MongoDB, Redis or PostgreSQL; no MySQL. DOCUMENTED (repository).

**2026.** Monthly minor versions, mostly about federation, plus search in chats and an optional end to storing IP addresses. DOCUMENTED ([releases](https://github.com/NodeBB/NodeBB/releases)).

**What Denofy can learn.** Federation works, but it takes most of a team's time. Good reason to keep it as an extension.

**Why an owner picks it instead of Denofy today**

| Reason | What removes it |
|---|---|
| Chat and federation | Extensions, after the extension points for API calls and notifications exist |
| Hosting from $20 a month | A partner, or a ready-made image at common hosting companies |
| Many years in use | Trial run with a real community |

---

## phpBB

**Positioning and audience.** The free classic for hobby forums on cheap hosting. ASSUMED.

**Price and licence.** GPL-2.0, free.

**Version.** 3.3.20 of December 2026 ([repository](https://github.com/phpbb/phpbb)). Version 4.0 is in its [second alpha](https://blog.phpbb.com/2026/04/27/phpbb-4-0-0-a2-release/) since April 2026. DOCUMENTED.

**Strengths.** Runs nearly everywhere, detailed rights, many languages, extensions and styles, a large body of help. ASSUMED. Many databases and login through LDAP. DOCUMENTED (repository).

**Weaknesses**
- 3.3 has no mentions, no push, no reactions, no two-factor login and no API in its core. DOCUMENTED (file list of the repository, 30 December 2026). 4.0 adds mentions and push; the other three were not found there either.
- One long discussion is about [disappointment with 4.0](https://www.phpbb.com/community/viewtopic.php?p=16116751). Owners report [overload by bots](https://news.ycombinator.com/item?id=51079869). DOCUMENTED.

**What Denofy can learn.** Owners stay for twenty years when an update never destroys anything. That is worth more than features.

**Why an owner picks it instead of Denofy today**

| Reason | What removes it |
|---|---|
| Shared hosting for a few euros | See WoltLab. Some of these owners can't be won |
| It already runs, and moving is risky | Trial run of the import, second run for the rest, a guide with a real phpBB forum |
| Known for twenty years | Time, releases, support policy |

---

## MyBB

Free classic in PHP, LGPL-3.0, 1,251 stars. 1.8.41 of 16 September 2026 closed [24 vulnerabilities](https://blog.mybb.com/2026/09/16/). Version 1.9 with new themes is not released; its milestone stood at 88 percent. DOCUMENTED ([repository](https://github.com/mybb/mybb)). Its community forum asks visitors to prove that they are human and was not opened. Plugins and themes in PHP, no official REST API: ASSUMED.

**Why instead of Denofy:** it runs on shared hosting and is familiar. **What removes that:** the tested import. Denofy already reads MyBB including passwords (`src/import/sources.ts`, `src/old-passwords.ts`), but only small handmade dumps have been tried.

## Vanilla (Higher Logic)

Customer communities for companies, only as a service. Price on request; comparison sites name [$24,000 a year](https://www.capterra.com/p/141384/Vanilla/) and more. DOCUMENTED by third parties. The former open-source repository can no longer be reached (checked on 30 December 2026), and [one guide](https://www.365i.co.uk/app-categories/forum-software/) says that the open edition ended at the start of 2025.

**Why instead of Denofy:** contracts, support, connections to sales and support systems. **What removes that:** nothing sensible; it is another market. The owners of old self-hosted Vanilla forums are a small group without a way forward. An importer for them would be cheap if somebody provides a dump.

## Smaller and newer ones

- **[Apache Answer](https://github.com/apache/answer)**: questions and answers, Apache-2.0, Go, 2.0.4 of 21 December 2026, 15,742 stars. Version 2 brought an AI assistant, MCP and API keys. DOCUMENTED. Competes where a forum is only used for support.
- **[Lemmy](https://github.com/LemmyNet/lemmy)** and **[PieFed](https://join.piefed.social)**: federated link communities like Reddit, sorted by votes. Lemmy 0.19.22 of 8 December 2026, 1.0 in beta. DOCUMENTED. Another idea of community than Denofy's.
- **[bbPress](https://wordpress.org/plugins/bbpress/)** and **[Asgaros Forum](https://wordpress.org/plugins/asgaros-forum/)**: forums inside WordPress, both updated in the last days of December 2026. DOCUMENTED. Chosen because a WordPress site exists. Denofy's answer is its comments below articles of other sites.
- **[Misago](https://github.com/rafalp/Misago)**: Python, GPL-2.0, 0.39.6 of June 2026, similar in spirit, mostly the work of one person. DOCUMENTED, forum TESTED. A look at what happens when a good program stays without a community: few extensions, slow growth (ASSUMED).
- **[Talkyard](https://github.com/debiki/talkyard)**: questions, ideas and blog comments, AGPL, May 2026. DOCUMENTED.

---

## Page weight of the front pages

TESTED on 30 December 2026, compressed, HTML and script files named in the page. The forums differ in content, and Denofy's is nearly empty, so only the scripts are roughly comparable.

| Forum | HTML | Scripts |
|---|---|---|
| forum.denofy.com | 5 kB | 31 kB |
| woltlab.com/community | 24 kB | 472 kB |
| community.nodebb.org | 72 kB | 455 kB |
| discuss.flarum.org | 43 kB | 905 kB |

XenForo, Invision and phpBB could not be opened. Discourse loads its scripts in a way this method does not catch.

## What was not checked

Administration areas, updates and imports of the competitors in practice; behaviour under load; accessibility; the number and quality of add-ons for XenForo and Invision; prices of XenForo and Invision on their own pages.
