// hid-session.js - talk to any one HID device through WebHID, carefully.
//
//   const t = new HidTester({ hid: navigator.hid, log });
//   const dev = await t.request('joystick');            // shows Chrome's chooser (needs a click)
//   t.addEventListener('input', (e) => console.log(e.detail.hex, e.detail.decoded));
//   await t.send('output', 2, Uint8Array.of(1, 0));      // explicit writes only
//   await t.receiveFeature(0);                           // explicit, may stall some devices (see README)
//
// Rules the tester follows (learned on real AvioWeave panels on macOS Chrome):
//   - it never reads or writes anything by itself: opening only listens for input reports
//   - one request at a time with a 2 s timeout (RequestLane); a stuck request blocks the rest until Close/reopen
//   - every error says e.name, the exact call, and the bytes
import { toHex, asBytes, changedBits } from './hex.js';
import { reportLayouts, decodeReport, changedFields, describeHidDevice, layoutSummary } from './hid-descriptor.js';
import { RequestLane } from './request-lane.js';

/** Quick chooser filters. An empty list means "every HID device Chrome allows". */
export const HID_FILTERS = {
  any: [],
  controllers: [{ usagePage: 0x01, usage: 0x04 }, { usagePage: 0x01, usage: 0x05 }, { usagePage: 0x01, usage: 0x08 }],
  joystick: [{ usagePage: 0x01, usage: 0x04 }],
  gamepad: [{ usagePage: 0x01, usage: 0x05 }],
  simulation: [{ usagePage: 0x02 }],
  // vendor-defined pages run 0xff00-0xffff; Chrome filters match one page exactly, so list the common ones
  vendor: [0xff00, 0xff01, 0xff60, 0xffa0, 0xffab, 0xffc0, 0xffff].map((usagePage) => ({ usagePage })),
};

const ev = (type, detail) => new CustomEvent(type, { detail });

export class HidTester extends EventTarget {
  /** opts: { hid (navigator.hid), log (SessionLog), timeoutMs = 2000, maxLog = 500 } */
  constructor({ hid, log, timeoutMs = 2000, maxLog = 500 } = {}) {
    super();
    this.hid = hid;
    this.log = log;
    this.lane = new RequestLane({ timeoutMs });
    this.maxLog = maxLog;
    this.device = null;
    this.layouts = null;
    this.inputLog = [];
    this.last = new Map();             // reportId -> { bytes, decoded } of the previous input report
    this.counts = { reports: 0 };
    this._onInput = (e) => this._input(e);
    this._onDisconnect = (e) => { if (e.device === this.device) { this._say('The device was unplugged.', 'warn'); this.dispatchEvent(ev('disconnect', { device: e.device })); } };
    hid?.addEventListener?.('disconnect', this._onDisconnect);
  }

  _say(text, level = 'info') { this.log?.add('hid', text, level); }

  get supported() { return !!this.hid; }

  /** Show the chooser. `filters` is a HID_FILTERS name or a filter list. Opens and selects the picked device. */
  async request(filters = 'any') {
    if (!this.hid) throw new Error('WebHID is not available in this browser (Chrome or Edge on a computer, over https or localhost).');
    const list = typeof filters === 'string' ? HID_FILTERS[filters] : filters;
    this._say(`navigator.hid.requestDevice({ filters: ${JSON.stringify(list)} })`);
    const picked = await this.hid.requestDevice({ filters: list });
    if (!picked?.length) { this._say('Nothing picked (the chooser was closed).'); return null; }
    if (picked.length > 1) this._say(`The chooser returned ${picked.length} HID interfaces of one device; using the first. Pick again from "Already allowed" for the others.`);
    await this.select(picked[0]);
    return picked[0];
  }

  /** Devices this site was already allowed to use (no chooser needed). */
  async allowed() { return this.hid ? this.hid.getDevices() : []; }

  /** Open a device and start listening to its input reports. Sends nothing. */
  async select(device) {
    if (this.device && this.device !== device) await this.close();
    this.device = device;
    this.layouts = reportLayouts(device.collections);
    this.inputLog = [];
    this.last = new Map();
    this.lane.reset();
    this._say(`Picked "${device.productName || '(no name)'}" vendor ${hex4(device.vendorId)} product ${hex4(device.productId)}: ${layoutSummary(this.layouts)}`);
    if (!device.opened) {
      try { await device.open(); this._say('device.open() ok. Listening for input reports; nothing is sent.'); }
      catch (e) { this._say(`${e.name}: ${e.message} | call: device.open()`, 'error'); throw e; }
    }
    device.addEventListener('inputreport', this._onInput);
    this.dispatchEvent(ev('select', { device }));
    return device;
  }

  _input(e) {
    const bytes = asBytes(e.data);
    const reportId = e.reportId || 0;
    const prev = this.last.get(reportId);
    const decoded = decodeReport(this.layouts?.input.get(reportId), bytes);
    const entry = {
      time: new Date(), reportId, bytes, hex: toHex(bytes), decoded,
      changedBits: prev ? changedBits(prev.bytes, bytes) : [],
      // the first report of an id has nothing to compare with: count every field as new
      changedFields: prev ? changedFields(prev.decoded, decoded) : decoded.map((d) => d.field.name),
      known: !!this.layouts?.input.has(reportId),
    };
    this.last.set(reportId, { bytes, decoded });
    this.counts.reports++;
    this.inputLog.push(entry);
    if (this.inputLog.length > this.maxLog) this.inputLog.shift();
    this.dispatchEvent(ev('input', entry));
  }

  /** Expected byte length of a report from the descriptor (null if the descriptor doesn't list it). */
  expectedLength(type, reportId) { return this.layouts?.[type]?.get(reportId)?.bytes ?? null; }

  /** Send an output report ('output' = sendReport) or a feature report ('feature' = sendFeatureReport). */
  async send(type, reportId, data) {
    if (!this.device) throw new Error('Pick a HID device first.');
    const bytes = asBytes(data);
    const fn = type === 'feature' ? 'sendFeatureReport' : 'sendReport';
    const call = `device.${fn}(${reportId}, [${toHex(bytes)}])`;
    const want = this.expectedLength(type, reportId);
    if (want === null) this._say(`The descriptor lists no ${type} report with id ${reportId}; Chrome will probably refuse it.`, 'warn');
    else if (want !== bytes.length) this._say(`The descriptor says ${type} report ${reportId} is ${want} bytes; sending ${bytes.length}. Chrome may refuse a wrong length.`, 'warn');
    const r = await this.lane.run(call, () => this.device[fn](reportId, bytes), bytes);
    this._result(r, call);
    return r;
  }

  /** Ask the device for a feature report (receiveFeatureReport). Explicit only: some devices stall after this. */
  async receiveFeature(reportId) {
    if (!this.device) throw new Error('Pick a HID device first.');
    const call = `device.receiveFeatureReport(${reportId})`;
    const r = await this.lane.run(call, () => this.device.receiveFeatureReport(reportId));
    if (r.ok) {
      r.bytes = asBytes(r.value);
      r.hex = toHex(r.bytes);
      // Some systems put the report id in front of the data; decode both ways and let the person compare
      const layout = this.layouts?.feature.get(reportId);
      const lead = r.bytes.length === (layout?.bytes ?? -1) + 1 && r.bytes[0] === reportId;
      r.decoded = decodeReport(layout, lead ? r.bytes.subarray(1) : r.bytes);
      r.leadingId = lead;
    }
    this._result(r, call, r.ok ? ` -> ${r.bytes.length} bytes: ${r.hex}${r.leadingId ? ' (first byte is the report id)' : ''}` : '');
    return r;
  }

  _result(r, call, extra = '') {
    if (r.ok) this._say(`${call} ok in ${r.ms} ms${extra}`);
    else this._say(r.text, r.refused ? 'warn' : 'error');
    this.dispatchEvent(ev('request', r));
  }

  /** Text for the Copy report: the description plus the last input reports. */
  report(lastN = 20) {
    if (!this.device) return 'No HID device picked.';
    const lines = [describeHidDevice(this.device), '', `Summary: ${layoutSummary(this.layouts)}`, `Input reports seen: ${this.counts.reports}`];
    for (const e of this.inputLog.slice(-lastN)) {
      lines.push(`  id ${e.reportId}  ${e.hex}  ${e.decoded.filter((d) => e.changedFields.includes(d.field.name)).map((d) => d.text).join('; ')}`);
    }
    return lines.join('\n');
  }

  /** Stop listening and close the device. */
  async close() {
    const d = this.device;
    if (!d) return;
    d.removeEventListener('inputreport', this._onInput);
    this.device = null;
    this.lane.reset();
    try { await d.close(); this._say('device.close() ok.'); } catch (e) { this._say(`${e.name}: ${e.message} | call: device.close()`, 'error'); }
    this.dispatchEvent(ev('close', { device: d }));
  }

  /** Close and reopen the same device (clears a stuck request on our side; a wedged device may still need a replug). */
  async reopen() {
    const d = this.device;
    if (!d) return;
    await this.close();
    await this.select(d);
  }
}

const hex4 = (n) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(4, '0');
