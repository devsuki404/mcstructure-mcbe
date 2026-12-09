// Little-endian NBT (Bedrock) reader/writer. Works in Node and the browser.
// Values are wrapped as { type, value } so round-trips keep exact tag types.
// Types: end=0 byte=1 short=2 int=3 long=4 float=5 double=6 byteArray=7
//        string=8 list=9 compound=10 intArray=11 longArray=12

export const T = { END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6, BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12 };

const te = new TextEncoder();
const td = new TextDecoder();

export function readNBT(buf) {
  const u8 = ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let o = 0;
  const str = () => { const n = dv.getUint16(o, true); o += 2; const s = td.decode(u8.subarray(o, o + n)); o += n; return s; };
  const payload = (t) => {
    switch (t) {
      case 1: return dv.getInt8(o++);
      case 2: { const v = dv.getInt16(o, true); o += 2; return v; }
      case 3: { const v = dv.getInt32(o, true); o += 4; return v; }
      case 4: { const v = dv.getBigInt64(o, true); o += 8; return v; }
      case 5: { const v = dv.getFloat32(o, true); o += 4; return v; }
      case 6: { const v = dv.getFloat64(o, true); o += 8; return v; }
      case 7: { const n = dv.getInt32(o, true); o += 4; const v = new Int8Array(u8.slice(o, o + n).buffer); o += n; return v; }
      case 8: return str();
      case 9: {
        const et = dv.getUint8(o++); const n = dv.getInt32(o, true); o += 4;
        const items = new Array(n);
        for (let i = 0; i < n; i++) items[i] = payload(et);
        return { type: et, items };
      }
      case 10: {
        const out = {};
        for (;;) {
          const ct = dv.getUint8(o++);
          if (ct === 0) break;
          const name = str();
          out[name] = { type: ct, value: payload(ct) };
        }
        return out;
      }
      case 11: {
        const n = dv.getInt32(o, true); o += 4;
        const v = new Int32Array(n);
        for (let i = 0; i < n; i++) { v[i] = dv.getInt32(o, true); o += 4; }
        return v;
      }
      case 12: {
        const n = dv.getInt32(o, true); o += 4;
        const v = new BigInt64Array(n);
        for (let i = 0; i < n; i++) { v[i] = dv.getBigInt64(o, true); o += 8; }
        return v;
      }
      default: throw new Error(`Unknown NBT tag ${t} at ${o}`);
    }
  };
  const rootType = dv.getUint8(o++);
  const name = str();
  const value = payload(rootType);
  return { name, type: rootType, value, length: o };
}

export function writeNBT(root) {
  let cap = 1 << 16, u8 = new Uint8Array(cap), dv = new DataView(u8.buffer), o = 0;
  const ensure = (n) => {
    if (o + n <= cap) return;
    while (o + n > cap) cap *= 2;
    const nu = new Uint8Array(cap); nu.set(u8); u8 = nu; dv = new DataView(u8.buffer);
  };
  const str = (s) => { const b = te.encode(s); ensure(2 + b.length); dv.setUint16(o, b.length, true); o += 2; u8.set(b, o); o += b.length; };
  const payload = (t, v) => {
    switch (t) {
      case 1: ensure(1); dv.setInt8(o++, v); break;
      case 2: ensure(2); dv.setInt16(o, v, true); o += 2; break;
      case 3: ensure(4); dv.setInt32(o, v, true); o += 4; break;
      case 4: ensure(8); dv.setBigInt64(o, BigInt(v), true); o += 8; break;
      case 5: ensure(4); dv.setFloat32(o, v, true); o += 4; break;
      case 6: ensure(8); dv.setFloat64(o, v, true); o += 8; break;
      case 7: ensure(4 + v.length); dv.setInt32(o, v.length, true); o += 4; for (let i = 0; i < v.length; i++) dv.setInt8(o++, v[i]); break;
      case 8: str(v); break;
      case 9: {
        const items = v.items || [];
        ensure(5); dv.setUint8(o++, items.length ? v.type : (v.type || 0)); dv.setInt32(o, items.length, true); o += 4;
        for (const it of items) payload(v.type, it);
        break;
      }
      case 10:
        for (const [k, tag] of Object.entries(v)) { ensure(1); dv.setUint8(o++, tag.type); str(k); payload(tag.type, tag.value); }
        ensure(1); dv.setUint8(o++, 0);
        break;
      case 11: ensure(4 + v.length * 4); dv.setInt32(o, v.length, true); o += 4; for (let i = 0; i < v.length; i++) { dv.setInt32(o, v[i], true); o += 4; } break;
      case 12: ensure(4 + v.length * 8); dv.setInt32(o, v.length, true); o += 4; for (let i = 0; i < v.length; i++) { dv.setBigInt64(o, BigInt(v[i]), true); o += 8; } break;
      default: throw new Error(`Unknown NBT tag ${t}`);
    }
  };
  ensure(1); dv.setUint8(o++, root.type ?? 10); str(root.name ?? ''); payload(root.type ?? 10, root.value);
  return u8.slice(0, o);
}

// Convert tagged NBT to plain JS (lossy on types; handy for states/inspection).
export function simplify(tag) {
  if (tag == null) return tag;
  const { type, value } = tag;
  if (type === 10) { const o = {}; for (const k in value) o[k] = simplify(value[k]); return o; }
  if (type === 9) return value.items.map((v) => simplify({ type: value.type, value: v }));
  if (type === 4) return Number(value);
  if (type === 7 || type === 11 || type === 12) return Array.from(value, Number);
  return value;
}

// Tag builders
export const nbt = {
  byte: (v) => ({ type: 1, value: v }),
  short: (v) => ({ type: 2, value: v }),
  int: (v) => ({ type: 3, value: v }),
  long: (v) => ({ type: 4, value: BigInt(v) }),
  float: (v) => ({ type: 5, value: v }),
  double: (v) => ({ type: 6, value: v }),
  string: (v) => ({ type: 8, value: v }),
  list: (type, items) => ({ type: 9, value: { type, items } }),
  compound: (obj) => ({ type: 10, value: obj }),
  intArray: (arr) => ({ type: 11, value: Int32Array.from(arr) }),
};
