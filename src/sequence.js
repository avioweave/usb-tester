// sequence.js - send a list of packets to an OUT endpoint, and read framed byte streams coming back.
//
//   const seq = parseSequence('# hello\n03 ff 01 01\n# repeat-from-here\n07 ff 05 03 01 04 01 02', 16);
//   // seq.packets[i].bytes are padded with zeros to 16 bytes; seq.repeatFrom = 1 (Repeat loops from packet 1)
//   const run = new SequenceRunner({ send: (bytes) => tester.transferOut(4, bytes) });
//   await run.sendAll(seq.packets, { gapMs: 20 });            // every packet once, in order
//   run.repeat(seq.packets, { everyMs: 100, from: seq.repeatFrom });   // until run.stop()
//
//   countedData(Uint8Array.of(3, 0xff, 1, 2, 0, 0))   // -> [ff 01 02]: packet = [count][data...]
//   const frames = new FrameDecoder();
//   frames.push(bytes)  // -> [{ payload, raw }] for every whole "FF length payload" frame so far (FF doubled inside)
//
// Nothing here knows any particular device: the packets are whatever you type.
import { parseHex, asBytes } from './hex.js';

/** A comment line that marks where Repeat starts looping (lines above it are sent once). */
export const REPEAT_MARKER = /^#\s*repeat-from-here\b/i;

/** Pad bytes with zeros to `size`. Throws a plain-language Error if there are already more than `size` bytes. */
export function padPacket(data, size) {
  const bytes = asBytes(data);
  if (!(size > 0)) return bytes.slice();
  if (bytes.length > size) throw new Error(`${bytes.length} bytes is longer than the endpoint's packet size (${size} bytes).`);
  const out = new Uint8Array(size);
  out.set(bytes);
  return out;
}

/**
 * Read one packet per line of hex. `#` starts a comment (a whole line or the rest of a line); blank lines are
 * skipped. Each packet is zero-padded to `packetSize` (when given); a longer line throws with its line number.
 * Returns { packets: [{ line, typed, bytes }], repeatFrom } where repeatFrom is the index of the first packet after
 * a "# repeat-from-here" line (0 when there is none).
 */
export function parseSequence(text, packetSize = 0) {
  const packets = [];
  let repeatFrom = 0;
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const trimmed = raw.trim();
    if (REPEAT_MARKER.test(trimmed)) { repeatFrom = packets.length; return; }
    const code = trimmed.split('#')[0].trim();
    if (!code) return;
    let typed;
    try { typed = parseHex(code); } catch (e) { throw new Error(`Line ${line}: ${e.message}`); }
    if (!typed.length) return;
    if (packetSize > 0 && typed.length > packetSize) {
      throw new Error(`Line ${line} has ${typed.length} bytes, but this endpoint's packets are ${packetSize} bytes. Make the line shorter or split it into two lines.`);
    }
    packets.push({ line, typed, bytes: padPacket(typed, packetSize) });
  });
  if (!packets.length) throw new Error('No packets to send: type one packet per line as hex, for example "03 ff 01 01".');
  return { packets, repeatFrom };
}

/**
 * If a packet looks like [count][data...] (first byte = how many data bytes follow, and they fit), return the data
 * bytes; otherwise null. A count of 0 gives an empty array.
 */
export function countedData(data) {
  const b = asBytes(data);
  if (b.length < 2) return null;
  const n = b[0];
  if (n > b.length - 1) return null;
  return b.slice(1, 1 + n);
}

/**
 * Split a byte stream into frames: FF, length L, then L payload bytes as sent. A payload byte FF is sent twice
 * (FF FF) and counts twice in L; the decoder turns each pair back into one FF. A lone FF always starts a new frame,
 * so a broken frame is dropped and decoding picks up at that FF. Bytes may arrive split across any number of
 * push() calls: they wait in a buffer until the frame is whole.
 */
export class FrameDecoder {
  constructor({ maxBuffer = 1024 } = {}) {
    this.buffer = [];
    this.maxBuffer = maxBuffer;
    this.dropped = 0;           // bytes skipped while looking for a frame start
    this.broken = 0;            // frames cut short by a lone FF
  }

  reset() { this.buffer = []; this.dropped = 0; this.broken = 0; }

  /** Add bytes; returns the frames completed by them: [{ payload: Uint8Array, raw: Uint8Array }]. */
  push(data) {
    const buf = this.buffer;
    buf.push(...asBytes(data));
    const frames = [];
    for (;;) {
      // find an FF followed by something other than FF
      let i = 0;
      while (i < buf.length && !(buf[i] === 0xff && i + 1 < buf.length && buf[i + 1] !== 0xff)) {
        if (buf[i] === 0xff && i + 1 >= buf.length) break;      // FF at the end: wait for the next byte
        i++;
      }
      if (i) { this.dropped += i; buf.splice(0, i); }
      if (buf.length < 2 || buf[0] !== 0xff) break;
      const len = buf[1];
      if (buf.length < 2 + len) break;                          // wait for the rest of the frame
      const raw = buf.slice(2, 2 + len);
      const payload = [];
      let lone = -1;
      for (let j = 0; j < raw.length; j++) {
        if (raw[j] !== 0xff) { payload.push(raw[j]); continue; }
        if (raw[j + 1] === 0xff && j + 1 < raw.length) { payload.push(0xff); j++; continue; }
        lone = j; break;
      }
      if (lone >= 0) { this.broken++; buf.splice(0, 2 + lone); continue; }   // restart at the lone FF
      frames.push({ payload: Uint8Array.from(payload), raw: Uint8Array.from(buf.slice(0, 2 + len)) });
      buf.splice(0, 2 + len);
    }
    if (buf.length > this.maxBuffer) { this.dropped += buf.length - this.maxBuffer; buf.splice(0, buf.length - this.maxBuffer); }
    return frames;
  }
}

/** Build the stream bytes for one frame (FF, length as sent, payload with each FF doubled). */
export function encodeFrame(payload) {
  const body = [];
  for (const b of asBytes(payload)) { body.push(b); if (b === 0xff) body.push(0xff); }
  if (body.length >= 0xff) throw new Error('A frame payload must be shorter than 255 bytes as sent.');
  return Uint8Array.from([0xff, body.length, ...body]);
}

const ev = (type, detail) => new CustomEvent(type, { detail });

/**
 * Send packets one at a time with `send(bytes, info)` (which returns { ok, text } like UsbTester.transferOut).
 * Events: 'sent' { index, packet, count, round, phase }, 'done' { reason, count }. Only one run at a time.
 */
export class SequenceRunner extends EventTarget {
  constructor({ send }) {
    super();
    this.send = send;
    this.run = null;
  }

  get running() { return !!this.run; }

  /** Stop at once; a send already in flight finishes, nothing after it is sent. */
  stop(reason = 'stopped') {
    const r = this.run;
    if (!r) return;
    r.stopped = reason;
    r.wake?.();
  }

  _sleep(r, ms) {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(done, ms);
      function done() { clearTimeout(t); r.wake = null; resolve(); }
      r.wake = done;
    });
  }

  async _one(r, packet, index, phase) {
    if (r.stopped) return false;
    const res = await this.send(packet.bytes, { index, line: packet.line, phase, round: r.round });
    if (!res?.ok) { r.stopped = r.stopped || `send failed: ${res?.text || 'no answer'}`; return false; }
    r.count++;
    this.dispatchEvent(ev('sent', { index, packet, count: r.count, round: r.round, phase }));
    return true;
  }

  _start() {
    if (this.run) throw new Error('A sequence is already running. Click Stop first.');
    this.run = { stopped: null, count: 0, round: 0, wake: null };
    return this.run;
  }

  _finish(r, reason) {
    if (this.run === r) this.run = null;
    const why = r.stopped || reason;
    this.dispatchEvent(ev('done', { reason: why, count: r.count }));
    return { reason: why, count: r.count };
  }

  /** Every packet once, in order, `gapMs` apart. Resolves { reason, count }. */
  async sendAll(packets, { gapMs = 20 } = {}) {
    const r = this._start();
    r.round = 1;
    for (let i = 0; i < packets.length && !r.stopped; i++) {
      if (i) await this._sleep(r, gapMs);
      if (!(await this._one(r, packets[i], i, 'once'))) break;
    }
    return this._finish(r, 'all sent');
  }

  /**
   * Packets before `from` once, then loop packets from `from` on, one every `everyMs`, until stop().
   * Resolves { reason, count } when it stops.
   */
  async repeat(packets, { everyMs = 100, from = 0 } = {}) {
    if (from >= packets.length) throw new Error('Nothing to repeat: there are no packets after the "# repeat-from-here" line.');
    const r = this._start();
    const t0 = Date.now();
    let k = 0;
    const tick = async () => { if (k) await this._sleep(r, t0 + k * everyMs - Date.now()); k++; };
    for (let i = 0; i < from && !r.stopped; i++) { await tick(); if (!(await this._one(r, packets[i], i, 'once'))) break; }
    while (!r.stopped) {
      r.round++;
      for (let i = from; i < packets.length && !r.stopped; i++) { await tick(); if (!(await this._one(r, packets[i], i, 'repeat'))) break; }
    }
    return this._finish(r, 'stopped');
  }
}
