// hex.js - small helpers for showing and typing bytes.
//
// Every tab in the tester shows bytes as two-digit hex ("0a ff 00") and lets you type them back the same way.
// Typing is forgiving on purpose: "0a ff", "0aff", "0x0a, 0xff" and "0a:ff" all mean the same two bytes.

/** A number as 0x-prefixed hex, padded to `width` digits (unsigned, so 0xff000001 prints as itself). */
export const hex = (n, width = 4) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(width, '0');

/** Bytes (Uint8Array, array, DataView or ArrayBuffer) as "0a ff 00". */
export function toHex(bytes) {
  return [...asBytes(bytes)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
}

/** Anything byte-like as a Uint8Array (copies DataView/ArrayBuffer views so later changes don't leak in). */
export function asBytes(data) {
  if (!data) return new Uint8Array(0);
  if (data instanceof Uint8Array) return data;
  if (data instanceof DataView) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  return Uint8Array.from(data);
}

/**
 * Parse typed hex into bytes. Accepts spaces, commas, colons, dashes and 0x prefixes between bytes.
 * Without separators the digits are read in pairs ("0aff" = 0a ff). Throws a plain-language Error on bad input.
 */
export function parseHex(text) {
  const s = String(text ?? '').trim();
  if (!s) return new Uint8Array(0);
  const parts = s.replace(/0x/gi, ' ').split(/[\s,:;\-]+/).filter(Boolean);
  const out = [];
  for (const p of parts) {
    if (!/^[0-9a-f]+$/i.test(p)) throw new Error(`"${p}" is not hex. Use digits 0-9 and letters a-f, for example "01 ff 00".`);
    if (p.length <= 2) out.push(parseInt(p, 16));
    else {
      if (p.length % 2) throw new Error(`"${p}" has an odd number of digits. Write each byte as two digits ("0a", not "a") or put spaces between bytes.`);
      for (let i = 0; i < p.length; i += 2) out.push(parseInt(p.slice(i, i + 2), 16));
    }
  }
  return Uint8Array.from(out);
}

/** Parse a number typed as decimal ("6") or hex ("0x06"). Throws on anything else. */
export function parseNumber(text, { min = 0, max = 0xffff, name = 'value' } = {}) {
  const s = String(text ?? '').trim();
  let n;
  if (/^0x[0-9a-f]+$/i.test(s)) n = parseInt(s.slice(2), 16);
  else if (/^\d+$/.test(s)) n = parseInt(s, 10);
  else throw new Error(`${name} "${s}" is not a number. Type decimal (6) or hex (0x06).`);
  if (n < min || n > max) throw new Error(`${name} ${n} is out of range (${min} to ${max}).`);
  return n;
}

/** Indexes of bytes that differ between two byte arrays (a longer array counts its extra bytes as changed). */
export function changedBytes(prev, next) {
  const a = asBytes(prev), b = asBytes(next);
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) out.push(i);
  return out;
}

/** Bit numbers (byte * 8 + bit, least significant first) that differ between two byte arrays. */
export function changedBits(prev, next) {
  const a = asBytes(prev), b = asBytes(next);
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = (a[i] ?? 0) ^ (b[i] ?? 0);
    for (let bit = 0; bit < 8; bit++) if ((x >> bit) & 1) out.push(i * 8 + bit);
  }
  return out;
}

/** Bytes as an 8-digit binary string per byte, most significant bit on the left ("00000101"). */
export const toBinary = (bytes) => [...asBytes(bytes)].map((b) => b.toString(2).padStart(8, '0')).join(' ');
