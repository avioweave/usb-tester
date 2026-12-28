// Unit tests for "Send a sequence" and the IN frames helpers (node --test, no hardware).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  padPacket, parseSequence, countedData, FrameDecoder, encodeFrame, SequenceRunner, UsbTester, createMockUsb, SessionLog, toHex,
} from '../src/index.js';
import { SEQUENCE_EXAMPLES } from '../demo/sequence-examples.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('parseSequence: comments, blank lines, padding and the repeat marker', () => {
  const s = parseSequence('# a comment line\n\n03 ff 01 01   # text after a hash\n  # repeat-from-here\n0x07,0xff 05\n', 8);
  assert.equal(s.packets.length, 2);
  assert.equal(s.repeatFrom, 1);
  assert.equal(toHex(s.packets[0].bytes), '03 ff 01 01 00 00 00 00');
  assert.equal(s.packets[0].line, 3);
  assert.equal(toHex(s.packets[1].bytes), '07 ff 05 00 00 00 00 00');
  assert.equal(parseSequence('01', 4).repeatFrom, 0);
});

test('parseSequence: a line longer than the packet size is refused with its line number', () => {
  assert.throws(() => parseSequence('01\n00 01 02 03 04', 4), /Line 2 has 5 bytes, but this endpoint's packets are 4 bytes/);
  assert.throws(() => parseSequence('01 zz', 4), /Line 1: "zz" is not hex/);
  assert.throws(() => parseSequence('# only comments\n', 4), /No packets to send/);
});

test('padPacket: pads with zeros, refuses longer input', () => {
  assert.equal(toHex(padPacket([1, 2], 4)), '01 02 00 00');
  assert.equal(toHex(padPacket([1, 2, 3, 4], 4)), '01 02 03 04');
  assert.throws(() => padPacket([1, 2, 3], 2), /longer than the endpoint's packet size \(2 bytes\)/);
});

test('countedData: [count][data...] or null', () => {
  assert.equal(toHex(countedData(Uint8Array.of(3, 0xff, 1, 2, 0, 0))), 'ff 01 02');
  assert.equal(countedData(Uint8Array.of(0, 0, 0)).length, 0);
  assert.equal(countedData(Uint8Array.of(9, 1, 2)), null);
  assert.equal(countedData(Uint8Array.of(1)), null);
});

test('FrameDecoder: frames split across packets, junk before a frame, doubled FF', () => {
  const d = new FrameDecoder();
  assert.deepEqual(d.push([0x00, 0x12, 0xff, 0x08, 0x02, 0x00]), []);
  const f = d.push([0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0xff, 0x02, 0x0b]);
  assert.equal(f.length, 1);
  assert.equal(toHex(f[0].payload), '02 00 00 00 00 00 00 02');
  assert.equal(d.dropped, 2);
  assert.equal(toHex(d.push([0x01])[0].payload), '0b 01');
  const esc = d.push([0xff, 0x04, 0x2a, 0xff, 0xff, 0x07]);
  assert.equal(toHex(esc[0].payload), '2a ff 07');
  assert.equal(toHex(encodeFrame([0x2a, 0xff, 0x07])), 'ff 04 2a ff ff 07');
});

test('FrameDecoder: a lone FF cuts a broken frame short and starts the next one', () => {
  const d = new FrameDecoder();
  const f = d.push([0xff, 0x05, 0x01, 0x02, 0xff, 0x02, 0x0d, 0x04]);
  assert.equal(f.length, 1);
  assert.equal(toHex(f[0].payload), '0d 04');
  assert.equal(d.broken, 1);
});

test('SequenceRunner: send all once in order, about gapMs apart', async () => {
  const sent = [];
  const r = new SequenceRunner({ send: async (bytes) => { sent.push({ hex: toHex(bytes), at: Date.now() }); return { ok: true }; } });
  const seq = parseSequence('01\n02\n03', 2);
  const res = await r.sendAll(seq.packets, { gapMs: 20 });
  assert.equal(res.count, 3);
  assert.deepEqual(sent.map((s) => s.hex), ['01 00', '02 00', '03 00']);
  assert.ok(sent[2].at - sent[0].at >= 35);
  assert.equal(r.running, false);
});

test('SequenceRunner: repeat sends lines above the marker once, loops the rest until stop', async () => {
  const sent = [];
  const r = new SequenceRunner({ send: async (bytes) => { sent.push(bytes[0]); return { ok: true }; } });
  const seq = parseSequence('01\n# repeat-from-here\n02\n03', 1);
  const done = r.repeat(seq.packets, { everyMs: 5, from: seq.repeatFrom });
  await wait(80);
  r.stop();
  const res = await done;
  const n = sent.length;
  await wait(30);
  assert.equal(sent.length, n, 'nothing sent after stop');
  assert.equal(sent.filter((b) => b === 1).length, 1);
  assert.ok(sent.filter((b) => b === 2).length >= 2 && sent.filter((b) => b === 3).length >= 2, JSON.stringify(sent));
  assert.equal(res.reason, 'stopped');
  await assert.rejects(() => r.repeat(parseSequence('01\n# repeat-from-here', 1).packets, { from: 1 }), /Nothing to repeat/);
});

test('SequenceRunner: stops on the first failed send', async () => {
  let n = 0;
  const r = new SequenceRunner({ send: async () => (++n === 2 ? { ok: false, text: 'NetworkError' } : { ok: true }) });
  const res = await r.sendAll(parseSequence('01\n02\n03', 1).packets, { gapMs: 1 });
  assert.equal(res.count, 1);
  assert.match(res.reason, /send failed: NetworkError/);
});

test('example preset parses: 9 packets of 16 bytes, Repeat loops the 7 set-up lines', () => {
  const x = SEQUENCE_EXAMPLES[0];
  assert.match(x.label, /^Knobster V2 start-up/);
  const s = parseSequence(x.text, 16);
  assert.equal(s.packets.length, 9);
  assert.equal(s.repeatFrom, 2);
  assert.ok(s.packets.every((p) => p.bytes.length === 16));
  assert.equal(toHex(s.packets[0].typed), '03 ff 01 01');
  assert.equal(toHex(s.packets[8].typed), '09 ff 07 04 01 01 02 02 03 02');
});

test('pretend framed device: hello gets the made-up reply, set-up starts pretend events', async () => {
  const m = createMockUsb({ packetMs: 5, eventTicks: 2 });
  const box = m.devices[2];
  const t = new UsbTester({ usb: m.usb, log: new SessionLog() });
  m.pickNext(2);
  await t.request();
  await t.open(); await t.selectConfiguration(1); await t.claimInterface(0);
  const got = [];
  t.addEventListener('packet', (e) => got.push(e.detail.bytes));
  t.startPoll({ endpointNumber: 3, length: 16, intervalMs: 0 });
  for (const p of parseSequence(SEQUENCE_EXAMPLES[0].text, 16).packets) assert.ok((await t.transferOut(4, p.bytes)).ok);
  await wait(150);
  t.stopPoll();
  await t.close();
  assert.equal(box.framed.seen.hello, 1);
  assert.equal(box.framed.seen.start, 1);
  assert.equal(box.framed.seen.setup, 7);
  const d = new FrameDecoder();
  const frames = got.flatMap((b) => d.push(countedData(b))).map((f) => toHex(f.payload));
  assert.equal(frames[0], '02 00 00 00 00 00 00 02');
  assert.ok(frames.includes('0b 00') && frames.includes('0d 04'), frames.join(' | '));
  assert.ok(got.every((b) => b.length === 16 && b[0] <= 6));
});
