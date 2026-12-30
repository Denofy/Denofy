# Roadmap

Where Denofy is going, and in which order. Some later parts are built already, while points further up are still open. Everything under 1.0 has to be done before Denofy leaves beta.

**What "finished" means:** every box is ticked, automated tests cover the feature including who is *not* allowed to use it, it works on a phone and with a keyboard, member data is part of export and deletion, and the documentation is up to date.

**How the order came about:** first what protects people and the operator, then what a public forum can't do without, then comfort, then growth. The research behind it is at the [end of this page](#research).

## What members can rely on

These promises apply to every release and settle arguments about new features.

- **Real pages, no endless scrolling.** You always know where you are, the browser's search works, and every post has an address that stays.
- **Knowledge stays findable.** Public topics can be read and found by search engines without an account.
- **You decide what reaches you.** Every kind of message can be turned off, and nothing is sorted by a hidden algorithm.
- **Your posts are yours.** Export and deletion without asking anyone. No tracking, no data to third parties.
- **Fair treatment.** Whoever is restricted learns why and can object.
- **Fast on an old phone.** Pages work without JavaScript, and scripts only add comfort.

## 0.1 Foundation (done)

- [x] Forums, topics, replies, permissions per group and forum
- [x] Markdown editor with preview, mentions, quotes, polls, labels, solutions, reactions
- [x] Private messages, notifications, unread tracking, search
- [x] Reports, bans, approval of new members' posts, moderation log
- [x] Data export and account deletion
- [x] Extensions
- [x] Email: confirmed addresses, password reset, bundled notifications

## 0.2 Safe accounts, fair moderation (done)

- [x] Two-factor login with authenticator apps and recovery codes
- [x] Two-factor login can be made mandatory for the team
- [x] List of logged-in devices, log out remotely, email on login from a new device
- [x] Password (and code) needed again before sensitive changes
- [x] Warnings with points that expire, automatic bans from a set number of points
- [x] Members are told what was decided and why, and can object
- [x] Block members
- [x] Spam defence: question at sign-up, links from new members are reviewed, remove a spammer in one step
- [x] Moderators see at a glance how much is waiting for them

## 0.3 Ready for the public

- [x] Pages for rules, privacy, imprint and contact, linked in the footer; consent to the rules at sign-up
- [x] Report illegal content without an account, with confirmation of receipt and an answer
- [x] People who report something learn the outcome
- [x] Found by search engines: descriptions, canonical addresses, sitemap, `robots.txt`, structured data for discussions, link previews
- [x] RSS feeds for forums and topics
- [x] Automatic backups with a tested way to restore them
- [x] Maintenance mode, health check, error log in the admin area
- [x] Limits for crawlers that ignore the rules
- [x] Guides for Docker, systemd, Caddy and nginx; guide for backups and updates
- [x] Automated tests on every change. They also build the Docker image, start it, make a backup and restore it, and install, update and remove the forum on a fresh Linux machine
- [ ] Follow the guide for installing by hand once, word for word, on a fresh server
- [x] Accessibility check against WCAG 2.2 AA, see [Accessibility](https://docs.denofy.com/reference/accessibility)
- [ ] Accessibility check with a screen reader

## 0.4 Writing and files

- [x] Images and files: drag, paste or choose; limits per group; previews
- [x] Remove location data from uploaded photos
- [x] Quote selected text, quote several posts
- [x] Emoji picker, spoilers, tables, code highlighting
- [x] Previews for pasted links; videos load only after a click
- [x] Drafts stored on the server, available on every device
- [x] Time limit for editing, scheduled topics
- [x] Similar topics are suggested while writing a title
- [x] Hints and question forms per forum, for example "Which device? What have you tried?"

## 0.5 Moderation for larger forums (done)

- [x] Split and merge topics, move single posts, act on many topics at once
- [x] Trust levels: members gain abilities through taking part
- [x] Posts are hidden automatically after several trusted reports
- [x] Notes about members, shared cases with discussion in the team
- [x] Team members take on cases, so nobody works on the same one and nobody carries everything alone
- [x] Rules for words, links, email domains, reserved names and address ranges
- [x] Optional connection to spam databases, off by default because data leaves the server
- [x] Wiki posts, announcements across the forum, slow mode

## 0.6 Community (done)

- [x] A good start for newcomers: a short introduction, a marker so others are kind, a hint to the team when a first post stays unanswered
- [x] List of unanswered topics, highlights of the week
- [x] Reading comfort: keep the position on every device, only show the author's posts, print view, font size
- [x] Several groups per member, joining groups on request, automatic promotion by clear rules
- [x] Follow or mute forums, labels and members
- [x] Bookmarks with reminders
- [x] Badges and ranks
- [x] Own profile fields, profile cover
- [x] Invitations, invite-only forums
- [x] Live updates without reloading, browser push notifications, weekly digest
- [x] More than one label per topic, voting for ideas

## 0.7 Open to other software (done)

- [x] Documented REST API with personal keys and fine-grained rights
- [x] Webhooks
- [x] Passkeys
- [x] Log in with other accounts (OpenID Connect), Denofy as a login for other sites
- [x] Import from other forum software, with working old links and passwords where possible
- [x] Command line for administration

## 0.8 Looks and languages

- [x] Translations, starting with German; language per member
- [x] Style editor: colours, fonts, logo, own CSS
- [x] A modern look with all forums at the side, and a quick menu on phones
- [x] Themes: gallery, trying out, sharing as a file, choice for members
- [x] Extensions can add settings, blocks and themes, with a stable, versioned interface. Switched on and off without a restart; safe mode for emergencies
- [x] Install as an app on the phone
- [x] A new base design with one set of symbols and its own font, delivered by the forum itself
- [x] First page with a picture and news, own menu entries, a real footer with links and profiles elsewhere, colours for group names

## 0.9 Hardening

- [x] Measured with 200,000 posts on PostgreSQL and MySQL, with [published results](https://docs.denofy.com/reference/performance)
- [x] Measured with one million posts on PostgreSQL, see [the audit](docs/project/AUDIT.md#speed-and-reliability)
- [ ] Measured again with one million posts, with MariaDB, and with many visitors at once. The earlier numbers for a million came from SQLite, which Denofy no longer uses
- [x] Search filters: author, date, label, solved, sort order
- [x] Statistics for administrators, without tracking people
- [x] Our own security review of all code, with fixes and tests. See [SECURITY.md](SECURITY.md)
- [ ] Independent security review
- [x] Tested on Deno, with every change
- [ ] Trial run with a real community
- [ ] A real, large forum moved to Denofy with the importer. So far it has only seen small dumps made by hand
- [x] Passwords typed into the command line stay hidden
- [x] Refuse passwords that everybody tries first, with a list that comes with the forum, so that nothing is sent anywhere
- [x] Email that can't be delivered: tell the member, stop writing to an address that keeps failing, and show administrators how many there are

## 1.0

- [x] Stable interfaces for extensions, themes, webhooks and the API. A test stops every change that would break them
- [x] Updates from every version since 0.3, tested with every change
- [x] Complete [manual](https://docs.denofy.com/reference/manual)
- [ ] The first signed release. Until then, the installer and the administration have no updates to install. The owner of the project has to make the key, see [Making releases](https://docs.denofy.com/reference/releasing)
- [ ] What is open under 0.3 and 0.9. The screen reader, the independent security review and the trial run need people from outside

## After 1.0: more than a forum

Built-in areas beside the forum. Each can be switched off, uses the same groups, rights, reactions, search, moderation and data export as the forum, and appears only where it is wanted. In this order:

- **Articles and pages** (built, in the beta 0.10.0): editorial articles, blogs of members, own pages put together from blocks, simple databases with own fields
- **Comfort and control** (built, in the beta 0.10.0): what people miss when they come from other forum software
- **Gallery and downloads** (built, in the beta 0.10.0): albums; files with versions, change notes, ratings and support topic
- **Calendar and order** (built, in the beta 0.10.0): calendar with answers and reminders, a bin for what was removed, and the last things people miss when they come from other forum software
- **1.5 Less work for the team, more safety for the operator** (built, except for one point that waits, see below)
- **1.6 Moving in and growing** (built, except for two points that wait, see below)
- **1.7 Paid memberships:** groups for money through a payment provider, with invoices, a button to cancel and a button to withdraw from the contract. German law asks for both buttons. Needs legal advice first

Denofy stays in beta until everything under 1.0 is done. What is built already comes with the beta, see [the changes](CHANGELOG.md).

### 1.5 in detail

What the comparison of December 2026 showed to be missing. All of it comes with the next version.

**For the team**
- [x] Prepared replies: texts the team needs again and again, inserted into any post with one click
- [x] Notes on a topic that only the team sees
- [x] Topics that lock themselves, on a date or after a time without replies

**A bot for the forum**
- [x] A bot with its own name and picture, set up in the administration and marked as a bot everywhere. Off at first. It follows fixed rules and sends nothing to other companies
- [x] It welcomes new members with a private message. The team writes the text, with placeholders such as the member's name, and can send it at once or after the first post
- [x] More messages to switch on one by one, each with its own text: a reminder for members who haven't written yet, congratulations on a new trust level, a reply in topics that stay unanswered
- [x] A short tour in a private message, for whoever wants it: the bot explains quoting, mentioning and formatting, and answers when a step worked
- [x] Members can turn off the bot's messages, like every other kind

**Against spam and overload**
- [x] A small calculation for the browser at sign-up, without another company and without riddles. Off at first, with the question as the way for everyone without JavaScript. It slows programs down and doesn't stop all of them
- [x] Support for reCAPTCHA at sign-up, for operators who want it and enter their own keys. Off by default because data goes to Google, and loaded on no other page. The question stays as the way for everyone without JavaScript
- [x] Take in what a mail provider reports later: addresses that don't exist, and people who marked an email as spam
- [ ] Say in `robots.txt` what AI may do with the texts, in the common form that is being agreed on. Waits until that standard is finished

**Data and duties**
- [x] Copy backups to another place, encrypted and together with the uploaded files
- [x] Accounts nobody uses: a reminder by email, then deletion after a time you choose. Off at first
- [x] A minimum age that is confirmed at sign-up. The forum keeps the yes, not a date of birth
- [x] A guide for operators about their duties: reports, reasons, risks, minors, stored data. No legal advice, but a list of what to clarify

**The main menu**
- [x] Put the menu together in the administration: change the order, rename entries, choose symbols and hide what the forum doesn't need, also for built-in entries such as Members or Calendar. Works with a keyboard and without JavaScript
- [x] Entries with a submenu, one level deep, on phones too
- [x] Choose who sees an entry: everyone, guests, members or certain groups. This only hides the entry, the rights of the page behind it stay as they are
- [x] A preview before saving, and one click back to the standard menu

**For members**
- [x] Search in your own private messages
- [x] Change and delete your own private messages. Everybody sees that a message was changed, and what was reported stays as it was for the team
- [x] Add people to a conversation later. They see only what is written from then on
- [x] Everyone who follows a topic hears when it is solved
- [x] See who reacted, on phones too
- [x] Your calendar on your phone stays up to date through a private address, instead of a file you download once
- [x] Mention a whole group, if its settings allow it
- [x] React to private messages
- [x] Show in a conversation who has read it, only for members who want that and show it themselves
- [x] New replies appear for guests, too, without reloading
- [x] Search the forum from the address bar of the browser (OpenSearch)
- [x] Emails with a simple design, always with the plain text beside it

### 1.6 in detail

**Moving in**
- [x] Import from more forum software, starting with what is common in German-speaking countries, and from the new versions of those we already read
- [x] Import private messages, polls, profile pictures and signatures
- [x] More than one level of forums inside forums, so that a forum that moves keeps its structure
- [x] Try an import first: everything is done, reported and taken back
- [ ] Import groups and own fields of members, too
- [ ] Merge two accounts of the same person

**Extensions and themes**
- [x] Administrators hear when an extension or theme they use has a new version in the catalogue
- [x] Install themes from the catalogue with one click. Themes can't run code
- [ ] More places for extensions: the finished page, kinds of notifications, writing as a chosen member
- [ ] Install extensions with one click, too. They can do everything the server can, so this needs a decision about signatures first
- [x] Find the extension that breaks something, by switching them off step by step

**More people**
- [x] French and Spanish, beside English and German
- [ ] Somebody who speaks French or Spanish from home reads through these two languages. So far, nobody has
- [x] Languages written from right to left
- [x] Comments of the forum below the articles of another website
- [x] Groups follow the login service, for clubs and companies that manage their members elsewhere

**Other programs**
- [x] Programs act for a member after asking for permission on a page of the forum, instead of with a key that has to be copied
- [x] Programs that nobody has added introduce themselves with their own address, if the administration allows it
- [x] AI assistants read and write as the member who connected them (Model Context Protocol), with exactly that member's rights. Off at first, and every member decides alone. Builds on the point before

### Calendar and order in detail

- [x] Calendar: repeated events, places, answers for each day, reminders, files for other calendars
- [x] Bin for removed topics and posts, emptied after a time you choose
- [x] Merge posts by the same author, mark answers as official, publish replies later
- [x] Report private messages and events; leave conversations
- [x] Reactions of your own; polls with a greatest number of answers, votes that can be changed, visible names, results that wait
- [x] Pictures in posts open large; own videos as MP4 and WebM
- [x] Write a reply first, sign up afterwards
- [x] Widgets beside and below the overview, forums and topics, also from extensions
- [x] Similar topics below a topic
- [x] Categories fold up, light and dark for everyone, parts beside the forums to choose, width of the pages, sorted list of members
- [x] Announcements for groups, places and times; own words in the interface; what new members hear about; failed logins

### Comfort and control in detail

What administrators and members are used to from elsewhere and Denofy did not have yet, the most useful first.

**Writing**
- [x] An editor that shows the finished text. Typing `**bold**` or `- list` formats at once. Posts stay Markdown, the plain field stays for everyone who prefers it or has no JavaScript
- [x] Suggestions while typing `@name` and `:emoji:`

**Administration**
- [x] Grouped side menu and a search across all settings, instead of 19 tabs in a row
- [x] Ask for the password again before entering the administration
- [x] First steps after setting up: name, email, first forums
- [x] Administrators who may only do some things, such as looks but not members
- [x] Finer rights: own posts (edit, delete, for how long), files, polls, reactions, private messages
- [x] Explain a right: why may this member do that here, and which group decides
- [x] Copy the rights of one forum to others

**Members**
- [x] Card with the most important facts when pointing at a name
- [x] Change your own name, with a waiting time and a visible old name
- [x] Choose for every kind of notification: here, by email, on the device
- [x] Privacy: who may see your profile details, write to you and see that you are online
- [x] Filters for topic lists: time, author, unanswered, order

**Forums and moderation**
- [x] Private topics: only the author and the team see them, for support and applications
- [x] Votes for answers to questions, the best on top
- [x] More kinds of questions when starting a topic: choices, numbers, checkboxes
- [x] Prepared texts for warnings
- [x] Stop one member from replying in one topic
- [x] Message or email to chosen members, only with their consent for news
- [x] Topics from RSS feeds
- [x] Pictures from other sites through our server, so those sites don't see who reads

**Running it**
- [x] An installer that asks a few questions, for Linux with systemd and for Docker
- [x] An installer in the browser, for everything else
- [x] Updates from the administration, signed, with a backup and a way back

**Not planned:** making disliked members' pages slow or broken on purpose. It contradicts what we promise: whoever is restricted learns why.

## Later, or as an extension

Chat, shop for goods, advertising, federation (ActivityPub), reply by email, automatic translation and summaries, formulas and diagrams, free tags beside the labels, a label for texts written with AI. All useful for some forums, none needed by every forum.

Several servers for one forum and files in object storage come when a real forum needs them. Until then, one process is easier to run.

## Research

As of December 2026.

| What we learned | Source | Leads to |
| --- | --- | --- |
| Rules for two-factor login: require it for the team, single-use recovery codes, ask again before sensitive changes, tell people about changes | [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) | 0.2 |
| Hosting services in the EU need contact points, a way to report illegal content, and must give reasons for removals. The exemption for small companies does not cover these articles. We read an unofficial copy of the text, and this is not legal advice | [DSA Art. 16](https://www.eu-digital-services-act.com/Digital_Services_Act_Article_16.html), [Art. 17](https://www.eu-digital-services-act.com/Digital_Services_Act_Article_17.html), [Art. 19](https://www.eu-digital-services-act.com/Digital_Services_Act_Article_19.html) | 0.2, 0.3 |
| Structured data for discussions: author, date and text are required | [Google](https://developers.google.com/search/docs/appearance/structured-data/discussion-forum) | 0.3 |
| Minimum size for buttons, visible focus, login without memory tests | [W3C](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/) | 0.3 |
| Members miss page numbers, orientation and the browser's search where topics scroll endlessly. Others like it, so this is a decision, not a proof | [Hacker News](https://news.ycombinator.com/item?id=14248405) | promises |
| People stay with forums because answers can be found from outside and stay available | [Hacker News](https://news.ycombinator.com/item?id=28549739&p=2) | promises, 0.3 |
| Many read without writing: they have what they need, first want to learn the customs, or fear being wrong | [Study by Preece and others, 2004](https://www.dhi.ac.uk/san/waysofbeing/data/communities-murphy-preece-2004b.pdf) | 0.6 |
| We compared Denofy with the release notes of four other forum programs, mostly from 2026. Prepared replies, group synchronisation, comments on other websites, tools against a broken extension and unsubscribing from every email appear there. Denofy already has the last one | Release notes of the makers | 1.5, 1.6 |
| We went through the repositories and release notes of Flarum 2.1. Most of it is in Denofy already. Missing were changing, deleting and finding private messages, people who join a conversation later, access for AI assistants, new replies for guests, and search from the address bar | [Flarum](https://github.com/flarum/framework/blob/v2.1.0/CHANGELOG.md) | 1.5, 1.6 |
| Addresses with several failed emails should be removed from the list, and large senders need a one-click way out, which Denofy has | [Google](https://support.google.com/mail/answer/81126?hl=en) | 0.9 |
| New passwords have to be compared with a list of common and stolen ones. The same text asks for 15 characters where a password is the only protection; Denofy asks for 10 | [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b/authenticators) | 0.9 |
| Protecting minors is a duty of online platforms, but nobody has to collect more data to find out who is one. Micro and small enterprises are exempt | [DSA Art. 28](https://www.eu-digital-services-act.com/Digital_Services_Act_Article_28.html), [Art. 19](https://www.eu-digital-services-act.com/Digital_Services_Act_Article_19.html) | 1.5 |
| The EU discusses age limits for social networks and video services with "risky features". It is a proposal, and we don't know whether it would cover forums | [European Commission](https://digital-strategy.ec.europa.eu/en/faqs/kids-act-explained) | watch |
| Services with users in the United Kingdom have to assess the risk of illegal content in writing, whatever their size. We know this from a summary, not from the text itself | [Ofcom](https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/helping-small-services-navigate-the-online-safety-act) | 1.5 |
| Paid contracts made online need a button to cancel and, since June 2026, a button to withdraw | [§ 312k](https://www.gesetze-im-internet.de/bgb/__312k.html) and [§ 356a BGB](https://www.gesetze-im-internet.de/bgb/__356a.html) | 1.7 |
| Free software that earns no money is outside the EU's Cyber Resilience Act. That could change if Denofy is ever sold or offered with paid services | [European Commission](https://digital-strategy.ec.europa.eu/en/policies/cra-open-source) | watch |
| How a website tells AI programs what they may use is still a draft | [IETF](https://datatracker.ietf.org/doc/draft-ietf-aipref-attach/) | 1.5 |
| Calculations in the browser hold off simple programs. People who write such programs say that better ones solve them cheaply | [Hacker News](https://news.ycombinator.com/item?id=44962529) | 1.5 |
| Volunteer moderators give up because of conflicts in the team and lack of time | [University of Michigan](https://news.umich.edu/online-content-moderators-likely-to-experience-burnout-u-m-study-suggests/) | 0.5 |

Most statements about what members want come from discussions, not representative surveys.
