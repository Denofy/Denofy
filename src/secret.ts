/** Asks for a password in a terminal without showing what is typed. */
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { Writable } from "node:stream";

/** What readline shows while somebody types goes nowhere, only the question reaches `output`. Rejects when it is cancelled. */
export function askSecretly(question: string, input: Readable = process.stdin, output: Writable = process.stdout): Promise<string> {
  output.write(`${question} (nothing appears while you type): `);
  const line = createInterface({ input, output: new Writable({ write: (_part, _encoding, done) => done() }), terminal: true, historySize: 0 });
  return new Promise<string>((ok, fail) => {
    line.once("line", ok);
    line.once("SIGINT", () => line.close());
    line.once("close", () => fail(new Error("Cancelled."))); // after an answer, this changes nothing any more
  }).finally(() => { line.close(); output.write("\n"); });
}
