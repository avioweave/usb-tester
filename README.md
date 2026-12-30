<a href="https://avioweave.github.io/"><img src="https://avioweave.github.io/brand/avioweave-icon-rounded.svg" width="32" height="32" alt="AvioWeave" align="left"></a>

# AvioWeave USB Tester

<img src="icon.svg" width="72" height="72" alt="icon" align="right">


![AvioWeave USB Tester: From browser to cockpit](docs/social-preview-640.jpg)

AvioWeave USB Tester. Part of the AvioWeave family of browser-based flight simulator peripherals. AvioWeave is a
collection of open-source libraries that connects physical flight simulator hardware to web browsers, enabling
cross-platform cockpit integration without manufacturer-specific desktop software.

**See the family together:** [AvioWeave Sim](https://github.com/avioweave/sim) is a browser sim where you drive and fly a real county (Warren County, Virginia). Live demo: https://avioweave.github.io/sim/ All AvioWeave libraries: https://github.com/avioweave and https://avioweave.github.io/

**Live demo: <https://avioweave.github.io/usb-tester/>** (open it in Chrome or Edge on a computer; add
`?mock=1` to try it with pretend devices).

This is the workbench the rest of the family is built on. Plug in any USB device, open one web page, and find out
what the device is, how it describes itself, and what it says when you press, turn or move things on it. When a
device does something unexpected, **Copy report** puts everything the page learned on the clipboard as plain text,
ready to paste into a chat or an issue. One page, four tabs, one for each way a web page can reach USB hardware:

| Tab | Browser API | Good for |
| --- | --- | --- |
| **WebHID** | [WebHID](https://wicg.github.io/webhid/) | Game controllers, joysticks, lever boxes, panels with lights and buttons: anything that calls itself a HID (human interface device) |
| **WebUSB** | [WebUSB](https://wicg.github.io/webusb/) | Devices that are *not* HID: "vendor specific" devices with bulk endpoints, custom firmware, anything WebHID can't list |
| **Gamepad** | [Gamepad API](https://w3c.github.io/gamepad/) | The quickest "does it work at all?" check for game controllers; works in every major browser |
| **Web Serial** | [Web Serial](https://wicg.github.io/serial/) | Arduino-style boards and USB-serial adapters that print text lines |

Plain JavaScript modules, no dependencies, no build step. The library under `src/` works without the demo page, so
other AvioWeave projects can reuse the descriptor decoding, the careful one-request-at-a-time device access and the
mocks.

> Status: 0.1.7. New: **Ignore axis wiggles under N %** (default 1 %) keeps the live log readable for sticks with very
> fine axes that jitter on their own; buttons and hats are always listed. From 0.1.6: a **Copy** button above "What the device says about itself" (WebHID) and above the
> WebUSB description copies just that text, for pasting into a chat. From 0.1.5, on the WebUSB tab: **Send a sequence** lets you type several packets, one per line, and send
> them all once or over and over until you click Stop, while polling keeps reading the replies. A new **IN frames**
> view shows just the data bytes of each received packet and can split a stream of `FF`-framed messages, even when
> one message is spread over two packets. **Load example** fills the box with the Knobster V2 start-up messages
> (from facts in Sim Innovations' own library); they are not yet tried on a real knob. 0.1.4 fixed empty endpoint
> lists on real WebUSB devices. Tested with the pretend devices (unit tests and a browser test of every tab).
> **WebHID tab used on one real device** (macOS + Chrome): a USB lever box, "FlightSimStuff Controller"
> (`04d8:e7e5`), was found, its description read, and every control mapped from the raw reports. **WebUSB
> on a real vendor-specific knob box** (Knobster, `16d0:0e8a`, macOS + Chrome): Describe only, open, select
> configuration, claim and polling all work, and 0.1.4's fix made its endpoint list show up (see Tested hardware).
> The Gamepad and Web Serial tabs are not yet tested on real hardware. See
> [Probing your first devices](#probing-your-first-devices).

## About the name

Avio represents aviation, while Weave represents both the World Wide Web and the interconnection of individual
cockpit components into a unified experience.

## Which tab do I need?

1. **Is it a game controller** (joystick, throttle, levers, pedals, gamepad)? Start with **Gamepad**: if it moves
   there, it works. Then use **WebHID** to see exactly how it describes its axes, hat switch and buttons.
2. **Is it a panel with lights or a display?** Use **WebHID**. Lights are usually an *output* or *feature* report;
   the descriptor tells you which one, its report id and how many bytes it takes.
3. **It's not in the WebHID chooser**, or someone says "it's not a HID device"? Use **WebUSB**: *Describe only*
   first, then Open, Claim interface, and poll an IN endpoint.
4. **An Arduino-style board that prints text?** Use **Web Serial**.
5. **Not sure?** WebUSB's *Describe only* lists every interface of the device and says which tab fits each one. It
   opens nothing and sends nothing.

## What each tab does

### WebHID

- **Pick a device** with no filter (*Any HID device*) or a quick filter: game controllers, joysticks, gamepads,
  simulation controls (usage page 0x02), or common vendor-defined pages (0xFF00 and friends). *Already allowed*
  reopens a device without the chooser.
- **What the device says about itself**: the whole collections tree, with usage pages and usages in plain words
  ("Generic Desktop / Joystick", "Hat switch", "Button 1 to Button 12", "Vendor usage 0x0001"), every input, output
  and feature report with its report id and byte size, and every item with its bit range, PADDING versus data,
  logical minimum and maximum, and a note on hat switches.
- **Live input**: every input report as hex with the changed bytes highlighted, the decoded fields (only the ones
  that changed, or all of them), a *Fields now* table, and a bit-by-bit view of the last report with the changed bits
  highlighted. That last view is how you find "which bit is this switch?" on a device with a vague descriptor.
- **Send and receive**, only when you click: send an output report (`sendReport`) or a feature report
  (`sendFeatureReport`) with hex you type; the report ids and the expected length come from the descriptor, and the
  data box starts as that many zero bytes. *Receive feature report* (`receiveFeatureReport`) is a separate button
  with a warning (see Safety).

### WebUSB

1. **Pick a USB device** (no filters: every USB device the browser can see), then **Describe only (don't open)**:
   device, configuration, interface, alternate setting and endpoint descriptors in plain words: class names ("vendor
   specific", "HID", "communications"), endpoint number, direction (IN = device to computer), transfer type (bulk,
   interrupt, isochronous) and packet size, plus hints about which tab fits each interface.
2. **Open, Select configuration, Claim interface** as separate buttons, plus Select alternate, Release interface and
   Close. If claiming fails, the page explains why in plain words (see [Per-OS notes](#per-os-notes)).
3. **Poll an IN endpoint**: a `transferIn` loop on a bulk or interrupt endpoint with Start and Stop, a length, and a
   rate limit ("at most every N ms"). The byte view shows the last packet with a counter under each byte: how many
   times that byte has changed so far. Turn a knob and watch which counter climbs. A silent device just shows
   "waiting".
4. **Control request**: a form for `controlTransferIn`/`controlTransferOut` (type standard/class/vendor, recipient,
   request, value, index, and a length or hex data) with presets for the standard requests GET_DESCRIPTOR (device,
   configuration, string 0 to 3), GET_STATUS and GET_CONFIGURATION. Descriptor answers are decoded in words.
5. **Send bytes to an OUT endpoint** with `transferOut`: type whatever bytes you want to send. Nothing is ever sent
   on its own.
   - **Send a sequence**: a box with one packet per line, as hex. `#` starts a comment, on its own line or after the
     bytes. Each line is filled with zeros up to the endpoint's packet size, and a line that is too long is refused
     with its line number. **Send all once** sends every line in order, about 20 ms apart. **Repeat** sends one line
     every N ms (100 by default) over and over until **Stop**. If the box has a `# repeat-from-here` line, Repeat
     sends the lines above it once and loops only the lines below it. Every packet sent is in the session log, and
     polling (step 3) keeps running at the same time.
   - **Load example** fills the box; it sends nothing. The one example is the Knobster V2 start-up (see
     [A vendor-specific knob box](#a-vendor-specific-knob-box-not-hid)).

**IN frames** (under step 3) is a helper view of the packets polling reads. Many devices start each packet with a count
byte (how many data bytes follow); when a packet looks like that, the view shows just the data bytes. Tick **Decode
FF-framed stream** if those bytes are messages written as `FF`, length, payload (an `FF` inside a payload is sent
twice): the view joins bytes across packets and lists each whole message, also in the session log.

Control OUT requests, `transferOut` and Send a sequence stay locked until you tick **I understand this sends data to
the device**; unticking it stops a running Repeat.

### Gamepad

Every connected controller with its id string (and the vendor and product ids inside it, when the browser includes
them), its mapping ("standard" means the browser rearranged the buttons into the usual order; none means the device's
own order), live axes as bars, buttons as chips, and hats as reported: a d-pad on buttons 12-15 for standard
mappings, or an extra axis that jumps in steps and sits just above 1 (about 1.29) when centered. **Record moves**
answers "which axis is this lever?": click Start, move one control, click Stop.

### Web Serial

Pick a speed (baud), connect, read lines as they arrive, send a line with the line ending of your choice. Text that
never ends in a newline (a prompt, for example) still shows up after a short pause.

### On every tab

- **Capability check** at the top: browser and system, secure context, and which of the four APIs exist here.
- **Session log** at the bottom: every call the page made, with times, results and errors. **Download log** saves it
  as a .txt file. **Copy report** bundles the browser line, each tab's device ids and descriptors, the last input
  reports or packets, and the last 80 log lines.
- **Pretend devices** with `?mock=1`: a lever controller and a panel with lights (WebHID), a vendor-specific bulk
  device that stays silent until you send it something, plus a device with a HID interface (WebUSB), a game
  controller with a hat (Gamepad) and an echoing serial port. Every chooser hands out a pretend device, a dashed bar
  on each tab moves its controls, and nothing touches real hardware. `&hang=1` makes the pretend panel never answer
  feature requests, so you can see the timeout handling; `&claim=fail` makes WebUSB claims fail like a driver-owned
  interface. `&device=framed` makes the WebUSB chooser give a pretend framed knob box: it answers a hello message
  with a made-up reply and, after any set-up message, sends pretend turn and button messages, so you can try Send a
  sequence and IN frames without hardware.

## Probing your first devices

Quit any other program that uses the device first (the maker's app, a flight simulator), and use Chrome. If
something fails, click **Copy report** and paste the text.

### A vendor-specific knob box (not HID)

Written with the **Sim Innovations Knobster** in mind (not made, endorsed or supported by Sim Innovations; the name
only says which hardware this was tried with). Public sources say it enumerates as USB `16d0:0e8a` with device class
`ff` (vendor specific), one interface with a bulk OUT endpoint 4 and a bulk IN endpoint 3 (address `0x83`), 16-byte
packets, no HID interface, and that it stays silent until the computer sends it a start-up message
([linux-hardware.org](https://linux-hardware.org/?id=usb%3A16d0-0e8a);
[AeroCommons](https://aerocommons.org/articles/2026-10-14-knobster-zero-events-linux-efis/), facts only). The
start-up messages in **Load example** come from facts in Sim Innovations' own
[libknobster](https://github.com/SimInnovations/libknobster) library, whose README says "There is no license in
place. You can use this software as you please." (see White room). They have not been tried on a real knob yet.

1. **WebUSB tab, Pick a USB device**, choose the knob, then **Describe only (don't open)**. Check: vendor `0x16d0`
   product `0x0e8a`, class `0xff vendor specific`, interface 0 with endpoint 3 IN bulk and endpoint 4 OUT bulk.
2. **Open**, **Select configuration** (1), **Claim interface** (0). A vendor-specific interface has no macOS driver,
   so the claim should work; if it fails, the page says why.
3. **Poll**: pick endpoint 3, length 16 (or the packet size shown), at most every 50 ms, **Start polling**. Turn and
   push the knob. If the status stays "waiting", the device is waiting to be spoken to first, as reported.
4. **Start-up messages** (step 5, Send a sequence): tick **I understand this sends data to the device**, pick
   endpoint 4, and in **Load example** pick *Knobster V2 start-up*. With polling still running and **Decode
   FF-framed stream** ticked, click **Send all once**. A reply should show in IN frames as a message starting `02`.
   Then click **Repeat** (it keeps re-sending the set-up lines about every 100 ms, the way the maker's library does),
   turn and push the knob, and watch IN frames for messages starting `0b`, `0c` (turns), `0d` and `0e` (button).
   Click **Stop** when done.
5. Click **Copy report** and paste it back. That settles what the browser sees, whether the interface can be claimed
   on this computer, and whether the start-up messages wake the knob.

### A USB lever box (a plain HID game controller)

1. **Gamepad tab**: move a lever. The controller appears with its id string and live bars. Use **Record moves** for
   each lever and the hat switch to note which axis is which.
2. **WebHID tab, Joysticks** (or *Any HID device*), pick it. Check the collections tree: axes (X, Y, Z, Rx ...) with
   their bit sizes and logical range, the hat switch, the buttons, and any padding.
3. Move each lever and the hat: the *Fields now* table and the bit view show exactly which bits move. There is
   nothing to send to a lever box, so leave *Send and receive* alone.
4. **Copy report** and paste it back.

## Safety

- The page sends nothing unless you click a button that says so. Opening a HID device only listens. *Describe only*
  opens nothing. WebUSB writes need the "I understand" box.
- **One request at a time** per device, with a **2 second timeout**. Chrome queues a device's requests one after
  another, so if one request never gets an answer, everything sent after it would queue behind it. The page refuses
  a second request while one is out, reports a request with no answer after 2 s as stuck, and offers **Close and
  reopen**. Errors always show `e.name`, the exact call, and the bytes sent.
- **Receive feature report can stall a device.** On a real AvioWeave switch panel on macOS Chrome, a feature read
  that failed left the panel ignoring every later request until it was unplugged and plugged back in. Read feature
  reports last, and replug if requests start timing out. A stalled device stays stalled across page reloads.
- Random bytes can change a device's settings or, rarely, put it into a firmware-update mode. Send what you
  understand, and prefer the maker's documentation.

## Per-OS notes

**All systems.** WebHID, WebUSB and Web Serial need Chrome or Edge on a computer and a secure context
(`https://...` or `http://localhost`). Safari and Firefox have none of the three; only the Gamepad tab works there.
Chrome will not let WebUSB claim *protected* interface classes (HID, audio, video, mass storage, smart card,
wireless controller): those come back as `SecurityError`, and HID devices belong on the WebHID tab.

**macOS.** No drivers or settings needed for WebHID or Web Serial. For WebUSB, the system's kernel drivers claim
some interfaces (HID, audio, serial, and any maker driver) as soon as the device is plugged in, and a web page can't
take them away: `claimInterface` then fails with `NetworkError` ("Unable to claim interface"). Quit the maker's app
and replug; if it still fails, that interface is off limits from Chrome on this Mac. A vendor-specific interface
without a driver usually claims fine. USB-C hubs work; a device that wedges stays wedged until replugged.

**Windows.** WebHID and Web Serial work with the built-in drivers. WebUSB can only claim interfaces that use the
**WinUSB** driver. Devices made for WebUSB declare it themselves; for others the maker may ship a WinUSB driver, or a
tool such as Zadig can bind WinUSB to the device (that replaces the maker's driver for that device, so its own app
may stop working until you switch back).

**Linux.** Your user needs permission to open the device node. Add a udev rule with the device's vendor and product
id (shown by *Describe only* or `lsusb`), then reload the rules and replug:

```sh
# /etc/udev/rules.d/70-avioweave.rules  (example ids: 16d0:0e8a; use your device's)
SUBSYSTEM=="usb", ATTR{idVendor}=="16d0", ATTR{idProduct}=="0e8a", MODE="0660", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="16d0", ATTRS{idProduct}=="0e8a", MODE="0660", TAG+="uaccess"
```

```sh
sudo udevadm control --reload-rules && sudo udevadm trigger
```

If a kernel driver is bound to the interface you want (for example `usbhid` or `cdc_acm`), WebUSB can't claim it;
use the WebHID or Web Serial tab for those.

## Try the demo locally

Serve the folder with any static web server (relative paths, no build):

```sh
python3 -m http.server 8000     # then open http://localhost:8000/   (or http://localhost:8000/?mock=1)
```

`#hid`, `#usb`, `#gamepad`, `#serial` and `#help` at the end of the address open that tab.

## Install

The package name is **`@avioweave/usb-tester`**. It is plain ES modules with no build step, so you can
also copy the `src/` folder into your project, or install straight from GitHub (it is not on the npm registry):

```sh
npm install github:avioweave/usb-tester
```

```js
import { HidTester, UsbTester, describeHidDevice, SessionLog } from '@avioweave/usb-tester';

const log = new SessionLog();
const hid = new HidTester({ hid: navigator.hid, log });
button.onclick = async () => {                       // choosers need a click
  await hid.request('joystick');                      // or 'any', 'controllers', 'vendor', or your own filter list
  console.log(describeHidDevice(hid.device));
  hid.addEventListener('input', (e) => console.log(e.detail.hex, e.detail.changedFields));
};
```

## API in short

- `HidTester({ hid, log, timeoutMs })`: `request(filters)`, `allowed()`, `select(device)`, `send('output' |
  'feature', reportId, bytes)`, `receiveFeature(reportId)`, `expectedLength(type, id)`, `report()`, `close()`,
  `reopen()`; events `select`, `input` `{ reportId, bytes, hex, decoded, changedBits, changedFields }`, `request`,
  `close`, `disconnect`. `HID_FILTERS` holds the quick filters.
- `UsbTester({ usb, log, os, timeoutMs })`: `request()`, `allowed()`, `select(device)`, `describe()`, `open()`,
  `selectConfiguration(n)`, `claimInterface(n)` (failed claims carry `explain`), `selectAlternate(n, alt)`,
  `releaseInterface(n)`, `clearHalt(dir, ep)`, `control(setup)`, `transferOut(ep, bytes, { note })`,
  `startPoll({ endpointNumber, length, intervalMs })`, `stopPoll()`, `report()`, `close()`; events `packet`,
  `pollstop`, `state`, `request`, `select`, `disconnect`.
- Sequences and frames: `parseSequence(text, packetSize)` (one hex packet per line, `#` comments, zero padding,
  `repeatFrom` after a `# repeat-from-here` line), `padPacket(bytes, size)`, `SequenceRunner({ send })` with
  `sendAll(packets, { gapMs })`, `repeat(packets, { everyMs, from })`, `stop()` and events `sent`, `done`;
  `countedData(packet)` ([count][data...] or null), `FrameDecoder` (`push(bytes)` returns whole `FF`, length, payload
  frames, joined across packets, doubled `FF` undone), `encodeFrame(payload)`.
- `SerialTester({ serial, log })`: `connect({ baudRate })`, `sendLine(text, ending)`, `disconnect()`, `report()`;
  event `line`.
- Gamepad helpers: `snapshot`, `parseGamepadId`, `hatFromAxis`, `dpadFromButtons`, `MoveRecorder`,
  `describeGamepads`.
- Descriptor helpers: `reportLayouts`, `decodeReport`, `describeHidDevice`, `layoutSummary`, `hatDirection`,
  `usageName`, `pageName` (HID); `describeUsbDevice`, `parseDescriptors`, `explainDescriptorBytes`,
  `CONTROL_PRESETS`, `explainClaimError` (USB).
- Plumbing: `RequestLane` (one request at a time with a timeout), `SessionLog`, `parseHex`/`toHex`,
  `capabilities`, `buildReport`.
- Mocks: `createMockHid`, `createMockUsb`, `createMockGamepads`, `createMockSerial`.

## How it works

Every USB device describes itself with standard **descriptors** (USB 2.0 specification, chapter 9): a device
descriptor with its ids and class, then configurations, interfaces and endpoints. Chrome reads them when the device
is plugged in, which is why *Describe only* can show them without opening anything. A HID device also carries a
**report descriptor**, a small table that says "report 0 is 9 bytes: four 12-bit axes, a 4-bit hat switch, 4 bits of
padding, 12 one-bit buttons, 4 more bits of padding". Chrome parses it and hands it to the page as
`HIDDevice.collections`; `src/hid-descriptor.js` walks that tree into a flat list of fields with bit offsets and
decodes every report with it. Nothing in the tester is specific to one product (apart from the one example in Load example, which only fills a
box): it reads whatever the device says.

Files: `src/hex.js` (typing and showing bytes), `hid-usages.js` (names from the HID Usage Tables),
`hid-descriptor.js`, `hid-session.js`, `usb-descriptor.js`, `usb-session.js`, `gamepad-watch.js`,
`sequence.js` (Send a sequence and IN frames), `serial-session.js`, `request-lane.js`, `session-log.js`, `report.js`,
`mock.js`. Demo: `index.html` and `demo/` (one module per tab, plus `sequence-examples.js`).

## Tested hardware

| Device | System | Status |
| --- | --- | --- |
| Vendor-specific knob box (Sim Innovations Knobster, `16d0:0e8a`) | macOS + Chrome, WebUSB (0.1.4) | **Works.** Describe only: descriptors read; confirmed vendor specific (interface class 0xff, not HID) with bulk endpoints IN 0x83 / OUT 0x04 and 16-byte packets. Open, select configuration 1 and claim interface 0 succeed; the endpoint list shows endpoint 3 IN bulk 16 bytes; polling `transferIn(3, 16)` every 50 ms runs. The knob sends nothing (0 packets) while both knobs are turned and the top knob pressed, with nothing sent to it: consistent with it waiting for a start-up message. |
| USB lever box, "FlightSimStuff Controller" (`04d8:e7e5`) | macOS + Chrome, WebHID tab | **Works.** Found in the WebHID chooser; its description read as buttons plus five 16-bit axes (0..1023); its raw reports, about one per millisecond, were used to map every control. |
| WebUSB open, select configuration, claim and polling | macOS + Chrome | **Works** on a real vendor-specific device (the knob box above). Sending (transferOut, control transfers) not tried on real hardware. |
| Gamepad and Web Serial tabs | any | **Not yet tested on real hardware.** |
| Pretend devices (`?mock=1`) | Chromium (Playwright), Node | Unit tests and browser test pass |

## White room and sources

Only public specifications, documentation and facts were used. No code was copied. No GPL-licensed code was read:
a GPL project also holds the knob box's start-up messages, and we did not open it. The one built-in example, the
Knobster V2 start-up in Send a sequence, lists facts (bytes, order and timing) read from Sim Innovations' own
[libknobster](https://github.com/SimInnovations/libknobster), whose README says "There is no license in place. You
can use this software as you please."; none of its code is copied, and nothing from the libusb library bundled with
it was used. The example only fills the box; it is never sent unless you click a send button. We did not reverse
engineer any other maker's software, drivers or firmware. The pretend devices' descriptors are made up; the pretend vendor device uses the
[pid.codes](https://pid.codes/) test ids `0x1209:0x0001`.

- W3C/WICG: [WebHID API](https://wicg.github.io/webhid/), [WebUSB API](https://wicg.github.io/webusb/) (including its
  protected interface classes), [Gamepad](https://w3c.github.io/gamepad/), [Web Serial API](https://wicg.github.io/serial/).
- USB-IF: [USB 2.0 Specification](https://www.usb.org/document-library/usb-20-specification) chapter 9 (standard
  requests and descriptors), [Defined Class Codes](https://www.usb.org/defined-class-codes),
  [Device Class Definition for HID 1.11 and HID Usage Tables](https://www.usb.org/hid).
- Chrome for Developers: [Connecting to uncommon HID devices](https://developer.chrome.com/docs/capabilities/hid),
  [Access USB Devices on the Web](https://developer.chrome.com/docs/capabilities/usb),
  [Read from and write to a serial port](https://developer.chrome.com/docs/capabilities/serial).
- Knob box facts: [linux-hardware.org device 16d0:0e8a](https://linux-hardware.org/?id=usb%3A16d0-0e8a) (ids,
  class) and [AeroCommons bench article](https://aerocommons.org/articles/2026-10-14-knobster-zero-events-linux-efis/)
  (article text CC BY-NC-SA 4.0; facts only: vendor class, bulk endpoints, packet size, silent until spoken to).
- Lessons from the AvioWeave switch, multi and radio panel libraries (feature reads that stall a device, one request
  in flight, 2 s timeouts, errors with the exact call).

## Tests

```sh
npm test                                        # = node --test test/: the library against the mocks
python3 -m http.server 18791                    # in another terminal, then:
node test/browser-demo.mjs http://127.0.0.1:18791/ [screenshot-dir]
                                                # every tab with real clicks on the pretend devices
                                                # (needs Playwright; NODE_PATH works for a shared install)
```

## License

MIT, see [LICENSE](LICENSE).
