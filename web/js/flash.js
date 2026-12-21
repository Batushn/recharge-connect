// Firmware upload over Web Serial: Intel HEX + the three Arduino bootloader protocols.
//   stk500v1  Optiboot / ATmegaBOOT (Uno, Nano)
//   stk500v2  Wiring bootloader (Mega 2560)
//   avr109    Caterina (Leonardo, Micro, Pro Micro): a 1200 baud "touch" restarts the board into its bootloader, which
//             shows up as a new USB device.
// MIT licence.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Intel HEX -> one flat Uint8Array from address 0 (gaps 0xFF). */
export function parseHex(text) {
  let base = 0;
  const parts = [];
  let end = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line[0] !== ':') throw new Error('bad hex line');
    const b = line.slice(1).match(/../g).map((h) => parseInt(h, 16));
    const sum = b.reduce((a, v) => (a + v) & 0xff, 0);
    if (sum !== 0) throw new Error('hex checksum');
    const len = b[0], addr = (b[1] << 8) | b[2], type = b[3], data = b.slice(4, 4 + len);
    if (type === 0) { parts.push([base + addr, data]); end = Math.max(end, base + addr + len); }
    else if (type === 2) base = ((data[0] << 8) | data[1]) << 4;
    else if (type === 4) base = ((data[0] << 8) | data[1]) << 16;
    else if (type === 1) break;
  }
  const out = new Uint8Array(end).fill(0xff);
  for (const [a, d] of parts) out.set(d, a);
  return out;
}

/** Byte reader over a Web Serial port with timeouts. */
class Link {
  constructor(port) { this.port = port; this.buf = []; this.reader = null; this.writer = null; this.pump = null; }
  async open(baudRate) {
    await this.port.open({ baudRate, bufferSize: 4096 });
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this.pump = (async () => {
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          for (const v of value) this.buf.push(v);
        }
      } catch (_) { /* closed */ }
    })();
  }
  async close() {
    try { await this.reader?.cancel(); } catch (_) {}
    try { this.reader?.releaseLock(); } catch (_) {}
    try { this.writer?.releaseLock(); } catch (_) {}
    try { await this.port.close(); } catch (_) {}
  }
  async write(bytes) { await this.writer.write(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); }
  drain() { this.buf.length = 0; }
  async read(n, timeout = 1000) {
    const until = performance.now() + timeout;
    while (this.buf.length < n) {
      if (performance.now() > until) throw new Error('timeout');
      await sleep(2);
    }
    return this.buf.splice(0, n);
  }
  async resetPulse() {
    // Same timing as avrdude: the board resets when DTR/RTS are asserted again.
    await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
    await sleep(250);
    await this.port.setSignals({ dataTerminalReady: true, requestToSend: true });
    await sleep(50);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// STK500 v1 (Optiboot)
// ---------------------------------------------------------------------------------------------------------------------
const INSYNC = 0x14, OK = 0x10, EOP = 0x20;

async function v1Cmd(link, bytes, extra = 0, timeout = 600) {
  await link.write([...bytes, EOP]);
  const r = await link.read(2 + extra, timeout);
  if (r[0] !== INSYNC || r[r.length - 1] !== OK) throw new Error('not in sync');
  return r.slice(1, 1 + extra);
}

async function flashV1(port, image, baud, onProgress, log) {
  const link = new Link(port);
  await link.open(baud);
  try {
    let synced = false;
    // Some clone boards take half a second before their bootloader listens. Sync bytes sent too early arrive
    // broken, and Optiboot answers a broken command by jumping to the old sketch. So ask slowly (one sync, wait up
    // to 300 ms), then sync once more to make sure no late answer is left in the stream.
    for (let attempt = 0; attempt < 3 && !synced; attempt++) {
      await link.resetPulse();
      link.drain();
      for (let i = 0; i < 5 && !synced; i++) {
        try { await v1Cmd(link, [0x30], 0, 300); synced = true; } catch (_) { link.drain(); }
      }
      if (synced) {
        await sleep(20);
        link.drain();
        try { await v1Cmd(link, [0x30], 0, 300); } catch (_) { synced = false; }
      }
    }
    if (!synced) throw new Error('nosync');
    log(`bootloader @ ${baud}`);
    const sig = await v1Cmd(link, [0x75], 3);
    log('signature ' + sig.map((b) => b.toString(16).padStart(2, '0')).join(' '));
    await v1Cmd(link, [0x50]);
    const page = 128;
    const total = Math.ceil(image.length / page);
    for (let p = 0; p < total; p++) {
      const addr = (p * page) >> 1;
      const data = Array.from(image.subarray(p * page, p * page + page));
      while (data.length < page) data.push(0xff);
      await v1Cmd(link, [0x55, addr & 0xff, addr >> 8]);
      await v1Cmd(link, [0x64, 0, page, 0x46, ...data], 0, 1000);
      onProgress((p + 1) / total * 0.7);
    }
    for (let p = 0; p < total; p++) {
      const addr = (p * page) >> 1;
      await v1Cmd(link, [0x55, addr & 0xff, addr >> 8]);
      const got = await v1Cmd(link, [0x74, 0, page, 0x46], page, 1000);
      for (let i = 0; i < page && p * page + i < image.length; i++) {
        if (got[i] !== image[p * page + i]) throw new Error('verify');
      }
      onProgress(0.7 + (p + 1) / total * 0.3);
    }
    await v1Cmd(link, [0x51]);
  } finally {
    await link.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// STK500 v2 (Mega 2560)
// ---------------------------------------------------------------------------------------------------------------------
async function v2Cmd(link, seq, body, timeout = 800) {
  const msg = [0x1b, seq, body.length >> 8, body.length & 0xff, 0x0e, ...body];
  msg.push(msg.reduce((a, b) => a ^ b, 0));
  await link.write(msg);
  const head = await link.read(5, timeout);
  if (head[0] !== 0x1b || head[4] !== 0x0e) throw new Error('bad reply');
  const len = (head[2] << 8) | head[3];
  const rest = await link.read(len + 1, timeout);
  const ans = rest.slice(0, len);
  if (ans[0] !== body[0] || ans[1] !== 0x00) throw new Error('command failed');
  return ans;
}

async function flashV2(port, image, onProgress, log) {
  const link = new Link(port);
  await link.open(115200);
  let seq = 1;
  const cmd = (b, t) => v2Cmd(link, (seq++) & 0xff, b, t);
  try {
    let on = false;
    for (let attempt = 0; attempt < 3 && !on; attempt++) {
      await link.resetPulse();
      for (let i = 0; i < 6 && !on; i++) {
        link.drain();
        try { await cmd([0x01], 200); on = true; } catch (_) { await sleep(40); }
      }
    }
    if (!on) throw new Error('nosync');
    log('bootloader (stk500v2)');
    await cmd([0x10, 200, 100, 25, 32, 0, 0x53, 3, 0xac, 0x53, 0, 0]);
    const page = 256;
    const total = Math.ceil(image.length / page);
    const loadAddr = (byteAddr) => {
      const w = (byteAddr >> 1) | 0x80000000;
      return cmd([0x06, (w >>> 24) & 0xff, (w >> 16) & 0xff, (w >> 8) & 0xff, w & 0xff]);
    };
    for (let p = 0; p < total; p++) {
      const data = Array.from(image.subarray(p * page, p * page + page));
      while (data.length < page) data.push(0xff);
      await loadAddr(p * page);
      await cmd([0x13, page >> 8, page & 0xff, 0xc1, 10, 0x40, 0x4c, 0x20, 0, 0, ...data], 1500);
      onProgress((p + 1) / total * 0.7);
    }
    for (let p = 0; p < total; p++) {
      await loadAddr(p * page);
      const ans = await cmd([0x14, page >> 8, page & 0xff, 0x20], 1500);
      const got = ans.slice(2, 2 + page);
      for (let i = 0; i < page && p * page + i < image.length; i++) {
        if (got[i] !== image[p * page + i]) throw new Error('verify');
      }
      onProgress(0.7 + (p + 1) / total * 0.3);
    }
    await cmd([0x11, 1, 1]);
  } finally {
    await link.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// AVR109 (Caterina)
// ---------------------------------------------------------------------------------------------------------------------
const BOOT_IDS = [
  { usbVendorId: 0x2341, usbProductId: 0x0036 }, { usbVendorId: 0x2341, usbProductId: 0x0037 },
  { usbVendorId: 0x2a03, usbProductId: 0x0036 }, { usbVendorId: 0x2a03, usbProductId: 0x0037 },
  { usbVendorId: 0x1b4f, usbProductId: 0x9205 }, { usbVendorId: 0x1b4f, usbProductId: 0x9207 },
];
// ESP32-S2 / S3 download mode: the chip's own USB port (S2: USB-OTG CDC, S3: USB-Serial/JTAG).
const ESP_BOOT_IDS = [{ usbVendorId: 0x303a, usbProductId: 0x0002 }, { usbVendorId: 0x303a, usbProductId: 0x1001 }];
const matches = (ids) => (p) => {
  const i = p.getInfo();
  return ids.some((b) => b.usbVendorId === i.usbVendorId && b.usbProductId === i.usbProductId);
};
const isBootPort = matches(BOOT_IDS);
const isEspBootPort = matches(ESP_BOOT_IDS);

/** Restarts a board into its bootloader (open at 1200 baud and close): 32u4, ESP32-S2/S3 and Pico firmware all listen. */
export async function touch1200(port) {
  try { await port.open({ baudRate: 1200 }); } catch (_) { /* already open elsewhere */ }
  try { await port.setSignals({ dataTerminalReady: false }); } catch (_) {}
  try { await port.close(); } catch (_) {}
}

/** Waits for an already permitted bootloader port to appear (no user gesture needed for those). */
export async function waitForBootPort(ms = 6000, test = isBootPort) {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    const ports = await navigator.serial.getPorts();
    const p = ports.find(test);
    if (p) return p;
    await sleep(150);
  }
  return null;
}

/** Asks the user for the bootloader port (needs a click). */
export function requestBootPort(board) {
  return navigator.serial.requestPort({ filters: board?.method === 'esptool' ? [{ usbVendorId: 0x303a }] : BOOT_IDS });
}

async function flash109(port, image, onProgress, log) {
  const link = new Link(port);
  await link.open(57600);
  const expectCR = async (t = 1500) => { const r = await link.read(1, t); if (r[0] !== 0x0d) throw new Error('no ack'); };
  try {
    await sleep(100);
    link.drain();
    await link.write([0x53]); // 'S'
    const id = String.fromCharCode(...(await link.read(7, 1500)));
    log('bootloader ' + id);
    await link.write([0x62]); // 'b'
    const b = await link.read(3);
    const block = b[0] === 0x59 ? (b[1] << 8) | b[2] : 128;
    const size = Math.min(block, 128);
    await link.write([0x65]); // 'e' chip erase
    await expectCR(8000);
    const total = Math.ceil(image.length / size);
    for (let p = 0; p < total; p++) {
      const w = (p * size) >> 1;
      await link.write([0x41, w >> 8, w & 0xff]); // 'A'
      await expectCR();
      const data = Array.from(image.subarray(p * size, p * size + size));
      while (data.length < size) data.push(0xff);
      await link.write([0x42, size >> 8, size & 0xff, 0x46, ...data]); // 'B' .. 'F'
      await expectCR();
      onProgress((p + 1) / total * 0.7);
    }
    for (let p = 0; p < total; p++) {
      const w = (p * size) >> 1;
      await link.write([0x41, w >> 8, w & 0xff]);
      await expectCR();
      await link.write([0x67, size >> 8, size & 0xff, 0x46]); // 'g'
      const got = await link.read(size, 1500);
      for (let i = 0; i < size && p * size + i < image.length; i++) {
        if (got[i] !== image[p * size + i]) throw new Error('verify');
      }
      onProgress(0.7 + (p + 1) / total * 0.3);
    }
    await link.write([0x45]); // 'E' exit
    try { await expectCR(); } catch (_) {}
  } finally {
    await link.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// ESP32 / ESP8266 (esptool-js, loaded when needed)
// ---------------------------------------------------------------------------------------------------------------------

async function flashEsp(board, port, image, onProgress, log) {
  const { ESPLoader, Transport } = await import('../vendor/esptool.js');
  const transport = new Transport(port, false);
  const terminal = { clean() {}, writeLine: (s) => log(String(s).trim()), write: () => {} };
  const loader = new ESPLoader({ transport, baudrate: 460800, romBaudrate: 115200, terminal });
  try {
    try { await loader.main(); } catch (e) { log(String(e?.message || e)); throw new Error('nosync_esp'); }
    const chip = loader.chip.CHIP_NAME;
    log('chip ' + chip);
    if (chip !== board.espChip) throw new Error('wrongchip:' + chip);
    await loader.writeFlash({
      fileArray: [{ data: image, address: 0 }],
      flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true,
      reportProgress: (_, written, total) => onProgress(written / total),
    });
    onProgress(1);
    try { await loader.after('hard_reset', board.usbOtg); } catch (_) { /* S2 over its own USB: the user presses RESET */ }
  } finally {
    try { await transport.disconnect(); } catch (_) {}
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// UF2 (Raspberry Pi Pico): the board shows up as a USB drive in BOOTSEL mode, the file is copied onto it
// ---------------------------------------------------------------------------------------------------------------------

export const canWriteDrive = () => 'showDirectoryPicker' in window;

/** Copies a UF2 file onto the drive the user picks. Returns false if the user cancelled. */
export async function copyToDrive(name, bytes) {
  let dir;
  try { dir = await window.showDirectoryPicker({ id: 'pico', mode: 'readwrite' }); } catch (e) {
    if (e?.name === 'AbortError') return false;
    throw new Error('drive');
  }
  try {
    const f = await dir.getFileHandle(name, { create: true });
    const w = await f.createWritable();
    await w.write(bytes);
    await w.close();
  } catch (e) {
    // The Pico restarts as soon as the last block arrives, which can break the final close: that is a success.
    if (!(await dir.getFileHandle('INFO_UF2.TXT').then(() => false, () => true))) throw new Error('drive');
  }
  return true;
}

/** Saves a file through the browser's download (fallback for drag and drop). */
export function download(name, bytes) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes]));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

/**
 * Uploads a board's firmware.
 *   board.method  'stk500v1' | 'stk500v2' | 'avr109' | 'esptool'   (UF2 boards use copyToDrive / download instead)
 *   board.bauds   [115200, 57600] (stk500v1: tried in order)
 *   data          Intel HEX text (AVR) or the raw image (ESP)
 *   askBootPort() async () => port: when the bootloader port is not permitted yet (shows a button, waits)
 */
export async function flashBoard(board, port, data, { onProgress, log, askBootPort }) {
  if (board.method === 'esptool') {
    const image = new Uint8Array(data);
    log(`${image.length} bytes`);
    let target = port;
    const i = port.getInfo();
    if (board.usbOtg && i.usbVendorId === 0x303a && !isEspBootPort(port)) {
      // Our firmware runs on the chip's USB port: restart into download mode, a new port appears.
      log('restarting into download mode');
      await touch1200(port);
      target = await waitForBootPort(3500, isEspBootPort);
      if (!target) target = await askBootPort();
      if (!target) throw new Error('noboot');
      await sleep(300);
    }
    return flashEsp(board, target, image, onProgress, log);
  }
  const image = parseHex(data);
  log(`${image.length} bytes`);
  if (board.method === 'stk500v1') {
    let last;
    for (const baud of board.bauds) {
      try { await flashV1(port, image, baud, onProgress, log); return; } catch (e) { last = e; if (e.message !== 'nosync') throw e; }
    }
    throw last;
  }
  if (board.method === 'stk500v2') return flashV2(port, image, onProgress, log);
  if (board.method === 'avr109') {
    let boot = isBootPort(port) ? port : null;
    if (!boot) {
      log('restarting into bootloader');
      await touch1200(port);
      boot = await waitForBootPort(3500);
    }
    if (!boot) boot = await askBootPort();
    if (!boot) throw new Error('noboot');
    await sleep(300);
    return flash109(boot, image, onProgress, log);
  }
  throw new Error('unknown method');
}
