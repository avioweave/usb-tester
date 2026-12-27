// gamepad-tab.js - the Gamepad tab: every connected controller with live axes and buttons, plus record-moves.
import { snapshot, parseGamepadId, hatFromAxis, dpadFromButtons, MoveRecorder } from '../src/index.js';
import { $, esc } from './ui.js';

export function setupGamepad({ getGamepads, log, mock }) {
  const state = { recorder: null, cards: new Map(), seen: new Set(), hatAxes: new Set() };   // hatAxes: axes once seen sitting above 1
  const list = () => [...(getGamepads?.() || [])].filter(Boolean);

  function card(p) {
    let c = state.cards.get(p.index);
    if (c) return c;
    if (state.cards.size === 0) $('#pads').innerHTML = '';
    c = document.createElement('div');
    c.className = 'pad card';
    c.dataset.index = p.index;
    $('#pads').append(c);
    state.cards.set(p.index, c);
    return c;
  }

  function draw() {
    const pads = list();
    for (const raw of pads) {
      const p = snapshot(raw);
      if (!state.seen.has(p.index)) { state.seen.add(p.index); log.add('gamepad', `Controller ${p.index} appeared: "${p.id}", mapping "${p.mapping || 'none'}", ${p.axes.length} axes, ${p.buttons.length} buttons`); }
      const c = card(p);
      const ids = parseGamepadId(p.id);
      const hatNote = p.mapping === 'standard' ? `D-pad (buttons 12-15): <b>${dpadFromButtons(p.buttons)}</b>` : '';
      const axes = p.axes.map((v, i) => {
        const key = `${p.index}:${i}`;
        if (v > 1.05 && v < 1.5) state.hatAxes.add(key);
        const hat = state.hatAxes.has(key) ? hatFromAxis(v) || '?' : null;
        const pct = Math.max(0, Math.min(100, ((v + 1) / 2) * 100));
        return `<div class="axis"><span class="name">axis ${i}</span><span class="bar"><span style="width:${pct.toFixed(1)}%"></span></span><span class="val">${v.toFixed(3)}</span>${hat ? `<span class="hat">hat? ${hat}</span>` : ''}</div>`;
      }).join('');
      const buttons = p.buttons.map((b, i) => `<span class="btn ${b.pressed ? 'down' : ''}" title="value ${b.value.toFixed(2)}">${i}</span>`).join('');
      c.innerHTML = `<h4>Controller ${p.index}: ${esc(p.id)}</h4>
        <p class="muted">${ids.vendorId !== null ? `vendor <code>${hex4(ids.vendorId)}</code> product <code>${hex4(ids.productId)}</code> · ` : ''}mapping: <b>${esc(p.mapping || 'none (device order)')}</b> · ${p.axes.length} axes · ${p.buttons.length} buttons</p>
        <div class="axes">${axes}</div><div class="buttons">${buttons}</div>
        <p class="muted">${hatNote || 'Hats: a hat switch usually shows up as an extra axis that jumps in steps and sits just above 1 (about 1.29) when centered.'}</p>`;
      if (state.recorder && state.recorder.index === p.index) state.recorder.rec.sample(raw);
    }
    for (const [i, c] of state.cards) if (!pads.some((p) => p.index === i)) { c.remove(); state.cards.delete(i); }
    if (!state.cards.size && !$('#pads .muted')) $('#pads').innerHTML = '<p class="muted">No game controllers seen yet. Press a button on one.</p>';
  }

  $('#padRecord').addEventListener('click', () => {
    if (state.recorder) {
      const r = state.recorder.rec.result();
      $('#padRecordResult').textContent = r.summary;
      log.add('gamepad', `Record moves (controller ${state.recorder.index}, ${r.samples} samples): ${r.summary}${r.moves.length > 1 ? ' Also: ' + r.moves.slice(1, 4).map((m) => (m.kind === 'axis' ? `axis ${m.index}` : `button ${m.index}`)).join(', ') : ''}`);
      state.recorder = null;
      $('#padRecord').textContent = 'Start recording moves';
      return;
    }
    const pad = list()[0];
    if (!pad) { $('#padRecordResult').textContent = 'No controller yet. Press a button on it first.'; return; }
    state.recorder = { index: pad.index, rec: new MoveRecorder(pad) };
    $('#padRecord').textContent = 'Stop and tell me';
    $('#padRecordResult').textContent = `Recording controller ${pad.index}: move one control now...`;
  });

  window.addEventListener('gamepadconnected', (e) => log.add('gamepad', `gamepadconnected: "${e.gamepad.id}"`));
  window.addEventListener('gamepaddisconnected', (e) => log.add('gamepad', `gamepaddisconnected: "${e.gamepad.id}"`, 'warn'));

  if (mock) {
    const bar = $('#padMock');
    bar.hidden = false;
    bar.innerHTML = `<b>Pretend controller:</b>
      <label>Axis 2 <input type="range" min="-100" max="100" value="-100" id="mockPadAxis"></label>
      <span>Hat: ${['up', 'right', 'down', 'left'].map((d, i) => `<button type="button" class="mockPadHat" data-dir="${i * 2}">${d}</button>`).join('')}<button type="button" class="mockPadHat" data-dir="">center</button></span>
      <button type="button" id="mockPadBtn">Hold button 5</button>`;
    $('#mockPadAxis').addEventListener('input', (e) => mock.setAxis(2, e.target.value / 100));
    bar.querySelectorAll('.mockPadHat').forEach((b) => b.addEventListener('click', () => mock.setHat(b.dataset.dir === '' ? null : Number(b.dataset.dir))));
    $('#mockPadBtn').addEventListener('pointerdown', () => mock.press(5));
    $('#mockPadBtn').addEventListener('pointerup', () => mock.release(5));
  }

  // 20 times a second is plenty for a human watching bars, and stays light on slow machines
  const timer = setInterval(draw, 50);
  draw();
  return { draw, state, stop: () => clearInterval(timer), pads: list };
}

const hex4 = (n) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(4, '0');
