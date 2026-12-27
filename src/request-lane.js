// request-lane.js - let only one device request run at a time, and stop waiting after a timeout.
//
// Why: Chrome runs a device's requests one after another. If one of them never gets an answer (on macOS a failed
// HID feature read once left a real switch panel ignoring every later request until it was unplugged), every
// request sent after it just queues up behind it. So the tester refuses to send a second request while one is
// still out, gives up waiting after 2 seconds, and says plainly which request is stuck. Giving up only stops
// *our* waiting: the browser may still be holding the request, which is why the lane stays busy until that
// request finally settles or you close the device (reset()).
import { toHex } from './hex.js';

export class RequestLane {
  /** opts: { timeoutMs = 2000, now = Date.now } */
  constructor({ timeoutMs = 2000, now = Date.now } = {}) {
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.pending = null;          // { call, started } while a request is out
    this.stuck = false;           // true after a timeout, until the stuck request settles or reset()
    this.generation = 0;
  }

  get busy() { return !!this.pending; }

  /**
   * Run `fn()` (which returns the device's promise) unless another request is out.
   * `call` is the exact call as text, e.g. "device.sendReport(2, [01 00])"; `bytes` the data sent, if any.
   * Resolves to { ok: true, value, ms } or { ok: false, error, name, text, ms, timedOut, refused }; never rejects.
   */
  async run(call, fn, bytes = null) {
    const started = this.now();
    const bytesText = bytes ? ` | bytes sent: ${bytes.length ? toHex(bytes) : '(none)'}` : '';
    if (this.pending) {
      const waited = ((started - this.pending.started) / 1000).toFixed(1);
      const text = `Refused: ${this.pending.call} has been waiting ${waited} s for an answer. Only one request runs at a time. ` +
        (this.stuck ? 'It looks stuck: Close and reopen the device, or unplug and replug it.' : 'Wait for it to finish.');
      return { ok: false, refused: true, name: 'Busy', text: `${text} | call: ${call}${bytesText}`, ms: 0 };
    }
    const gen = this.generation;
    const pending = { call, started };
    this.pending = pending;
    let timer;
    const work = Promise.resolve().then(fn).then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error, name: error?.name || 'Error', message: error?.message || String(error) }),
    );
    // when the real request finally settles, free the lane (unless reset() already moved on)
    work.then(() => { if (this.generation === gen && this.pending === pending) { this.pending = null; this.stuck = false; } });
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), this.timeoutMs); });
    const r = await Promise.race([work, timeout]);
    clearTimeout(timer);
    const ms = this.now() - started;
    if (r.timedOut) {
      if (this.generation === gen) this.stuck = true;
      return {
        ok: false, timedOut: true, name: 'TimeoutError', ms,
        text: `TimeoutError: no answer in ${this.timeoutMs / 1000} s. The browser may still be waiting, and later requests to this device would queue behind it. ` +
          `Close and reopen the device (or unplug and replug it) before trying again. | call: ${call}${bytesText}`,
      };
    }
    if (r.ok) return { ok: true, value: r.value, ms };
    return { ok: false, error: r.error, name: r.name, ms, text: `${r.name}: ${r.message} | call: ${call}${bytesText}` };
  }

  /** Forget any pending request (call after close/reopen; a stale answer is then ignored). */
  reset() { this.generation++; this.pending = null; this.stuck = false; }
}
