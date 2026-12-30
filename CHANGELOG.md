# Changes

What administrators should know before updating. How to update is in [Backups and updates](https://docs.denofy.com/reference/backups#updating). A forum of any version since 0.3 can be updated directly to the newest one.

The first two numbers name the version. The last one is for repairs. Until 1.0 is out, [the roadmap](ROADMAP.md) shows what is missing for it.

## Next version

Less work for the team, more safety for the operator, an easier move from other forum software, and two more languages. Also repairs 56 mistakes that we found while going through all code.

**Please check**

- Run `denofy rebuild posts` and `denofy rebuild search` once. Only then do posts that are already there get the repaired links and spoilers
- If a legal page contains uploaded pictures, save it once more, so that they appear
- If you take in feeds whose entries have no number of their own, an entry can become a topic a second time, when its title now reads differently
- If an import was ever stopped by force, look in the system's folder for temporary files for `denofy-import-…` and delete it. It holds the old database with addresses and passwords
- Deleting the files of a removed post for good now needs the right “Delete for good what is in the bin”, as in the bin itself. Give it to moderators who should keep doing that
- Existing names stay as they are. `denofy members:alike` lists those that look alike or mix alphabets. Administrators can change them under **Admin → Members**

**New**

- **Setting up in the browser:** a new forum without `DATABASE_URL` shows an installer. It checks the server, tries out the database, and leads to your account and the first steps. Forums that run already don't change. See [In the browser](docs/INSTALL.md#in-the-browser)
- **For the team:** prepared replies, notes on topics that only the team sees, and topics that lock themselves
- **A bot,** off at first: it welcomes new members, offers a short tour, reminds, congratulates and answers in topics that stay unanswered. It follows your rules and sends nothing to other companies. See **Admin → Members → Bot**
- **The main menu** can be put together under **Admin → Looks and pages → Layout → Main menu**: order, names, symbols, submenus, and who sees an entry
- **Widgets on every side of the content:** above, left, right and below. **Admin → Looks and pages → Layout → Widgets** shows the page in small, and you drag them to where they belong, for each kind of page
- **A tidier administration:** settings, style and layout are split into short pages with tabs, rarely needed choices are folded up, and entries of the main menu are sorted by dragging. The search leads to every setting. The heading of the first page is now only under **Layout**
- **Shorter topics:** picture and name of the author stand side by side, so a post of one line takes less room. What can be done with a topic is in one menu
- **Against programs that sign up:** a small calculation by the browser, reCAPTCHA or Cloudflare Turnstile with your own keys. reCAPTCHA and Turnstile need a question for everyone without JavaScript. Without a question, whoever can't do the calculation may still sign up, but a moderator has to approve a first post
- **New forums are better protected from the start:** the calculation is on, and the first post of every member waits for a moderator. Forums from before keep their settings. You find both under Admin > General > Settings > Protection
- **Analytics and ads, if you want them:** Google Analytics, Matomo, Plausible, Umami, Cloudflare Web Analytics, Google Ads and Google AdSense, each with a switch of its own. All are off at first, and nothing is loaded before a visitor agrees. See **Admin → Technology → Analytics and ads**
- **Emails that come back later:** your mail provider can report addresses that don't exist and complaints. The address for it is under **Admin → General → Email**
- **Backups** can also go to another place, encrypted and with the uploaded files. See [Backups and updates](docs/BACKUPS.md#a-copy-in-another-place)
- **For members:** everybody who follows a topic hears when it is solved. See who reacted. Mention a group, if it allows that. React to private messages, and show who has read them, if you want. A private address keeps the calendar on your phone up to date. New replies also appear for guests. New private messages appear in the open conversation at once. You can turn that off under **Admin → General → Settings → Posts**. Browsers can search the forum from the address bar
- **Moving here:** from WoltLab Suite, Burning Board, Simple Machines and vBulletin, too, and with private messages, polls, profile pictures and signatures. See [Import](https://docs.denofy.com/reference/import)
- **Try a move first:** `--dry-run` imports everything, shows the report and takes it back. Large forums no longer end at a time limit, members who share an address stay different people, more passwords of phpBB work, and closed forums of Discourse, Flarum and Simple Machines stay closed with `--open`
- **Extensions and themes:** you hear about new versions in the catalogue, install themes from there with one click, and the forum helps to find the extension that breaks something. It asks forum.denofy.com for the list only if you turn that on, see [Running Denofy on a server](docs/INSTALL.md#the-catalogue)
- **French and Spanish.** Nobody who speaks them from home has read through them yet. Please report what sounds wrong
- **Languages from right to left** can be added
- **Comments below the articles of another website,** see **Admin → Forums → Comments elsewhere**
- **Groups follow the login service,** if you say which group there is which group here
- **Calendar:** changing, cancelling and ending events that repeat keeps answers and reminders right
- **Texts:** links keep brackets that belong to them, and spoilers stay hidden in the search and in previews
- **Pictures and files** in legal pages, announcements, widgets, profiles and events are shown to everybody who may see the text, and are no longer cleaned up
- **Logging in:** passkeys and connected services also work during maintenance, and nobody can remove their last way to log in
- **Emails and push messages** are in the language of the member from the subject on
- **Reading:** after merging and moving topics, posts you haven't read are shown as new. All conversations can be reached, page by page
- **Moderation:** no case is left out of the queue any more, and removing a spammer also takes replies in hidden topics
- **Administration:** forums can be five levels deep, texts that are too long are refused instead of cut, and uploaded themes only replace those with the same name
- **Posts that wait for approval:** everybody who may approve them is told, here and by email, once a day at most until they look. It can be turned off under **Settings → Notifications**. The authors get to their waiting topic, find it in the list of the forum, and hear when it is approved
- **Nothing you write gets lost:** changing a post keeps a draft like writing one does, and offers the text again if you couldn't save it. After a login that had ended, you get back to the page you were writing on
- **Sent once:** a button or key pressed twice no longer makes two topics or replies
- **Wide tables** on phones can be moved sideways instead of breaking every word
- **Extensions that are off** can be cleared away under **Admin → Extensions**: their tables, settings, and what members have chosen. The export of personal data says which extensions couldn't be asked because they are off
- **The log** says who changed which setting, with the old and the new value. Passwords, keys and long texts are only named. Labels, warning templates, badges, announcements and more leave an entry, too. Moderators only see what is part of their work
- **The bin** can show only what one member wrote, with a link from their profile, so that everything comes back at once after a mistake. The log can be narrowed down to one kind of action, and to a day
- **Warnings** given by mistake can be withdrawn: their points no longer count, a ban that followed ends, and the member is told
- **Bans:** if somebody is banned already, one that ends earlier has to be confirmed
- **Nobody locks out people by accident:** “Refuse more programs” no longer accepts a word that fits your own browser. Login, a new password, contact and reports stay open in any case, also during maintenance
- **Settings that are refused** no longer lose what you typed, and a forum whose topics were all merged into others can be deleted
- **Small things:** a page that no longer exists leads to the last one instead of saying there is nothing. A vote that doesn't count leaves you in the topic. After confirming the address, new members get back to the reply they wrote before signing up. Two groups can't have the same name
- **Addresses with odd numbers** no longer lead to an error page
- **Keyboard:** what you reach with Tab no longer hides behind the notice about cookies
- **Visitors** see the button for a new topic where members can write, and it leads to the login
- **API:** locking a topic also ends a plan to lock it later, as on the page. Until now, the topic could lock itself again after it was opened
- **Faster pages:** a topic asks the database about 60 times instead of 270, and the first page about 35 times instead of 140. That helps most when the database is on another machine
- **Latest** is quick again for members with many unread topics
- **Slow questions** to the database are stopped there after a minute. Until now, only the forum gave up, and everybody waited until the database was done
- **An update that fails** makes one backup instead of a new one with every start, and says how to get back
- **A lost connection to the database** that nobody was told about no longer stops the forum until somebody restarts it. It takes a new one after a minute at most. While the database is away, visitors and monitoring get 503 instead of 400
- **Editing at the same time:** if somebody else changed a post while you were writing, you are told, and nothing is overwritten
- **On slow lines,** what counts is the topic as it is when your text has arrived. A reply no longer gets lost because the topic was merged in between
- **In large forums,** topics open faster the first time, feeds are quick, and deleting from the bin for good no longer holds up everybody. The update adds three indexes, which can take a moment with millions of posts
- **Search:** at most 20 searches a minute for each member, and for each network of visitors. A search that takes longer than five seconds is stopped, with a hint what to do
- **Badges** for topics started and solved are given faster in large forums with PostgreSQL
- **Licences** of the font and the symbols now come with the installer and the Docker image

- **For people who write extensions and themes:** five more examples to start from, commands that look for mistakes, run tests and pack everything into one file, more events and places, lists of topics that show nobody too much, settings for every member and for chosen groups, and a way to take part in the export and deletion of personal data. `npm run dev` shows changes of themes at once. See [Writing extensions](docs/EXTENSIONS.md)

**For developers**

- Webhooks tell when topics and posts are removed or come back, so that copies elsewhere can follow. A receiver that doesn't answer no longer holds up the others
- Extensions can name the oldest Denofy they work with, `since`. The options `pages` and `place` of widgets now do what the documentation says
- A text filter of an extension that is `async` or returns nothing no longer replaces posts with “undefined”. The text stays as it was, and the mistake is noted under **Admin → Technology → System**
- If the folder of an extension is deleted while it is on, others can still be switched off
- Extensions can put members into groups and take them out, with `group`. `check` also gets to know the forum and the topic, so that a rule can count in one forum only
- An extension whose address is taken already finds a note about it under **Admin → Technology → System**. Until now, its page just never appeared

**Security**

- A table in a post can no longer make the page far longer than the text, and a text with thousands of different names no longer holds up the forum. Only the first 100 different names in a text are looked up
- Themes, and the CSS of administrators who only look after the design, may load files from `data:`, `/static/`, `/asset/`, `/file/` and `/ext/` only. Other addresses of the forum can lead to other sites
- The form for a new topic no longer shows members the name, hint and questions of a forum that is hidden from them
- Nobody can push others out of their login by starting very many, and uploads over the limit are refused before they are read
- Nobody can take a name any more that looks like that of somebody else, for example with a Cyrillic о instead of a Latin o, or a capital I instead of a small l. Reserved names are compared in the same way. Names can't mix Latin, Cyrillic, Greek and other alphabets whose letters look alike, and can't contain invisible letters
- Only full administrators can load something from other sites with **Style → Own CSS**. Such CSS could tell those sites what others have in their fields. If you gave somebody the area “Looks and pages”, have a look at what is there now
- Themes can't hide any more that they load something from another site
- Limited administrators can't lift a “never” any more by giving a member another main group, or by changing how a group is joined
- The export of personal data no longer has titles of topics in forums that the member can't see any more

## 0.10.1

Closes weak spots. Please update soon.

**Please check**

- The latest actions of the team under **Admin → Overview** are now only shown to full administrators
- Extensions no longer get the event `post.edited` for topics that wait for approval or were removed
- If you use webhooks: have a look at who gets them. Until now, texts of such topics could be among what was sent

**Security**

- Members could stop the forum with many live connections at once, if nothing stood in front of it that ends connections
- When an administrator changed the address of a member, links sent to the old one still worked, also those for a new password
- Limited administrators could read and change the questions of forums they can't see, and learned the names of such forums and of topics in them
- Webhooks for public forums were also sent the text of topics that wait for approval or were removed, when the team changed them
- With rules for links or words, a member could keep the forum busy for most of a minute with one very long text in the profile

## 0.10.0

The first public beta.

**New**

- **PostgreSQL, MySQL and MariaDB** instead of SQLite. Forums move by themselves at the first start, see “Please check”
- **Backups fit every database**, so you can also change from one to another. They contain the tables of extensions, too
- **A new look:** calm, light and roomy, with the menu at the top, a plain header and one row of tabs. Text, spacing and corners follow one scale on every page. Lists show the number of replies and the last post, long topics link to their last pages, and a green dot shows who is online. It fits phones, tablets and wide screens
- **Finer details:** links to the forum show a picture in chats and networks, also for pages without one: the picture of the first page, then your icon, then one that comes with Denofy. Announcements in yellow and red say “Please note” and “Important” in words. The field one is typing in has a clear line around it, also with high contrast. Greys and shadows take on the colour of the theme, and zeros in code have a slash
- **Two themes, in blue and green**, each light and dark: Standard, and Classic with a header in colour, and the menu at the top. **Admin → Themes** changes them with one click. Themes can bring colours of their own with `variants`
- **Minecraft:** an extension for communities around the game. It shows whether your servers (Java Edition) are online, how many people are playing, and the last 24 hours, with a button that copies the address. Members get levels for their posts. And it brings the theme Pixel Meadow along: a modern look of clear blocks and pixel letters with grass along the header, light and dark, in green, red and violet. Switch it on under **Admin → Extensions**, enter your servers in its settings, and choose the theme under **Admin → Themes**. Not an official Minecraft product
- **On the spot:** reacting, voting, following and closing an announcement no longer load the page again. Questions before deleting are part of the page, and short messages appear at the bottom. Without JavaScript everything works as before
- **Movement that explains:** changing between light and dark spreads from the button, counters roll to their new number, several short messages lie on a pile that opens, and what worked gets a tick. Rows in the administration and in albums are lifted when they are dragged, deleted rows fold away, large pictures show their neighbours at the sides, and the heading of a banner is deciphered once per visit. Menus unfold, buttons give way and say when something takes longer, a reaction jumps up, and new or linked posts glow for a moment. Forums in the administration change places without loading the page again, and go back if that could not be saved. “Show new posts” puts them at the end of the topic again, no longer below the page. Devices set to reduced motion get none of it
- **The page of all members** shows more about everyone: title or rank, level, place and who is online, as far as each member shows it. One tap sorts it, also by who was here last, or filters it by who is online, the team and groups. The team and new members stand at the top. Banned members are only listed for the team
- **The page for moderators** has a tab for each kind of case, with hidden and often reported posts first, what is known about the author beside each case, and a log you can search. One form decides about a reported post: it stays or goes, and its author is warned or not. Several posts are approved or rejected at once. The templates for warnings also serve for removals
- **Reports about moderators:** nobody but administrators sees or decides reports about their own posts. A report ends when the author deletes the post
- **Notifications** open in a small window at the bell. Their page is sorted by day, shows the first words of the post and a sign for every kind, and filters by unread and mentions. Several reactions to one post are one entry. New ones appear while the page is open
- **Remove** notifications one by one, bookmarks right in their list. With a finger, push the row aside
- **Your settings** are one place with tabs: profile, security, notifications, privacy, name and API keys
- **News on the first page** take less room: only the latest one is shown, with a link to all of them. Own pages can still show tiles
- **Icons for the team**, drawn for Denofy: a crown for administrators and a shield for moderators. Every team group can have another one, none, or a small picture of your own such as a favicon: **Admin → Groups → Look and uploads**
- **Descriptions of pictures** for people who can't see them: pictures can be marked as “Only decoration”, also in albums, and the name of a file is no longer put in as a description. If the law obliges you, **Admin → Settings** can make descriptions required. Then new pictures in posts, messages, events, own pages and albums are refused without one, also through the API: `![What it shows](…)`, `![-](…)` for decoration, and `captions` for every picture of an album. What is already there stays. This is off at first
- **Signatures:** members can write a few words that appear below their posts, once per page. Up to four lines with text and links, without pictures. Everyone can hide those of others, moderators can remove one, and **Admin → Settings → Posts** turns them off
- **Simple passwords are refused:** what everybody tries first, such as “Password123!” or “qwerty2024”, and the member's own name. The words come with Denofy, nothing is sent anywhere. Existing passwords keep working
- **One card for logging in, signing up and forgotten passwords:** labels move out of the way, an eye shows the password, the rules for a password tick themselves off while typing, and the button tells how far things are. A new password is entered twice. Without JavaScript they are plain forms, and devices set to reduced motion get no movement
- **The mail server** is set up in the administration, with a test before anything is saved and without a restart: **Admin → Email**. `SMTP_URL` and `MAIL_FROM` still work and count as long as nothing is saved there. See [Server settings](https://docs.denofy.com/reference/settings#email)
- **Emails have a design:** the colours, header and corners of your forum, a button instead of a long address, light and dark. **Admin → Email design** changes colours, header, logo and corners, adds a text to the end of every email, and shows a preview. After the update, emails have it right away. If you want plain text as before, choose **Only text** there. See [Server settings](https://docs.denofy.com/reference/settings#how-emails-look)
- **Cloudflare** in front of the forum is recognised: limits count the real visitor, not Cloudflare. `TRUST_PROXY=1` stays as it is
- **Email that doesn't arrive:** if a mail server refuses an address, the member sees a note on every page, and **Admin → Overview** shows how many there are. After three days in a row, the address only gets what its owner asks for. See [Server settings](https://docs.denofy.com/reference/settings#email)
- **Terms of use** are a page of their own: **Admin → Pages**. New members agree to terms and rules and confirm that they have read the privacy policy, as far as you have published them. After a change to any of the three you can ask everybody to agree again. Until then they can read, but not write. If you have a privacy policy, there is now a box to tick at sign-up
- **Badges** with icons drawn for Denofy, each on a plate. **Admin → Badges** changes icon, shape and colour with a preview, or takes a small picture of your own such as a favicon. Badges you already have get a matching look
- **Who wrote a post** stands on a card beside the text, with the cover or a gradient, picture, rank, posts, replies and the day they joined. Or above the text: **Admin → Style**. Themes can say so with `posts`
- **Levels and XP** for posts, topics, reactions and solutions, with a bar beside every post, on profiles and on the card at a name. How much for what, and whether they are shown at all: **Admin → Badges → Levels**. They are on after the update. Whoever hides their profile hides their level, too
- **Profiles** in one piece: cover, picture, name and numbers at the top, below it about me, own fields and badges beside the latest posts, which now show the forum, reactions and solutions. Extensions and CSS of your own: the class `profile` now holds the cover, too
- **Covers** fade out softly into the profile, with a glow of their colours behind the name, and the card that opens at a name shows them, too
- **The menu behind your picture** has symbols and groups: your profile at the top, then what you saved and wrote, your account, and logging out
- **Permissions in full:** “Moderate” now has twelve single parts, from pinning to deleting for good, and warning, banning, notes and other work of the team can be given one by one. Every right can be **Yes**, **No** or **Never**, and “Never” beats every “Yes”. Categories and forums pass permissions down. Single members can have exceptions, for example moderate one forum. All of it is on one page, **Admin → Forums → Permissions**: where at the left, for whom at the top, and one line for each right that says what counts now and why. A category names the forums that don't follow it, one group can be compared in all forums, and a check lists everything a member can do in a forum. New forums ask in one question who can use them
- **A new logo** for Denofy. Forums that haven't uploaded their own logo or icon show it in the header, too, instead of the first letter of their name
- **New addresses:** the source code is at [github.com/Denofy/Denofy](https://github.com/Denofy/Denofy), the website at [denofy.com](https://denofy.com), our own forum at [forum.denofy.com](https://forum.denofy.com)
- **Administration:** it has its own frame with a menu that folds up and a search for settings in the header. It opens with an overview of members, posts, what waits for you and what is often needed. It fits every screen, from small phones to wide monitors. Lists come first and forms for something new open with a button. Long pages keep the button for saving in sight, and arrows change the order in lists
- **The look of the administration:** large titles, a floating menu with coloured signs, a header and a bar for saving like frosted glass, and soft movement: numbers count up, bars grow, and the mark in the menu glides from page to page. The overview shows the way of each number in the last 30 days. Settings with a few short answers show them side by side, long forms fall into parts, and in lists of forums the less important buttons appear in the row you point at. Colours come from your theme, light and dark. Devices set to reduced motion or less transparency get neither
- **Managing members:** the list filters by group and status and sorts; every member has a page with group, name, login, two-factor login and ban in one place; administrators can add a member
- **Managing forums:** move forums up and down, add a subforum and open or edit a forum right in its row, or drag it to its place
- **More for administrators:** act on several members at once, change a member's email address, delete an account, groups in a tidy list with a page for colour and uploads, and logs of what the team did, which emails wait and what went wrong
- **Articles:** areas for texts of the editors, with summary, picture, reading time and comments
- **Blogs:** members write under their own name, decide about comments below their entries, and have a page with everything they wrote
- **Databases:** entries with fields of your own, as a table or cards, to sort, search and narrow down
- **Gallery:** albums with captions in the order you like, and a page for every picture
- **Downloads:** files or links with versions, notes about what is new, ratings, and on request a topic for questions in a forum. You decide whether guests may download
- **Plugins and themes:** an official extension with a catalogue where members share both. Uploads are checked, get a topic in the forum you choose, and come with versions, pictures, ratings and statistics for authors and administrators. Off until you switch it on under **Admin → Extensions**. See [the manual](https://docs.denofy.com/reference/manual#plugins-and-themes)
- **For extensions:** `upload`, `topic`, `reply` and `versions` read files from forms and write topics by the rules of the forum
- **Calendar:** events that can repeat, with places, answers for each day, reminders and files for other calendars. Off until you turn it on under **Admin → Calendar**
- **Official** extensions, which come with Denofy, are marked in the list
- **Own videos** (MP4 and WebM) play in posts, and pictures open large on top of the page
- **A notice about cookies** at the bottom of the page, until it is closed. It only informs, because the forum has no cookies that need consent. **Admin → Settings** turns it off
- **Write first, sign up afterwards:** visitors can write a reply that waits for a day until they have an account
- **Bin** for removed topics and posts, to restore them or delete them for good
- **Merge posts** by the same author, mark a reply as the **official answer**, and publish replies later
- **Private messages** can be changed as long as own posts can, and deleted at any time. Everybody sees that a message was changed or deleted. What was reported stays as it was for the team until the report is closed. Messages from before the update can be deleted, but not changed
- **Search in your own messages,** and **add people** to a conversation you started, up to ten. They see only what is written from then on, and everybody sees who was added
- **Apps** can ask members for permission instead of a copied key: with OAuth 2, on a page of the forum. An administrator adds the app under **Admin → Logins** and allows access to the API there. That is off for sites you already have. Members decide about private messages separately, and disconnect apps under **Settings → Security**
- **Programs that nobody has added**, such as AI assistants, can introduce themselves with an https address (Client ID Metadata Document). Members see that address and decide. Off at first: **Admin → Logins** turns it on and blocks single programs, **Permissions** takes it from groups
- **AI assistants** search, read and write as the member who connected them (Model Context Protocol, address `/mcp`). They can never do more than that member, and don't reach private messages, moderation or administration. What they write is marked. Off until **Admin → Logins** allows programs
- **API:** posts have the field `assistant`
- **API:** `PATCH` and `DELETE /message/:id` for one's own messages, and messages now say `edited` and `deleted`
- **Report** private messages and events. The team sees only the reported message. **Leave** a conversation
- **Reactions** of your own, and **polls** in which votes can be changed, names are visible or results wait
- **Widgets:** boxes beside or below the overview, forums and topics, for example latest posts, trending topics, highlights, a text of your own or links, for everybody or only some groups. Extensions can bring more kinds. What stood beside the forums stays: **Admin → Widgets**
- **Similar topics** below every topic, chosen by the words in the titles. If you have already changed the widgets, add it under **Admin → Widgets**, where you can also move it or switch it off
- **First page:** categories fold up. Light and dark for everybody at the bottom of the page, the width of the pages under **Admin → Style**, and a list of members to sort
- **Announcements** for certain groups, pages and times, in four looks
- **Texts of the interface** can be changed one by one, in every language
- **Notifications** of new members: you choose what is on from the start
- **Failed logins** are listed for 30 days, without IP addresses
- **Own pages** put together from blocks: text, banner, latest topics or articles, links, forums, numbers. One of them can be the first page of the site
- All of these use the groups, permissions, reactions, search, moderation, feeds, API and data export of the forum. Nothing appears until you create it

- **The editor shows the finished text.** Typing `**bold**` or `- list` formats at once. Posts are still stored as Markdown, and the plain field is one click away
- **Suggestions while typing** `@name` and `:emoji:`
- **Members:** a card with the most important facts when pointing at a name, choices for every kind of notification (here, by email, on the device), and privacy settings for the profile, being online and private messages. Everybody's choices about emails stay as they were
- **Animated profile pictures:** members can upload GIFs, up to 2 MB and 1024 × 1024 pixels. They stay animated
- **Names** can be changed by administrators, and by members if you allow it under **Admin → General**. Old names stay reserved
- **Filters** for the topics of a forum: last post, author, unanswered or solved, order
- **Menu at the top or at the left**, whatever the theme has: **Admin → Style**. What doesn't fit at the top is under “More”
- **Administration:** a menu sorted by topic, a search across all settings, and first steps after setting up
- **Limited administrators** who only look after some areas, for example the design but not the members
- **Finer permissions** for own posts, files, polls, votes, reactions and private messages, per group and per forum. Copy the permissions of a forum to others, and see why somebody may do something or not
- **Private topics:** a forum where members see only their own topics, for support and applications
- **Votes for answers**, with the best on top, and more kinds of questions when starting a topic: numbers, choices, boxes to tick
- **Moderation:** prepared texts for warnings, and stopping one member from replying in one topic
- **Messages to members** by private message or email. News by email only go to members who agreed, and end with one click
- **Topics from RSS and Atom feeds**
- **Pictures from other sites** can come through your server, so those sites don't learn who reads here. Off at first
- **Installer** for Linux servers and Docker: one command, a few questions. It also takes over a forum installed by hand. See [Installation in detail](https://docs.denofy.com/reference/install)
- **Updates in the administration:** what is new, one click, and the old version comes back if the new one doesn't start. Works as soon as releases are signed
- **Updates show at once:** browsers no longer mix a new page with the old style and scripts for up to an hour
- A folder `own/` for your extensions, themes and languages, which updates leave alone
- **Deleting an account goes further:** the name also disappears from the log, the text of private messages can go too, and a restored backup no longer brings deleted accounts back
- **Stored data,** under **Admin → Settings**: delete accounts nobody uses after a reminder by email, accounts that were never confirmed, and old entries of the log
- **Minimum age** at sign-up, if you want one. Only the yes is stored
- **Download data** also contains the pictures of the profile, earlier versions of posts and received messages
- **Starting texts** for terms, rules, privacy policy and imprint in German, too. They follow your settings
- **[A guide for operators](https://docs.denofy.com/reference/data-protection)** about data protection
- **Search results** show the text as it reads, without the characters of Markdown. The `excerpt` of the API does the same

**Please check**

- **Denofy is in beta:** try it out, but don't rely on it alone yet. No real community has used it, and nobody independent has reviewed its security. Keep copies of your backups
- **The forum now needs a database server:** PostgreSQL 14, MySQL 8.0 or MariaDB 10.6, or anything later. Read [how the move works](https://docs.denofy.com/reference/backups#from-sqlite-to-a-database-server) before you update. The installer can set up PostgreSQL. With Docker or by hand, set `DATABASE_URL` first
- If you installed by hand, there are two packages now: run `npm ci --omit=peer --ignore-scripts` after every update
- Extensions with SQL of their own: what only SQLite understands no longer works. The rules are in [Plugin reference](https://docs.denofy.com/reference/extensions#tables-and-sql)
- Scripts that copy `forum.db`: copy the folder `backups` instead
- Visitors can now write a reply before they sign up. To turn that off: **Admin → Settings**
- To allow videos in a forum whose list of file types you changed, add `mp4, webm` under **Admin → Settings**, and look at the size limits of your groups
- Your privacy policy: it should name the cookies `look`, `folded`, `text` and `cookies`, and that failed logins are noted for 30 days. The template for new forums has the words
- What is stored and for how long, under **Admin → Settings → Stored data**. By itself, the update only deletes reports about posts that were closed more than a year ago. New forums load pictures from other sites through the server and keep the log for two years; yours stays as it is
- The administration asks for your password again, and after an hour without activity
- Extensions that show something on the first page (`home.top` and so on) appear at `/forums` as soon as an own page is the first page
- Extensions that change the text field of the editor by script: send the event `filled` to it afterwards, so that the finished text follows
- Extensions that use `alert()` can give the kind of news as the fourth parameter, for example `"badge"`. Without it, the news counts as “everything else”
- Extensions with their own CSS for topics: articles have the class `article`, not `post`
- Your own CSS and themes: look at your forum after the update. Many class names of the page changed with the new look, the colours and variables in [Themes](https://docs.denofy.com/reference/themes) didn't
- If you turn on pictures through your server: extensions that load pictures from other sites in their own scripts can use `/picture?url=…`
- With an https address, browsers now use only HTTPS for your domain. See [Installation in detail](https://docs.denofy.com/reference/install) if something else runs there without it

**Security**

We went through all code. These weak spots are fixed:

- A new forum could be taken over by whoever opened it first. Setting it up now needs a code that only the server shows
- With IPv6, limits for logins, sign-ups and messages could be avoided by changing the address
- Guessing the password of one member from many addresses had no limit. Browsers a member already used still get in, so nobody can lock others out
- A new password left passkeys and connected accounts in place. Now you can remove them in the same step, and resetting it suggests that
- Checking passwords imported from other software could stop the whole server for a moment, up to 2.7 seconds in the worst case we measured
- Profile pictures and covers uploaded without our script kept the place where a photo was taken. Pictures uploaded before are not changed
- Previews of texts now have a limit

## 0.9.0

**New**

- A new look with one set of symbols, cards for forums, a real footer, a picture and news on the first page. Five themes: Modern, Arcade, Classic, Night and Paper
- Themes as single files, a style editor, extensions through a stable interface, English and German
- Statistics for administrators, without tracking people
- Search filters: author, time, label, solved, order
- Much faster with large forums, see [Speed](https://docs.denofy.com/reference/performance)
- Runs on Deno, too
- A [manual](https://docs.denofy.com/reference/manual)
- **Admin → System** shows the version

**Promises**

- The REST API, webhooks, extensions and themes are fixed from now on: a test stops every change that would remove something. See [API and webhooks](https://docs.denofy.com/reference/connecting) and [Plugin reference](https://docs.denofy.com/reference/extensions#what-stays-the-same)
- Another test updates a forum of each version since 0.3 with every change

**Please check**

- New team groups start with the rights of moderators. Team groups you created earlier can read and moderate forums on whose page nothing was saved since, even if they are closed to moderators. Open the forums that should be closed and look at the table of permissions
- Extensions from before 0.8 have to be adapted, see [Plugin reference](https://docs.denofy.com/reference/extensions)
- Node.js 22.20 or newer is required

## Earlier

Versions 0.1 to 0.8 were built before this list began. The [roadmap](ROADMAP.md) shows what each of them brought.
