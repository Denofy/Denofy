# Inventory

What there is and where. As of 30 December 2026, Denofy 0.10.1. Start here when you pick up the work, then read [PROGRESS.md](PROGRESS.md).

## The parts

| Part | Where | What it is |
| --- | --- | --- |
| Forum | this repository | The program, its tests, installer and updater. MIT |
| Documentation | [Denofy/docs](https://github.com/Denofy/docs), [docs.denofy.com](https://docs.denofy.com) | 52 pages. Has copies of `docs/INSTALL.md`, `BACKUPS.md` and `EXTENSIONS.md` that must be changed together |
| Website | [Denofy/website](https://github.com/Denofy/website), [denofy.com](https://denofy.com) | One page in English and German |
| Forum of the project | [forum.denofy.com](https://forum.denofy.com) | Runs Denofy, also holds the catalogue of extensions and themes |

## This repository

| Path | Contents |
| --- | --- |
| `src/` | 129 files with the logic, 54 more in `src/routes/` with pages and forms |
| `src/migrations.ts` | The database, 18 steps |
| `src/import/` | Import from phpBB, MyBB, Flarum, Discourse, XenForo, WoltLab, Simple Machines and vBulletin |
| `public/` | Style sheet, scripts for comfort, fonts |
| `extensions/`, `themes/` | Five official extensions, two themes |
| `languages/` | German, French, Spanish. English is in the code |
| `server/`, `install.sh`, `uninstall.sh` | Installer and updater |
| `tests/` | 67 test files, `contract.json` with what other programs rely on |
| `.github/` | Tests on six databases, Node 22, 24 and 26, Deno, types, shell scripts, installer; forms for issues |

Runs on Node from 22.20 without a build step. Two dependencies, `pg` and `mysql2`. PostgreSQL from 14, MySQL from 8.0, MariaDB from 10.6.

How it works inside: [ARCHITECTURE.md](ARCHITECTURE.md).

## The files in this folder

| File | Answers |
| --- | --- |
| [PROGRESS.md](PROGRESS.md) | What was done, what is open, what comes next |
| [AUDIT.md](AUDIT.md) | What was checked and found |
| [TESTING_REPORT.md](TESTING_REPORT.md) | What was tested, how, and what wasn't |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the program works, and its limits |
| [PLUGIN_ECOSYSTEM_AUDIT.md](PLUGIN_ECOSYSTEM_AUDIT.md) | What extensions can and can't do |
| [MIGRATION_AUDIT.md](MIGRATION_AUDIT.md) | What an import brings along, and what it loses |
| [COMPETITOR_ANALYSIS.md](COMPETITOR_ANALYSIS.md), [COMPETITOR_FEATURE_MATRIX.md](COMPETITOR_FEATURE_MATRIX.md) | How others do it |
| [PRODUCT_OPPORTUNITIES.md](PRODUCT_OPPORTUNITIES.md) | What would be worth building |
| [OPEN_SOURCE_STRATEGY.md](OPEN_SOURCE_STRATEGY.md) | Releases, contributors, licence |
| [ROADMAP.md](../../ROADMAP.md) | The order of the work |
