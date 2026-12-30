# Extensions: what works and what doesn't

Three extensions and a theme were built using only the documentation, and about 15 tiny ones tried what happens when something fails. On PostgreSQL 17 with Node 22, 30 December 2026.

**Result:** the base is good. The interface is small and has a version, extensions switch on and off without a restart, errors stay in the extension, and there are commands to create, check, test and pack one. It suits additions beside the forum. It can't replace core services such as search, storage or login.

## Found and fixed

| What went wrong | Now |
| --- | --- |
| A text filter that was `async` or returned nothing replaced posts with "undefined" | The text stays, the mistake is noted |
| The options `pages` and `place` of widgets did nothing | They work |
| Deleting the folder of a running extension broke switching off all others | They can still be switched off |
| A setting called `tables` broke the extension for good | The name is refused |
| No way to say which Denofy is needed | `since` in `extension.json` |
| Data stayed in the database for ever, and exports of members didn't mention it | "Delete its data" under Admin, Extensions. The export names extensions that are off |
| Webhooks: a slow receiver delayed the others, removals weren't told | A queue for each, events for removed and restored |
| Two extensions with one address: silent | Noted under Admin, System |
| Paid groups couldn't be built | `group`, and `crossSite` is documented |
| Rules for a single forum were impossible | `check` gets the forum and the topic |

## Still open

| What | Weight |
| --- | --- |
| The request object `c`, the fields of settings and widgets, and the data of blocks aren't in the contract test | medium |
| An endless loop in regular work stops the forum, also after a restart. `SAFE_MODE=1` is the way out | medium |
| After replacing files, the administration shows the new version while the old one still runs until a restart | low |
| Notes about errors in blocks and filters don't name the extension | low |
| `extension:check` needs a database address although it reads only files | low |

## What can be built

| Kind | Possible? |
| --- | --- |
| Pages, forms, boxes, widgets, own tables, settings for members | yes |
| Rules for posts, chat relays, statistics, points | yes |
| Paid groups with a payment service | yes, unless its script has to run inside the page |
| Buttons in the editor | only with a script that depends on the page's structure |
| New syntax in posts, such as formulas | no, nothing changes the finished text |
| Other ways to notify, such as Telegram | no, there is no event for a new notification |
| Bots that post by themselves | only from outside, through the API |
| Other search or storage | no |
| Login by SAML or LDAP | no. OpenID Connect is built in |

## Next, in this order

1. A step for the finished HTML of a post: formulas, diagrams, embeds.
2. An event for new notifications: other channels.
3. `topic` and `reply` as a chosen member without a request: bots.
4. Then signatures, and only then installing with one click. A marketplace makes sense once there are forums and authors.
