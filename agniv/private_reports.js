// Research-only two-server private writes. BGI optimized binary-tree DPF (CCS 2016,
// Figure 1), group (Z/2^32)^2: [count, speed sum]. Not Prio / not malicious-secure.
// PRG: AES-128-CTR on fixed public blocks under each fresh tree seed. Leaf conversion
// uses a disjoint counter. Secrets use node:crypto, never the experiment's seeded RNG.
import { createCipheriv, createHash, randomBytes } from 'node:crypto';

const MASK = Buffer.alloc(48), ZERO = Buffer.alloc(16), LEAF = Buffer.alloc(16);
LEAF[0] = 1; // disjoint from counters 0,1,2 used by the expansion
const aes = (seed, iv, data) => {
  const cipher = createCipheriv('aes-128-ctr', seed, iv), out = cipher.update(data); cipher.final(); return out;
};
const expand = seed => {
  const bytes = aes(seed, ZERO, MASK);
  return [[bytes.subarray(0, 16), bytes[32] & 1], [bytes.subarray(16, 32), (bytes[32] >> 1) & 1]];
};
const convert = seed => { const b = aes(seed, LEAF, ZERO); return [b.readUInt32LE(0), b.readUInt32LE(4)]; };
const xor = (a, b) => Buffer.from(a.map((v, i) => v ^ b[i]));
const domainBits = domain => {
  if (!Number.isSafeInteger(domain) || domain < 1 || domain > 2 ** 24) throw new RangeError('domain must be 1..2^24');
  return Math.ceil(Math.log2(domain));
};
const validatePoint = (index, values, domain) => {
  domainBits(domain);
  if (!Number.isInteger(index) || index < 0 || index >= domain || values.length !== 2 || !values.every(v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff)) throw new RangeError('invalid point');
};
const header = (domain, party, mode, t = 0) => {
  const out = Buffer.alloc(12); out.write('RPT1'); out[4] = mode; out[5] = party; out[6] = t; out[7] = domainBits(domain); out.writeUInt32LE(domain, 8); return out;
};

export function pointKeys(index, values, domain) {
  validatePoint(index, values, domain);
  const roots = [randomBytes(16), randomBytes(16)], initial = randomBytes(1)[0] & 1;
  const controls = [initial, initial ^ 1]; let seeds = roots.slice(), ts = controls.slice();
  const cws = [], depth = domainBits(domain);
  for (let level = 0; level < depth; level++) {
    const bit = Math.floor(index / 2 ** (depth - level - 1)) & 1, branches = seeds.map(expand);
    const cw = xor(branches[0][1 - bit][0], branches[1][1 - bit][0]);
    const tcw = [branches[0][0][1] ^ branches[1][0][1] ^ bit ^ 1, branches[0][1][1] ^ branches[1][1][1] ^ bit];
    seeds = branches.map((bs, b) => ts[b] ? xor(bs[bit][0], cw) : bs[bit][0]);
    ts = branches.map((bs, b) => bs[bit][1] ^ (ts[b] * tcw[bit]));
    cws.push(Buffer.concat([cw, Buffer.from(tcw)]));
  }
  const v0 = convert(seeds[0]), v1 = convert(seeds[1]), final = Buffer.alloc(8);
  for (let i = 0; i < 2; i++) final.writeUInt32LE(((ts[1] ? -1 : 1) * (values[i] - v0[i] + v1[i])) >>> 0, i * 4);
  return roots.map((root, b) => Buffer.concat([header(domain, b, 0, controls[b]), root, ...cws, final]));
}

export function denseKeys(index, values, domain) {
  validatePoint(index, values, domain);
  const a = randomBytes(domain * 8), b = Buffer.alloc(domain * 8);
  for (let j = 0; j < domain * 2; j++) b.writeUInt32LE(((Math.floor(j / 2) === index ? values[j % 2] : 0) - a.readUInt32LE(j * 4)) >>> 0, j * 4);
  return [a, b].map((body, party) => Buffer.concat([header(domain, party, 1), body]));
}

function parse(key) {
  if (!Buffer.isBuffer(key) || key.length < 12 || key.toString('ascii', 0, 4) !== 'RPT1') throw new Error('invalid key');
  const mode = key[4], party = key[5], domain = key.readUInt32LE(8), depth = domainBits(domain);
  if (mode > 1 || party > 1 || key[6] > 1 || key[7] !== depth || key.length !== (mode ? 12 + domain * 8 : 36 + 18 * depth)) throw new Error('invalid key shape');
  return { mode, party, domain, depth };
}

// Evaluate every real index, including zero-valued entries. No sparse output sent by
// a server. The public non-power-of-two tail is omitted, identically for both parties.
export function evaluateKey(key, into) {
  const { mode, party, domain, depth } = parse(key);
  const out = into ?? new Uint32Array(domain * 2);
  if (!(out instanceof Uint32Array) || out.length !== domain * 2) throw new Error('wrong output shape');
  if (mode) { for (let i = 0; i < out.length; i++) out[i] += key.readUInt32LE(12 + i * 4); return out; }
  const final = [key.readUInt32LE(key.length - 8), key.readUInt32LE(key.length - 4)];
  const walk = (seed, t, level, start) => {
    if (start >= domain) return; // depends only on public domain shape
    if (level === depth) {
      const values = convert(seed), sign = party ? -1 : 1;
      for (let i = 0; i < 2; i++) out[start * 2 + i] += sign * (values[i] + t * final[i]);
      return;
    }
    const branches = expand(seed), cw = key.subarray(28 + 18 * level, 44 + 18 * level);
    for (let bit = 0; bit < 2; bit++) {
      let [child, control] = branches[bit];
      if (t) { child = xor(child, cw); control ^= key[44 + 18 * level + bit]; }
      walk(child, control, level + 1, start + bit * 2 ** (depth - level - 1));
    }
  };
  walk(key.subarray(12, 28), key[6], 0, 0);
  return out;
}

export function createReport(index, speedKph, { domain, epoch, scheme = 'dpf' }) {
  if (!Number.isInteger(speedKph) || speedKph < 0 || speedKph > 130) throw new RangeError('speed must be integer 0..130 km/h');
  if (!Number.isSafeInteger(epoch) || epoch < 0) throw new RangeError('invalid epoch');
  if (!['dpf', 'dense'].includes(scheme)) throw new Error('unknown scheme');
  const nonce = randomBytes(16).toString('hex'), keys = (scheme === 'dpf' ? pointKeys : denseKeys)(index, [1, speedKph], domain);
  return keys.map(key => ({ epoch, nonce, key }));
}
export const reportBytes = packet => 24 + packet.key.length; // u64 epoch, 16-byte nonce, binary key

export class ReportingServer {
  constructor({ domain, party, epoch, scheme = 'dpf', maxReports = 1000000 }) {
    domainBits(domain);
    if (![0, 1].includes(party) || !Number.isSafeInteger(epoch) || epoch < 0 || !['dpf', 'dense'].includes(scheme) || !Number.isInteger(maxReports) || maxReports < 1 || maxReports * 130 >= 2 ** 32) throw new RangeError('invalid server parameters');
    Object.assign(this, { domain, party, epoch, scheme, maxReports });
    this.values = new Uint32Array(domain * 2); this.seen = new Set(); this.closed = false;
  }
  accept({ epoch, nonce, key }) {
    if (this.closed || epoch !== this.epoch || !/^[0-9a-f]{32}$/.test(nonce) || this.seen.has(nonce) || this.seen.size >= this.maxReports) throw new Error('closed/wrong epoch/replayed/overfull report');
    const meta = parse(key);
    if (meta.domain !== this.domain || meta.party !== this.party || meta.mode !== Number(this.scheme === 'dense')) throw new Error('wrong server/key domain');
    evaluateKey(key, this.values); this.seen.add(nonce);
  }
  exportShare() {
    this.closed = true;
    return { epoch: this.epoch, party: this.party, domain: this.domain, accepted: this.seen.size,
      manifest: createHash('sha256').update([...this.seen].sort().join('')).digest('hex'), values: this.values.slice() };
  }
}

export function combineAggregates(a, b) {
  if (a.party !== 0 || b.party !== 1 || a.epoch !== b.epoch || a.domain !== b.domain || a.accepted !== b.accepted || a.manifest !== b.manifest || a.values.length !== a.domain * 2 || b.values.length !== a.domain * 2) throw new Error('aggregate batches do not match');
  return Uint32Array.from(a.values, (v, i) => v + b.values[i]);
}

// Collector sees exact aggregates, including suppressed roads. Thresholding protects
// only published rows and is NOT differential privacy or a private threshold protocol.
export function publishAggregate(values, { minCount = 3 } = {}) {
  if (!Number.isInteger(minCount) || minCount < 1 || values.length % 2) throw new RangeError('invalid publication parameters');
  const rows = [];
  for (let road = 0; road < values.length / 2; road++) {
    const count = values[2 * road], sum = values[2 * road + 1];
    if (sum > count * 130) throw new Error('aggregate outside speed bounds; not a per-report proof');
    if (count >= minCount) rows.push({ road, count, meanSpeedKph: sum / count });
  }
  return rows;
}
