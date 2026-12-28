// Browser test for the demo page (headless Chromium via Playwright), using the pretend devices (?mock=1).
//   python3 -m http.server 18791   then   node test/browser-demo.mjs http://127.0.0.1:18791/ [screenshot-dir]
// Covers every tab with real clicks: WebHID (pick, descriptor tree, live input with changed bits, explicit send and
// receive, a hanging feature read that times out and blocks the next request), WebUSB (describe without opening,
// open/claim, polling a silent device that starts after an OUT transfer, control presets, a refused HID claim),
// Gamepad (live bars, hat, record moves), Web Serial (greeting and echo), Copy report and Download log.
// Prints a pass/fail count and exits non-zero on any failure.
// require() honors NODE_PATH (ESM imports don't), so a shared Playwright install works: NODE_PATH=... node ...
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = (process.argv[2] || 'http://127.0.0.1:18791/').replace(/\/?$/, '/');
const out = process.argv[3] || '.';
let pass = 0, fail = 0;
const check = (name, ok, info = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? '  ' + info : ''}`); };

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const wait = (ms = 150) => page.waitForTimeout(ms);
const text = (sel) => page.textContent(sel);
// screenshot of the viewport with `sel` scrolled to the top (the part of the tab being tested)
const shot = async (name, sel) => {
  if (sel) await page.$eval(sel, (el) => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -110); });
  await page.screenshot({ path: `${out}/usb-tester-${name}.png` });
  if (sel) await page.evaluate(() => window.scrollTo(0, 0));
};

// ---- 1. page, capability check, tabs
await page.goto(base + '?mock=1#hid');
await page.waitForFunction(() => window.demo);
check('title', (await page.title()) === 'AvioWeave USB Tester demo');
check('capability check lists the APIs', /WebHID/.test(await text('#caps')) && /Secure context/.test(await text('#caps')) && /Safari and Firefox/.test(await text('#caps')));
check('pretend-device banner shown', await page.isVisible('#mockBanner'));

// ---- 2. WebHID: pick the joystick, descriptor, live input
await page.click('button.pick[data-filter="joystick"]');
await page.waitForFunction(() => /Lever controller/.test(document.querySelector('#hidDevice').textContent));
check('chooser asked with the joystick filter', await page.evaluate(() => JSON.stringify(window.demo.mocks.hid.requests.at(-1).filters) === '[{"usagePage":1,"usage":4}]'));
const tree = await text('#hidTree');
await page.click('button.copyText[data-copy="hidTree"]');
await page.waitForFunction(() => window.demo.lastCopyText?.id === 'hidTree');
const treeClip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
check('Copy button on the description copies the whole tree', treeClip === tree.trim() && treeClip.length > 50, `${treeClip.length} chars`);
check('Copy button reports the line count', /Copied \d+ lines/.test(await text('.copyTextStatus[data-for="hidTree"]')));
check('tree: collection in words', /collection \(Application\): Generic Desktop \/ Joystick/.test(tree), tree.split('\n')[1]);
check('tree: hat, padding, buttons, logical range', /Hat switch/.test(tree) && /PADDING/.test(tree) && /Button 1 to Button 12/.test(tree) && /logical 0\.\.4095/.test(tree));
check('device line summary', /input id 0: 9 bytes \(4 axes, 1 hat, 12 buttons\)/.test(await text('#hidDevice')));
await page.click('.mockHat[data-dir="2"]');
await page.waitForFunction(() => /Hat switch = right/.test(document.querySelector('#hidLog').textContent));
check('first report lists every field', /X = 2048/.test(await text('#hidLog')) && /Button 1 = off/.test(await text('#hidLog')));
await page.click('.mockHat[data-dir="4"]');
await page.waitForFunction(() => /Hat switch = down/.test(document.querySelector('#hidLog li:first-child').textContent));
check('later reports list only changed fields', /Hat switch = down \(4\)$/.test(await text('#hidLog li:first-child')), await text('#hidLog li:first-child'));
// a chatty device repeating the same report: logged only when "Only list changed fields" is off
const rowsBefore = (await page.$$('#hidLog li')).length;
await page.evaluate(() => { const j = window.demo.mocks.hid.devices[0]; for (let i = 0; i < 5; i++) j.send(); }); await wait();
check('repeated identical reports are not logged with "only changed" on', (await page.$$('#hidLog li')).length === rowsBefore, `${(await page.$$('#hidLog li')).length} vs ${rowsBefore}`);
await page.uncheck('#hidOnlyChanges');
await page.evaluate(() => window.demo.mocks.hid.devices[0].send()); await wait();
check('repeated report is logged with "only changed" off', (await page.$$('#hidLog li')).length === rowsBefore + 1);
await page.check('#hidOnlyChanges');
// a fine axis wiggling by a hair is not listed (default: ignore under 1 %), a real move is
const rowsW = (await page.$$('#hidLog li')).length;
await page.evaluate(() => { const j = window.demo.mocks.hid.devices[0]; j.axis('X', 0.502); j.axis('X', 0.498); j.axis('X', 0.503); }); await wait();
check('axis wiggles under 1 % are not listed', (await page.$$('#hidLog li')).length === rowsW && /small wiggles not listed/.test(await text('#hidQuiet')), `${(await page.$$('#hidLog li')).length} vs ${rowsW}; ${await text('#hidQuiet')}`);
await page.evaluate(() => window.demo.mocks.hid.devices[0].axis('X', 0.8)); await wait();
check('a real axis move is listed', (await page.$$('#hidLog li')).length === rowsW + 1 && /X = /.test(await text('#hidLog li:first-child')));
await page.fill('#hidWiggle', '0');
await page.evaluate(() => window.demo.mocks.hid.devices[0].axis('X', 0.801)); await wait();
check('wiggle filter 0 lists every change', (await page.$$('#hidLog li')).length === rowsW + 2);
await page.fill('#hidWiggle', '1');
const btn = await page.$('#mockHidBtn');
const bb = await btn.boundingBox();
await page.mouse.move(bb.x + 5, bb.y + 5); await page.mouse.down(); await wait();
check('button 3 held shows in fields table (changed row)', await page.evaluate(() => [...document.querySelectorAll('#hidFields tr.changed td')].some((td) => td.textContent === 'Button 3')));
check('changed bit is highlighted in the bit view', (await page.$$('#hidBits mark')).length === 1);
check('changed byte is highlighted in the log', /07/.test(await page.textContent('#hidLog li:first-child mark')) || (await page.$$('#hidLog li:first-child mark')).length === 1);
await page.mouse.up(); await wait();
check('nothing was sent to the joystick', await page.evaluate(() => { const c = window.demo.mocks.hid.devices[0].counts; return c.sendReport + c.sendFeatureReport + c.receiveFeatureReport === 0; }));
await shot('hid');
await shot('hid-live', '#hidFields');

// ---- 3. WebHID: the panel, explicit send and receive
await page.evaluate(() => window.demo.mocks.hid.pickNext(1));
await page.click('#hidAny');
await page.waitForFunction(() => /Panel with lights/.test(document.querySelector('#hidDevice').textContent));
check('output report id and length come from the descriptor', (await page.$eval('#hidSendId', (s) => s.options[0].textContent)) === 'id 0 (1 bytes)' && (await page.inputValue('#hidSendData')) === '00');
check('Send is locked until the confirm box is ticked', await page.isDisabled('#hidSend'));
await page.check('#hidConfirm');
await page.selectOption('#hidSendType', 'feature');
await page.fill('#hidSendData', '05');
await page.click('#hidSend');
await page.waitForFunction(() => document.querySelector('#hidResult').textContent.length > 0);
check('feature report sent', /^ok in \d+ ms: feature report 0 \[05\]/.test(await text('#hidResult')));
await page.click('#hidRecv');
await page.waitForFunction(() => /bytes:/.test(document.querySelector('#hidResult').textContent));
const recv = await text('#hidResult');
check('receive feature report: bytes and decoded fields', /1 bytes: 05/.test(recv) && /Vendor usage 0x0001 = on/.test(recv) && /Vendor usage 0x0003 = on/.test(recv), recv);
await page.selectOption('#hidSendType', 'output');
await page.fill('#hidSendData', '01 02');
await page.click('#hidSend');
await page.waitForFunction(() => /NotAllowedError/.test(document.querySelector('#hidResult').textContent));
check('error shows e.name, the call and the bytes', /NotAllowedError: .*\| call: device\.sendReport\(0, \[01 02\]\) \| bytes sent: 01 02/.test(await text('#hidResult')));
check('length warning in the session log', /says output report 0 is 1 bytes; sending 2/.test(await text('#log')));
await shot('hid-send', '#hidSendType');

// ---- 4. WebHID: a feature read that never answers
await page.goto(base + '?mock=1&hang=1#hid');
await page.waitForFunction(() => window.demo);
await page.evaluate(() => window.demo.mocks.hid.pickNext(1));
await page.click('#hidAny');
await page.waitForFunction(() => /Panel with lights/.test(document.querySelector('#hidDevice').textContent));
await page.click('#hidRecv');
await page.waitForFunction(() => /TimeoutError/.test(document.querySelector('#hidResult').textContent), null, { timeout: 8000 });
check('hanging feature read times out after 2 s with advice', /no answer in 2 s.*Close and reopen/.test(await text('#hidResult')));
await page.check('#hidConfirm');
await page.click('#hidSend');
await page.waitForFunction(() => /Refused/.test(document.querySelector('#hidResult').textContent));
check('the next request is refused while one is stuck', /receiveFeatureReport\(0\) has been waiting/.test(await text('#hidResult')));
await page.click('#hidReopen');
await wait(200);
await page.click('#hidSend');
await page.waitForFunction(() => /^ok/.test(document.querySelector('#hidResult').textContent));
check('Close and reopen clears the stuck request', /^ok in/.test(await text('#hidResult')));

// ---- 5. WebUSB: describe only, then step by step
await page.goto(base + '?mock=1#usb');
await page.waitForFunction(() => window.demo);
check('WebUSB tab shown from #usb', await page.isVisible('#panel-usb') && !(await page.isVisible('#panel-hid')));
await page.click('#usbPick');
await page.waitForFunction(() => /Vendor bulk device/.test(document.querySelector('#usbDevice').textContent));
check('chooser asked with no filters', await page.evaluate(() => JSON.stringify(window.demo.mocks.usb.requests.at(-1)) === '{"filters":[]}'));
await page.click('#usbDescribe');
const desc = await text('#usbDescription');
await page.click('button.copyText[data-copy="usbDescription"]');
await page.waitForFunction(() => window.demo.lastCopyText?.id === 'usbDescription');
check('Copy button on the USB description copies it', (await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))) === desc.trim());
check('describe: class, endpoints in words, vendor hint', /vendor specific/.test(desc) && /endpoint 3 IN \(address 0x83\): bulk/.test(desc) && /endpoint 4 OUT/.test(desc) && /Claim interface, then poll an IN endpoint/.test(desc));
check('describe did not open the device', await page.evaluate(() => window.demo.mocks.usb.devices[0].usbDevice.opened === false) && /not opened/.test(await text('#usbDevice')));
await page.click('#usbOpen');
await page.waitForFunction(() => /\bopen\b/.test(document.querySelector('#usbDevice').textContent) && !document.querySelector('#usbClaim').disabled);
await page.click('#usbSelectConfig'); await wait();
await page.click('#usbClaim');
await page.waitForFunction(() => /interface 0 claimed/.test(document.querySelector('#usbDevice').textContent));
check('IN endpoint list after claim', /3 IN bulk \(64 bytes\)/.test(await page.$eval('#usbInEp', (s) => s.textContent)));
await page.fill('#usbInterval', '20');
await page.click('#usbPollStart');
await wait(300);
check('silent device: polling waits, no packets', /waiting/.test(await text('#usbPollStatus')) && (await page.$$('#usbLog li')).length === 0);
check('transferOut locked until confirm', await page.isDisabled('#usbOutSend'));
await page.check('#usbConfirm');
await page.fill('#usbOutData', '01');
await page.click('#usbOutSend');
await page.waitForFunction(() => /bytes written/.test(document.querySelector('#usbOutResult').textContent));
check('transferOut ok', /status ok, 1 bytes written: 01/.test(await text('#usbOutResult')));
await page.waitForFunction(() => document.querySelectorAll('#usbLog li').length >= 3);
await page.click('#mockTurn');
await page.waitForFunction(() => { const c = document.querySelectorAll('#usbBytes .cell small'); return c.length >= 2 && Number(c[1].textContent) >= 1; });
const counts = await page.$$eval('#usbBytes .cell small', (s) => s.map((x) => Number(x.textContent)));
check('byte-change view: counter byte changes, pretend control byte changed, fixed byte never', counts[0] > 1 && counts[1] >= 1 && counts[3] === 0, JSON.stringify(counts));
check('poll status shows a rate', /per second/.test(await text('#usbPollStatus')));
await shot('usb-poll', '#usbPollStatus');
await page.click('#usbPollStop');
await page.waitForFunction(() => /Not polling/.test(document.querySelector('#usbPollStatus').textContent));
check('Stop ends the poll loop', true);
await page.selectOption('#usbPreset', 'deviceDescriptor');
await page.click('#ctlSend');
await page.waitForFunction(() => /status/.test(document.querySelector('#ctlResult').textContent));
check('GET_DESCRIPTOR device preset explained in words', /18 bytes: 12 01/.test(await text('#ctlResult')) && /vendor 0x1209 product 0x0001/.test(await text('#ctlResult')));
await page.selectOption('#usbPreset', 'configDescriptor');
await page.click('#ctlSend');
await page.waitForFunction(() => /configuration 1:/.test(document.querySelector('#ctlResult').textContent));
check('GET_DESCRIPTOR configuration lists interface and endpoints', /interface 0 alt 0: class 0xff/.test(await text('#ctlResult')) && /endpoint 3 IN \(address 0x83\): bulk/.test(await text('#ctlResult')));
await page.selectOption('#usbPreset', 'string2');
await page.click('#ctlSend');
await page.waitForFunction(() => /string:/.test(document.querySelector('#ctlResult').textContent));
check('string preset decodes text', /string: "Vendor bulk device \(mock\)"/.test(await text('#ctlResult')));
await shot('usb-control', '#usbPreset');
await page.click('#usbRelease'); await wait();
await page.click('#usbClose'); await wait();
check('release and close', /not opened/.test(await text('#usbDevice')));

// HID interface: claim refused with an explanation
await page.click('.mockPick[data-i="1"]');
await page.click('#usbPick');
await page.waitForFunction(() => /HID interface/.test(document.querySelector('#usbDevice').textContent));
await page.click('#usbOpen');
await page.waitForFunction(() => !document.querySelector('#usbClaim').disabled);
await page.click('#usbClaim');
await page.waitForSelector('#usbExplain:not([hidden])');
check('HID interface claim refused, explained', /SecurityError/.test(await text('#usbExplain')) && /WebHID tab/.test(await text('#usbExplain')));

// ---- 6. Gamepad
await page.click('#tab-gamepad');
await page.waitForSelector('#pads .pad h4');
check('gamepad card: id, ids, mapping', /Lever controller \(mock\)/.test(await text('#pads')) && /vendor 0x1209 product 0x0002/.test(await text('#pads')) && /none \(device order\)/.test(await text('#pads')));
check('axes as bars and buttons as chips', (await page.$$('#pads .axis')).length === 5 && (await page.$$('#pads .btn')).length === 12);
await page.click('#padRecord');
await page.$eval('#mockPadAxis', (el) => { el.value = '80'; el.dispatchEvent(new Event('input')); });
await wait(200);
await page.click('#padRecord');
check('record moves names axis 2', /^Axis 2 changed most/.test(await text('#padRecordResult')), await text('#padRecordResult'));
await page.click('.mockPadHat[data-dir="2"]');
await page.waitForFunction(() => /hat\? right/.test(document.querySelector('#pads').textContent));
check('hat axis read as a direction', true);
const b5 = await (await page.$('#mockPadBtn')).boundingBox();
await page.mouse.move(b5.x + 5, b5.y + 5); await page.mouse.down();
await page.waitForFunction(() => document.querySelectorAll('#pads .btn.down').length === 1);
check('held button lights up', (await text('#pads .btn.down')) === '5');
await shot('gamepad');
await page.mouse.up();

// ---- 7. Web Serial
await page.click('#tab-serial');
await page.selectOption('#serBaud', '9600');
await page.click('#serConnect');
await page.waitForFunction(() => /ready at 9600 baud/.test(document.querySelector('#serLog').textContent));
await page.fill('#serLine', 'ping');
await page.press('#serLine', 'Enter');
await page.waitForFunction(() => /echo: ping/.test(document.querySelector('#serLog').textContent));
check('serial greeting and echo', true);
await shot('serial');
await page.click('#serDisconnect');

// ---- 8. Which tab?, Copy report, Download log
await page.click('#tab-help');
check('which-tab flowchart', /Not in the WebHID chooser/.test(await text('#panel-help')));
await shot('help');
await page.click('#copyReport');
await page.waitForFunction(() => window.demo.lastCopy);
const copied = await page.evaluate(() => window.demo.lastCopy);
const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
check('Copy report bundles browser, devices and log', /== This browser/.test(copied) && /== WebHID/.test(copied) && /== WebUSB\n.*HID interface/.test(copied) && /== Gamepad API\ngamepad 0/.test(copied) && /== Web Serial\nSerial: closed/.test(copied) && /== Session log/.test(copied));
check('Copy report reached the clipboard', clip === copied);
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#downloadLog')]);
check('Download log saves a .txt', /^usb-tester-log-.*\.txt$/.test(download.suggestedFilename()));

// ---- claimed interface whose current alternate lists no endpoints (seen on Chrome for macOS)
await page.goto(base + '?mock=1&alt=empty#usb');
await page.waitForFunction(() => window.demo);
await page.click('#usbPick'); await wait();
await page.click('#usbOpen');
await page.waitForFunction(() => !document.querySelector('#usbClaim').disabled);
await page.click('#usbSelectConfig'); await wait();
await page.click('#usbClaim');
await page.waitForFunction(() => /interface 0 claimed/.test(document.querySelector('#usbDevice').textContent));
check('empty current alternate: IN list falls back to the descriptor', /3 IN bulk \(64 bytes\)/.test(await page.$eval('#usbInEp', (s) => s.textContent)));
check('empty current alternate: OUT list falls back too', /4 OUT bulk/.test(await page.$eval('#usbOutEp', (s) => s.textContent)));

// ---- Send a sequence and IN frames, with the pretend framed knob box (&device=framed)
await page.goto(base + '?mock=1&device=framed#usb');
await page.waitForFunction(() => window.demo);
await page.click('#usbPick');
await page.waitForFunction(() => /Framed knob box/.test(document.querySelector('#usbDevice').textContent));
check('&device=framed: the chooser gives the framed knob box', true);
await page.click('#usbOpen');
await page.waitForFunction(() => !document.querySelector('#usbClaim').disabled);
await page.click('#usbSelectConfig'); await wait();
await page.click('#usbClaim');
await page.waitForFunction(() => /interface 0 claimed/.test(document.querySelector('#usbDevice').textContent));
check('framed box: OUT endpoint 4 with 16-byte packets', /4 OUT bulk \(16 bytes\)/.test(await page.$eval('#usbOutEp', (s) => s.textContent)));
check('sequence buttons locked until the confirm box is ticked', await page.isDisabled('#usbSeqAll') && await page.isDisabled('#usbSeqRepeat') && await page.isDisabled('#usbSeqStop'));
await page.fill('#usbInterval', '5');
await page.check('#usbFrameDecode');
await page.click('#usbPollStart');
await page.check('#usbConfirm');
const box = () => page.evaluate(() => { const b = window.demo.mocks.usb.devices[2]; return { out: b.outLog.map((o) => ({ hex: Array.from(o.bytes, (x) => x.toString(16).padStart(2, '0')).join(' '), at: o.at })), seen: { ...b.framed.seen, frames: undefined } }; });
await page.fill('#usbSeqText', '# too long\n00 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f 10');
await page.click('#usbSeqAll');
await page.waitForFunction(() => /Line 2 has 17 bytes/.test(document.querySelector('#usbSeqResult').textContent));
check('a line longer than the packet size is refused, nothing sent', /packets are 16 bytes/.test(await text('#usbSeqResult')) && (await box()).out.length === 0);
await page.selectOption('#usbSeqExample', 'knobster-v2');
const loaded = await page.inputValue('#usbSeqText');
check('Load example fills the box (marker, comments, 9 lines)', /# Hello, then wait for the reply on IN 3\n03 FF 01 01\n03 FF 01 16/.test(loaded) && /# repeat-from-here/.test(loaded) && /09 FF 07 04 01 01 02 02 03 02/.test(loaded) && /FF 02 0D 04/.test(loaded) && (await box()).out.length === 0);
await page.click('#usbSeqAll');
await page.waitForFunction(() => /Done \(all sent\)\. 9 packet/.test(document.querySelector('#usbSeqResult').textContent));
let b1 = await box();
const gaps = b1.out.slice(1).map((o, i) => o.at - b1.out[i].at);
check('Send all once: 9 packets in order, zero-padded to 16 bytes, about 20 ms apart',
  b1.out.length === 9 && b1.out[0].hex === '03 ff 01 01 00 00 00 00 00 00 00 00 00 00 00 00' && b1.out[8].hex.startsWith('09 ff 07 04 01 01 02 02 03 02 00') && gaps.every((g) => g >= 15), JSON.stringify(gaps));
check('every packet sent is in the session log as hex', /device\.transferOut\(4, \[03 ff 01 01 00 00 00 00 00 00 00 00 00 00 00 00\]\) ok in \d+ ms.*\(sequence line \d+\)/.test(await text('#log')) && (await text('#log')).match(/\(sequence line \d+\)/g).length === 9);
await page.waitForFunction(() => /frame: 02 00 00 00 00 00 00 02/.test(document.querySelector('#usbFrames').textContent));
check('IN frames: count lines and the reply frame joined across packets', /count 6: ff 08 02 00 00 00/.test(await text('#usbFrames')) && /IN frame: 02 00 00 00 00 00 00 02/.test(await text('#log')));
await page.waitForFunction(() => /frame: 0b 00/.test(document.querySelector('#usbFrames').textContent) && /frame: 0d 04/.test(document.querySelector('#usbFrames').textContent));
check('IN frames: pretend turn and button frames decoded after set-up', true);
check('Repeat every defaults to 100 ms', (await page.inputValue('#usbSeqEvery')) === '100');
await page.fill('#usbSeqEvery', '30');
const pollBefore = await page.evaluate(() => window.demo.usb.poll?.stats.packets ?? -1);
await page.click('#usbSeqRepeat');
await page.waitForFunction(() => /Repeating, round 3/.test(document.querySelector('#usbSeqResult').textContent));
check('Stop is enabled while repeating, sends are locked', !(await page.isDisabled('#usbSeqStop')) && await page.isDisabled('#usbSeqAll'));
const pollDuring = await page.evaluate(() => window.demo.usb.poll?.stats.packets ?? -1);
await page.click('#usbSeqStop');
await page.waitForFunction(() => /Done \(Stop clicked\)/.test(document.querySelector('#usbSeqResult').textContent));
const b2 = await box();
const rep = b2.out.slice(9).map((o) => o.hex.slice(0, 11));
check('Repeat: hello and 16 once, then only the set-up lines loop',
  rep.filter((h) => h === '03 ff 01 01').length === 1 && rep.filter((h) => h === '03 ff 01 16').length === 1 && rep.filter((h) => h.startsWith('07') || h.startsWith('09')).length >= 14 && rep[0] === '03 ff 01 01' && rep[1] === '03 ff 01 16', rep.join(' | '));
check('polling kept running during Repeat', pollBefore >= 0 && pollDuring > pollBefore && /polling/.test(await text('#usbDevice')), `${pollBefore} -> ${pollDuring}`);
await wait(200);
check('Stop: nothing more is sent', (await box()).out.length === b2.out.length);
await shot('usb-sequence', '#usbSeqText');
await page.click('#usbSeqRepeat');
await page.waitForFunction(() => /Repeating/.test(document.querySelector('#usbSeqResult').textContent));
await page.uncheck('#usbConfirm');
await page.waitForFunction(() => /Done \(the "I understand" box was unticked\)/.test(document.querySelector('#usbSeqResult').textContent));
const n3 = (await box()).out.length; await wait(150);
check('unticking the confirm box stops Repeat and locks the buttons', (await box()).out.length === n3 && await page.isDisabled('#usbSeqRepeat'));
await page.click('#usbPollStop');

// ---- 9. without pretend devices, and phone width
await page.goto(base);
await page.waitForFunction(() => window.demo);
check('real mode: no banner, page loads', !(await page.isVisible('#mockBanner')) && /Secure context/.test(await text('#caps')));
await page.setViewportSize({ width: 390, height: 800 });
await page.goto(base + '?mock=1#usb');
await page.waitForFunction(() => window.demo);
check('phone: no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= 392), String(await page.evaluate(() => document.documentElement.scrollWidth)));

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
