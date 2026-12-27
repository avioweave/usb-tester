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
