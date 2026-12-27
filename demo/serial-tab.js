// serial-tab.js - the Web Serial tab: pick a speed, connect, read lines, send lines.
import { SerialTester, BAUD_RATES } from '../src/index.js';
import { $, esc, prepend, fillSelect, time, guard } from './ui.js';

export function setupSerial({ serial, log }) {
  const s = new SerialTester({ serial, log });
  const g = (fn) => guard(log, 'serial', fn);
  fillSelect($('#serBaud'), BAUD_RATES.map((b) => [b, String(b)]), false);
  $('#serBaud').value = '115200';
  if (!serial) {
    prepend($('#serLog'), 'Web Serial is not available here. Use <b>Chrome</b> or <b>Edge</b> on a computer.');
    document.querySelectorAll('#panel-serial button').forEach((b) => { b.disabled = true; });
    return s;
  }
  const refresh = () => { $('#serConnect').disabled = s.connected; $('#serDisconnect').disabled = !s.connected; $('#serSend').disabled = !s.connected; };
  $('#serConnect').addEventListener('click', g(async () => { await s.connect({ baudRate: Number($('#serBaud').value) }); refresh(); }));
  $('#serDisconnect').addEventListener('click', g(async () => { await s.disconnect(); refresh(); }));
  const send = g(async () => {
    const ending = $('#serEnding').value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    const text = $('#serLine').value;
    await s.sendLine(text, ending);
    prepend($('#serLog'), `<span class="muted">${time()}</span> <b>&rarr;</b> ${esc(text)}`, 500, 'sent');
    $('#serLine').value = '';
  });
  $('#serSend').addEventListener('click', send);
  $('#serLine').addEventListener('keydown', (e) => { if (e.key === 'Enter' && s.connected) send(); });
  s.addEventListener('line', (e) => prepend($('#serLog'), `<span class="muted">${time(e.detail.time)}</span> ${esc(e.detail.text)}`, 500));
  refresh();
  return s;
}
