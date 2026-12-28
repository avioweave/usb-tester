// AvioWeave USB tester: poke at any USB device from a web page (WebHID, WebUSB, Gamepad API, Web Serial).
// Plain ES modules, no dependencies, no build step. See README.md.
export const VERSION = '0.1.7';

export { hex, toHex, asBytes, parseHex, parseNumber, changedBytes, changedBits, toBinary } from './hex.js';
export { PAGES, pageName, usageName, fullUsageName, splitUsage, isVendorPage, isAxisUsage, isHatUsage, collectionTypeName } from './hid-usages.js';
export { REPORT_TYPES, usageAt, reportLayouts, reportChoices, readBits, writeBits, hatDirection, decodeReport, changedFields, significantChanges, bitRange, describeHidDevice, layoutSummary } from './hid-descriptor.js';
export { RequestLane } from './request-lane.js';
export { SessionLog } from './session-log.js';
export { HidTester, HID_FILTERS } from './hid-session.js';
export { CLASS_NAMES, PROTECTED_CLASSES, className, endpointAddress, interfacesOf, describeUsbDevice, usbAdvice, parseDescriptors, explainDescriptorBytes, buildDeviceDescriptor, buildConfigDescriptor, buildStringDescriptor, CONTROL_PRESETS } from './usb-descriptor.js';
export { UsbTester, explainClaimError } from './usb-session.js';
export { REPEAT_MARKER, padPacket, parseSequence, countedData, FrameDecoder, encodeFrame, SequenceRunner } from './sequence.js';
export { snapshot, parseGamepadId, hatFromAxis, dpadFromButtons, MoveRecorder, describeGamepads } from './gamepad-watch.js';
export { SerialTester, LineSplitter, BAUD_RATES } from './serial-session.js';
export { browserHint, osHint, capabilities, capabilityText, buildReport } from './report.js';
export { createMockHid, createMockUsb, createMockGamepads, createMockSerial, JOYSTICK_COLLECTIONS, PANEL_COLLECTIONS } from './mock.js';
