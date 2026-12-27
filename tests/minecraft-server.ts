import { createServer, type AddressInfo, type Socket } from "node:net";

const varint = (n: number) => { const out: number[] = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return Buffer.from(out); };

/** A Minecraft server for tests. It only answers the question for its status, in two pieces like a slow line would. */
export class FakeMinecraft {
  status: unknown = { version: { name: "1.21.4", protocol: 769 }, players: { online: 12, max: 100 }, description: "" };
  /** Sent instead of a real answer. */
  raw?: Buffer;
  silent = false;
  asked = 0;
  private open = new Set<Socket>();
  private server = createServer((s) => {
    this.open.add(s); s.on("close", () => this.open.delete(s)).on("error", () => {});
    let got = Buffer.alloc(0), done = false;
    s.on("data", (d) => {
      got = Buffer.concat([got, d]);
      // The question for the status ends with an empty packet 0
      if (done || this.silent || !got.subarray(-3).equals(Buffer.from([1, 1, 0]))) return;
      done = true; this.asked++;
      if (this.raw) return void s.write(this.raw);
      const text = Buffer.from(JSON.stringify(this.status)), body = Buffer.concat([varint(0), varint(text.length), text]), all = Buffer.concat([varint(body.length), body]);
      s.write(all.subarray(0, 1)); setTimeout(() => s.write(all.subarray(1)), 20);
    });
  });
  async start(port = 0) { await new Promise<void>((ok) => this.server.listen(port, "127.0.0.1", ok)); return (this.server.address() as AddressInfo).port; }
  async stop() { for (const s of this.open) s.destroy(); if (this.server.listening) await new Promise((ok) => this.server.close(ok)); }
}
