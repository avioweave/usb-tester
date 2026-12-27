// gamepad-watch.js - read game controllers through the Gamepad API, and find out which control you moved.
//
// The Gamepad API is the simplest way in: no chooser, no permission, works in every major browser. The catch is
// that it hides a controller until you press or move something on it, gives no report descriptor, and squeezes
// every axis into -1..1. A "standard" mapping means the browser recognized the controller and put its buttons in
// the usual order (button 12-15 = d-pad); anything else ("" mapping) is listed in the device's own order, and a
// hat switch then usually shows up as one extra axis. Chrome reports such a hat axis in steps of 2/7 from -1 (up),
// clockwise, and a value just above 1 (about 1.29) when centered; hatFromAxis() reads that.

/** A plain copy of one Gamepad object (the browser reuses or freezes the live ones). */
export function snapshot(pad) {
  if (!pad) return null;
  return {
    index: pad.index, id: pad.id, mapping: pad.mapping || '', connected: pad.connected !== false, timestamp: pad.timestamp ?? 0,
    axes: [...(pad.axes || [])].map(Number),
    buttons: [...(pad.buttons || [])].map((b) => ({ pressed: !!(b.pressed ?? b), value: Number(b.value ?? (b.pressed ? 1 : 0)) })),
  };
}

/**
 * Vendor and product ids from a gamepad id string, if the browser put them there.
 * Chrome: "Name (Vendor: 16c0 Product: 05ba)"; Firefox: "16c0-05ba-Name". Returns { vendorId, productId, name } or nulls.
 */
export function parseGamepadId(id = '') {
  let m = /Vendor:\s*([0-9a-f]{4})\s*Product:\s*([0-9a-f]{4})/i.exec(id);
  if (m) return { vendorId: parseInt(m[1], 16), productId: parseInt(m[2], 16), name: id.replace(/\s*\(.*?Vendor:.*?\)\s*$/i, '').trim() || id };
  m = /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-(.*)$/i.exec(id);
  if (m) return { vendorId: parseInt(m[1], 16), productId: parseInt(m[2], 16), name: m[3] };
  return { vendorId: null, productId: null, name: id };
}

const DIRS = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'];

/** Read a hat that the browser reports as an axis (see top of file). Returns a direction, 'centered', or null if it doesn't look like one. */
export function hatFromAxis(v) {
  if (v > 1.05 && v < 1.5) return 'centered';
  if (v < -1.05 || v > 1.05) return null;
  const step = (v + 1) / (2 / 7);
  const i = Math.round(step);
  if (Math.abs(step - i) > 0.08 || i < 0 || i > 7) return null;
  return DIRS[i];
}

/** D-pad direction from a standard-mapping controller's buttons 12-15 (up, down, left, right). */
export function dpadFromButtons(buttons) {
  if (!buttons || buttons.length < 16) return null;
  const [u, d, l, r] = [12, 13, 14, 15].map((i) => buttons[i].pressed);
  const y = u ? 'up' : d ? 'down' : '', x = l ? 'left' : r ? 'right' : '';
  return y && x ? `${y}-${x}` : y || x || 'centered';
}

/**
 * Record-moves helper: start it, move one control, read which axis or button changed most.
 *   const rec = new MoveRecorder(snapshotNow); ...; rec.sample(snapshotLater); rec.result()
 */
export class MoveRecorder {
  constructor(start) {
    this.start = snapshot(start);
    this.min = [...this.start.axes];
    this.max = [...this.start.axes];
    this.presses = this.start.buttons.map(() => 0);
    this.prev = this.start;
    this.samples = 0;
  }

  sample(pad) {
    const s = snapshot(pad);
    if (!s) return;
    s.axes.forEach((v, i) => { this.min[i] = Math.min(this.min[i] ?? v, v); this.max[i] = Math.max(this.max[i] ?? v, v); });
    s.buttons.forEach((b, i) => { if (b.pressed && !this.prev.buttons[i]?.pressed) this.presses[i] = (this.presses[i] || 0) + 1; });
    this.prev = s;
    this.samples++;
  }

  /** Ranked list of changes plus a one-line summary. Hat-like axes (a value above 1) are labeled. */
  result() {
    const moves = [];
    this.min.forEach((lo, i) => {
      const range = this.max[i] - lo;
      if (range > 0.02) moves.push({ kind: 'axis', index: i, range, from: lo, to: this.max[i], hat: this.max[i] > 1.05 || lo < -1.05 });
    });
    this.presses.forEach((n, i) => { if (n) moves.push({ kind: 'button', index: i, presses: n, range: 2 + n }); });   // a press beats a wobbly axis
    moves.sort((a, b) => b.range - a.range);
    const top = moves[0];
    const summary = !top ? 'Nothing moved. Move one control while recording.'
      : top.kind === 'button' ? `Button ${top.index} changed most (pressed ${top.presses} time${top.presses === 1 ? '' : 's'}).`
      : `Axis ${top.index} changed most (moved ${top.from.toFixed(2)} to ${top.to.toFixed(2)}${top.hat ? '; it looks like a hat switch' : ''}).`;
    return { moves, summary, samples: this.samples };
  }
}

/** Text lines for the Copy report. */
export function describeGamepads(pads) {
  const list = [...(pads || [])].filter(Boolean).map(snapshot);
  if (!list.length) return 'No game controllers seen. (Browsers hide a controller until you press a button or move a stick on it.)';
  return list.map((p) => {
    const ids = parseGamepadId(p.id);
    const idText = ids.vendorId !== null ? ` vendor 0x${ids.vendorId.toString(16).padStart(4, '0')} product 0x${ids.productId.toString(16).padStart(4, '0')}` : '';
    const hats = p.axes.map((v, i) => [i, v]).filter(([, v]) => v > 1.05 && v < 1.5).map(([i]) => [i, 'centered']);
    return [`gamepad ${p.index}: "${p.id}"${idText}, mapping "${p.mapping || '(none: device order)'}", ${p.axes.length} axes, ${p.buttons.length} buttons`,
      `  axes: ${p.axes.map((v, i) => `${i}=${v.toFixed(3)}`).join(' ')}`,
      `  buttons held: ${p.buttons.map((b, i) => (b.pressed ? i : null)).filter((x) => x !== null).join(' ') || 'none'}`,
      p.mapping === 'standard' ? `  d-pad: ${dpadFromButtons(p.buttons)}` : hats.length ? `  hat-like axes (value above 1 = a centered hat): ${hats.map(([i, h]) => `${i}=${h}`).join(' ')}` : '',
    ].filter(Boolean).join('\n');
  }).join('\n');
}
