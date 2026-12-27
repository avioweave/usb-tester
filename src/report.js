// report.js - what this browser can do, and the "Copy report" text that bundles everything learned.

/** Browser name and version from a user agent string (good enough for a bug report, not for feature checks). */
export function browserHint(ua = '') {
  const m = /Edg\/([\d.]+)/.exec(ua) || null;
  if (m) return `Edge ${m[1]}`;
  const pairs = [[/OPR\/([\d.]+)/, 'Opera'], [/Firefox\/([\d.]+)/, 'Firefox'], [/Chrome\/([\d.]+)/, 'Chrome'], [/Version\/([\d.]+).*Safari/, 'Safari']];
  for (const [re, name] of pairs) { const x = re.exec(ua); if (x) return `${name} ${x[1]}`; }
  return ua ? 'unknown browser' : 'no user agent';
}

/** Operating system hint: 'macOS', 'Windows', 'Linux', 'ChromeOS', 'Android', 'iOS' or 'unknown'. */
export function osHint(ua = '', platform = '') {
  const s = `${platform} ${ua}`;
  if (/Android/i.test(s)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(s)) return 'iOS';
  if (/CrOS/i.test(s)) return 'ChromeOS';
  if (/Mac/i.test(s)) return 'macOS';
  if (/Win/i.test(s)) return 'Windows';
  if (/Linux/i.test(s)) return 'Linux';
  return 'unknown';
}

/**
 * Which device APIs exist here. `nav` is navigator (or a test double), `secure` is window.isSecureContext.
 * Returns { hid, usb, serial, gamepad, secure, browser, os, notes: [plain sentences] }.
 */
export function capabilities(nav = {}, secure = false) {
  const ua = nav.userAgent || '';
  const caps = {
    hid: !!nav.hid, usb: !!nav.usb, serial: !!nav.serial, gamepad: typeof nav.getGamepads === 'function',
    secure: !!secure, browser: browserHint(ua), os: osHint(ua, nav.userAgentData?.platform || nav.platform || ''),
  };
  const notes = [];
  if (!caps.secure) notes.push('This page is not a secure context: WebHID, WebUSB and Web Serial only work over https:// or http://localhost.');
  if (!caps.hid && !caps.usb && !caps.serial) notes.push('No WebHID, WebUSB or Web Serial here. Safari and Firefox do not offer them; use Chrome or Edge on a computer. The Gamepad tab still works.');
  else if (!caps.hid || !caps.usb || !caps.serial) notes.push(`Missing here: ${[!caps.hid && 'WebHID', !caps.usb && 'WebUSB', !caps.serial && 'Web Serial'].filter(Boolean).join(', ')}.`);
  if (caps.os === 'Android') notes.push('Android Chrome has WebUSB but no WebHID; most game controllers are easier through the Gamepad tab.');
  caps.notes = notes;
  return caps;
}

/** The capability line block for reports. */
export function capabilityText(c) {
  const yes = (b) => (b ? 'yes' : 'no');
  return [`Browser: ${c.browser} on ${c.os}`, `Secure context: ${yes(c.secure)}`,
    `WebHID: ${yes(c.hid)}  WebUSB: ${yes(c.usb)}  Web Serial: ${yes(c.serial)}  Gamepad API: ${yes(c.gamepad)}`, ...c.notes].join('\n');
}

/**
 * Bundle everything as plain text for pasting into a chat or issue.
 * parts: { version, caps, sections: [[title, text], ...], logText }
 */
export function buildReport({ version = '', caps, sections = [], logText = '' }) {
  const out = [`AvioWeave USB tester ${version} report, ${new Date().toISOString()}`, '', '== This browser', capabilityText(caps)];
  for (const [title, text] of sections) out.push('', `== ${title}`, text || '(nothing yet)');
  out.push('', '== Session log (last lines)', logText || '(empty)');
  return out.join('\n');
}
