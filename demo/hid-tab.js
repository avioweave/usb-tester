// hid-tab.js - the WebHID tab: pick, describe, live input with changed bits, explicit send/receive.
import { HidTester, describeHidDevice, layoutSummary, reportChoices, parseHex, toHex, bitRange, significantChanges } from '../src/index.js';
import { $, esc, hexHtml, bitsHtml, prepend, fillSelect, time, guard } from './ui.js';

export function setupHid({ hid, log, mock }) {
  const t = new HidTester({ hid, log });
  const g = (fn) => guard(log, 'hid', fn);
  const allowedList = [];
  let shown = 0;
  let lastLogged = null;
  let quiet = 0;                   // decoded values of the last logged report (for the wiggle filter)

  if (!hid) {
    $('#hidDevice').innerHTML = 'WebHID is not available here. Use <b>Chrome</b> or <b>Edge</b> on a computer, over https or localhost.';
    document.querySelectorAll('#panel-hid button').forEach((b) => { b.disabled = true; });
    return t;
  }

  async function refreshAllowed() {
    const list = await t.allowed();
    allowedList.length = 0;
    allowedList.push(...list);
    fillSelect($('#hidAllowed'), list.length ? list.map((d, i) => [i, `${d.productName || '(no name)'} ${hex4(d.vendorId)}:${hex4(d.productId)}`]) : [['', '(none yet)']]);
  }

  function showDevice() {
    const d = t.device;
    const on = !!d;
    for (const id of ['#hidReopen', '#hidClose', '#hidRecv']) $(id).disabled = !on;
    updateSendButton();
    if (!d) { $('#hidDevice').textContent = 'No HID device open.'; $('#hidTree').textContent = ''; return; }
    $('#hidDevice').innerHTML = `<b>${esc(d.productName || '(no name)')}</b> &nbsp; vendor <code>${hex4(d.vendorId)}</code> product <code>${hex4(d.productId)}</code>
      &nbsp; <span class="muted">${esc(layoutSummary(t.layouts))}</span>`;
    $('#hidTree').textContent = describeHidDevice(d);
    const out = [...reportChoices(t.layouts, 'output').map((r) => ['output', r]), ...reportChoices(t.layouts, 'feature').map((r) => ['feature', r])];
    $('#hidSendHint').textContent = out.length ? '' : 'The descriptor lists no output or feature reports: this device takes no data.';
    fillSendIds();
    const feats = reportChoices(t.layouts, 'feature');
    fillSelect($('#hidRecvId'), feats.length ? feats.map((r) => [r.reportId, `id ${r.reportId} (${r.bytes} bytes)`]) : [['0', 'id 0 (not in descriptor)']]);
    $('#hidFields').innerHTML = '<tbody><tr><td class="muted">Move or press something on the device.</td></tr></tbody>';
    $('#hidBits').innerHTML = '';
  }

  function fillSendIds() {
    const type = $('#hidSendType').value;
    const list = reportChoices(t.layouts || { output: new Map(), feature: new Map() }, type);
    fillSelect($('#hidSendId'), list.length ? list.map((r) => [r.reportId, `id ${r.reportId} (${r.bytes} bytes)`]) : [['0', 'id 0 (not in descriptor)']], false);
    const n = list[0]?.bytes ?? 0;
    $('#hidSendData').value = toHex(new Uint8Array(n));
  }

  function updateSendButton() { $('#hidSend').disabled = !(t.device && $('#hidConfirm').checked); }

  $('#hidSendType').addEventListener('change', fillSendIds);
  $('#hidSendId').addEventListener('change', () => {
    const n = t.expectedLength($('#hidSendType').value, Number($('#hidSendId').value)) ?? 0;
    $('#hidSendData').value = toHex(new Uint8Array(n));
  });
  $('#hidConfirm').addEventListener('change', updateSendButton);

  for (const b of document.querySelectorAll('#panel-hid .pick')) {
    b.addEventListener('click', g(async () => { await t.request(b.dataset.filter); await refreshAllowed(); }));
  }
  $('#hidOpenAllowed').addEventListener('click', g(async () => {
    const d = allowedList[Number($('#hidAllowed').value)];
    if (!d) { log.add('hid', 'No allowed device to open yet. Use one of the Pick buttons first.'); return; }
    await t.select(d);
  }));
  $('#hidReopen').addEventListener('click', g(() => t.reopen()));
  $('#hidClose').addEventListener('click', g(() => t.close()));

  $('#hidSend').addEventListener('click', g(async () => {
    let bytes;
    try { bytes = parseHex($('#hidSendData').value); } catch (e) { $('#hidResult').textContent = e.message; return; }
    const r = await t.send($('#hidSendType').value, Number($('#hidSendId').value), bytes);
    $('#hidResult').textContent = r.ok ? `ok in ${r.ms} ms: ${$('#hidSendType').value} report ${$('#hidSendId').value} [${toHex(bytes)}]` : r.text;
    $('#hidResult').className = `mono result ${r.ok ? 'good' : 'bad'}`;
  }));
  $('#hidRecv').addEventListener('click', g(async () => {
    const r = await t.receiveFeature(Number($('#hidRecvId').value));
    $('#hidResult').textContent = r.ok
      ? `ok in ${r.ms} ms: ${r.bytes.length} bytes: ${r.hex || '(none)'}${r.leadingId ? '\n(the first byte is the report id)' : ''}\n${r.decoded.map((d) => '  ' + d.text).join('\n')}`
      : r.text;
    $('#hidResult').className = `mono result ${r.ok ? 'good' : 'bad'}`;
  }));

  // live input
  $('#hidClearLog').addEventListener('click', () => { $('#hidLog').innerHTML = ''; lastLogged = null; });
  t.addEventListener('input', (e) => {
    const x = e.detail;
    $('#hidCount').textContent = `${t.counts.reports} reports`;
    const now = performance.now();
    if (now - shown < 30 && !x.changedFields.length) return;          // keep the page responsive on chatty devices
    shown = now;
    const changedByteIdx = [...new Set(x.changedBits.map((b) => b >> 3))];
    $('#hidBits').innerHTML = bitsHtml(x.bytes, x.changedBits);
    const rows = x.decoded.map((d) => `<tr class="${x.changedFields.includes(d.field.name) ? 'changed' : ''}"><td>${esc(d.field.name)}</td><td class="muted">${esc(bitRange(d.field.offset, d.field.size * (d.field.count || 1)))}</td><td>${esc(d.text.replace(/^.*? = /, ''))}</td></tr>`);
    $('#hidFields').innerHTML = `<thead><tr><th>Field</th><th>Where</th><th>Value</th></tr></thead><tbody>${rows.join('') || `<tr><td class="muted">${x.known ? 'Only padding in this report.' : `Report id ${x.reportId} is not in the descriptor.`}</td></tr>`}</tbody>`;
    if ($('#hidPause').checked) return;
    const onlyChanges = $('#hidOnlyChanges').checked;
    if (onlyChanges && !x.changedFields.length) return;                 // a repeat of the last report: nothing new to log
    // fine axes (16-bit sticks) wiggle by a few counts all the time: log an axis only once it moved this far
    const wiggle = Math.max(0, Number($('#hidWiggle').value) || 0);
    const worth = onlyChanges ? significantChanges(lastLogged, x.decoded, wiggle) : x.changedFields;
    if (onlyChanges && !worth.length) { $('#hidQuiet').textContent = `(${++quiet} small wiggles not listed)`; return; }
    lastLogged = x.decoded;
    const list = onlyChanges ? x.decoded.filter((d) => worth.includes(d.field.name)) : x.decoded;
    prepend($('#hidLog'), `<span class="muted">${time(x.time)}</span> id ${x.reportId} &nbsp;${hexHtml(x.bytes, changedByteIdx)} &nbsp;<span class="decoded">${esc(list.map((d) => d.text).join('; '))}</span>`);
  });
  t.addEventListener('select', showDevice);
  t.addEventListener('close', showDevice);
  t.addEventListener('disconnect', showDevice);

  if (mock) addMockControls(mock);
  refreshAllowed();
  showDevice();
  return t;
}

function addMockControls(mock) {
  const bar = $('#hidMock');
  bar.hidden = false;
  bar.innerHTML = `<b>Pretend devices:</b>
    <label>Lever X <input type="range" min="0" max="100" value="50" id="mockHidX"></label>
    <span>Hat: ${['up', 'right', 'down', 'left'].map((d, i) => `<button type="button" class="mockHat" data-dir="${i * 2}">${d}</button>`).join('')}<button type="button" class="mockHat" data-dir="">center</button></span>
    <button type="button" id="mockHidBtn">Hold button 3</button>
    <span class="muted">(the lever controller)</span>`;
  const j = mock.devices[0];
  $('#mockHidX').addEventListener('input', (e) => j.axis('X', e.target.value / 100));
  bar.querySelectorAll('.mockHat').forEach((b) => b.addEventListener('click', () => j.hat(b.dataset.dir === '' ? null : Number(b.dataset.dir))));
  const btn = $('#mockHidBtn');
  btn.addEventListener('pointerdown', () => j.press(3));
  btn.addEventListener('pointerup', () => j.release(3));
  btn.addEventListener('pointerleave', () => { if (j.bytes[7] & 0x04) j.release(3); });   // button 3 = byte 7 bit 2
}

const hex4 = (n) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(4, '0');
