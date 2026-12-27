// usb-descriptor.js - USB descriptors in plain words, from WebUSB objects or from raw descriptor bytes.
//
// Every USB device describes itself with standard descriptors (USB 2.0 specification, chapter 9): one device
// descriptor (ids, class), one or more configurations, each with interfaces (each with alternate settings), each
// with endpoints (the "pipes" data flows through: direction in or out, transfer type control/bulk/interrupt/
// isochronous, and a packet size). Chrome reads all of that before the page opens the device, so
// describeUsbDevice() needs no open() and sends nothing. parseDescriptors() decodes the raw bytes a
// GET_DESCRIPTOR control request returns. Class codes are the USB-IF "Defined Class Codes" list.
import { hex, asBytes, toHex } from './hex.js';

export const CLASS_NAMES = {
  0x00: 'defined per interface', 0x01: 'audio', 0x02: 'communications (CDC, e.g. serial or network)', 0x03: 'HID (keyboards, mice, game controllers, panels)',
  0x05: 'physical', 0x06: 'image (cameras, scanners)', 0x07: 'printer', 0x08: 'mass storage (drives)', 0x09: 'hub',
  0x0a: 'CDC data', 0x0b: 'smart card', 0x0d: 'content security', 0x0e: 'video', 0x0f: 'personal healthcare',
  0x10: 'audio/video', 0x11: 'billboard', 0x12: 'USB Type-C bridge', 0xdc: 'diagnostic', 0xe0: 'wireless controller (e.g. Bluetooth)',
  0xef: 'miscellaneous', 0xfe: 'application specific (e.g. firmware update)', 0xff: 'vendor specific (the maker defines the protocol)',
};

/** Interface classes Chrome refuses to let WebUSB claim ("protected classes"); other browser APIs or the OS own them. */
export const PROTECTED_CLASSES = { 0x01: 'audio', 0x03: 'HID', 0x08: 'mass storage', 0x0b: 'smart card', 0x0e: 'video', 0x10: 'audio/video', 0xe0: 'wireless controller' };

export const className = (c) => `${hex(c, 2)} ${CLASS_NAMES[c] || 'unknown class'}`;

/** Endpoint address as the USB spec writes it: number plus 0x80 for IN. */
export const endpointAddress = (ep) => (ep.endpointNumber & 0x0f) | (ep.direction === 'in' ? 0x80 : 0);

const TYPE_WORDS = {
  bulk: 'bulk (big chunks, no timing promise)',
  interrupt: 'interrupt (small, polled regularly)',
  isochronous: 'isochronous (streaming, WebUSB support is limited)',
  control: 'control',
};

/** Every alternate setting of every interface of every configuration, flattened, with the endpoints. */
export function interfacesOf(d) {
  const out = [];
  for (const cfg of d?.configurations || []) {
    for (const intf of cfg.interfaces || []) {
      for (const alt of intf.alternates || []) out.push({ configurationValue: cfg.configurationValue, interfaceNumber: intf.interfaceNumber, claimed: !!intf.claimed, alt });
    }
  }
  return out;
}

/** Text description of a USBDevice (or anything shaped like one). Never opens the device. */
export function describeUsbDevice(d) {
  if (!d) return 'No USB device picked.';
  const v = (a, b, c) => `${a ?? '?'}.${b ?? '?'}.${c ?? '?'}`;
  const lines = [
    `${d.productName || '(no product name)'}  vendor ${hex(d.vendorId)} product ${hex(d.productId)}`,
    `maker "${d.manufacturerName || ''}", serial number "${d.serialNumber || ''}"`,
    `device class ${className(d.deviceClass)}, subclass ${hex(d.deviceSubclass, 2)}, protocol ${hex(d.deviceProtocol, 2)}`,
    `speaks USB ${v(d.usbVersionMajor, d.usbVersionMinor, d.usbVersionSubminor)}, device version ${v(d.deviceVersionMajor, d.deviceVersionMinor, d.deviceVersionSubminor)}`,
    `opened: ${d.opened ? 'yes' : 'no'}, active configuration: ${d.configuration ? d.configuration.configurationValue : 'none selected yet'}`,
  ];
  for (const cfg of d.configurations || []) {
    lines.push(`configuration ${cfg.configurationValue}${cfg.configurationName ? ` "${cfg.configurationName}"` : ''}: ${(cfg.interfaces || []).length} interface(s)`);
    for (const intf of cfg.interfaces || []) {
      for (const alt of intf.alternates || []) {
        const prot = PROTECTED_CLASSES[alt.interfaceClass] ? ` [Chrome will not let WebUSB claim this: protected class (${PROTECTED_CLASSES[alt.interfaceClass]})]` : '';
        lines.push(`  interface ${intf.interfaceNumber}, alternate setting ${alt.alternateSetting}${intf.claimed ? ' (claimed by this page)' : ''}: class ${className(alt.interfaceClass)}, subclass ${hex(alt.interfaceSubclass, 2)}, protocol ${hex(alt.interfaceProtocol, 2)}${alt.interfaceName ? ` "${alt.interfaceName}"` : ''}${prot}`);
        if (!(alt.endpoints || []).length) lines.push('    no endpoints besides the shared control endpoint 0');
        for (const ep of alt.endpoints || []) {
          lines.push(`    endpoint ${ep.endpointNumber} ${ep.direction.toUpperCase()} (address ${hex(endpointAddress(ep), 2)}): ${TYPE_WORDS[ep.type] || ep.type}, ${ep.packetSize} bytes per packet, ${ep.direction === 'in' ? 'device -> computer' : 'computer -> device'}`);
        }
      }
    }
  }
  lines.push(...usbAdvice(d));
  return lines.join('\n');
}

/** Plain-language hints about what to try next with this device. */
export function usbAdvice(d) {
  const all = interfacesOf(d);
  const out = [];
  if (all.some((i) => i.alt.interfaceClass === 0x03)) out.push('Hint: it has a HID interface. Use the WebHID tab for that part; Chrome will not let WebUSB claim it.');
  if (all.some((i) => i.alt.interfaceClass === 0x02 || i.alt.interfaceClass === 0x0a)) out.push('Hint: it has a serial (CDC) interface. Try the Web Serial tab.');
  const vendor = all.filter((i) => i.alt.interfaceClass === 0xff);
  if (vendor.length) {
    const ins = vendor.flatMap((i) => (i.alt.endpoints || []).filter((e) => e.direction === 'in').map((e) => `${e.endpointNumber} (${e.type})`));
    out.push(`Hint: vendor-specific interface ${vendor.map((i) => i.interfaceNumber).join(', ')}: WebHID and the Gamepad API cannot see this part; WebUSB can. Steps: Open, Select configuration, Claim interface, then poll an IN endpoint${ins.length ? ` (${ins.join(', ')})` : ''}. Some devices stay silent until they receive a start-up message: only the maker knows it.`);
  }
  if (!all.length) out.push('No configurations listed: the browser could not read them, or the device has none.');
  return out;
}

// ---- raw descriptor bytes (from controlTransferIn GET_DESCRIPTOR)

const DESC_TYPES = { 1: 'device', 2: 'configuration', 3: 'string', 4: 'interface', 5: 'endpoint', 6: 'device qualifier', 0x0b: 'interface association', 0x0f: 'BOS', 0x21: 'HID', 0x22: 'HID report', 0x24: 'class-specific interface', 0x25: 'class-specific endpoint' };
const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const bcd = (n) => `${(n >> 8).toString(16)}.${(n & 0xff).toString(16).padStart(2, '0')}`;
const EP_TYPES = ['control', 'isochronous', 'bulk', 'interrupt'];

/**
 * Split raw descriptor bytes into descriptors and explain each.
 * Returns [{ type, typeName, length, bytes, fields: {...}, text }]. A string descriptor's text is the string.
 * opts.languages: true when the bytes answer a request for string 0 (the list of language ids, not text).
 */
export function parseDescriptors(data, opts = {}) {
  const b = asBytes(data);
  const out = [];
  let i = 0;
  while (i + 1 < b.length) {
    const len = b[i], type = b[i + 1];
    if (len < 2) { out.push({ type, typeName: 'broken', length: len, bytes: b.subarray(i), fields: {}, text: `bLength ${len} is too small to be a descriptor; stopping.` }); break; }
    const d = b.subarray(i, Math.min(b.length, i + len));
    const short = d.length < len ? ` (cut short: ${d.length} of ${len} bytes; ask for a longer length)` : '';
    const entry = { type, typeName: DESC_TYPES[type] || `type ${hex(type, 2)}`, length: len, bytes: d, fields: {} };
    const f = entry.fields;
    if (type === 1 && d.length >= 18) {
      Object.assign(f, { usb: bcd(u16(d, 2)), deviceClass: d[4], deviceSubclass: d[5], deviceProtocol: d[6], maxPacketSize0: d[7], vendorId: u16(d, 8), productId: u16(d, 10), deviceVersion: bcd(u16(d, 12)), iManufacturer: d[14], iProduct: d[15], iSerialNumber: d[16], numConfigurations: d[17] });
      entry.text = `device: USB ${f.usb}, class ${className(f.deviceClass)}, vendor ${hex(f.vendorId)} product ${hex(f.productId)}, version ${f.deviceVersion}, endpoint 0 packet ${f.maxPacketSize0} bytes, string indexes maker ${f.iManufacturer} product ${f.iProduct} serial ${f.iSerialNumber}, ${f.numConfigurations} configuration(s)`;
    } else if (type === 2 && d.length >= 9) {
      Object.assign(f, { totalLength: u16(d, 2), numInterfaces: d[4], configurationValue: d[5], iConfiguration: d[6], attributes: d[7], maxPowerMa: d[8] * 2 });
      entry.text = `configuration ${f.configurationValue}: ${f.numInterfaces} interface(s), total length ${f.totalLength} bytes, ${f.attributes & 0x40 ? 'self-powered' : 'bus-powered'}${f.attributes & 0x20 ? ', remote wakeup' : ''}, up to ${f.maxPowerMa} mA`;
    } else if (type === 3) {
      const chars = [];
      for (let k = 2; k + 1 < d.length; k += 2) chars.push(u16(d, k));
      f.codes = chars;
      entry.text = opts.languages
        ? `string 0 (language list): ${chars.map((c) => hex(c)).join(', ')}${chars.includes(0x0409) ? ' (0x0409 = English, United States)' : ''}`
        : `string: "${String.fromCharCode(...chars)}"`;
      f.string = String.fromCharCode(...chars);
    } else if (type === 4 && d.length >= 9) {
      Object.assign(f, { interfaceNumber: d[2], alternateSetting: d[3], numEndpoints: d[4], interfaceClass: d[5], interfaceSubclass: d[6], interfaceProtocol: d[7], iInterface: d[8] });
      entry.text = `  interface ${f.interfaceNumber} alt ${f.alternateSetting}: class ${className(f.interfaceClass)}, subclass ${hex(f.interfaceSubclass, 2)}, protocol ${hex(f.interfaceProtocol, 2)}, ${f.numEndpoints} endpoint(s)`;
    } else if (type === 5 && d.length >= 7) {
      Object.assign(f, { address: d[2], direction: d[2] & 0x80 ? 'in' : 'out', endpointNumber: d[2] & 0x0f, type: EP_TYPES[d[3] & 3], packetSize: u16(d, 4) & 0x7ff, interval: d[6] });
      entry.text = `    endpoint ${f.endpointNumber} ${f.direction.toUpperCase()} (address ${hex(f.address, 2)}): ${f.type}, ${f.packetSize} bytes per packet, interval ${f.interval}`;
    } else if (type === 0x21 && d.length >= 9) {
      Object.assign(f, { hid: bcd(u16(d, 2)), country: d[4], numDescriptors: d[5], reportLength: u16(d, 7) });
      entry.text = `    HID ${f.hid}: report descriptor is ${f.reportLength} bytes (WebUSB cannot claim this interface; use the WebHID tab)`;
    } else {
      entry.text = `${entry.typeName} descriptor, ${len} bytes: ${toHex(d)}`;
    }
    entry.text += short;
    out.push(entry);
    i += len;
  }
  return out;
}

/** parseDescriptors() as text, one line per descriptor. */
export const explainDescriptorBytes = (data, opts) => parseDescriptors(data, opts).map((d) => d.text).join('\n') || '(no bytes)';

// ---- builders (the mocks use these to answer GET_DESCRIPTOR like a real device; the tests round-trip them)

/** 18-byte device descriptor from a USBDevice-shaped object. */
export function buildDeviceDescriptor(d) {
  const b = new Uint8Array(18);
  b.set([18, 1, (d.usbVersionMinor ?? 0) << 4 | (d.usbVersionSubminor ?? 0), d.usbVersionMajor ?? 2, d.deviceClass ?? 0, d.deviceSubclass ?? 0, d.deviceProtocol ?? 0, 64,
    d.vendorId & 0xff, d.vendorId >> 8, d.productId & 0xff, d.productId >> 8,
    (d.deviceVersionMinor ?? 0) << 4 | (d.deviceVersionSubminor ?? 0), d.deviceVersionMajor ?? 1, 1, 2, 3, (d.configurations || []).length]);
  return b;
}

/** Full configuration descriptor (config + interfaces + endpoints) from a USBConfiguration-shaped object. */
export function buildConfigDescriptor(cfg) {
  const parts = [];
  for (const intf of cfg.interfaces || []) {
    for (const alt of intf.alternates || []) {
      parts.push([9, 4, intf.interfaceNumber, alt.alternateSetting, (alt.endpoints || []).length, alt.interfaceClass, alt.interfaceSubclass ?? 0, alt.interfaceProtocol ?? 0, 0]);
      for (const ep of alt.endpoints || []) {
        parts.push([7, 5, endpointAddress(ep), EP_TYPES.indexOf(ep.type), ep.packetSize & 0xff, ep.packetSize >> 8, ep.type === 'interrupt' ? 10 : 0]);
      }
    }
  }
  const body = parts.flat();
  const total = 9 + body.length;
  return Uint8Array.from([9, 2, total & 0xff, total >> 8, (cfg.interfaces || []).length, cfg.configurationValue ?? 1, 0, 0x80, 50, ...body]);
}

/** String descriptor bytes for a JavaScript string (UTF-16LE), or the language list for index 0. */
export function buildStringDescriptor(text) {
  const codes = typeof text === 'string' ? [...text].map((c) => c.charCodeAt(0)) : text;
  const b = new Uint8Array(2 + codes.length * 2);
  b[0] = b.length; b[1] = 3;
  codes.forEach((c, k) => { b[2 + k * 2] = c & 0xff; b[3 + k * 2] = c >> 8; });
  return b;
}

/** Ready-made standard control requests for the form. All are reads (device -> computer). */
export const CONTROL_PRESETS = {
  deviceDescriptor: { label: 'GET_DESCRIPTOR device (18 bytes)', requestType: 'standard', recipient: 'device', request: 6, value: 0x0100, index: 0, length: 18 },
  configDescriptor: { label: 'GET_DESCRIPTOR configuration (whole, up to 255 bytes)', requestType: 'standard', recipient: 'device', request: 6, value: 0x0200, index: 0, length: 255 },
  languages: { label: 'GET_DESCRIPTOR string 0 (language list)', requestType: 'standard', recipient: 'device', request: 6, value: 0x0300, index: 0, length: 255 },
  string1: { label: 'GET_DESCRIPTOR string 1 (often the maker)', requestType: 'standard', recipient: 'device', request: 6, value: 0x0301, index: 0x0409, length: 255 },
  string2: { label: 'GET_DESCRIPTOR string 2 (often the product)', requestType: 'standard', recipient: 'device', request: 6, value: 0x0302, index: 0x0409, length: 255 },
  string3: { label: 'GET_DESCRIPTOR string 3 (often the serial number)', requestType: 'standard', recipient: 'device', request: 6, value: 0x0303, index: 0x0409, length: 255 },
  status: { label: 'GET_STATUS device (2 bytes)', requestType: 'standard', recipient: 'device', request: 0, value: 0, index: 0, length: 2 },
  configuration: { label: 'GET_CONFIGURATION (1 byte)', requestType: 'standard', recipient: 'device', request: 8, value: 0, index: 0, length: 1 },
};
