// serial-session.js - a tiny serial terminal through Web Serial (Arduino-style boards, USB-serial adapters).
//
//   const s = new SerialTester({ serial: navigator.serial, log });
//   await s.connect({ baudRate: 115200 });      // chooser, then open
//   s.addEventListener('line', (e) => console.log(e.detail.text));
//   await s.sendLine('hello', '\n');
//
// Lines are split on \n (a \r before it is dropped). Bytes that never end in a newline show up after 300 ms of
// quiet as a partial line, so a device that prints prompts without newlines is still visible.

/** Splits incoming text into lines. Pure; the tests feed it chunks. */
export class LineSplitter {
  constructor() { this.buffer = ''; }
  /** Add a chunk of text, get back the complete lines it finished. */
  push(chunk) {
    this.buffer += chunk;
    const parts = this.buffer.split('\n');
    this.buffer = parts.pop();
    return parts.map((l) => l.replace(/\r$/, ''));
  }
  /** Whatever is left without a newline (and clear it). */
  flush() { const b = this.buffer; this.buffer = ''; return b; }
}

export const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 250000, 500000, 1000000];

const ev = (type, detail) => new CustomEvent(type, { detail });

export class SerialTester extends EventTarget {
  constructor({ serial, log } = {}) {
    super();
    this.serial = serial;
    this.log = log;
    this.port = null;
    this.reader = null;
    this.lines = [];
    this.splitter = new LineSplitter();
    this.decoder = new TextDecoder();
    this.encoder = new TextEncoder();
  }

  get supported() { return !!this.serial; }
  get connected() { return !!this.port; }
  _say(text, level = 'info') { this.log?.add('serial', text, level); }

  /** Chooser, then open at the given speed, then read lines until disconnect(). */
  async connect({ baudRate = 115200, port } = {}) {
    if (!this.serial) throw new Error('Web Serial is not available in this browser (Chrome or Edge on a computer).');
    await this.disconnect();
    const p = port || await this.serial.requestPort({ filters: [] });
    try { await p.open({ baudRate }); }
    catch (e) { this._say(`${e.name}: ${e.message} | call: port.open({ baudRate: ${baudRate} })`, 'error'); throw e; }
    this.port = p;
    const info = p.getInfo?.() || {};
    this._say(`Serial port open at ${baudRate} baud${info.usbVendorId !== undefined ? `, USB vendor 0x${info.usbVendorId.toString(16).padStart(4, '0')} product 0x${(info.usbProductId ?? 0).toString(16).padStart(4, '0')}` : ''}.`);
    this.info = { baudRate, ...info };
    this._readLoop(p);
    return p;
  }

  async _readLoop(p) {
    let idle;
    while (this.port === p && p.readable) {
      const reader = p.readable.getReader();
      this.reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          clearTimeout(idle);
          for (const text of this.splitter.push(this.decoder.decode(value, { stream: true }))) this._line(text);
          idle = setTimeout(() => { const rest = this.splitter.flush(); if (rest) this._line(rest + ' (no newline yet)'); }, 300);
        }
      } catch (e) {
        if (this.port === p) this._say(`${e.name}: ${e.message} | while reading`, 'error');
      } finally {
        reader.releaseLock();
      }
      if (this.reader === reader) this.reader = null;
      if (this.port !== p) break;
    }
  }

  _line(text) {
    const entry = { time: new Date(), text };
    this.lines.push(entry);
    if (this.lines.length > 1000) this.lines.shift();
    this.log?.add('serial', `<- ${text}`, 'data');
    this.dispatchEvent(ev('line', entry));
  }

  /** Send text plus a line ending ('\n', '\r\n', '\r' or ''). */
  async sendLine(text, ending = '\n') {
    if (!this.port?.writable) throw new Error('Connect a serial port first.');
    const writer = this.port.writable.getWriter();
    try { await writer.write(this.encoder.encode(text + ending)); this._say(`-> ${text}${JSON.stringify(ending).slice(1, -1)}`); }
    catch (e) { this._say(`${e.name}: ${e.message} | call: writer.write(${JSON.stringify(text + ending)})`, 'error'); throw e; }
    finally { writer.releaseLock(); }
  }

  async disconnect() {
    const p = this.port;
    if (!p) return;
    this.port = null;
    try { await this.reader?.cancel(); } catch { /* already closed */ }
    try { await p.close(); this._say('Serial port closed.'); } catch (e) { this._say(`${e.name}: ${e.message} | call: port.close()`, 'error'); }
  }

  report(lastN = 20) {
    if (!this.info) return 'No serial port opened.';
    return [`Serial: ${this.connected ? 'open' : 'closed'}, ${JSON.stringify(this.info)}`, ...this.lines.slice(-lastN).map((l) => `  <- ${l.text}`)].join('\n');
  }
}
