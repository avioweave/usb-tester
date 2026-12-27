// session-log.js - one timestamped log for the whole page, so a test session can be saved or pasted.
//
// Every tab writes here ("hid", "usb", "gamepad", "serial", "page"). The page shows it, Copy report includes the
// last lines, and Download saves all of it as a .txt file.

export class SessionLog extends EventTarget {
  /** opts: { max = 5000 lines kept, now = () => new Date() } */
  constructor({ max = 5000, now = () => new Date() } = {}) {
    super();
    this.max = max;
    this.now = now;
    this.lines = [];
  }

  /** Add a line. level: 'info' | 'warn' | 'error' | 'data'. Returns the entry. */
  add(source, text, level = 'info') {
    const time = this.now();
    const entry = { time, source, text: String(text), level };
    this.lines.push(entry);
    if (this.lines.length > this.max) this.lines.splice(0, this.lines.length - this.max);
    this.dispatchEvent(Object.assign(new Event('line'), { entry }));
    return entry;
  }

  /** One entry as text: "12:03:04.120 [usb] ERROR text". */
  static format(e) {
    const t = e.time instanceof Date ? e.time : new Date(e.time);
    const hms = t.toTimeString().slice(0, 8) + '.' + String(t.getMilliseconds()).padStart(3, '0');
    return `${hms} [${e.source}]${e.level === 'error' ? ' ERROR' : e.level === 'warn' ? ' WARNING' : ''} ${e.text}`;
  }

  /** The last n lines as text (all lines if n is omitted). */
  text(n) {
    const list = n === undefined ? this.lines : this.lines.slice(-n);
    return list.map(SessionLog.format).join('\n');
  }

  clear() { this.lines = []; this.dispatchEvent(Object.assign(new Event('line'), { entry: null })); }
}
