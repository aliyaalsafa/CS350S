// Randomness for the PIR schemes.
//
// prg(seed) is a fast deterministic 32-bit generator (xoshiro128**) used to expand the
// public matrix A from a seed. A production SimplePIR expands A with AES-CTR; A is public,
// so this choice affects only how closely A models a uniform matrix, not secrecy.
// prg() with no seed seeds itself from the platform CSPRNG, and is used for client
// secrets and noise. That is adequate for a research prototype; a deployment would draw
// secrets directly from a CSPRNG or a vetted stream cipher.

export function prg(seed) {
  const st = new Uint32Array(4);
  if (seed === undefined) crypto.getRandomValues(st);
  else {
    // splitmix32 to spread a small seed over the 128-bit state
    let x = seed >>> 0;
    for (let i = 0; i < 4; i++) {
      x = (x + 0x9e3779b9) >>> 0;
      let z = x;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      st[i] = (z ^ (z >>> 16)) >>> 0;
    }
  }
  return () => {
    const result = Math.imul(rotl(Math.imul(st[1], 5), 7), 9) >>> 0;
    const t = st[1] << 9;
    st[2] ^= st[0]; st[3] ^= st[1]; st[1] ^= st[2]; st[0] ^= st[3];
    st[2] ^= t; st[3] = rotl(st[3], 11);
    return result;
  };
}

const rotl = (x, k) => (x << k) | (x >>> (32 - k));

// Rounded Gaussian sample (Box–Muller over CSPRNG bytes), as an integer.
const buf = new Uint32Array(256);
let at = buf.length;
function uniform() {
  if (at === buf.length) { crypto.getRandomValues(buf); at = 0; }
  return (buf[at++] + 1) / 4294967297;
}

export function gaussian(sigma) {
  return Math.round(sigma * Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform()));
}

export function randomBytes(n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
  return out;
}
