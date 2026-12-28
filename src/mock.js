// mock.js - pretend devices for every tab, so the page and the tests run without hardware (?mock=1).
//
// Each mock imitates the browser object a real device gives the page, closely enough to exercise the same code:
//   createMockHid()      -> { hid (like navigator.hid), devices: [joystick, panel], requests }
//   createMockUsb()      -> { usb (like navigator.usb), devices: [vendorBulk, hidInterface, framedBox], requests }
//   createMockGamepads() -> { getGamepads, pad, setAxis, press, release, setHat }
//   createMockSerial()   -> { serial (like navigator.serial), port }
// All descriptors here are MADE UP for testing. In particular the pretend vendor device uses the pid.codes test
// ids (0x1209:0x0001), and its "send anything to start" behavior is a generic stand-in for devices that stay
// silent until the computer speaks first. It is not any real product's protocol. The pretend framed knob box
// (0x1209:0x0003) uses a counted-packet, FF-framed layout like a small knob box, but its reply and event bytes are
// made up for testing (dummy channel 00, no real serial number).
import { reportLayouts, writeBits } from './hid-descriptor.js';
import { buildDeviceDescriptor, buildConfigDescriptor, buildStringDescriptor } from './usb-descriptor.js';
import { asBytes } from './hex.js';

const event = (type, props) => Object.assign(new Event(type), props);
const dom = (name, message) => new DOMException(message, name);

// ---------------------------------------------------------------- HID

/** A joystick like a hobby lever box: 4 twelve-bit axes, one 8-way hat, 12 buttons, report id 0, 9 bytes. */
export const JOYSTICK_COLLECTIONS = [{
  usagePage: 0x01, usage: 0x04, type: 1, children: [],
  inputReports: [{ reportId: 0, items: [
    { usages: [0x00010030, 0x00010031, 0x00010032, 0x00010033], reportSize: 12, reportCount: 4, logicalMinimum: 0, logicalMaximum: 4095, isAbsolute: true },
    { usages: [0x00010039], reportSize: 4, reportCount: 1, logicalMinimum: 0, logicalMaximum: 7, hasNull: true, isAbsolute: true },
    { usages: [], reportSize: 4, reportCount: 1, isConstant: true },
    { isRange: true, usages: [], usageMinimum: 0x00090001, usageMaximum: 0x0009000c, reportSize: 1, reportCount: 12, logicalMinimum: 0, logicalMaximum: 1 },
    { usages: [], reportSize: 4, reportCount: 1, isConstant: true },
  ] }],
  outputReports: [], featureReports: [],
}];

/** A panel with lights: 20 switch bits in, 1 feature byte of 6 vendor light bits, 1 output byte of 8 indicator bits. */
export const PANEL_COLLECTIONS = [{
  usagePage: 0x01, usage: 0x00, type: 1, children: [],
  inputReports: [{ reportId: 0, items: [
    { isRange: true, usages: [], usageMinimum: 0x00090001, usageMaximum: 0x00090014, reportSize: 1, reportCount: 20, logicalMinimum: 0, logicalMaximum: 1 },
    { usages: [], reportSize: 4, reportCount: 1, isConstant: true },
  ] }],
  outputReports: [{ reportId: 0, items: [
    { isRange: true, usages: [], usageMinimum: 0x0008004b, usageMaximum: 0x0008004b, reportSize: 1, reportCount: 8, logicalMinimum: 0, logicalMaximum: 1 },
  ] }],
  featureReports: [{ reportId: 0, items: [
    { isRange: true, usages: [], usageMinimum: 0xff000001, usageMaximum: 0xff000006, reportSize: 1, reportCount: 6, logicalMinimum: 0, logicalMaximum: 1 },
    { usages: [], reportSize: 2, reportCount: 1, isConstant: true },
  ] }],
}];

function makeHidDevice(spec, opts) {
  const layouts = reportLayouts(spec.collections);
  const input = layouts.input.get(0) || [...layouts.input.values()][0];
  const values = {};                                          // field name -> raw value
  for (const f of input?.fields || []) if (f.kind !== 'padding' && f.kind !== 'array') values[f.name] = f.kind === 'hat' ? 8 : f.kind === 'axis' ? Math.round((f.min + f.max) / 2) : 0;
  const counts = { opens: 0, sendReport: 0, sendFeatureReport: 0, receiveFeatureReport: 0 };
  const sent = [];
  let feature = new Uint8Array(layouts.feature.get(0)?.bytes || 0);
  const d = new EventTarget();
  Object.assign(d, {
    vendorId: spec.vendorId, productId: spec.productId, productName: spec.productName, collections: spec.collections, opened: false,
    async open() { counts.opens++; this.opened = true; },
    async close() { this.opened = false; },
    async forget() { this.opened = false; },
    async sendReport(reportId, data) {
      counts.sendReport++; sent.push({ how: 'sendReport', reportId, bytes: asBytes(data) });
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      if (!layouts.output.has(reportId) || layouts.output.get(reportId).bytes !== asBytes(data).length) throw dom('NotAllowedError', 'Failed to write the report.');
    },
    async sendFeatureReport(reportId, data) {
      counts.sendFeatureReport++; sent.push({ how: 'sendFeatureReport', reportId, bytes: asBytes(data) });
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      if (opts.hangFeature) return new Promise(() => {});
      if (!layouts.feature.has(reportId) || layouts.feature.get(reportId).bytes !== asBytes(data).length) throw dom('NotAllowedError', 'Failed to write the feature report.');
      feature = asBytes(data).slice();
    },
    async receiveFeatureReport(reportId) {
      counts.receiveFeatureReport++;
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      if (opts.hangFeature) return new Promise(() => {});
      if (!layouts.feature.has(reportId)) throw dom('NotAllowedError', 'Failed to receive the feature report.');
      return new DataView(Uint8Array.from(feature).buffer);
    },
  });
  const bytes = () => {
    const b = new Uint8Array(input?.bytes || 0);
    for (const f of input?.fields || []) if (f.name in values) writeBits(b, f.offset, f.size, values[f.name]);
    return b;
  };
  const send = () => { if (d.opened) d.dispatchEvent(event('inputreport', { device: d, reportId: 0, data: new DataView(bytes().buffer) })); };
  const field = (name) => (input?.fields || []).find((f) => f.name === name);
  return {
    hidDevice: d, layouts, sent,
    get counts() { return { ...counts }; },
    get bytes() { return bytes(); },
    get feature() { return feature.slice(); },
    /** Set an axis ('X', 'Y', ...) to 0..1 of its range and send a report. */
    axis(name, v) { const f = field(name); if (!f) throw new Error(`mock: no axis ${name}`); values[name] = Math.round(f.min + Math.min(1, Math.max(0, v)) * (f.max - f.min)); send(); },
    /** Hat direction 0..7 (clockwise from up) or null for centered. */
    hat(dir) { values['Hat switch'] = dir === null || dir === undefined ? 8 : dir; send(); },
    press(n) { values[`Button ${n}`] = 1; send(); },
    release(n) { values[`Button ${n}`] = 0; send(); },
    /** Any raw input report. */
    raw(u8, reportId = 0) { if (d.opened) d.dispatchEvent(event('inputreport', { device: d, reportId, data: new DataView(Uint8Array.from(u8).buffer) })); },
    send,
  };
}

/** Two pretend HID devices behind a pretend navigator.hid. opts: { hangFeature } */
export function createMockHid(opts = {}) {
  const devices = [
    makeHidDevice({ productName: 'Lever controller (mock)', vendorId: 0x1209, productId: 0x0002, collections: JOYSTICK_COLLECTIONS }, opts),
    makeHidDevice({ productName: 'Panel with lights (mock)', vendorId: 0x1209, productId: 0x0003, collections: PANEL_COLLECTIONS }, opts),
  ];
  const hid = new EventTarget();
  const requests = [];
  const granted = new Set();
  let next = null;
  const matches = (m, filters) => !filters.length || filters.some((f) => {
    if (f.vendorId !== undefined && f.vendorId !== m.hidDevice.vendorId) return false;
    if (f.productId !== undefined && f.productId !== m.hidDevice.productId) return false;
    if (f.usagePage !== undefined) return m.hidDevice.collections.some((c) => c.usagePage === f.usagePage && (f.usage === undefined || c.usage === f.usage));
    return true;
  });
  hid.requestDevice = async (options = {}) => {
    requests.push(options);
    const list = devices.filter((m) => matches(m, options.filters || []));
    const m = next !== null ? devices[next] : list[0];
    next = null;
    if (!m) return [];
    granted.add(m);
    return [m.hidDevice];
  };
  hid.getDevices = async () => [...granted].map((m) => m.hidDevice);
  return {
    hid, devices, requests,
    /** The next chooser pick returns devices[i] (like clicking that row in Chrome's window). */
    pickNext(i) { next = i; },
    unplug(i) { const m = devices[i]; m.hidDevice.opened = false; hid.dispatchEvent(event('disconnect', { device: m.hidDevice })); },
  };
}

// ---------------------------------------------------------------- USB

const VENDOR_CONFIG = { configurationValue: 1, configurationName: '', interfaces: [{ interfaceNumber: 0, claimed: false, alternates: [{
  alternateSetting: 0, interfaceClass: 0xff, interfaceSubclass: 0x00, interfaceProtocol: 0x00, interfaceName: '',
  endpoints: [{ endpointNumber: 3, direction: 'in', type: 'bulk', packetSize: 64 }, { endpointNumber: 4, direction: 'out', type: 'bulk', packetSize: 64 }],
}] }] };

/** Make endpoints behave like the browser's USBEndpoint: fields are prototype getters, not own properties, so
 * `{ ...endpoint }` copies nothing (a real Chrome bug source the plain objects above would hide). */
const ENDPOINT_PROTO = Object.create(Object.prototype, Object.fromEntries(['endpointNumber', 'direction', 'type', 'packetSize']
  .map((k) => [k, { get() { return this._f[k]; }, enumerable: false }])));
function browserLike(config) {
  for (const intf of config.interfaces) for (const alt of intf.alternates) {
    alt.endpoints = alt.endpoints.map((e) => Object.create(ENDPOINT_PROTO, { _f: { value: { ...e }, enumerable: false } }));
  }
  return config;
}

/** Like a small knob box: one vendor-specific interface, bulk IN 3 and OUT 4, 16-byte packets. */
const FRAMED_CONFIG = { configurationValue: 1, configurationName: '', interfaces: [{ interfaceNumber: 0, claimed: false, alternates: [{
  alternateSetting: 0, interfaceClass: 0xff, interfaceSubclass: 0x00, interfaceProtocol: 0x00, interfaceName: '',
  endpoints: [{ endpointNumber: 3, direction: 'in', type: 'bulk', packetSize: 16 }, { endpointNumber: 4, direction: 'out', type: 'bulk', packetSize: 16 }],
}] }] };

/**
 * The pretend framed device's talk. Packets both ways are [count][stream bytes...] padded to 16; the stream is cut
 * into frames "FF length payload". It answers a frame with payload 01 (hello) with a MADE-UP reply
 * FF 08 02 00 00 00 00 00 00 02 (channel byte 00, no serial number), and once it has seen any set-up frame
 * (payload starting 03 or 04) it reports pretend turn and button frames: FF 02 0B 00, FF 02 0C 01, FF 02 0D 04,
 * FF 02 0E 04, one about every `eventTicks` packet times. It sends at most `chunk` stream bytes per IN packet, so
 * frames get split across packets the way a real stream can be.
 */
function framedBehavior(spec) {
  const stream = [];
  const seen = { hello: 0, start: 0, setup: 0, other: 0, frames: [] };
  const EVENTS = [[0x0b, 0x00], [0x0c, 0x01], [0x0d, 0x04], [0x0e, 0x04]];
  let ticks = 0, nextEvent = 0;
  const chunk = spec.chunk ?? 6, eventTicks = spec.eventTicks ?? 8;
  const queue = (payload) => stream.push(0xff, payload.length, ...payload);
  return {
    seen,
    get setUp() { return seen.setup > 0; },
    out(bytes) {
      // each OUT packet is expected to carry whole frames: [count] FF len payload [FF len payload ...]
      const data = bytes.slice(1, 1 + Math.min(bytes[0] ?? 0, bytes.length - 1));
      for (let i = 0; i + 1 < data.length && data[i] === 0xff;) {
        const payload = [...data.slice(i + 2, i + 2 + data[i + 1])];
        i += 2 + data[i + 1];
        seen.frames.push(payload);
        if (payload.length === 1 && payload[0] === 0x01) { seen.hello++; queue([0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02]); }
        else if (payload.length === 1 && payload[0] === 0x16) seen.start++;
        else if (payload[0] === 0x03 || payload[0] === 0x04) seen.setup++;
        else seen.other++;
      }
    },
    tick() {
      ticks++;
      if (seen.setup && ticks % eventTicks === 0) queue(EVENTS[nextEvent++ % EVENTS.length]);
    },
    hasData: () => stream.length > 0,
    next() {
      const part = stream.splice(0, chunk);
      const p = new Uint8Array(16);
      p[0] = part.length;
      p.set(part, 1);
      return p;
    },
    /** Queue a pretend event frame now (payload bytes). */
    emit(payload) { queue(payload); },
  };
}

const HID_CONFIG = { configurationValue: 1, configurationName: '', interfaces: [{ interfaceNumber: 0, claimed: false, alternates: [{
  alternateSetting: 0, interfaceClass: 0x03, interfaceSubclass: 0x00, interfaceProtocol: 0x00, interfaceName: '',
  endpoints: [{ endpointNumber: 1, direction: 'in', type: 'interrupt', packetSize: 8 }],
}] }] };

function makeUsbDevice(spec) {
  const d = new EventTarget();
  const strings = ['', spec.manufacturerName, spec.productName, spec.serialNumber];
  const waiting = [];                       // pending transferIn resolvers
  const counts = { transferOut: 0, transferIn: 0, control: 0 };
  const outLog = [];
  let started = false, timer = null, counter = 0, knob = 0;
  const framed = spec.framed ? framedBehavior(spec) : null;
  const packet = () => Uint8Array.of(counter++ & 0xff, knob & 0xff, 0x00, 0x5a, 0, 0, 0, 0);
  const deliver = () => {
    if (!framed) { while (waiting.length) waiting.shift().resolve({ status: 'ok', data: new DataView(packet().buffer) }); return; }
    framed.tick();
    if (waiting.length && framed.hasData()) waiting.shift().resolve({ status: 'ok', data: new DataView(framed.next().buffer) });
  };
  const abortAll = (why) => { while (waiting.length) waiting.shift().reject(dom('AbortError', why)); };
  const config = (n) => spec.configurations.find((c) => c.configurationValue === n);
  const intf = (n) => d.configuration?.interfaces.find((i) => i.interfaceNumber === n);
  Object.assign(d, {
    vendorId: spec.vendorId, productId: spec.productId, productName: spec.productName, manufacturerName: spec.manufacturerName, serialNumber: spec.serialNumber,
    deviceClass: spec.deviceClass, deviceSubclass: 0, deviceProtocol: 0, usbVersionMajor: 2, usbVersionMinor: 0, usbVersionSubminor: 0,
    deviceVersionMajor: 1, deviceVersionMinor: 0, deviceVersionSubminor: 0,
    configurations: spec.configurations, configuration: spec.configurations[0], opened: false,
    async open() { this.opened = true; },
    async close() { abortAll('The transfer was cancelled.'); clearInterval(timer); timer = null; started = false; this.opened = false; this.configurations.forEach((c) => c.interfaces.forEach((i) => { i.claimed = false; })); },
    async forget() { await this.close(); },
    async selectConfiguration(n) { if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.'); if (!config(n)) throw dom('NotFoundError', 'The configuration value provided is not supported by the device.'); this.configuration = config(n); },
    async claimInterface(n) {
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      const i = intf(n);
      if (!i) throw dom('NotFoundError', 'The interface number provided is not supported by the device in its current configuration.');
      if (i.alternates[0].interfaceClass === 0x03) throw dom('SecurityError', 'The requested interface implements a protected class.');
      if (spec.claimFails) throw dom('NetworkError', 'Unable to claim interface.');
      i.claimed = true;
      // emptyAlternate: report the current alternate with no endpoints, as Chrome on macOS was seen to do.
      i.alternate = spec.emptyAlternate ? { ...i.alternates[0], endpoints: [] } : i.alternates[0];
    },
    async releaseInterface(n) { const i = intf(n); if (!i?.claimed) throw dom('InvalidStateError', 'The interface is not claimed.'); abortAll('The transfer was cancelled.'); i.claimed = false; },
    async selectAlternateInterface(n, alt) { const i = intf(n); if (!i?.claimed) throw dom('InvalidStateError', 'The interface is not claimed.'); if (!i.alternates.some((a) => a.alternateSetting === alt)) throw dom('NotFoundError', 'The alternate setting provided is not supported by the device.'); },
    async clearHalt() { if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.'); },
    async controlTransferIn(setup, length) {
      counts.control++;
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      if (setup.recipient === 'interface' && !intf(setup.index & 0xff)?.claimed) throw dom('InvalidStateError', 'The interface is not claimed.');
      let data = null;
      if (setup.requestType === 'standard' && setup.request === 6) {
        const kind = setup.value >> 8, idx = setup.value & 0xff;
        if (kind === 1) data = buildDeviceDescriptor(d);
        else if (kind === 2) data = buildConfigDescriptor(spec.configurations[idx] || spec.configurations[0]);
        else if (kind === 3) data = idx === 0 ? buildStringDescriptor([0x0409]) : strings[idx] ? buildStringDescriptor(strings[idx]) : null;
      } else if (setup.requestType === 'standard' && setup.request === 0) data = Uint8Array.of(0, 0);
      else if (setup.requestType === 'standard' && setup.request === 8) data = Uint8Array.of(this.configuration?.configurationValue || 0);
      if (!data) return { status: 'stall', data: new DataView(new ArrayBuffer(0)) };
      return { status: 'ok', data: new DataView(data.slice(0, length).buffer) };
    },
    async controlTransferOut(setup, data) {
      counts.control++;
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      outLog.push({ setup, bytes: asBytes(data || []) });
      return { status: setup.requestType === 'vendor' ? 'ok' : 'stall', bytesWritten: setup.requestType === 'vendor' ? asBytes(data || []).length : 0 };
    },
    async transferOut(ep, data) {
      counts.transferOut++;
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      const i = this.configuration?.interfaces.find((x) => x.alternates[0].endpoints.some((e) => e.endpointNumber === ep && e.direction === 'out'));
      if (!i) throw dom('NotFoundError', 'The specified endpoint is not part of a claimed and selected alternate interface.');
      if (!i.claimed) throw dom('InvalidStateError', 'The specified endpoint is not part of a claimed and selected alternate interface.');
      outLog.push({ ep, bytes: asBytes(data).slice(), at: Date.now() });
      framed?.out(asBytes(data));
      if (!started) { started = true; timer = setInterval(deliver, spec.packetMs ?? 30); }     // "talks once spoken to"
      return { status: 'ok', bytesWritten: asBytes(data).length };
    },
    async transferIn(ep) {
      counts.transferIn++;
      if (!this.opened) throw dom('InvalidStateError', 'The device must be opened first.');
      const i = this.configuration?.interfaces.find((x) => x.alternates[0].endpoints.some((e) => e.endpointNumber === ep && e.direction === 'in'));
      if (!i || !i.claimed) throw dom('NotFoundError', 'The specified endpoint is not part of a claimed and selected alternate interface.');
      return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
    },
  });
  return {
    usbDevice: d, outLog, framed,
    get counts() { return { ...counts }; },
    get started() { return started; },
    /** Change the pretend control byte (byte 1 of each packet). */
    turn(n = 1) { knob += n; },
  };
}

/**
 * Three pretend USB devices behind a pretend navigator.usb: [vendor bulk, HID interface, framed knob-like box].
 * opts: { claimFails, packetMs, emptyAlternate, pick (default chooser index), chunk, eventTicks }
 */
export function createMockUsb(opts = {}) {
  const devices = [
    makeUsbDevice({ vendorId: 0x1209, productId: 0x0001, productName: 'Vendor bulk device (mock)', manufacturerName: 'Pretend Maker', serialNumber: 'MOCK-0001', deviceClass: 0xff, configurations: [browserLike(structuredClone(VENDOR_CONFIG))], ...opts }),
    makeUsbDevice({ vendorId: 0x1209, productId: 0x0002, productName: 'Lever controller (mock, HID interface)', manufacturerName: 'Pretend Maker', serialNumber: 'MOCK-0002', deviceClass: 0x00, configurations: [structuredClone(HID_CONFIG)], ...opts }),
    makeUsbDevice({ vendorId: 0x1209, productId: 0x0003, productName: 'Framed knob box (mock)', manufacturerName: 'Pretend Maker', serialNumber: 'MOCK-0003', deviceClass: 0x00, configurations: [browserLike(structuredClone(FRAMED_CONFIG))], framed: true, ...opts }),
  ];
  const usb = new EventTarget();
  const requests = [];
  const granted = new Set();
  let next = null;
  usb.requestDevice = async (options = {}) => {
    requests.push(options);
    const m = devices[next ?? opts.pick ?? 0];
    next = null;
    granted.add(m);
    return m.usbDevice;
  };
  usb.getDevices = async () => [...granted].map((m) => m.usbDevice);
  return { usb, devices, requests, pick: opts.pick ?? 0, pickNext(i) { next = i; } };
}

// ---------------------------------------------------------------- Gamepad

/** One pretend game controller with no standard mapping: 4 axes, a hat as axis 4, 12 buttons. */
export function createMockGamepads() {
  const HAT_CENTER = 9 / 7;               // ~1.2857, how Chrome reports a centered hat axis
  const pad = {
    id: 'Lever controller (mock) (Vendor: 1209 Product: 0002)', index: 0, connected: true, mapping: '', timestamp: 0,
    axes: [0, 0, -1, -1, HAT_CENTER],
    buttons: Array.from({ length: 12 }, () => ({ pressed: false, touched: false, value: 0 })),
  };
  const touch = () => { pad.timestamp += 16; };
  return {
    pad,
    getGamepads: () => [pad, null, null, null],
    setAxis(i, v) { pad.axes[i] = v; touch(); },
    press(i) { pad.buttons[i] = { pressed: true, touched: true, value: 1 }; touch(); },
    release(i) { pad.buttons[i] = { pressed: false, touched: false, value: 0 }; touch(); },
    /** dir 0..7 clockwise from up, or null for centered */
    setHat(dir) { pad.axes[4] = dir === null || dir === undefined ? HAT_CENTER : -1 + dir * (2 / 7); touch(); },
  };
}

// ---------------------------------------------------------------- Serial

/** A pretend serial port that greets on open and echoes each line it receives. */
export function createMockSerial() {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let ctrl = null;
  const port = {
    readable: null, writable: null, written: [],
    getInfo: () => ({ usbVendorId: 0x1209, usbProductId: 0x0004 }),
    async open({ baudRate }) {
      if (!baudRate) throw new TypeError('baudRate is required');
      port.readable = new ReadableStream({ start(c) { ctrl = c; } });
      let pending = '';
      port.writable = new WritableStream({ write(chunk) {
        pending += dec.decode(chunk);
        const lines = pending.split(/\r?\n/);
        pending = lines.pop();
        port.written.push(...lines);
        for (const l of lines) ctrl?.enqueue(enc.encode(`echo: ${l}\r\n`));
      } });
      setTimeout(() => ctrl?.enqueue(enc.encode(`Mock serial device ready at ${baudRate} baud\r\n`)), 10);
    },
    async close() { try { ctrl?.close(); } catch { /* already closed */ } ctrl = null; port.readable = null; port.writable = null; },
    /** Make the pretend device print text (include \n to end a line). */
    print(text) { ctrl?.enqueue(enc.encode(text)); },
  };
  const serial = new EventTarget();
  serial.requestPort = async () => port;
  serial.getPorts = async () => [port];
  return { serial, port };
}
