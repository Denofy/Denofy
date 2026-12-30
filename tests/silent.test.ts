/** A database that says nothing any more: the network forgot the connection, and nobody was told. */
import "./database.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";

// Sits between the forum and the database, in a thread of its own because the forum waits without letting anything else run
const state = new Int32Array(new SharedArrayBuffer(8)), real = new URL(process.env.DATABASE_URL!);
const between = new Worker(`const { workerData: { state, host, port } } = require("node:worker_threads"), net = require("node:net");
  net.createServer((a) => {
    const b = net.connect(port, host), mine = Atomics.load(state, 1), on = () => Atomics.load(state, 1) === mine;
    a.on("data", (d) => on() && b.write(d)).on("error", () => {}).on("close", () => b.destroy());
    b.on("data", (d) => on() && a.write(d)).on("error", () => {}).on("close", () => on() && a.destroy());
  }).listen(0, "127.0.0.1", function () { Atomics.store(state, 0, this.address().port); Atomics.notify(state, 0); });`,
{ eval: true, workerData: { state, host: real.hostname, port: Number(real.port) || (real.protocol.startsWith("postgres") ? 5432 : 3306) } });
between.unref();
Atomics.wait(state, 0, 0, 10_000);
const through = new URL(real); through.hostname = "127.0.0.1"; through.port = String(state[0]);
process.env.DATABASE_URL = through.href;
const { db } = await import("../src/db.ts");
/** Whoever is connected now hears nothing more. New connections work. */
const silence = () => Atomics.add(state, 1, 1);

test("After a connection went silent, the forum gets a new one", () => {
  const count = () => db.value("SELECT COUNT(*) FROM settings");
  const before = count();
  silence();
  assert.throws(() => db.within(300, count), /didn't answer in time/);
  assert.equal(count(), before);
  // In the middle of a change, nothing of it is kept
  assert.throws(() => db.within(300, () => db.tx(() => { db.run("INSERT INTO settings (key, value) VALUES ('silent', '1')"); silence(); db.run("INSERT INTO settings (key, value) VALUES ('silent2', '1')"); })), /didn't answer in time/);
  assert.equal(count(), before);
  db.tx(() => db.run("INSERT INTO settings (key, value) VALUES ('silent', '2')"));
  assert.equal(count(), before + 1);
});
