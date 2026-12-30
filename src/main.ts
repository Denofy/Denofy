/** Starts the forum. Without a database it first asks for one in the browser. */
import { config } from "./config.ts";

if (!config.databaseUrl) await (await import("./installer.ts")).install();
await import("./move-old.ts");
await import("./serve.ts");
