// Minimal pure-JS LevelDB (Mojang flavour) for Bedrock worlds. Node only (uses fs + zlib).
// Writer: produces CURRENT + MANIFEST + one .log file; LevelDB/Bedrock replays the log on open.
// Reader: reads .ldb/.sst tables (compression 0 none, 2 zlib, 4 raw deflate) and .log files.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ---------- crc32c (Castagnoli) ----------
const CRC32C = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; }
  return t;
})();
export function crc32c(buf, init = 0) {
  let c = ~init >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC32C[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
const mask = (c) => ((((c >>> 15) | (c << 17)) >>> 0) + 0xa282ead8) >>> 0;

// ---------- varints ----------
function putVarint(arr, v) { v = BigInt(v); while (v >= 0x80n) { arr.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; } arr.push(Number(v)); }
function readVarint(buf, o) {
  let r = 0n, s = 0n, b;
  do { b = buf[o.p++]; r |= BigInt(b & 0x7f) << s; s += 7n; } while (b & 0x80);
  return r;
}
const rv = (buf, o) => Number(readVarint(buf, o));

// ---------- log format (32 KiB blocks) ----------
const BLOCK = 32768;
class LogWriter {
  constructor(fd) { this.fd = fd; this.off = 0; }
  addRecord(data) {
    let left = data.length, p = 0, begin = true;
    do {
      const leftover = BLOCK - (this.off % BLOCK);
      if (leftover < 7) { if (leftover > 0) this.write(Buffer.alloc(leftover)); }
      const avail = BLOCK - (this.off % BLOCK) - 7;
      const n = Math.min(left, avail);
      const end = n === left;
      const type = begin && end ? 1 : begin ? 2 : end ? 4 : 3;
      const hdr = Buffer.alloc(7);
      const payload = data.subarray(p, p + n);
      const crc = crc32c(payload, crc32c(Buffer.from([type])));
      hdr.writeUInt32LE(mask(crc), 0); hdr.writeUInt16LE(n, 4); hdr[6] = type;
      this.write(hdr); this.write(payload);
      p += n; left -= n; begin = false;
    } while (left > 0);
  }
  write(b) { fs.writeSync(this.fd, b); this.off += b.length; }
}

function readLogRecords(buf) {
  const out = []; let o = 0; let frag = [];
  while (o + 7 <= buf.length) {
    const blockLeft = BLOCK - (o % BLOCK);
    if (blockLeft < 7) { o += blockLeft; continue; }
    const len = buf.readUInt16LE(o + 4), type = buf[o + 6];
    if (type === 0 && len === 0) { o += blockLeft; continue; } // zero padding
    const data = buf.subarray(o + 7, o + 7 + len); o += 7 + len;
    if (type === 1) out.push(data);
    else if (type === 2) frag = [data];
    else if (type === 3) frag.push(data);
    else if (type === 4) { frag.push(data); out.push(Buffer.concat(frag)); frag = []; }
  }
  return out;
}

// ---------- writer ----------
/**
 * Write a new LevelDB at dir from an iterable of [keyBuffer, valueBuffer].
 * Batches are kept moderate so the game replays them comfortably.
 */
export function writeLevelDB(dir, entries, { batchBytes = 4 << 20 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const logFd = fs.openSync(path.join(dir, '000003.log'), 'w');
  const log = new LogWriter(logFd);
  let seq = 1n, count = 0, parts = [], size = 12, total = 0;
  const flush = () => {
    if (!count) return;
    const hdr = Buffer.alloc(12); hdr.writeBigUInt64LE(seq, 0); hdr.writeUInt32LE(count, 8);
    log.addRecord(Buffer.concat([hdr, ...parts]));
    seq += BigInt(count); count = 0; parts = []; size = 12;
  };
  for (const [k, v] of entries) {
    const head = [1]; putVarint(head, k.length);
    const mid = []; putVarint(mid, v.length);
    parts.push(Buffer.from(head), k, Buffer.from(mid), v);
    size += head.length + k.length + mid.length + v.length; count++; total++;
    if (size > batchBytes) flush();
  }
  flush();
  fs.closeSync(logFd);
  // MANIFEST: one VersionEdit
  const edit = [];
  const putStr = (tag, s) => { putVarint(edit, tag); const b = Buffer.from(s); putVarint(edit, b.length); for (const x of b) edit.push(x); };
  putStr(1, 'leveldb.BytewiseComparator');
  putVarint(edit, 2); putVarint(edit, 3);          // log number
  putVarint(edit, 9); putVarint(edit, 0);          // prev log number
  putVarint(edit, 3); putVarint(edit, 4);          // next file number
  putVarint(edit, 4); putVarint(edit, seq - 1n);   // last sequence
  const mfd = fs.openSync(path.join(dir, 'MANIFEST-000002'), 'w');
  new LogWriter(mfd).addRecord(Buffer.from(edit));
  fs.closeSync(mfd);
  fs.writeFileSync(path.join(dir, 'CURRENT'), 'MANIFEST-000002\n');
  return total;
}

// ---------- reader ----------
function inflateBlock(raw, type) {
  if (type === 0) return raw;
  if (type === 2) return zlib.inflateSync(raw);
  if (type === 4) return zlib.inflateRawSync(raw);
  throw new Error('unsupported block compression ' + type);
}
function blockEntries(block) {
  const nRestarts = block.readUInt32LE(block.length - 4);
  const end = block.length - 4 - nRestarts * 4;
  const out = []; const o = { p: 0 }; let last = Buffer.alloc(0);
  while (o.p < end) {
    const shared = rv(block, o), nonShared = rv(block, o), vlen = rv(block, o);
    const key = Buffer.concat([last.subarray(0, shared), block.subarray(o.p, o.p + nonShared)]); o.p += nonShared;
    const val = block.subarray(o.p, o.p + vlen); o.p += vlen;
    out.push([key, val]); last = key;
  }
  return out;
}
function readHandle(buf, o) { return { off: rv(buf, o), size: rv(buf, o) }; }
function readBlock(file, h) {
  const raw = file.subarray(h.off, h.off + h.size);
  return inflateBlock(raw, file[h.off + h.size]);
}
function readTable(file) {
  const footer = file.subarray(file.length - 48);
  const o = { p: 0 }; readHandle(footer, o); const index = readHandle(footer, o);
  const out = [];
  for (const [, hv] of blockEntries(readBlock(file, index))) {
    const h = readHandle(hv, { p: 0 });
    for (const e of blockEntries(readBlock(file, h))) out.push(e);
  }
  return out;
}

/** Read every live key of a LevelDB directory. Returns Map<hexKey, {key, value}> (latest sequence wins). */
export function readLevelDB(dir) {
  const best = new Map();
  const consider = (ukey, seq, type, value) => {
    const hk = ukey.toString('hex'); const cur = best.get(hk);
    if (!cur || cur.seq < seq) best.set(hk, { key: ukey, value: type === 1 ? value : null, seq });
  };
  for (const f of fs.readdirSync(dir)) {
    const full = path.join(dir, f);
    if (/\.(ldb|sst)$/.test(f)) {
      for (const [ik, v] of readTable(fs.readFileSync(full))) {
        const tag = ik.readBigUInt64LE(ik.length - 8);
        consider(ik.subarray(0, ik.length - 8), tag >> 8n, Number(tag & 0xffn), v);
      }
    } else if (/\.log$/.test(f)) {
      for (const rec of readLogRecords(fs.readFileSync(full))) {
        let seq = rec.readBigUInt64LE(0); const n = rec.readUInt32LE(8); const o = { p: 12 };
        for (let i = 0; i < n; i++, seq++) {
          const type = rec[o.p++];
          const kl = rv(rec, o); const k = rec.subarray(o.p, o.p + kl); o.p += kl;
          let v = null; if (type === 1) { const vl = rv(rec, o); v = rec.subarray(o.p, o.p + vl); o.p += vl; }
          consider(Buffer.from(k), seq, type, v && Buffer.from(v));
        }
      }
    }
  }
  for (const [k, e] of best) if (e.value === null) best.delete(k);
  return best;
}
