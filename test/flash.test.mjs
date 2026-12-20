// Flasher self-test against simulated bootloaders (node test/flash.test.mjs). No hardware needed.
import { readFileSync } from 'node:fs';
import { parseHex } from '../web/js/flash.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class MockPort {
  constructor(handler, info = { usbVendorId: 0x2341, usbProductId: 0x0043 }) { this.handler = handler; this.info = info; this.flash = new Uint8Array(256 * 1024).fill(0xff); }
  getInfo() { return this.info; }
  async open() {
    const self = this;
    this.readable = new ReadableStream({ start(c) { self.ctrl = c; } });
    this.writable = new WritableStream({ async write(chunk) { await sleep(0); self.handler(self, Array.from(chunk)); } });
  }
  async close() {}
  async setSignals() {}
  reply(bytes) { this.ctrl.enqueue(new Uint8Array(bytes)); }
}

// ---- optiboot (STK500 v1) ----
function optiboot() {
  let buf = [], addr = 0;
  return (port, bytes) => {
    buf.push(...bytes);
    for (;;) {
      if (!buf.length) return;
      const c = buf[0];
      const need = { 0x30: 2, 0x75: 2, 0x50: 2, 0x51: 2, 0x55: 4, 0x74: 5 }[c] ?? (c === 0x64 && buf.length >= 3 ? 5 + ((buf[1] << 8) | buf[2]) : 1e9);
      if (buf.length < need) return;
      const m = buf.splice(0, need);
      if (m[m.length - 1] !== 0x20) throw new Error('eop');
      if (c === 0x75) port.reply([0x14, 0x1e, 0x95, 0x0f, 0x10]);
      else if (c === 0x55) { addr = (m[1] | (m[2] << 8)) * 2; port.reply([0x14, 0x10]); }
      else if (c === 0x64) { const n = (m[1] << 8) | m[2]; port.flash.set(m.slice(4, 4 + n), addr); port.reply([0x14, 0x10]); }
      else if (c === 0x74) { const n = (m[1] << 8) | m[2]; port.reply([0x14, ...port.flash.slice(addr, addr + n), 0x10]); }
      else port.reply([0x14, 0x10]);
    }
  };
}

// ---- wiring (STK500 v2) ----
function wiring() {
  let buf = [], addr = 0;
  return (port, bytes) => {
    buf.push(...bytes);
    while (buf.length >= 6) {
      const len = (buf[2] << 8) | buf[3];
      if (buf.length < 6 + len) return;
      const m = buf.splice(0, 6 + len);
      const sum = m.slice(0, -1).reduce((a, b) => a ^ b, 0);
      if (sum !== m[m.length - 1]) throw new Error('v2 checksum');
      const body = m.slice(5, 5 + len);
      let ans = [body[0], 0];
      if (body[0] === 0x06) addr = (((body[1] & 0x7f) << 24) | (body[2] << 16) | (body[3] << 8) | body[4]) * 2;
      if (body[0] === 0x13) { const n = (body[1] << 8) | body[2]; port.flash.set(body.slice(10, 10 + n), addr); }
      if (body[0] === 0x14) { const n = (body[1] << 8) | body[2]; ans = [0x14, 0, ...port.flash.slice(addr, addr + n), 0]; }
      if (body[0] === 0x01) ans = [1, 0, 8, ...'AVRISP_2'.split('').map((c) => c.charCodeAt(0))];
      const out = [0x1b, m[1], ans.length >> 8, ans.length & 0xff, 0x0e, ...ans];
      out.push(out.reduce((a, b) => a ^ b, 0));
      port.reply(out);
    }
  };
}

// ---- caterina (AVR109) ----
function caterina() {
  let buf = [], addr = 0;
  return (port, bytes) => {
    buf.push(...bytes);
    for (;;) {
      if (!buf.length) return;
      const c = buf[0];
      const need = { 0x53: 1, 0x62: 1, 0x65: 1, 0x45: 1, 0x41: 3 }[c] ?? (c === 0x42 && buf.length >= 3 ? 4 + ((buf[1] << 8) | buf[2]) : c === 0x67 ? 4 : 1e9);
      if (buf.length < need) return;
      const m = buf.splice(0, need);
      if (c === 0x53) port.reply([...'CATERIN'].map((x) => x.charCodeAt(0)));
      else if (c === 0x62) port.reply([0x59, 0, 128]);
      else if (c === 0x41) { addr = ((m[1] << 8) | m[2]) * 2; port.reply([13]); }
      else if (c === 0x42) { const n = (m[1] << 8) | m[2]; port.flash.set(m.slice(4, 4 + n), addr); addr += n; port.reply([13]); }
      else if (c === 0x67) { const n = (m[1] << 8) | m[2]; port.reply(Array.from(port.flash.slice(addr, addr + n))); addr += n; }
      else port.reply([13]);
    }
  };
}

const { flashBoard } = await import('../web/js/flash.js');
globalThis.performance ??= { now: () => Date.now() };
const cases = [
  ['uno', { method: 'stk500v1', bauds: [115200, 57600] }, optiboot, {}],
  ['mega', { method: 'stk500v2' }, wiring, {}],
  ['leonardo', { method: 'avr109' }, caterina, { usbVendorId: 0x2341, usbProductId: 0x0036 }],
];
let failed = 0;
for (const [hex, board, sim, info] of cases) {
  const text = readFileSync(new URL(`../web/firmware/${hex}.hex`, import.meta.url), 'utf8');
  const image = parseHex(text);
  const port = new MockPort(sim(), Object.keys(info).length ? info : undefined);
  try {
    await flashBoard(board, port, text, { onProgress: () => {}, log: () => {}, askBootPort: async () => null });
    const ok = image.every((b, i) => port.flash[i] === b);
    console.log(`${hex.padEnd(9)} ${ok ? 'OK' : 'MISMATCH'} (${image.length} bytes)`);
    if (!ok) failed++;
  } catch (e) { console.log(`${hex.padEnd(9)} FAIL ${e.message}`); failed++; }
}
process.exit(failed ? 1 : 0);
