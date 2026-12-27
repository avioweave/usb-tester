// Unit tests for the WebUSB, Gamepad, Web Serial and report helpers (node --test, mock devices only).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeUsbDevice, parseDescriptors, explainDescriptorBytes, buildDeviceDescriptor, buildConfigDescriptor, buildStringDescriptor,
  UsbTester, explainClaimError, createMockUsb, SessionLog, CONTROL_PRESETS,
  snapshot, parseGamepadId, hatFromAxis, dpadFromButtons, MoveRecorder, describeGamepads, createMockGamepads,
  LineSplitter, SerialTester, createMockSerial, capabilities, buildReport, osHint, browserHint, toHex,
} from '../src/index.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('describeUsbDevice: classes, endpoints in words, vendor hint, no open', () => {
  const m = createMockUsb();
  const d = m.devices[0].usbDevice;
  const t = describeUsbDevice(d);
  assert.match(t, /vendor 0x1209 product 0x0001/);
  assert.match(t, /device class 0xff vendor specific/);
  assert.match(t, /endpoint 3 IN \(address 0x83\): bulk .*64 bytes per packet, device -> computer/);
  assert.match(t, /endpoint 4 OUT \(address 0x04\)/);
  assert.match(t, /Hint: vendor-specific interface 0: WebHID and the Gamepad API cannot see this part/);
  assert.equal(d.opened, false);
  const h = describeUsbDevice(m.devices[1].usbDevice);
  assert.match(h, /protected class \(HID\)/);
  assert.match(h, /Use the WebHID tab/);
});

test('descriptor bytes round-trip through the builders and parser', () => {
  const d = createMockUsb().devices[0].usbDevice;
  const dev = parseDescriptors(buildDeviceDescriptor(d))[0];
  assert.deepEqual([dev.typeName, dev.fields.vendorId, dev.fields.productId, dev.fields.deviceClass], ['device', 0x1209, 0x0001, 0xff]);
  const cfg = parseDescriptors(buildConfigDescriptor(d.configurations[0]));
  assert.deepEqual(cfg.map((x) => x.typeName), ['configuration', 'interface', 'endpoint', 'endpoint']);
  assert.equal(cfg[0].fields.totalLength, 9 + 9 + 7 + 7);
  assert.deepEqual([cfg[2].fields.address, cfg[2].fields.type, cfg[2].fields.packetSize], [0x83, 'bulk', 64]);
  assert.equal(parseDescriptors(buildStringDescriptor('Knob box'))[0].fields.string, 'Knob box');
  assert.match(explainDescriptorBytes(buildStringDescriptor([0x0409]), { languages: true }), /0x0409 = English/);
  assert.match(explainDescriptorBytes(Uint8Array.of(18, 1, 0, 2)), /cut short: 4 of 18 bytes/);
  assert.match(explainDescriptorBytes(Uint8Array.of(0, 1)), /too small/);
});

test('explainClaimError covers protected classes, drivers per OS, and missing steps', () => {
  assert.match(explainClaimError({ name: 'SecurityError' }, { interfaceClass: 3 }), /protected class \(HID\).*WebHID tab/);
  const mac = explainClaimError({ name: 'NetworkError' }, { interfaceClass: 0xff }, 'macOS');
  assert.match(mac, /macOS: a kernel driver/);
  assert.doesNotMatch(mac, /WinUSB/);
  assert.match(explainClaimError({ name: 'NetworkError' }, { interfaceClass: 0xff }, 'Windows'), /WinUSB/);
  assert.match(explainClaimError({ name: 'InvalidStateError' }, null), /Open and Select configuration first/);
});

test('UsbTester: describe, open, claim, silent until spoken to, poll with change counts, control presets', async () => {
  const m = createMockUsb({ packetMs: 5 });
  const log = new SessionLog();
  const t = new UsbTester({ usb: m.usb, log, os: 'macOS' });
  await t.request();
  assert.deepEqual(m.requests[0].filters, []);
  assert.match(t.describe(), /not opened|opened: no/);
  const early = await t.claimInterface(0);
  assert.equal(early.name, 'InvalidStateError');
  assert.ok((await t.open()).ok);
  assert.ok((await t.selectConfiguration(1)).ok);
  assert.ok((await t.claimInterface(0)).ok);
  const packets = [];
  t.addEventListener('packet', (e) => packets.push(e.detail));
  t.startPoll({ endpointNumber: 3, length: 64, intervalMs: 0 });
  await wait(40);
  assert.equal(packets.length, 0, 'silent before the computer sends anything');
  assert.ok((await t.transferOut(4, [0x01])).ok);
  await wait(60);
  assert.ok(packets.length >= 3, `packets: ${packets.length}`);
  m.devices[0].turn(5);
  await wait(30);
  const s = t.poll.stats;
  assert.ok(s.changes[0] >= 2, 'byte 0 (counter) keeps changing');
  assert.ok(s.changes[1] >= 1, 'byte 1 (pretend control) changed');
  assert.equal(s.changes[3], undefined, 'byte 3 never changes');
  const stopped = new Promise((r) => t.addEventListener('pollstop', r, { once: true }));
  t.stopPoll();
  await stopped;
  const p = CONTROL_PRESETS.deviceDescriptor;
  const c = await t.control({ direction: 'in', ...p });
  assert.ok(c.ok);
  assert.match(c.explained, /vendor 0x1209 product 0x0001/);
  const s1 = await t.control({ direction: 'in', ...CONTROL_PRESETS.string2 });
  assert.match(s1.explained, /"Vendor bulk device \(mock\)"/);
  const lang = await t.control({ direction: 'in', ...CONTROL_PRESETS.languages });
  assert.match(lang.explained, /language list/);
  assert.ok((await t.releaseInterface(0)).ok);
  assert.ok((await t.close()).ok);
});

test('UsbTester: HID interface claim is refused with a plain explanation; stopping a waiting poll', async () => {
  const m = createMockUsb();
  const t = new UsbTester({ usb: m.usb, log: new SessionLog() });
  m.pickNext(1);
  await t.request();
  await t.open();
  const r = await t.claimInterface(0);
  assert.equal(r.name, 'SecurityError');
  assert.match(r.explain, /WebHID tab/);
  // a poll on the vendor device that never gets data ends when the interface is released
  const v = new UsbTester({ usb: m.usb, log: new SessionLog() });
  await v.request();
  await v.open(); await v.claimInterface(0);
  v.startPoll({ endpointNumber: 3 });
  const stopped = new Promise((res) => v.addEventListener('pollstop', (e) => res(e.detail), { once: true }));
  await wait(10);
  await v.releaseInterface(0);
  const detail = await stopped;
  assert.equal(detail.stats.packets, 0);
});

test('gamepad helpers: ids, hats, d-pad, record moves', () => {
  assert.deepEqual(parseGamepadId('Lever box (Vendor: 16c0 Product: 05ba)'), { vendorId: 0x16c0, productId: 0x05ba, name: 'Lever box' });
  assert.deepEqual(parseGamepadId('16c0-5ba-Lever box'), { vendorId: 0x16c0, productId: 0x05ba, name: 'Lever box' });
  assert.equal(parseGamepadId('Xbox').vendorId, null);
  assert.equal(hatFromAxis(-1), 'up');
  assert.equal(hatFromAxis(-1 + 2 * (2 / 7)), 'right');
  assert.equal(hatFromAxis(9 / 7), 'centered');
  assert.equal(hatFromAxis(0.5), null);
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 12 || i === 15 }));
  assert.equal(dpadFromButtons(buttons), 'up-right');
  const g = createMockGamepads();
  const rec = new MoveRecorder(g.pad);
  g.setAxis(2, 0.8); rec.sample(g.pad);
  g.setAxis(0, 0.1); rec.sample(g.pad);
  let r = rec.result();
  assert.equal(r.moves[0].index, 2);
  assert.match(r.summary, /^Axis 2 changed most/);
  g.press(5); rec.sample(g.pad); g.release(5); rec.sample(g.pad);
  r = rec.result();
  assert.match(r.summary, /^Button 5 changed most \(pressed 1 time\)/);
  const rec2 = new MoveRecorder(g.pad);
  g.setHat(2); rec2.sample(g.pad);
  assert.match(rec2.result().summary, /Axis 4 .*looks like a hat switch/);
  assert.match(new MoveRecorder(g.pad).result().summary, /Nothing moved/);
  assert.equal(snapshot(g.pad).buttons.length, 12);
  g.setHat(null);
  const text = describeGamepads(g.getGamepads());
  assert.match(text, /vendor 0x1209 product 0x0002/);
  assert.match(text, /hat-like axes .*4=centered/);
  assert.match(describeGamepads([null]), /No game controllers seen/);
});

test('LineSplitter splits on newlines and keeps partial lines', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('he'), []);
  assert.deepEqual(s.push('llo\r\nwor'), ['hello']);
  assert.deepEqual(s.push('ld\n\n'), ['world', '']);
  s.push('prompt>');
  assert.equal(s.flush(), 'prompt>');
});

test('SerialTester talks to the pretend port: greeting, echo, close', async () => {
  const m = createMockSerial();
  const log = new SessionLog();
  const s = new SerialTester({ serial: m.serial, log });
  const lines = [];
  s.addEventListener('line', (e) => lines.push(e.detail.text));
  await s.connect({ baudRate: 9600 });
  await wait(30);
  await s.sendLine('ping');
  await wait(30);
  assert.deepEqual(lines, ['Mock serial device ready at 9600 baud', 'echo: ping']);
  assert.deepEqual(m.port.written, ['ping']);
  assert.match(s.report(), /baudRate":9600/);
  await s.disconnect();
  assert.equal(s.connected, false);
});

test('capabilities and Copy report', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
  assert.equal(browserHint(mac), 'Chrome 143.0.0.0');
  assert.equal(osHint(mac), 'macOS');
  assert.equal(osHint('', 'Windows'), 'Windows');
  const safari = capabilities({ userAgent: 'Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15', getGamepads() {} }, true);
  assert.equal(safari.browser, 'Safari 18.0');
  assert.match(safari.notes.join(' '), /Safari and Firefox do not offer them/);
  const insecure = capabilities({ userAgent: mac, hid: {}, usb: {}, serial: {}, getGamepads() {} }, false);
  assert.match(insecure.notes[0], /not a secure context/);
  const text = buildReport({ version: '0.1.0', caps: insecure, sections: [['WebHID', 'hid text'], ['WebUSB', '']], logText: 'a line' });
  assert.match(text, /^AvioWeave USB tester 0\.1\.0 report/);
  assert.match(text, /== WebHID\nhid text/);
  assert.match(text, /== WebUSB\n\(nothing yet\)/);
  assert.match(text, /WebHID: yes {2}WebUSB: yes {2}Web Serial: yes {2}Gamepad API: yes/);
  assert.match(text, /== Session log \(last lines\)\na line$/);
  assert.equal(toHex([1, 255]), '01 ff');
});
