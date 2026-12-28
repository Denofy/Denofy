/**
 * Import this first in a test that needs the forum: it gets a database and a folder of its own, and both are gone afterwards.
 * TEST_DATABASE_URL says on which server, with a user that may create databases. See CONTRIBUTING.md.
 */
import { newDatabase, useNewDatabase } from "../src/testing.ts";

/** One more, for tests with several forums. */
export const another = () => newDatabase();
await useNewDatabase();
