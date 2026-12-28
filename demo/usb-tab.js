// usb-tab.js - the WebUSB tab: describe without opening, explicit open/claim steps, IN polling, control and OUT.
import { UsbTester, CONTROL_PRESETS, interfacesOf, parseHex, parseNumber, toHex, parseSequence, countedData, FrameDecoder, SequenceRunner } from '../src/index.js';
import { $, esc, hexHtml, prepend, fillSelect, time, guard } from './ui.js';
import { SEQUENCE_EXAMPLES } from './sequence-examples.js';

export function setupUsb({ usb, log, mock, os }) {
  const t = new UsbTester({ usb, log, os });
  const g = (fn) => guard(log, 'usb', fn);
  const allowedList = [];
  let outEndpoints = [];                     // OUT endpoints of claimed interfaces: { endpointNumber, packetSize, ... }
  const runner = new SequenceRunner({ send: (bytes, info) => t.transferOut(Number($('#usbOutEp').value), bytes, { note: `sequence line ${info.line}${info.phase === 'repeat' ? `, round ${info.round}` : ''}` }) });

  if (!usb) {
    $('#usbDevice').innerHTML = 'WebUSB is not available here. Use <b>Chrome</b> or <b>Edge</b> on a computer, over https or localhost.';
    document.querySelectorAll('#panel-usb button').forEach((b) => { b.disabled = true; });
    return t;
  }

  async function refreshAllowed() {
    const list = await t.allowed();
    allowedList.length = 0;
    allowedList.push(...list);
    fillSelect($('#usbAllowed'), list.length ? list.map((d, i) => [i, `${d.productName || '(no name)'} ${hex4(d.vendorId)}:${hex4(d.productId)}`]) : [['', '(none yet)']]);
  }

  /** Enable steps that make sense now, and fill the configuration/interface/endpoint lists. */
  function refresh() {
    const d = t.device;
    const opened = !!d?.opened;
    const cfg = d?.configuration;
    const claimed = cfg ? cfg.interfaces.filter((i) => i.claimed) : [];
    const polling = !!t.poll;
    const confirm = $('#usbConfirm').checked;
    $('#usbDescribe').disabled = !d;
    $('#usbOpen').disabled = !d || opened;
    $('#usbSelectConfig').disabled = !opened;
    $('#usbClaim').disabled = !opened;
    $('#usbSelectAlt').disabled = !claimed.length;
    $('#usbRelease').disabled = !claimed.length;
    $('#usbClose').disabled = !opened;
    $('#ctlSend').disabled = !opened || ($('#ctlDir').value === 'out' && !confirm);
    $('#usbPollStart').disabled = !claimed.length || polling || !$('#usbInEp').value;
    $('#usbPollStop').disabled = !polling;
    $('#usbClearHalt').disabled = !claimed.length;
    $('#usbOutSend').disabled = !claimed.length || !confirm || !$('#usbOutEp').value;
    seqButtons(claimed.length, confirm);
    if (!claimed.length || !confirm) runner.stop(!confirm ? 'the "I understand" box was unticked' : 'no interface is claimed');
    if (!d) { $('#usbDevice').textContent = 'No USB device yet.'; return; }
    $('#usbDevice').innerHTML = `<b>${esc(d.productName || '(no name)')}</b> &nbsp; vendor <code>${hex4(d.vendorId)}</code> product <code>${hex4(d.productId)}</code>
      &nbsp; <span class="pill ${opened ? 'on' : ''}">${opened ? 'open' : 'not opened'}</span>
      <span class="pill ${cfg ? 'on' : ''}">configuration ${cfg ? cfg.configurationValue : 'none'}</span>
      ${claimed.map((i) => `<span class="pill on">interface ${i.interfaceNumber} claimed</span>`).join('')}
      ${polling ? '<span class="pill on">polling</span>' : ''}`;
    fillSelect($('#usbConfig'), d.configurations.map((c) => [c.configurationValue, `${c.configurationValue}${c.configurationName ? ' ' + c.configurationName : ''}`]));
    const intfs = interfacesOf(d).filter((i) => i.alt.alternateSetting === 0 && (!cfg || i.configurationValue === cfg.configurationValue));
    fillSelect($('#usbIntf'), intfs.map((i) => [i.interfaceNumber, `${i.interfaceNumber} (class ${hex2(i.alt.interfaceClass)})`]));
    // Some browsers (seen: Chrome on macOS) report a claimed interface's current `alternate` with an empty endpoint
    // list. Fall back to the same alternate setting in `alternates` (the descriptor copy), then to setting 0.
    const endpointsOf = (i) => {
      if (i.alternate?.endpoints?.length) return i.alternate.endpoints;
      const setting = i.alternate?.alternateSetting ?? 0;
      const same = (i.alternates || []).find((a) => a.alternateSetting === setting && a.endpoints?.length);
      if (same) return same.endpoints;
      // Last resort: the same interface in the device's full descriptor list (what "Describe only" prints).
      const fromDescriptor = interfacesOf(d).find((x) => x.interfaceNumber === i.interfaceNumber
        && (!cfg || x.configurationValue === cfg.configurationValue) && x.alt.alternateSetting === setting && x.alt.endpoints?.length)
        || interfacesOf(d).find((x) => x.interfaceNumber === i.interfaceNumber && x.alt.endpoints?.length);
      return fromDescriptor ? fromDescriptor.alt.endpoints : [];
    };
    // Copy fields by name: real USBEndpoint objects keep them as prototype getters, so `{ ...e }` would copy nothing.
    const eps = claimed.flatMap((i) => endpointsOf(i).map((e) => ({
      endpointNumber: e.endpointNumber, direction: e.direction, type: e.type, packetSize: e.packetSize, intf: i.interfaceNumber,
    })));
    const ins = eps.filter((e) => e.direction === 'in' && e.type !== 'isochronous');
    const outs = eps.filter((e) => e.direction === 'out' && e.type !== 'isochronous');
    fillSelect($('#usbInEp'), ins.length ? ins.map((e) => [e.endpointNumber, `${e.endpointNumber} IN ${e.type} (${e.packetSize} bytes)`]) : [['', claimed.length ? '(no IN endpoints)' : '(claim an interface first)']]);
    fillSelect($('#usbOutEp'), outs.length ? outs.map((e) => [e.endpointNumber, `${e.endpointNumber} OUT ${e.type} (${e.packetSize} bytes)`]) : [['', claimed.length ? '(no OUT endpoints)' : '(claim an interface first)']]);
    $('#usbPollStart').disabled = !claimed.length || polling || !$('#usbInEp').value;
    $('#usbOutSend').disabled = !claimed.length || !confirm || !$('#usbOutEp').value;
    outEndpoints = outs;
    seqButtons(claimed.length, confirm);
    const pick = ins.find((e) => String(e.endpointNumber) === $('#usbInEp').value);
    if (pick && !$('#usbInLen').dataset.touched) $('#usbInLen').value = pick.packetSize;
  }

  $('#usbPick').addEventListener('click', g(async () => { await t.request(); await refreshAllowed(); }));
  $('#usbUseAllowed').addEventListener('click', g(async () => {
    const d = allowedList[Number($('#usbAllowed').value)];
    if (!d) { log.add('usb', 'No allowed device yet. Click Pick a USB device first.'); return; }
    t.select(d);
  }));
  $('#usbDescribe').addEventListener('click', () => { $('#usbDescription').textContent = t.describe(); });
  $('#usbOpen').addEventListener('click', g(() => t.open()));
  $('#usbSelectConfig').addEventListener('click', g(() => t.selectConfiguration(Number($('#usbConfig').value))));
  $('#usbClaim').addEventListener('click', g(async () => {
    const r = await t.claimInterface(Number($('#usbIntf').value));
    const box = $('#usbExplain');
    box.hidden = r.ok;
    if (!r.ok) box.innerHTML = `<b>${esc(r.name)}</b>: ${esc(r.explain || r.text)}`;
    if (r.ok) {
      // Note what the browser reports for the claimed interface, so a report shows why endpoint lists look as they do.
      const n = Number($('#usbIntf').value);
      const i = t.device?.configuration?.interfaces.find((x) => x.interfaceNumber === n);
      if (i) log.add('usb', `claimed interface ${n}: browser reports current alternate ${i.alternate ? `${i.alternate.alternateSetting} with ${i.alternate.endpoints?.length ?? 0} endpoint(s)` : 'none'}; alternates: ${(i.alternates || []).map((a) => `${a.alternateSetting} (${a.endpoints?.length ?? 0} endpoints)`).join(', ') || 'none'}`);
    }
    refresh();
  }));
  $('#usbSelectAlt').addEventListener('click', g(() => t.selectAlternate(Number($('#usbIntf').value), Number($('#usbAlt').value))));
  $('#usbRelease').addEventListener('click', g(() => t.releaseInterface(Number($('#usbIntf').value))));
  $('#usbClose').addEventListener('click', g(() => t.close()));
  $('#usbConfirm').addEventListener('change', refresh);
  $('#usbInEp').addEventListener('change', () => { delete $('#usbInLen').dataset.touched; refresh(); });
  $('#usbInLen').addEventListener('input', (e) => { e.target.dataset.touched = '1'; });

  // polling
  let lastShown = 0;
  $('#usbPollStart').addEventListener('click', g(() => {
    const endpointNumber = Number($('#usbInEp').value);
    const length = parseNumber($('#usbInLen').value, { min: 1, max: 65536, name: 'length' });
    const intervalMs = parseNumber($('#usbInterval').value, { min: 0, max: 60000, name: 'interval' });
    $('#usbLog').innerHTML = '';
    $('#usbBytes').innerHTML = '';
    t.startPoll({ endpointNumber, length, intervalMs });
    $('#usbPollStatus').textContent = `Polling endpoint ${endpointNumber}: waiting for the device...`;
    refresh();
  }));
  $('#usbPollStop').addEventListener('click', () => { t.stopPoll(); $('#usbPollStatus').textContent = 'Stopping: the loop ends after the transfer that is waiting now (or at once on Release interface / Close).'; });
  $('#usbClearHalt').addEventListener('click', g(() => t.clearHalt('in', Number($('#usbInEp').value))));
  t.addEventListener('packet', (e) => {
    const p = e.detail, s = p.stats;
    const secs = Math.max(0.001, (Date.now() - s.started) / 1000);
    $('#usbPollStatus').textContent = `Polling endpoint ${t.poll?.endpointNumber}: ${s.packets} packets (${(s.packets / secs).toFixed(1)} per second), ${s.bytes} bytes, ${s.distinct.size}${s.distinct.size >= 1000 ? '+' : ''} different packets, ${s.empty} empty.`;
    const now = performance.now();
    if (now - lastShown > 40 || p.changed.length) {
      lastShown = now;
      $('#usbBytes').innerHTML = [...p.bytes].map((b, i) => `<span class="cell ${p.changed.includes(i) ? 'hot' : ''}" title="byte ${i}"><b>${b.toString(16).padStart(2, '0')}</b><small>${s.changes[i] || 0}</small></span>`).join('') || '<span class="muted">(empty packet)</span>';
    }
    if ($('#usbOnlyChanged').checked && s.packets > 1 && !p.changed.length) return;
    prepend($('#usbLog'), `<span class="muted">${time()}</span> ${p.status !== 'ok' ? `<b>${esc(p.status)}</b> ` : ''}${p.bytes.length} bytes: ${hexHtml(p.bytes, p.changed)}`, 150);
  });
  t.addEventListener('pollstop', (e) => { $('#usbPollStatus').textContent = `Not polling (${e.detail.reason}). ${e.detail.stats.packets} packets in all.`; refresh(); });
  t.addEventListener('state', refresh);
  t.addEventListener('select', () => { $('#usbDescription').textContent = ''; $('#usbExplain').hidden = true; refresh(); });
  t.addEventListener('disconnect', refresh);

  // control requests
  fillSelect($('#usbPreset'), [['', '(type your own)'], ...Object.entries(CONTROL_PRESETS).map(([k, p]) => [k, p.label])]);
  $('#usbPreset').addEventListener('change', () => {
    const p = CONTROL_PRESETS[$('#usbPreset').value];
    if (!p) return;
    $('#ctlDir').value = 'in'; $('#ctlType').value = p.requestType; $('#ctlRecipient').value = p.recipient;
    $('#ctlRequest').value = hex2(p.request); $('#ctlValue').value = hex4(p.value); $('#ctlIndex').value = hex4(p.index); $('#ctlLength').value = p.length;
    dirChanged();
  });
  const dirChanged = () => { const out = $('#ctlDir').value === 'out'; $('#ctlLenBox').hidden = out; $('#ctlDataBox').hidden = !out; refresh(); };
  $('#ctlDir').addEventListener('change', dirChanged);
  $('#ctlSend').addEventListener('click', g(async () => {
    let setup;
    try {
      setup = {
        direction: $('#ctlDir').value, requestType: $('#ctlType').value, recipient: $('#ctlRecipient').value,
        request: parseNumber($('#ctlRequest').value, { max: 0xff, name: 'request' }),
        value: parseNumber($('#ctlValue').value, { name: 'value' }), index: parseNumber($('#ctlIndex').value, { name: 'index' }),
      };
      if (setup.direction === 'out') {
        if (!$('#usbConfirm').checked) { $('#ctlResult').textContent = 'Tick "I understand this sends data to the device" first.'; return; }
        setup.data = parseHex($('#ctlData').value);
      } else setup.length = parseNumber($('#ctlLength').value, { min: 0, max: 65535, name: 'length' });
    } catch (e) { $('#ctlResult').textContent = e.message; $('#ctlResult').className = 'mono result bad'; return; }
    const r = await t.control(setup);
    $('#ctlResult').className = `mono result ${r.ok && r.value?.status === 'ok' ? 'good' : 'bad'}`;
    if (!r.ok) { $('#ctlResult').textContent = r.text; return; }
    const st = r.value?.status;
    $('#ctlResult').textContent = setup.direction === 'out'
      ? `status ${st}, ${r.value?.bytesWritten ?? '?'} bytes written${st === 'stall' ? '\n(stall = the device said no to this request)' : ''}`
      : `status ${st}, ${r.bytes.length} bytes: ${r.hex || '(none)'}${st === 'stall' ? '\n(stall = the device said no to this request)' : ''}${r.explained ? '\n\n' + r.explained : ''}`;
  }));

  // OUT endpoint
  $('#usbOutSend').addEventListener('click', g(async () => {
    if (!$('#usbConfirm').checked) return;
    let bytes;
    try { bytes = parseHex($('#usbOutData').value); } catch (e) { $('#usbOutResult').textContent = e.message; return; }
    const r = await t.transferOut(Number($('#usbOutEp').value), bytes);
    $('#usbOutResult').className = `mono result ${r.ok ? 'good' : 'bad'}`;
    $('#usbOutResult').textContent = r.ok ? `status ${r.value?.status}, ${r.value?.bytesWritten} bytes written: ${toHex(bytes)}` : r.text;
  }));

  // Send a sequence
  function seqButtons(claimedCount, confirm) {
    const ready = claimedCount > 0 && confirm && !!$('#usbOutEp').value;
    $('#usbSeqAll').disabled = !ready || runner.running;
    $('#usbSeqRepeat').disabled = !ready || runner.running;
    $('#usbSeqStop').disabled = !runner.running;
  }
  const seqResult = (text, cls = '') => { $('#usbSeqResult').textContent = text; $('#usbSeqResult').className = `mono result ${cls}`; };
  fillSelect($('#usbSeqExample'), [['', '(pick one to fill the box)'], ...SEQUENCE_EXAMPLES.map((x) => [x.id, x.label])]);
  $('#usbSeqExample').addEventListener('change', () => {
    const x = SEQUENCE_EXAMPLES.find((e) => e.id === $('#usbSeqExample').value);
    if (!x) return;
    $('#usbSeqText').value = x.text;
    seqResult(`Loaded "${x.label}". Nothing is sent until you click Send all once or Repeat.`);
    log.add('usb', `Loaded the example "${x.label}" into Send a sequence (nothing sent).`);
  });
  /** The typed lines as packets for the selected OUT endpoint, or null (with the reason shown). */
  function readSequence() {
    if (!$('#usbConfirm').checked) { seqResult('Tick "I understand this sends data to the device" first.', 'bad'); return null; }
    const ep = outEndpoints.find((e) => String(e.endpointNumber) === $('#usbOutEp').value);
    if (!ep) { seqResult('Pick an OUT endpoint first (claim an interface that has one).', 'bad'); return null; }
    try { return { ep, ...parseSequence($('#usbSeqText').value, ep.packetSize) }; } catch (e) { seqResult(e.message, 'bad'); return null; }
  }
  runner.addEventListener('sent', (e) => {
    const { packet, count, round, phase } = e.detail;
    seqResult(`${phase === 'repeat' ? `Repeating, round ${round}` : 'Sending'}: ${count} packet(s) sent. Last: line ${packet.line}: ${toHex(packet.bytes)}`, 'good');
  });
  runner.addEventListener('done', (e) => {
    const failed = /failed/.test(e.detail.reason);
    seqResult(`${failed ? 'Stopped' : 'Done'} (${e.detail.reason}). ${e.detail.count} packet(s) sent.`, failed ? 'bad' : 'good');
    log.add('usb', `Sequence ended (${e.detail.reason}): ${e.detail.count} packet(s) sent.`, failed ? 'warn' : 'info');
    refresh();
  });
  $('#usbSeqAll').addEventListener('click', g(async () => {
    const seq = readSequence();
    if (!seq) return;
    log.add('usb', `Send all once: ${seq.packets.length} packet(s) of ${seq.ep.packetSize} bytes to endpoint ${seq.ep.endpointNumber}, about 20 ms apart.`);
    const done = runner.sendAll(seq.packets, { gapMs: 20 });
    refresh();
    await done;
  }));
  $('#usbSeqRepeat').addEventListener('click', g(async () => {
    const seq = readSequence();
    if (!seq) return;
    let everyMs;
    try { everyMs = parseNumber($('#usbSeqEvery').value, { min: 1, max: 60000, name: 'Repeat every' }); } catch (e) { seqResult(e.message, 'bad'); return; }
    if (seq.repeatFrom >= seq.packets.length) { seqResult('Nothing to repeat: there are no packets after the "# repeat-from-here" line.', 'bad'); return; }
    log.add('usb', `Repeat: ${seq.repeatFrom ? `${seq.repeatFrom} packet(s) once, then ` : ''}${seq.packets.length - seq.repeatFrom} packet(s) in a loop, one every ${everyMs} ms, to endpoint ${seq.ep.endpointNumber} until Stop.`);
    const done = runner.repeat(seq.packets, { everyMs, from: seq.repeatFrom });
    refresh();
    await done;
  }));
  $('#usbSeqStop').addEventListener('click', () => runner.stop('Stop clicked'));
  t.addEventListener('disconnect', () => runner.stop('the device was unplugged'));

  // IN frames helper view
  const frames = new FrameDecoder();
  const frameLine = (html) => prepend($('#usbFrames'), `<span class="muted">${time()}</span> ${html}`, 150);
  $('#usbFrameDecode').addEventListener('change', () => { frames.reset(); });
  $('#usbFramesClear').addEventListener('click', () => { $('#usbFrames').innerHTML = ''; frames.reset(); });
  t.addEventListener('packet', (e) => {
    const bytes = e.detail.bytes;
    const data = countedData(bytes);
    if (data && !data.length) return;                       // count 0: nothing in this packet
    if (data) frameLine(`count ${data.length}: <b>${toHex(data)}</b>`);
    if (!$('#usbFrameDecode').checked) return;
    const broken = frames.broken;
    for (const f of frames.push(data || bytes)) {
      frameLine(`frame: <b>${toHex(f.payload)}</b> <span class="muted">(sent as ${toHex(f.raw)})</span>`);
      log.add('usb', `IN frame: ${toHex(f.payload)} (sent as ${toHex(f.raw)})`);
    }
    if (frames.broken > broken) frameLine('<span class="muted">a frame was cut short by a new FF and was dropped</span>');
  });

  if (mock) {
    const bar = $('#usbMock');
    bar.hidden = false;
    bar.innerHTML = `<b>Pretend devices:</b> <span>the chooser gives</span>
      <button type="button" data-i="0" class="mockPick">Vendor bulk device</button>
      <button type="button" data-i="1" class="mockPick">Lever controller (HID interface)</button>
      <button type="button" data-i="2" class="mockPick">Framed knob box</button>
      <span>The vendor device stays silent until you send it any bytes on endpoint 4. The framed knob box answers
        a hello frame (<code>FF 01 01</code>) with a made-up reply, and sends pretend turn and button frames after
        any set-up frame: try Load example.</span>
      <button type="button" id="mockTurn">Turn its pretend control</button>`;
    const first = bar.querySelector(`.mockPick[data-i="${mock.pick ?? 0}"]`) || bar.querySelector('.mockPick');
    first.classList.add('chosen');
    bar.querySelectorAll('.mockPick').forEach((b) => b.addEventListener('click', () => { mock.pickNext(Number(b.dataset.i)); bar.querySelectorAll('.mockPick').forEach((x) => x.classList.toggle('chosen', x === b)); }));
    $('#mockTurn').addEventListener('click', () => mock.devices[0].turn(1));
  }
  refreshAllowed();
  refresh();
  return t;
}

const hex4 = (n) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(4, '0');
const hex2 = (n) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(2, '0');
