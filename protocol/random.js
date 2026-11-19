// Randomness for the PIR schemes.
//
// prg(seed) is a fast deterministic 32-bit generator (xoshiro128**) used to expand the
// public matrix A from a seed. A production SimplePIR expands A with AES-CTR; A is public,
// so this is a prototype deviation from the paper's pseudorandom-matrix assumption;
// the standard LWE security claim does not automatically cover this generator.
// Everything secret (SimplePIR secrets, noise, XOR-PIR vectors, dummy-query choices)
// comes from the platform CSPRNG (crypto.getRandomValues), never from prg().

export function prg(seed) {
  if (seed === undefined) throw new Error('prg needs a public seed; use randomU32 for secrets');
  const st = new Uint32Array(4);
  {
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

// n uniform 32-bit words from the CSPRNG (getRandomValues fills at most 64 KiB per call).
export function randomU32(n) {
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i += 16384) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 16384)));
  return out;
}

export function randomBytes(n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
  return out;
}
