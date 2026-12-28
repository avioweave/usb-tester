// usb-session.js - explore any USB device through WebUSB, one explicit step at a time.
//
//   const t = new UsbTester({ usb: navigator.usb, log });
//   const dev = await t.request();            // chooser with every USB device; nothing is opened
//   t.describe();                             // descriptors in plain words, still nothing opened
//   await t.open(); await t.selectConfiguration(1); await t.claimInterface(0);
//   t.startPoll({ endpointNumber: 3, length: 64, intervalMs: 50 });   // transferIn loop on an IN endpoint
//   await t.control({ direction: 'in', requestType: 'standard', recipient: 'device', request: 6, value: 0x0100, index: 0, length: 18 });
//   await t.transferOut(4, Uint8Array.of(1, 2, 3));                    // writes only when the person asks
//
// The tester never sends anything on its own: you type the bytes (or load an example into the box, which sends
// nothing until you click Send). Control requests and OUT transfers go one at a time with a 2 s timeout (RequestLane); the IN poll loop runs
// on its own endpoint beside them.
import { toHex, asBytes, changedBytes } from './hex.js';
import { describeUsbDevice, explainDescriptorBytes, PROTECTED_CLASSES, interfacesOf } from './usb-descriptor.js';
import { RequestLane } from './request-lane.js';

const ev = (type, detail) => new CustomEvent(type, { detail });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Explain a failed claimInterface() in plain words. `alt` is the interface's alternate setting (for its class),
 * `os` a hint like 'macOS' | 'Windows' | 'Linux'.
 */
export function explainClaimError(error, alt, os = '') {
  const cls = alt?.interfaceClass;
  const name = error?.name || 'Error';
  if (name === 'SecurityError' || (PROTECTED_CLASSES[cls] && name !== 'NetworkError')) {
    return `Chrome refuses on purpose: this interface is a protected class (${PROTECTED_CLASSES[cls] || 'protected'}). ` +
      (cls === 0x03 ? 'It is a HID interface, so use the WebHID tab (or the Gamepad tab for a game controller) instead.' : 'Another browser API or the operating system owns this kind of device.');
  }
  if (name === 'InvalidStateError') return 'The device is not open or no configuration is selected yet. Do Open and Select configuration first.';
  if (name === 'NotFoundError') return 'The active configuration has no interface with that number. Check the descriptor list.';
  if (name === 'NetworkError') {
    const lines = ['Something else already holds this interface (usually a driver in the operating system, or another program).'];
    if (/mac/i.test(os) || !os) lines.push('macOS: a kernel driver claims some interfaces as soon as the device is plugged in (for example HID, audio or serial drivers, or a maker\'s own driver), and a web page cannot take them away. Quit the maker\'s app and other programs that use the device, unplug and replug, and try again. If it still fails, this interface cannot be used from WebUSB on this Mac; a vendor-specific interface with no driver normally claims fine.');
    if (/win/i.test(os) || !os) lines.push('Windows: WebUSB can only claim an interface that uses the WinUSB driver. Vendor devices without WinUSB need it installed (the maker may ship it, or a tool like Zadig can bind it; that replaces the maker\'s driver for that device).');
    if (/linux/i.test(os) || !os) lines.push('Linux: a kernel driver may be bound to the interface, or your user lacks permission. Add a udev rule for the vendor and product id (see README) and replug.');
    return lines.join(' ');
  }
  return `${name}: ${error?.message || ''}`.trim();
}

export class UsbTester extends EventTarget {
  /** opts: { usb (navigator.usb), log (SessionLog), timeoutMs = 2000, os = '' } */
  constructor({ usb, log, timeoutMs = 2000, os = '' } = {}) {
    super();
    this.usb = usb;
    this.log = log;
    this.os = os;
    this.lane = new RequestLane({ timeoutMs });
    this.device = null;
    this.poll = null;
    this.lastControl = null;
    this._onDisconnect = (e) => { if (e.device === this.device) { this.stopPoll(); this._say('The device was unplugged.', 'warn'); this.dispatchEvent(ev('disconnect', { device: e.device })); } };
    usb?.addEventListener?.('disconnect', this._onDisconnect);
  }

  _say(text, level = 'info') { this.log?.add('usb', text, level); }
  get supported() { return !!this.usb; }

  /** Show the chooser with every USB device (no filters). Does NOT open the device. */
  async request() {
    if (!this.usb) throw new Error('WebUSB is not available in this browser (Chrome or Edge on a computer, over https or localhost).');
    this._say('navigator.usb.requestDevice({ filters: [] })');
    const d = await this.usb.requestDevice({ filters: [] });
    this.select(d);
    return d;
  }

  async allowed() { return this.usb ? this.usb.getDevices() : []; }

  /** Use a device (from request() or allowed()) without opening it. */
  select(device) {
    if (this.device !== device) this.stopPoll();
    this.device = device;
    this.lane.reset();
    this._say(`Picked "${device.productName || '(no name)'}" vendor ${h4(device.vendorId)} product ${h4(device.productId)} (not opened)`);
    this.dispatchEvent(ev('select', { device }));
    return device;
  }

  /** The descriptors in plain words. Reads only what the browser already knows; sends nothing. */
  describe() { return describeUsbDevice(this.device); }

  _need() { if (!this.device) throw new Error('Pick a USB device first.'); return this.device; }

  async _step(call, fn) {
    const r = await this.lane.run(call, fn);
    if (r.ok) this._say(`${call} ok in ${r.ms} ms`);
    else this._say(r.text, r.refused ? 'warn' : 'error');
    this.dispatchEvent(ev('state', { device: this.device, result: r }));
    return r;
  }

  open() { const d = this._need(); return this._step('device.open()', () => d.open()); }

  selectConfiguration(value) { const d = this._need(); return this._step(`device.selectConfiguration(${value})`, () => d.selectConfiguration(value)); }

  async claimInterface(n) {
    const d = this._need();
    const r = await this._step(`device.claimInterface(${n})`, () => d.claimInterface(n));
    if (!r.ok && !r.refused) {
      const alt = interfacesOf(d).find((i) => i.interfaceNumber === n && (!d.configuration || i.configurationValue === d.configuration.configurationValue))?.alt;
      r.explain = explainClaimError(r.error || { name: r.name }, alt, this.os);
      this._say(`What that means: ${r.explain}`, 'warn');
    }
    return r;
  }

  selectAlternate(n, alt) { const d = this._need(); return this._step(`device.selectAlternateInterface(${n}, ${alt})`, () => d.selectAlternateInterface(n, alt)); }

  async releaseInterface(n) { this.stopPoll(); const d = this._need(); return this._step(`device.releaseInterface(${n})`, () => d.releaseInterface(n)); }

  clearHalt(direction, ep) { const d = this._need(); return this._step(`device.clearHalt('${direction}', ${ep})`, () => d.clearHalt(direction, ep)); }

  async close() {
    this.stopPoll();
    const d = this.device;
    if (!d || !d.opened) return { ok: true, ms: 0 };
    const r = await this._step('device.close()', () => d.close());
    this.lane.reset();
    return r;
  }

  /**
   * One control transfer. setup: { direction 'in'|'out', requestType 'standard'|'class'|'vendor',
   * recipient 'device'|'interface'|'endpoint'|'other', request, value, index, length (in) | data (out) }.
   * A standard GET_DESCRIPTOR answer is also explained in words (r.explained).
   */
  async control(setup) {
    const d = this._need();
    const s = { requestType: setup.requestType, recipient: setup.recipient, request: setup.request, value: setup.value, index: setup.index };
    const setupText = `{ requestType: '${s.requestType}', recipient: '${s.recipient}', request: ${h2(s.request)}, value: ${h4(s.value)}, index: ${h4(s.index)} }`;
    let r;
    if (setup.direction === 'out') {
      const bytes = asBytes(setup.data || []);
      const call = `device.controlTransferOut(${setupText}, [${toHex(bytes)}])`;
      r = await this.lane.run(call, () => d.controlTransferOut(s, bytes), bytes);
      if (r.ok) this._say(`${call} ok in ${r.ms} ms: status ${r.value?.status}, ${r.value?.bytesWritten ?? '?'} bytes written`);
    } else {
      const call = `device.controlTransferIn(${setupText}, ${setup.length})`;
      r = await this.lane.run(call, () => d.controlTransferIn(s, setup.length));
      if (r.ok) {
        r.bytes = asBytes(r.value?.data);
        r.hex = toHex(r.bytes);
        if (s.requestType === 'standard' && s.request === 6 && r.bytes.length) r.explained = explainDescriptorBytes(r.bytes, { languages: s.value === 0x0300 });
        this._say(`${call} ok in ${r.ms} ms: status ${r.value?.status}, ${r.bytes.length} bytes: ${r.hex || '(none)'}${r.explained ? '\n' + r.explained : ''}`);
      }
    }
    if (!r.ok) {
      this._say(r.text, r.refused ? 'warn' : 'error');
      if (r.name === 'SecurityError') this._say('Chrome blocks control requests aimed at a protected interface (e.g. HID) and some others.', 'warn');
      if (r.name === 'InvalidStateError') this._say('Open the device first. Requests to an interface or endpoint also need that interface claimed.', 'warn');
    }
    this.lastControl = r;
    this.dispatchEvent(ev('request', r));
    return r;
  }

  /** Send bytes on an OUT endpoint (bulk or interrupt). `note` is added to the log line (e.g. "sequence line 3"). */
  async transferOut(endpointNumber, data, { note = '' } = {}) {
    const d = this._need();
    const bytes = asBytes(data);
    const call = `device.transferOut(${endpointNumber}, [${toHex(bytes)}])`;
    const r = await this.lane.run(call, () => d.transferOut(endpointNumber, bytes), bytes);
    if (r.ok) this._say(`${call} ok in ${r.ms} ms: status ${r.value?.status}, ${r.value?.bytesWritten ?? '?'} bytes written${note ? ` (${note})` : ''}`);
    else this._say(`${r.text}${note ? ` (${note})` : ''}`, r.refused ? 'warn' : 'error');
    this.dispatchEvent(ev('request', r));
    return r;
  }

  /**
   * Keep reading an IN endpoint: transferIn, wait so transfers start at most every intervalMs, repeat.
   * Emits 'packet' { bytes, hex, status, changed (byte indexes), stats } and 'pollstop' { reason }.
   * A bulk transferIn waits until the device sends something, so a silent device simply shows "waiting".
   */
  startPoll({ endpointNumber, length = 64, intervalMs = 50, maxPackets = Infinity } = {}) {
    const d = this._need();
    this.stopPoll();
    const poll = {
      endpointNumber, length, intervalMs, running: true, waiting: false,
      stats: { packets: 0, bytes: 0, empty: 0, started: Date.now(), lastAt: null, changes: [], distinct: new Set(), last: null },
    };
    this.poll = poll;
    this._say(`Polling: device.transferIn(${endpointNumber}, ${length}) at most every ${intervalMs} ms. A silent device just waits.`);
    (async () => {
      let reason = 'stopped';
      while (poll.running) {
        const t0 = Date.now();
        poll.waiting = true;
        let r;
        try { r = await d.transferIn(endpointNumber, length); }
        catch (e) { if (poll.running) { reason = `${e.name}: ${e.message} | call: device.transferIn(${endpointNumber}, ${length})`; this._say(reason, 'error'); } break; }
        finally { poll.waiting = false; }
        if (!poll.running) break;
        const bytes = asBytes(r.data);
        const s = poll.stats;
        if (r.status === 'stall') { reason = `The endpoint stalled (status 'stall'). Try Clear halt, then poll again.`; this._say(reason, 'warn'); break; }
        if (r.status === 'babble') this._say(`The device sent more than ${length} bytes (status 'babble'); raise the length.`, 'warn');
        const changed = s.last ? changedBytes(s.last, bytes) : [];
        changed.forEach((i) => { s.changes[i] = (s.changes[i] || 0) + 1; });
        s.packets++; s.bytes += bytes.length; s.lastAt = Date.now();
        if (!bytes.length) s.empty++;
        if (s.distinct.size < 1000) s.distinct.add(toHex(bytes));
        s.last = bytes;
        this.dispatchEvent(ev('packet', { bytes, hex: toHex(bytes), status: r.status, changed, stats: s }));
        if (s.packets >= maxPackets) { reason = `reached ${maxPackets} packets`; break; }
        const wait = intervalMs - (Date.now() - t0);
        if (wait > 0) await sleep(wait);
      }
      poll.running = false;
      if (this.poll === poll) this.poll = null;
      this._say(`Polling stopped (${reason}). ${poll.stats.packets} packets, ${poll.stats.bytes} bytes.`);
      this.dispatchEvent(ev('pollstop', { reason, stats: poll.stats }));
    })();
    return poll;
  }

  /** Stop the poll loop. A transferIn already waiting ends when data arrives, or on Release interface / Close. */
  stopPoll() { if (this.poll) { this.poll.running = false; } }

  /** Text for the Copy report. */
  report() {
    if (!this.device) return 'No USB device picked.';
    const lines = [this.describe()];
    const s = this.poll?.stats;
    if (s) lines.push(`Polling endpoint ${this.poll.endpointNumber}: ${s.packets} packets, last ${s.last ? toHex(s.last) : '(none)'}`);
    if (this.lastControl) lines.push(`Last control request: ${this.lastControl.ok ? 'ok ' + (this.lastControl.hex || '') : this.lastControl.text}`);
    return lines.join('\n');
  }
}

const h4 = (n) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(4, '0');
const h2 = (n) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(2, '0');
