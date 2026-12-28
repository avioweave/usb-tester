// hid-descriptor.js - read a HID device's own description of its reports, and decode reports with it.
//
// Every USB HID device carries a "report descriptor": a table saying, for example, "report 1 is 6 bytes: a 12-bit
// X axis from 0 to 4095, a 4-bit hat switch, 4 bits of padding, then 12 one-bit buttons". Chrome parses that table
// and hands it to the page as HIDDevice.collections (a tree of collections, each with inputReports, outputReports
// and featureReports, each report a list of items). This file turns that tree into:
//   - reportLayouts(): a flat field list per report type and report id, with bit offsets
//   - decodeReport():  the value of every field in one report, in plain words
//   - describeHidDevice(): the whole tree as text, one line per item, for the Copy report
// The format is the standard one from the USB-IF "Device Class Definition for HID 1.11"; nothing here is specific
// to any product. Pure functions, no browser needed.
import { hex, asBytes } from './hex.js';
import { pageName, usageName, splitUsage, isAxisUsage, isHatUsage, collectionTypeName, isVendorPage } from './hid-usages.js';

export const REPORT_TYPES = ['input', 'output', 'feature'];
const LIST = { input: 'inputReports', output: 'outputReports', feature: 'featureReports' };

/** The usage an item gives to its i-th value (ranges count up from usageMinimum; lists repeat their last entry). */
export function usageAt(item, i) {
  const list = item.usages || [];
  if (item.isRange || (!list.length && item.usageMinimum !== undefined)) {
    return Math.min((item.usageMinimum >>> 0) + i, (item.usageMaximum ?? Infinity) >>> 0) >>> 0;
  }
  return list.length ? list[Math.min(i, list.length - 1)] >>> 0 : 0;
}

/** Every report of one type, merged by report id across the whole collection tree (descriptor order). */
function reportsOf(collections, type, out = new Map()) {
  for (const c of collections || []) {
    for (const r of c[LIST[type]] || []) {
      const id = r.reportId || 0;
      if (!out.has(id)) out.set(id, []);
      out.get(id).push(...(r.items || []));
    }
    reportsOf(c.children, type, out);
  }
  return out;
}

/**
 * Field list for each report type and id:
 *   { input: Map(reportId -> { bits, bytes, fields }), output: Map(...), feature: Map(...) }
 * Field kinds: 'padding' (constant bits), 'button' (one on/off usage), 'axis', 'hat', 'value' (any other number),
 * 'array' (slots holding the usages that are active, e.g. keyboards and some button boxes).
 * Offsets are bits after the report id byte (WebHID strips the id from the data).
 */
export function reportLayouts(collections) {
  const out = {};
  for (const type of REPORT_TYPES) {
    out[type] = new Map();
    for (const [reportId, items] of reportsOf(collections, type)) {
      const fields = [];
      let offset = 0;
      for (const item of items) {
        const size = item.reportSize || 0, count = item.reportCount || 0;
        const min = item.logicalMinimum ?? 0, max = item.logicalMaximum ?? (2 ** size - 1);
        if (item.isConstant) {
          fields.push({ kind: 'padding', offset, size: size * count, name: 'padding' });
        } else if (item.isArray) {
          const first = usageAt(item, 0);
          fields.push({ kind: 'array', offset, size, count, min, max, usage: first, name: `array of ${count} slot${count === 1 ? '' : 's'} (${usageName(first)}...)`, item });
        } else {
          for (let i = 0; i < count; i++) {
            const usage = usageAt(item, i);
            const { page } = splitUsage(usage);
            let kind = 'value';
            if (isHatUsage(usage)) kind = 'hat';
            else if (isAxisUsage(usage)) kind = 'axis';
            else if (size === 1 && (page === 0x09 || page === 0x08 || isVendorPage(page) || max === 1)) kind = 'button';
            fields.push({ kind, offset: offset + i * size, size, min, max, usage, name: usageName(usage), relative: !!item.isRelative, item });
          }
        }
        offset += size * count;
      }
      out[type].set(reportId, { bits: offset, bytes: Math.ceil(offset / 8), fields });
    }
  }
  return out;
}

/** Report ids and byte lengths for one type, e.g. [{ reportId: 0, bytes: 1 }] for the send/receive forms. */
export function reportChoices(layouts, type) {
  return [...(layouts[type] || new Map())].map(([reportId, r]) => ({ reportId, bytes: r.bytes, bits: r.bits }));
}

/** Read `size` bits at bit `offset` (HID packs fields least significant bit first). */
export function readBits(bytes, offset, size) {
  let v = 0;
  for (let i = 0; i < size; i++) {
    const bit = offset + i;
    if ((bytes[bit >> 3] >> (bit & 7)) & 1) v += 2 ** i;
  }
  return v;
}

/** Write `value` into `size` bits at bit `offset` (used by the mocks to build reports). */
export function writeBits(bytes, offset, size, value) {
  if (value < 0) value += 2 ** size;
  for (let i = 0; i < size; i++) {
    const bit = offset + i;
    if (Math.floor(value / 2 ** i) % 2) bytes[bit >> 3] |= 1 << (bit & 7);
    else bytes[bit >> 3] &= ~(1 << (bit & 7));
  }
}

const HAT8 = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'];
const HAT4 = ['up', 'right', 'down', 'left'];

/**
 * A hat switch value in words. Hats report a direction number from logical min to max (8 directions for 0..7,
 * 4 for 0..3), clockwise from up; any value outside that range is the "null state" = centered.
 */
export function hatDirection(value, min = 0, max = 7) {
  const steps = max - min + 1;
  if (value < min || value > max) return 'centered';
  const i = value - min;
  if (steps === 8) return HAT8[i];
  if (steps === 4) return HAT4[i];
  return `step ${i + 1} of ${steps}`;
}

/**
 * Decode one report with a layout entry from reportLayouts().
 * Returns a list of { field, value, text } for every non-padding field (array fields give the list of active
 * usages as text). Fields that run past the end of a short report are skipped.
 */
export function decodeReport(layoutEntry, data) {
  const bytes = asBytes(data);
  const out = [];
  if (!layoutEntry) return out;
  for (const f of layoutEntry.fields) {
    if (f.kind === 'padding') continue;
    const span = f.size * (f.count || 1);
    if (f.offset + span > bytes.length * 8) continue;
    if (f.kind === 'array') {
      const active = [];
      for (let i = 0; i < f.count; i++) {
        const v = readBits(bytes, f.offset + i * f.size, f.size);
        if (v < f.min || v > f.max) continue;                                // out of range = empty slot
        const u = usageAt(f.item, v - f.min);
        if (splitUsage(u).id === 0) continue;                                // usage 0 ("no button", no key) = empty
        active.push(usageName(u));
      }
      out.push({ field: f, value: active, text: `${f.name}: ${active.length ? active.join(', ') : 'nothing'}` });
      continue;
    }
    let v = readBits(bytes, f.offset, f.size);
    if (f.min < 0 && v >= 2 ** (f.size - 1)) v -= 2 ** f.size;            // signed field
    let text;
    if (f.kind === 'button') text = `${f.name} = ${v ? 'on' : 'off'}`;
    else if (f.kind === 'hat') text = `${f.name} = ${hatDirection(v, f.min, f.max)} (${v})`;
    else if (f.kind === 'axis' && !f.relative && f.max > f.min) {
      text = `${f.name} = ${v} (${Math.round(((v - f.min) / (f.max - f.min)) * 100)}% of ${f.min}..${f.max})`;
    } else text = `${f.name} = ${v}`;
    out.push({ field: f, value: v, text });
  }
  return out;
}

/** Names of fields whose value differs between two decodeReport() results of the same layout. */
export function changedFields(prev, next) {
  if (!prev) return [];
  const out = [];
  next.forEach((d, i) => {
    const p = prev[i];
    if (!p || JSON.stringify(p.value) !== JSON.stringify(d.value)) out.push(d.field.name);
  });
  return out;
}

/**
 * Fields worth logging, compared with the values last LOGGED (not the previous report), so a slow drift still
 * shows up once it adds up. Buttons, hats and lists count on any change; an axis only when it moved at least
 * `percent` of its logical range. percent 0 = every change (same as changedFields against the last log).
 */
export function significantChanges(lastLogged, next, percent = 0) {
  if (!lastLogged) return next.map((d) => d.field.name);
  const out = [];
  next.forEach((d, i) => {
    const p = lastLogged[i];
    if (!p) { out.push(d.field.name); return; }
    if (JSON.stringify(p.value) === JSON.stringify(d.value)) return;
    const f = d.field;
    if (percent > 0 && f.kind === 'axis' && !f.relative && f.max > f.min && typeof d.value === 'number') {
      if ((Math.abs(d.value - p.value) / (f.max - f.min)) * 100 < percent) return;
    }
    out.push(f.name);
  });
  return out;
}

/** Which byte/bit range a field covers, e.g. "byte 2 bits 0-3" or "bytes 0-1". */
export function bitRange(offset, size) {
  const end = offset + size - 1;
  if (size % 8 === 0 && offset % 8 === 0) return size === 8 ? `byte ${offset / 8}` : `bytes ${offset / 8}-${end >> 3}`;
  if (offset >> 3 === end >> 3) return size === 1 ? `byte ${offset >> 3} bit ${offset & 7}` : `byte ${offset >> 3} bits ${offset & 7}-${end & 7}`;
  return `bits ${offset}-${end}`;
}

function itemUsageText(it) {
  if (it.isRange || (!(it.usages || []).length && it.usageMinimum !== undefined)) {
    return `${usageName(it.usageMinimum >>> 0)} to ${usageName(it.usageMaximum >>> 0)} (${hex(it.usageMinimum, 8)}-${hex(it.usageMaximum, 8)})`;
  }
  const u = (it.usages || []).map((x) => x >>> 0);
  if (!u.length) return 'no usage';
  const names = u.slice(0, 8).map((x) => `${usageName(x)} (${hex(x, 8)})`).join(', ');
  return names + (u.length > 8 ? `, ... ${u.length} in all` : '');
}

/**
 * The device's whole HID description as text: names, ids, every collection (with its type and usage in words),
 * every report (id, direction, byte size) and every item (bit range, data or padding, usages, logical range,
 * flags). Paste this into a chat or issue when asking about a device.
 */
export function describeHidDevice(dev) {
  if (!dev) return 'No HID device. Pick one first.';
  const lines = [`${dev.productName || '(no product name)'}  vendor ${hex(dev.vendorId)} product ${hex(dev.productId)}`];
  const walk = (cols, depth) => {
    for (const c of cols || []) {
      const pad = '  '.repeat(depth);
      lines.push(`${pad}collection (${collectionTypeName(c.type)}): ${pageName(c.usagePage)} / ${usageName(c.usagePage, c.usage)}  [page ${hex(c.usagePage)}, usage ${hex(c.usage)}]`);
      for (const type of REPORT_TYPES) {
        for (const r of c[LIST[type]] || []) {
          const bits = (r.items || []).reduce((n, it) => n + (it.reportSize || 0) * (it.reportCount || 0), 0);
          const dir = { input: 'device -> computer', output: 'computer -> device', feature: 'both ways, on request' }[type];
          lines.push(`${pad}  ${type} report id ${r.reportId || 0} (${dir}): ${bits} bits = ${Math.ceil(bits / 8)} bytes${bits % 8 ? ' (not a whole number of bytes!)' : ''}`);
          let bit = 0;
          for (const it of r.items || []) {
            const n = (it.reportSize || 0) * (it.reportCount || 0);
            const what = it.isConstant ? 'PADDING (constant)' : it.isArray ? 'data, array' : 'data';
            const flags = [it.isRelative ? 'relative' : '', it.hasNull ? 'has null state' : '', it.wrap ? 'wraps' : ''].filter(Boolean).join(', ');
            const range = it.isConstant ? '' : `, logical ${it.logicalMinimum ?? '?'}..${it.logicalMaximum ?? '?'}`;
            const hat = !it.isConstant && (it.usages || []).some((u) => isHatUsage(u)) ? ` [hat switch: values ${it.logicalMinimum}..${it.logicalMaximum} are directions clockwise from up, anything else = centered]` : '';
            const parts = [`${it.reportCount}x${it.reportSize} bits`, what, it.isConstant ? '' : itemUsageText(it) + range, flags].filter(Boolean);
            lines.push(`${pad}    ${bitRange(bit, n || 1)}: ${parts.join(', ')}${hat}`);
            bit += n;
          }
        }
      }
      walk(c.children, depth + 1);
    }
  };
  walk(dev.collections, 0);
  if (lines.length === 1) lines.push('The browser gave no description for this device (no collections).');
  return lines.join('\n');
}

/** One-line summary, e.g. "input id 0: 9 bytes (4 axes, 1 hat, 12 buttons); feature id 0: 1 byte". */
export function layoutSummary(layouts) {
  const parts = [];
  for (const type of REPORT_TYPES) {
    for (const [id, r] of layouts[type]) {
      const count = (k) => r.fields.filter((f) => f.kind === k).length;
      const bits = [['axis', 'axes'], ['hat', 'hats'], ['button', 'buttons'], ['value', 'values'], ['array', 'arrays']]
        .filter(([k]) => count(k)).map(([k, plural]) => `${count(k)} ${count(k) === 1 ? k : plural}`);
      parts.push(`${type} id ${id}: ${r.bytes} byte${r.bytes === 1 ? '' : 's'}${bits.length ? ` (${bits.join(', ')})` : ''}`);
    }
  }
  return parts.join('; ') || 'no reports described';
}
