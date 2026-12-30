# Audit

What was checked on 30 December 2026, what was found, and what became of it. Tested on local copies only, never against the running forum. How it was tested, and what wasn't: [TESTING_REPORT.md](TESTING_REPORT.md).

**In short:** the base is solid. Rights, escaping, transactions and the layout held up in nearly every test. The weak spots were the first day of a new forum, a few ways to lose text, traces of the administration's work, imports of real size, and single slow questions that stop everybody.

## Security

No way was found for a guest or member to gain rights, read private content or run a script. Five weaknesses were found, two of them only for people with some rights already. **All five are closed**, with tests for the most important ones. Whoever finds another one: [SECURITY.md](../../SECURITY.md).

## Members and visitors

| Found | Now |
| --- | --- |
| Nobody was told that a post waits for approval, and its author found it nowhere | Message and email for those who approve, authors see their topic and hear about it |
| Changing a post lost the text when the login had ended | Drafts for changes, and the way back after the login |
| A second click or key made a second post | Recognised by the server |
| Wide tables were unreadable on phones | They move sideways |
| The later of two edits replaced the earlier one without a word | Whoever comes second is asked |
| A page past the end said there was nothing, a vote that doesn't count ended on an error page | Last page, and back to the topic |
| Posting without a connection ends on the error page of the browser. The draft is kept, but nothing says so | Open |
| Events, comments on articles and mailings have no drafts | Open |

## Administration and moderation

| Found | Now |
| --- | --- |
| Changed settings left no trace | The log says who, what, from and to |
| “Refuse more programs” could lock out one's own browser. Login and contact were closed during maintenance | Refused, and open |
| A shorter ban replaced a longer one, warnings couldn't be withdrawn | Asked first, and possible |
| No way to bring back everything after removing the wrong person | The bin by member |
| The log couldn't be narrowed down | By action, day and text |
| Members: few filters, few actions for many at once | Open |
| Two accounts can't be merged | Open, often wanted after an import |

## Speed and reliability

Measured with one million posts, 80,000 topics and 50,000 members on PostgreSQL 17, on a fast computer that did other work at the same time. Most pages take 7 to 24 ms, a reply about 6 ms. About 150 pages a second are the limit, because one question to the database waits for the other. In 40 lost connections and 4,000 mixed moderation actions, no confirmed post was lost and no counter was wrong.

| Found | Now |
| --- | --- |
| A connection to the database that went silent stopped the forum until somebody ended it by force | A new connection after a minute at most |
| Similar topics (up to 1.3 s) and feeds (0.13 s) read every topic | Measured in trials: 31 ms and 0.6 ms |
| Deleting a topic for good took 2.4 s | Three indexes. In the trial 26 to 81 ms |
| A reply could land in a topic that was locked or merged while the form was still on its way | The form is read first |
| Without a database, everything answered 400 | 503, and the style sheet still comes |
| Interrupted backups stayed on the disk | Gone after a day |
| Searches for common words take 0.6 to 1 s after a few repetitions | Open. PostgreSQL chooses a general plan. A different setting made other searches slower, so it needs measuring first |
| Removing a topic with 90,000 replies takes 5 to 7 s, the last pages of a huge forum 0.4 s, starting with 50,000 files 5 s | Open, rare |

## Extensions and import

[PLUGIN_ECOSYSTEM_AUDIT.md](PLUGIN_ECOSYSTEM_AUDIT.md) and [MIGRATION_AUDIT.md](MIGRATION_AUDIT.md).

## Websites

Both sites and the manual work, no broken links were found. What should change there is in [PROGRESS.md](PROGRESS.md#outside-this-repository).
