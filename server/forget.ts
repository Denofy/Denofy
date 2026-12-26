/** For the updater, when a forum with SQLite goes back to its old version: what was moved to the database server has to go, or it would be taken for the forum at the next try. */
import { forget } from "../src/import/sqlite.ts";

if (await forget()) console.log("The copy on the database server is deleted. The forum still has its old file.");
