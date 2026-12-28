// Looks for a number that makes the hash of the task begin with enough zeros. Runs beside the page, so typing stays smooth.
const K = new Uint32Array(64), START = new Uint32Array(8), W = new Uint32Array(64);
{ // the constants of SHA-256: beginnings of the roots of the first primes
  const part = (x) => (x - Math.floor(x)) * 2 ** 32;
  for (let p = 2, n = 0; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) START[n] = part(Math.sqrt(p));
    K[n++] = part(Math.cbrt(p));
  }
}
/** The first 32 bits of the SHA-256 of plain ASCII. */
export function begin(text) {
  const size = text.length, blocks = (size + 72) >> 6, h = START.slice();
  for (let b = 0; b < blocks; b++) {
    W.fill(0, 0, 16);
    for (let i = 0; i < 64; i++) { const at = b * 64 + i; if (at <= size) W[i >> 2] |= (at < size ? text.charCodeAt(at) : 128) << (24 - (i & 3) * 8); }
    if (b === blocks - 1) W[15] = size * 8;
    for (let i = 16; i < 64; i++) {
      const x = W[i - 15], y = W[i - 2];
      W[i] = W[i - 16] + W[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10);
    }
    let [a, c, d, e, f, g, i, j] = h; // a b c d e f g h
    for (let n = 0; n < 64; n++) {
      const t = j + ((f >>> 6 | f << 26) ^ (f >>> 11 | f << 21) ^ (f >>> 25 | f << 7)) + (f & g ^ ~f & i) + K[n] + W[n] | 0;
      const u = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & c ^ a & d ^ c & d) | 0;
      j = i; i = g; g = f; f = e + t | 0; e = d; d = c; c = a; a = t + u | 0;
    }
    [a, c, d, e, f, g, i, j].forEach((x, n) => { h[n] += x; });
  }
  return h[0];
}
if (typeof document === "undefined" && typeof self !== "undefined") self.onmessage = ({ data }) => {
  const [, bits, task] = /^(\d+):(.+)$/.exec(data);
  for (let n = 0; ; n++) if (begin(`${task}:${n}`) >>> (32 - bits) === 0) { self.postMessage(`${task}:${n}`); return; }
};
