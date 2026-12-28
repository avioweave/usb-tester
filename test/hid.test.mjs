// Unit tests for the pure helpers and the HID path (node --test, no browser, mock devices).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VERSION, parseHex, toHex, parseNumber, changedBits, changedBytes, usageName, pageName,
  reportLayouts, decodeReport, significantChanges, describeHidDevice, hatDirection, bitRange, layoutSummary, changedFields,
  RequestLane, SessionLog, HidTester, HID_FILTERS, createMockHid, JOYSTICK_COLLECTIONS, PANEL_COLLECTIONS,
} from '../src/index.js';

test('package.json version matches VERSION', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  assert.equal(pkg.version, VERSION);
  assert.equal(pkg.name, '@lewismoten/avioweave-usb-tester');
});

test('parseHex accepts the usual ways of typing bytes and rejects junk', () => {
  for (const s of ['0a ff 00', '0aff00', '0x0a, 0xff, 0x00', '0a:ff:00', ' 0A-FF-00 ']) assert.equal(toHex(parseHex(s)), '0a ff 00', s);
  assert.equal(parseHex('').length, 0);
  assert.equal(toHex(parseHex('1 2 f')), '01 02 0f');
  assert.throws(() => parseHex('zz'), /not hex/);
  assert.throws(() => parseHex('abc'), /odd number/);
  assert.equal(parseNumber('0x21'), 33);
  assert.equal(parseNumber('6'), 6);
  assert.throws(() => parseNumber('six'), /not a number/);
  assert.throws(() => parseNumber('300', { max: 255, name: 'request' }), /out of range/);
});

test('changed bits and bytes', () => {
  assert.deepEqual(changedBits([0x00, 0x01], [0x80, 0x01]), [7]);
  assert.deepEqual(changedBits([0x00], [0x00, 0x03]), [8, 9]);
  assert.deepEqual(changedBytes([1, 2, 3], [1, 9, 3, 4]), [1, 3]);
});

test('usage names in plain words', () => {
  assert.equal(usageName(0x00010030), 'X');
  assert.equal(usageName(0x00010039), 'Hat switch');
  assert.equal(usageName(0x00090003), 'Button 3');
  assert.equal(usageName(0x000200bb), 'Throttle');
  assert.equal(usageName(0xff000001), 'Vendor usage 0x0001');
  assert.equal(pageName(0xff00), 'Vendor-defined 0xff00');
  assert.equal(pageName(0x08), 'LED (lights)');
});

test('joystick layout: 4 axes, hat, padding, 12 buttons, 9 bytes', () => {
  const l = reportLayouts(JOYSTICK_COLLECTIONS);
  const r = l.input.get(0);
  assert.equal(r.bytes, 9);
  assert.deepEqual(r.fields.filter((f) => f.kind === 'axis').map((f) => f.name), ['X', 'Y', 'Z', 'Rx']);
  const hat = r.fields.find((f) => f.kind === 'hat');
  assert.equal(hat.offset, 48);
  assert.equal(r.fields.filter((f) => f.kind === 'button').length, 12);
  assert.equal(r.fields.filter((f) => f.kind === 'padding').length, 2);
  assert.equal(layoutSummary(l), 'input id 0: 9 bytes (4 axes, 1 hat, 12 buttons)');
});

test('decodeReport: axes, hat directions, buttons; changedFields', () => {
  const layout = reportLayouts(JOYSTICK_COLLECTIONS).input.get(0);
  // X = 4095, Y = 0, Z = 0, Rx = 0, hat = 2 (right), buttons 1 and 12
  const bytes = Uint8Array.from([0xff, 0x0f, 0, 0, 0, 0, 0x02, 0x01, 0x08]);
  const d = decodeReport(layout, bytes);
  const text = d.map((x) => x.text);
  assert.ok(text.includes('X = 4095 (100% of 0..4095)'), text.join('|'));
  assert.ok(text.includes('Hat switch = right (2)'));
  assert.ok(text.includes('Button 1 = on') && text.includes('Button 12 = on') && text.includes('Button 2 = off'));
  const d2 = decodeReport(layout, Uint8Array.from([0xff, 0x0f, 0, 0, 0, 0, 0x08, 0x01, 0x08]));
  assert.ok(d2.find((x) => x.field.kind === 'hat').text.startsWith('Hat switch = centered'));
  assert.deepEqual(changedFields(d, d2), ['Hat switch']);
  assert.equal(hatDirection(7), 'up-left');
  assert.equal(hatDirection(3, 0, 3), 'left');
  assert.equal(hatDirection(15), 'centered');
});

test('bit ranges read the way people count', () => {
  assert.equal(bitRange(0, 8), 'byte 0');
  assert.equal(bitRange(0, 16), 'bytes 0-1');
  assert.equal(bitRange(48, 4), 'byte 6 bits 0-3');
  assert.equal(bitRange(57, 1), 'byte 7 bit 1');
  assert.equal(bitRange(4, 12), 'bits 4-15');
});

test('describeHidDevice lists collections, reports, padding and hat notes', () => {
  const t = describeHidDevice({ productName: 'Panel', vendorId: 0x1209, productId: 3, collections: PANEL_COLLECTIONS });
  assert.match(t, /vendor 0x1209 product 0x0003/);
  assert.match(t, /collection \(Application\): Generic Desktop/);
  assert.match(t, /feature report id 0 \(both ways, on request\): 8 bits = 1 bytes/);
  assert.match(t, /bits 0-5: 6x1 bits, data, Vendor usage 0x0001 to Vendor usage 0x0006/);
  assert.match(t, /byte 0 bits 6-7: 1x2 bits, PADDING \(constant\)$/m);
  const j = describeHidDevice({ productName: 'J', vendorId: 1, productId: 2, collections: JOYSTICK_COLLECTIONS });
  assert.match(j, /hat switch: values 0\.\.7 are directions/);
  assert.match(describeHidDevice({ productName: 'x', vendorId: 1, productId: 1, collections: [] }), /no description/);
});

test('array fields list the active usages', () => {
  const cols = [{ usagePage: 1, usage: 6, type: 1, children: [], outputReports: [], featureReports: [], inputReports: [{ reportId: 0, items: [
    { isArray: true, isRange: true, usages: [], usageMinimum: 0x00090000, usageMaximum: 0x00090010, reportSize: 8, reportCount: 2, logicalMinimum: 0, logicalMaximum: 16 },
  ] }] }];
  const layout = reportLayouts(cols).input.get(0);
  assert.equal(decodeReport(layout, [3, 0])[0].text.endsWith('Button 3'), true);
  assert.match(decodeReport(layout, [0, 0])[0].text, /nothing$/);
});

test('RequestLane: one at a time, timeout, then refuses until reset', async () => {
  const lane = new RequestLane({ timeoutMs: 30 });
  const ok = await lane.run('a()', async () => 5);
  assert.deepEqual([ok.ok, ok.value], [true, 5]);
  const err = await lane.run('b(1)', async () => { throw new DOMException('Nope.', 'NotAllowedError'); }, Uint8Array.of(1));
  assert.equal(err.text, 'NotAllowedError: Nope. | call: b(1) | bytes sent: 01');
  const hang = await lane.run('c()', () => new Promise(() => {}));
  assert.ok(hang.timedOut && lane.stuck);
  assert.match(hang.text, /TimeoutError: no answer in 0\.03 s/);
  const refused = await lane.run('d()', async () => 1);
  assert.ok(refused.refused);
  assert.match(refused.text, /c\(\) has been waiting/);
  lane.reset();
  assert.equal((await lane.run('e()', async () => 2)).value, 2);
});

test('SessionLog formats lines and keeps the last ones', () => {
  const log = new SessionLog({ max: 3, now: () => new Date(2026, 0, 1, 12, 3, 4, 5) });
  for (let i = 0; i < 5; i++) log.add('hid', `line ${i}`);
  log.add('usb', 'bad', 'error');
  assert.equal(log.lines.length, 3);
  assert.equal(log.text(1), '12:03:04.005 [usb] ERROR bad');
});

test('HidTester: chooser filters, live input with changed bits, nothing sent on open', async () => {
  const mock = createMockHid();
  const log = new SessionLog();
  const t = new HidTester({ hid: mock.hid, log });
  const dev = await t.request('joystick');
  assert.deepEqual(mock.requests[0].filters, HID_FILTERS.joystick);
  assert.equal(dev.productName, 'Lever controller (mock)');
  const seen = [];
  t.addEventListener('input', (e) => seen.push(e.detail));
  const j = mock.devices[0];
  j.axis('X', 1); j.hat(2); j.press(3);
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[1].changedFields, ['Hat switch']);
  assert.deepEqual(seen[2].changedFields, ['Button 3']);
  assert.deepEqual(seen[2].changedBits, [58]);
  assert.equal(j.counts.sendReport + j.counts.sendFeatureReport + j.counts.receiveFeatureReport, 0);
  assert.match(t.report(), /Lever controller \(mock\)/);
  await t.close();
  assert.equal(dev.opened, false);
});

test('HidTester: send output/feature, receive feature, length warnings, refusal text', async () => {
  const mock = createMockHid();
  const log = new SessionLog();
  const t = new HidTester({ hid: mock.hid, log });
  mock.pickNext(1);
  await t.request('any');
  assert.equal(t.expectedLength('feature', 0), 1);
  assert.equal(t.expectedLength('output', 0), 1);
  const f = await t.send('feature', 0, [0x07]);
  assert.ok(f.ok);
  const r = await t.receiveFeature(0);
  assert.equal(r.hex, '07');
  assert.ok(r.decoded.some((d) => d.text === 'Vendor usage 0x0003 = on'));
  const bad = await t.send('output', 0, [1, 2]);
  assert.equal(bad.ok, false);
  assert.match(bad.text, /^NotAllowedError: .* \| call: device\.sendReport\(0, \[01 02\]\) \| bytes sent: 01 02$/);
  assert.match(log.text(), /says output report 0 is 1 bytes; sending 2/);
});

test('HidTester: a hanging feature read times out and blocks later requests until reopen', async () => {
  const mock = createMockHid({ hangFeature: true });
  const t = new HidTester({ hid: mock.hid, log: new SessionLog(), timeoutMs: 30 });
  mock.pickNext(1);
  await t.request();
  const r = await t.receiveFeature(0);
  assert.ok(r.timedOut);
  const next = await t.send('output', 0, [1]);
  assert.ok(next.refused);
  await t.reopen();
  assert.ok((await t.send('output', 0, [1])).ok);
});

test('significantChanges ignores small axis wiggles but keeps buttons, hats and slow drift', () => {
  const ax = { name: 'X', kind: 'axis', min: 0, max: 65535 }, bt = { name: 'Button 1', kind: 'button', min: 0, max: 1 };
  const hat = { name: 'Hat switch', kind: 'hat', min: 1, max: 8 };
  const r = (x, b, h) => [{ field: ax, value: x }, { field: bt, value: b }, { field: hat, value: h }];
  assert.deepEqual(significantChanges(null, r(100, 0, 0), 1), ['X', 'Button 1', 'Hat switch']);
  const logged = r(32768, 0, 0);
  assert.deepEqual(significantChanges(logged, r(32790, 0, 0), 1), []);              // 22 counts of 65535: a wiggle
  assert.deepEqual(significantChanges(logged, r(32790, 1, 0), 1), ['Button 1']);    // a press always counts
  assert.deepEqual(significantChanges(logged, r(32790, 0, 3), 1), ['Hat switch']);
  assert.deepEqual(significantChanges(logged, r(33500, 0, 0), 1), ['X']);           // 732 counts > 1% (655)
  assert.deepEqual(significantChanges(logged, r(32790, 0, 0), 0), ['X']);           // 0 = every change
});
