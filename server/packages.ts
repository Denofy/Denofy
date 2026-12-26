/**
 * Fetches the packages that talk to the databases, for install.sh with source code from git: node packages.ts <source> <folder>
 * A release has them already. package-lock.json says which ones and what they must look like, so npm isn't needed.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [source, to] = process.argv.slice(2);
const { packages } = JSON.parse(readFileSync(join(source, "package-lock.json"), "utf8")) as { packages: Record<string, { resolved?: string; integrity?: string; peer?: boolean; dev?: boolean }> };
for (const [path, p] of Object.entries(packages)) {
  if (!path || p.peer || p.dev) continue;
  if (!/^node_modules\/[a-z0-9._/@-]+$/.test(path) || path.includes("..") || !p.resolved?.startsWith("https://registry.npmjs.org/") || !p.integrity?.startsWith("sha512-")) throw new Error(`package-lock.json looks different than expected: ${path}`);
  const r = await fetch(p.resolved);
  if (!r.ok) throw new Error(`${p.resolved} answers with ${r.status}`);
  const data = Buffer.from(await r.arrayBuffer());
  if (`sha512-${createHash("sha512").update(data).digest("base64")}` !== p.integrity) throw new Error(`${p.resolved} doesn't have the right checksum.`);
  const dir = join(to, path);
  mkdirSync(dir, { recursive: true });
  const t = spawnSync("tar", ["-xzf", "-", "-C", dir, "--no-same-owner", "--strip-components=1"], { input: data });
  if (t.status !== 0) throw new Error(`${path} can't be unpacked: ${t.stderr}`);
}
