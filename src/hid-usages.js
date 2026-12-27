// hid-usages.js - plain-word names for HID usage pages and usages.
//
// A HID device labels every field with a "usage": a 16-bit page (what family of thing) plus a 16-bit id (which
// thing in that family). WebHID gives them as one 32-bit "extended usage" with the page in the top half, so
// 0x00010030 is page 0x0001 (Generic Desktop) usage 0x0030 (X axis). The names below are taken from the USB-IF
// "HID Usage Tables" document (public specification); only the pages useful for game controllers, panels and
// sim hardware are spelled out, everything else prints as numbers.

export const PAGES = {
  0x01: 'Generic Desktop', 0x02: 'Simulation Controls', 0x03: 'VR Controls', 0x04: 'Sport Controls',
  0x05: 'Game Controls', 0x06: 'Generic Device Controls', 0x07: 'Keyboard/Keypad', 0x08: 'LED (lights)',
  0x09: 'Button', 0x0a: 'Ordinal', 0x0b: 'Telephony', 0x0c: 'Consumer', 0x0d: 'Digitizer', 0x0f: 'Force Feedback (PID)',
  0x10: 'Unicode', 0x14: 'Auxiliary Display', 0x20: 'Sensors', 0x40: 'Medical', 0x59: 'Lighting and Illumination',
  0x80: 'Monitor', 0x84: 'Power', 0x85: 'Battery System', 0x8c: 'Barcode Scanner', 0x8d: 'Scale', 0x90: 'Camera Control',
};

const DESKTOP = {
  0x01: 'Pointer', 0x02: 'Mouse', 0x04: 'Joystick', 0x05: 'Gamepad', 0x06: 'Keyboard', 0x07: 'Keypad',
  0x08: 'Multi-axis Controller', 0x30: 'X', 0x31: 'Y', 0x32: 'Z', 0x33: 'Rx', 0x34: 'Ry', 0x35: 'Rz', 0x36: 'Slider',
  0x37: 'Dial', 0x38: 'Wheel', 0x39: 'Hat switch', 0x3a: 'Counted Buffer', 0x3b: 'Byte Count', 0x3c: 'Motion Wakeup',
  0x3d: 'Start', 0x3e: 'Select', 0x40: 'Vx', 0x41: 'Vy', 0x42: 'Vz', 0x43: 'Vbrx', 0x44: 'Vbry', 0x45: 'Vbrz',
  0x46: 'Vno', 0x80: 'System Control', 0x81: 'System Power Down', 0x82: 'System Sleep', 0x83: 'System Wake Up',
  0x90: 'D-pad Up', 0x91: 'D-pad Down', 0x92: 'D-pad Right', 0x93: 'D-pad Left',
};

const SIMULATION = {
  0x01: 'Flight Simulation Device', 0x02: 'Automobile Simulation Device', 0x03: 'Tank Simulation Device',
  0x04: 'Spaceship Simulation Device', 0x05: 'Submarine Simulation Device', 0x06: 'Sailing Simulation Device',
  0x07: 'Motorcycle Simulation Device', 0x08: 'Sports Simulation Device', 0x09: 'Airplane Simulation Device',
  0x0a: 'Helicopter Simulation Device', 0x0b: 'Magic Carpet Simulation Device', 0x0c: 'Bicycle Simulation Device',
  0x20: 'Flight Control Stick', 0x21: 'Flight Stick', 0x22: 'Cyclic Control', 0x23: 'Cyclic Trim', 0x24: 'Flight Yoke',
  0x25: 'Track Control', 0xb0: 'Aileron', 0xb1: 'Aileron Trim', 0xb2: 'Anti-Torque Control', 0xb3: 'Autopilot Enable',
  0xb4: 'Chaff Release', 0xb5: 'Collective Control', 0xb6: 'Dive Brake', 0xb7: 'Electronic Countermeasures',
  0xb8: 'Elevator', 0xb9: 'Elevator Trim', 0xba: 'Rudder', 0xbb: 'Throttle', 0xbc: 'Flight Communications',
  0xbd: 'Flare Release', 0xbe: 'Landing Gear', 0xbf: 'Toe Brake', 0xc0: 'Trigger', 0xc1: 'Weapons Arm',
  0xc2: 'Weapons Select', 0xc3: 'Wing Flaps', 0xc4: 'Accelerator', 0xc5: 'Brake', 0xc6: 'Clutch', 0xc7: 'Shifter',
  0xc8: 'Steering',
};

const LED = { 0x01: 'Num Lock', 0x02: 'Caps Lock', 0x03: 'Scroll Lock', 0x04: 'Compose', 0x05: 'Kana', 0x4b: 'Generic Indicator' };

const CONSUMER = {
  0x01: 'Consumer Control', 0xb0: 'Play', 0xb1: 'Pause', 0xb5: 'Next Track', 0xb6: 'Previous Track', 0xb7: 'Stop',
  0xcd: 'Play/Pause', 0xe2: 'Mute', 0xe9: 'Volume Up', 0xea: 'Volume Down',
};

const GAME = { 0x01: '3D Game Controller', 0x20: 'Point of View', 0x37: 'Gamepad Fire/Jump', 0x39: 'Gamepad Trigger' };

const TABLES = { 0x01: DESKTOP, 0x02: SIMULATION, 0x05: GAME, 0x08: LED, 0x0c: CONSUMER };

const h = (n, w) => '0x' + (n >>> 0).toString(16).padStart(w, '0');

/** Split an extended usage into { page, id }. */
export const splitUsage = (usage) => ({ page: (usage >>> 16) & 0xffff, id: usage & 0xffff });

/** True for vendor-defined pages (0xFF00-0xFFFF): the maker decides what they mean. */
export const isVendorPage = (page) => page >= 0xff00;

/** Plain name of a usage page, e.g. 0x01 -> "Generic Desktop", 0xff00 -> "Vendor-defined 0xff00". */
export function pageName(page) {
  if (isVendorPage(page)) return `Vendor-defined ${h(page, 4)}`;
  return PAGES[page] || `Page ${h(page, 4)}`;
}

/**
 * Plain name of one usage. Pass an extended usage (page in the top 16 bits), or a page and an id.
 * Examples: 0x00010030 -> "X", 0x00090003 -> "Button 3", 0xff000001 -> "Vendor usage 0x0001".
 */
export function usageName(usageOrPage, maybeId) {
  const { page, id } = maybeId === undefined ? splitUsage(usageOrPage) : { page: usageOrPage, id: maybeId };
  if (page === 0x09) return id === 0 ? 'No button' : `Button ${id}`;
  if (page === 0x0a) return `Instance ${id}`;
  if (page === 0x07) return `Key code ${h(id, 2)}`;
  if (isVendorPage(page)) return `Vendor usage ${h(id, 4)}`;
  const name = TABLES[page]?.[id];
  return name || `${pageName(page)} usage ${h(id, 4)}`;
}

/** "Generic Desktop: Joystick" style label for a collection or field. */
export const fullUsageName = (page, id) => `${pageName(page)}: ${usageName(page, id)}`;

/** True for usages that are axes (Generic Desktop X..Wheel, or the Simulation Controls axes). */
export function isAxisUsage(usage) {
  const { page, id } = splitUsage(usage);
  if (page === 0x01) return id >= 0x30 && id <= 0x38 || id >= 0x40 && id <= 0x46;
  if (page === 0x02) return [0xb0, 0xb1, 0xb2, 0xb5, 0xb8, 0xb9, 0xba, 0xbb, 0xbf, 0xc4, 0xc5, 0xc6, 0xc8].includes(id);
  return false;
}

/** True for a hat switch (Generic Desktop 0x39). */
export const isHatUsage = (usage) => (usage >>> 0) === 0x00010039;

/** Collection type names (HID 1.11 section 6.2.2.6). WebHID gives collectionType as a number. */
export const COLLECTION_TYPES = ['Physical', 'Application', 'Logical', 'Report', 'Named Array', 'Usage Switch', 'Usage Modifier'];
export const collectionTypeName = (t) => COLLECTION_TYPES[t] || (t >= 0x80 ? `vendor type ${h(t, 2)}` : `type ${t ?? '?'}`);
