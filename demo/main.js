// main.js - wires the tester page together: capability check, tabs, session log, Copy report, pretend devices.
import {
  VERSION, SessionLog, capabilities, buildReport, describeGamepads,
  createMockHid, createMockUsb, createMockGamepads, createMockSerial,
} from '../src/index.js';
import { $, $$, esc, prepend, guard } from './ui.js';
import { setupHid } from './hid-tab.js';
import { setupUsb } from './usb-tab.js';
import { setupGamepad } from './gamepad-tab.js';
import { setupSerial } from './serial-tab.js';

const params = new URLSearchParams(location.search);
const useMock = params.get('mock') === '1';
const log = new SessionLog();
const caps = capabilities(navigator, window.isSecureContext);

// pretend devices (?mock=1); &hang=1 makes the pretend panel never answer feature requests;
// &alt=empty makes a claimed USB interface report its current alternate with no endpoints (seen on macOS Chrome);
// &device=framed makes the WebUSB chooser hand out the pretend framed knob box first
const mocks = useMock ? {
  hid: createMockHid({ hangFeature: params.get('hang') === '1' }),
  usb: createMockUsb({ claimFails: params.get('claim') === 'fail', emptyAlternate: params.get('alt') === 'empty', pick: params.get('device') === 'framed' ? 2 : 0 }),
  gamepads: createMockGamepads(),
  serial: createMockSerial(),
} : null;
if (useMock) { $('#mockBanner').hidden = false; $('#mockLink').hidden = true; }

// ---- capability check
const yes = (b) => `<span class="pill ${b ? 'on' : 'off'}">${b ? 'yes' : 'no'}</span>`;
$('#caps').innerHTML = `<span>${esc(caps.browser)} on ${esc(caps.os)}</span>
  <span>Secure context ${yes(caps.secure)}</span><span>WebHID ${yes(caps.hid || useMock)}</span><span>WebUSB ${yes(caps.usb || useMock)}</span>
  <span>Gamepad ${yes(caps.gamepad || useMock)}</span><span>Web Serial ${yes(caps.serial || useMock)}</span>
  ${caps.notes.length ? `<p class="note">${caps.notes.map(esc).join(' ')}</p>` : ''}
  <p class="note muted">Safari and Firefox have no WebHID, WebUSB or Web Serial; only the Gamepad tab works there. ${useMock ? 'Pretend devices stand in for all four here.' : ''}</p>`;

// ---- session log on the page
log.addEventListener('line', (e) => {
  if (!e.entry) { $('#log').innerHTML = ''; return; }
  prepend($('#log'), esc(SessionLog.format(e.entry)), 400, e.entry.level);
});
log.add('page', `AvioWeave USB tester ${VERSION} loaded. ${caps.browser} on ${caps.os}. ${useMock ? 'Pretend devices on.' : ''}`);

// ---- tabs
function show(tab) {
  if (!document.getElementById(`panel-${tab}`)) tab = 'hid';
  for (const b of $$('.tabs [role=tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const p of $$('.panel')) p.hidden = p.id !== `panel-${tab}`;
}
for (const b of $$('.tabs [role=tab]')) b.addEventListener('click', () => { history.replaceState(null, '', `${location.search}#${b.dataset.tab}`); show(b.dataset.tab); });
window.addEventListener('hashchange', () => show(location.hash.slice(1)));
show(location.hash.slice(1) || 'hid');

// ---- the four tabs
const hid = setupHid({ hid: mocks ? mocks.hid.hid : navigator.hid, log, mock: mocks?.hid });
const usb = setupUsb({ usb: mocks ? mocks.usb.usb : navigator.usb, log, mock: mocks?.usb, os: caps.os });
const getGamepads = mocks ? mocks.gamepads.getGamepads : (navigator.getGamepads ? () => navigator.getGamepads() : null);
const gamepad = setupGamepad({ getGamepads, log, mock: mocks?.gamepads });
const serial = setupSerial({ serial: mocks ? mocks.serial.serial : navigator.serial, log });

// ---- Copy report and Download log
function reportText() {
  return buildReport({
    version: VERSION, caps: { ...caps, notes: [...caps.notes, ...(useMock ? ['(pretend devices were on: ?mock=1)'] : [])] },
    sections: [['WebHID', hid.report()], ['WebUSB', usb.report()], ['Gamepad API', describeGamepads(getGamepads?.() || [])], ['Web Serial', serial.report()]],
    logText: log.text(80),
  });
}
$('#copyReport').addEventListener('click', guard(log, 'page', async () => {
  const text = reportText();
  window.demo.lastCopy = text;
  try {
    await navigator.clipboard.writeText(text);
    $('#copyStatus').textContent = `Copied ${text.split('\n').length} lines. Paste them into the chat.`;
    $('#copyFallback').hidden = true;
  } catch {
    $('#copyFallback').hidden = false;
    $('#copyFallback').value = text;
    $('#copyFallback').select();
    $('#copyStatus').textContent = 'The browser blocked the clipboard: the report is in the box below; copy it from there.';
  }
}));
// ---- Copy buttons on the description boxes (what the device says about itself)
for (const btn of document.querySelectorAll('button.copyText')) {
  btn.addEventListener('click', guard(log, 'page', async () => {
    const id = btn.dataset.copy, text = $('#' + id).textContent.trim();
    const status = document.querySelector(`.copyTextStatus[data-for="${id}"]`);
    window.demo.lastCopyText = { id, text };
    if (!text) { status.textContent = 'Nothing to copy yet: pick a device first.'; return; }
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = `Copied ${text.split('\n').length} lines. Paste them into the chat.`;
    } catch {
      const r = document.createRange(); r.selectNodeContents($('#' + id));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      status.textContent = 'The browser blocked the clipboard: the text is selected; press Cmd+C (Ctrl+C).';
    }
  }));
}
$('#downloadLog').addEventListener('click', () => {
  const text = `${reportText()}\n\n== Whole session log\n${log.text()}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = `usb-tester-log-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.txt`;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  window.demo.lastDownload = { name: a.download, text };
});
$('#clearLog').addEventListener('click', () => log.clear());

window.demo = { VERSION, log, caps, mocks, hid, usb, gamepad, serial, show, reportText, lastCopy: '' };
