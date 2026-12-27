/** Reads ZIP files, without unpacking anything to the disk. */
import { inflateRawSync } from "node:zlib";

export interface Entry { name: string; read: (max: number) => Buffer }
const MAX_ENTRIES = 3000;
/** Its message is shown to whoever sent the file. */
export class ZipError extends Error {}
const DAMAGED = "This is not a ZIP file, or it is damaged.";

/** Names that would leave the folder somebody unpacks the file into. */
const escapes = (name: string) => /^\/|^[a-z]:|[\\\p{Cc}]/iu.test(name) || name.split("/").includes("..");

export function entries(zip: Buffer): Entry[] {
  try {
    // The table of contents is at the end, in front of a comment of up to 65535 bytes
    let end = zip.length - 22;
    while (end >= 0 && end >= zip.length - 22 - 65535 && zip.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) throw new ZipError(DAMAGED);
    const count = zip.readUInt16LE(end + 10), list: Entry[] = [], names = new Set<string>();
    if (count > MAX_ENTRIES) throw new ZipError("There are too many files in it. Leave out folders such as node_modules.");
    for (let i = 0, at = zip.readUInt32LE(end + 16); i < count; i++) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw new ZipError(DAMAGED);
      const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10), size = zip.readUInt32LE(at + 20), length = zip.readUInt16LE(at + 28), start = zip.readUInt32LE(at + 42);
      const name = zip.toString("utf8", at + 46, at + 46 + length), link = ((zip.readUInt32LE(at + 38) >>> 16) & 0xf000) === 0xa000;
      if (escapes(name) || link || names.has(name)) throw new ZipError("There are files in it that could end up in other folders. Pack it again without links.");
      if (flags & 1) throw new ZipError("Files with a password can't be checked. Pack it again without one.");
      names.add(name);
      at += 46 + length + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      if (!name.endsWith("/")) list.push({ name, read: (max) => {
        try {
          if (zip.readUInt32LE(start) !== 0x04034b50) throw new ZipError(DAMAGED);
          const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28), data = zip.subarray(from, from + size);
          if (method !== 0 && method !== 8) throw new ZipError(DAMAGED);
          // A few bytes can become gigabytes, so it stops at the limit
          const out = method ? inflateRawSync(data, { maxOutputLength: max }) : data;
          if (out.length > max) throw new ZipError(DAMAGED);
          return out;
        } catch (e) { throw e instanceof ZipError ? e : new ZipError(DAMAGED); }
      } });
    }
    return list;
  } catch (e) { throw e instanceof ZipError ? e : new ZipError(DAMAGED); }
}
