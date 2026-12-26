/**
 * Recognises videos by their content. Phones write into an MP4 where it was taken, by whom and with what:
 * those parts are blanked in place, so the picture and the sound don't move and stay untouched.
 */
export interface Video { mime: string; ext: string; data: Buffer }

const DEEP = new Set(["moov", "trak"]), PRIVATE = new Set(["udta", "meta", "uuid"]);
/** Turns every private part into empty space of the same size. Returns false if the file isn't built as it should be. */
function blank(b: Buffer, from: number, to: number, seen: Set<string>): boolean {
  for (let at = from; at < to;) {
    if (at + 8 > to) return false;
    let size = b.readUInt32BE(at), head = 8;
    const type = b.toString("latin1", at + 4, at + 8);
    if (size === 1) { if (at + 16 > to) return false; size = Number(b.readBigUInt64BE(at + 8)); head = 16; }
    if (size === 0) size = to - at; // up to the end
    if (size < head || at + size > to) return false;
    seen.add(type);
    if (PRIVATE.has(type)) { b.write("free", at + 4, "latin1"); b.fill(0, at + head, at + size); }
    else if (DEEP.has(type) && !blank(b, at + head, at + size, seen)) return false;
    at += size;
  }
  return true;
}
export function readVideo(raw: Buffer): Video | null {
  if (raw.length > 32 && raw.toString("latin1", 4, 8) === "ftyp") {
    const data = Buffer.from(raw), seen = new Set<string>();
    return blank(data, 0, data.length, seen) && seen.has("moov") ? { mime: "video/mp4", ext: "mp4", data } : null;
  }
  if (raw.length > 32 && raw.subarray(0, 4).equals(Buffer.from("1a45dfa3", "hex")) && raw.subarray(0, 64).includes("webm")) return { mime: "video/webm", ext: "webm", data: raw };
  return null;
}
