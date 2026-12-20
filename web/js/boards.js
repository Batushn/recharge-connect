// Boards, receiver types and the wiring diagram. MIT licence.

export const MODES = { pwm: 0, ppm: 1, ibus: 2, sbus: 3 };

// ch: every capture pin in channel order, as printed on the board. Must match PIN_LIST in the firmware.
const PINS_328 = { power: '5V', gnd: 'GND', ch: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'A0', 'A1', 'A2', 'A3', 'A4'], ppm: 'D2', bus: null };
const PINS_32U4 = { power: '5V', gnd: 'GND', ch: ['D3', 'D2', 'RX (D0)', 'TX (D1)', 'D7', 'D8', 'D9', 'D10', 'MISO', 'SCK', 'MOSI', 'D11'], ppm: 'D3', bus: 'RX (D0)' };
const PINS_LEO = { ...PINS_32U4, ch: ['D3', 'D2', 'RX (D0)', 'TX (D1)', 'D7', 'D8', 'D9', 'D10', 'ICSP MISO', 'ICSP SCK', 'ICSP MOSI', 'D11'] };
const PINS_MEGA = { power: '5V', gnd: 'GND', ch: ['D2', 'D3', 'D21', 'D20', 'D19', 'D18', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15', 'D10', 'D11'], ppm: 'D2', bus: 'RX1 (D19)' };

const PINS_PICO = { power: 'VBUS', gnd: 'GND', ch: ['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP10', 'GP11', 'GP12', 'GP13', 'GP14', 'GP15', 'GP16', 'GP17', 'GP18'], ppm: 'GP2', bus: 'GP9' };
const gpio = (...n) => n.map((x) => 'GPIO' + x);

// family: picture and grouping; file: firmware/<file>; method: how flash.js installs it.
// hid: shows up as a game controller by itself. logic3v: 3.3 V board (receiver on 5 V, signals are fine).
export const FAMILIES = ['arduino', 'esp', 'pico'];
export const BOARDS = [
  { id: 'promicro', family: 'arduino', name: 'Pro Micro', chip: 'ATmega32u4', file: 'leonardo.hex', method: 'avr109', hid: true,
    pins: { ...PINS_32U4, power: 'VCC', ch: ['3', '2', 'RX', 'TX', '7', '8', '9', '10', '14', '15', '16'], ppm: '3', bus: 'RX' }, note: 'note_promicro' },
  { id: 'leonardo', family: 'arduino', name: 'Leonardo', chip: 'ATmega32u4', file: 'leonardo.hex', method: 'avr109', hid: true, pins: PINS_LEO },
  { id: 'micro', family: 'arduino', name: 'Micro', chip: 'ATmega32u4', file: 'micro.hex', method: 'avr109', hid: true, pins: PINS_32U4 },
  { id: 'uno', family: 'arduino', name: 'Uno', chip: 'ATmega328P', file: 'uno.hex', method: 'stk500v1', bauds: [115200, 57600], hid: false, pins: PINS_328 },
  { id: 'nano', family: 'arduino', name: 'Nano', chip: 'ATmega328P', file: 'nano.hex', method: 'stk500v1', bauds: [115200, 57600], hid: false, pins: PINS_328, note: 'note_nano' },
  { id: 'mega', family: 'arduino', name: 'Mega 2560', chip: 'ATmega2560', file: 'mega.hex', method: 'stk500v2', hid: false, pins: PINS_MEGA },

  { id: 'esp32s3', family: 'esp', name: 'ESP32-S3', chip: 'ESP32-S3 DevKit', file: 'esp32s3.bin', method: 'esptool', espChip: 'ESP32-S3', usbOtg: true,
    hid: true, logic3v: true, pins: { power: '5V', gnd: 'GND', ch: gpio(4, 5, 6, 7, 15, 16, 17, 8, 9, 10, 11, 12, 13, 14, 1, 2), ppm: 'GPIO4', bus: 'GPIO18' }, note: 'note_s3' },
  { id: 'esp32s2', family: 'esp', name: 'ESP32-S2', chip: 'S2 Mini', file: 'esp32s2.bin', method: 'esptool', espChip: 'ESP32-S2', usbOtg: true,
    hid: true, logic3v: true, pins: { power: 'VBUS', gnd: 'GND', ch: gpio(4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 21, 33, 34), ppm: 'GPIO4', bus: 'GPIO18' }, note: 'note_s2' },
  { id: 'esp32', family: 'esp', name: 'ESP32', chip: 'ESP32 DevKit (WROOM)', file: 'esp32.bin', method: 'esptool', espChip: 'ESP32',
    hid: false, logic3v: true, pins: { power: 'VIN (5V)', gnd: 'GND', ch: [...gpio(13, 14, 27, 26, 25, 33, 32, 4, 18, 19, 21, 22, 23, 34, 35), 'GPIO36 (VP)'], ppm: 'GPIO13', bus: 'GPIO16 (RX2)' } },
  { id: 'esp32c3', family: 'esp', name: 'ESP32-C3', chip: 'C3 SuperMini / DevKit', file: 'esp32c3.bin', method: 'esptool', espChip: 'ESP32-C3',
    hid: false, logic3v: true, pins: { power: '5V', gnd: 'GND', ch: gpio(3, 4, 5, 6, 7, 10, 0, 1), ppm: 'GPIO3', bus: 'GPIO20' }, note: 'note_c3' },
  { id: 'esp8266', family: 'esp', name: 'ESP8266', chip: 'NodeMCU / Wemos D1 mini', file: 'esp8266.bin', method: 'esptool', espChip: 'ESP8266',
    hid: false, logic3v: true, pins: { power: 'VIN (5V)', gnd: 'GND', ch: ['D5', 'D6', 'D7', 'D1', 'D2', 'D8'], ppm: 'D5', bus: null } },

  { id: 'pico', family: 'pico', name: 'Raspberry Pi Pico', chip: 'RP2040 · Pico / Pico W', file: 'pico.uf2', method: 'uf2', hid: true, logic3v: true, pins: PINS_PICO },
  { id: 'pico2', family: 'pico', name: 'Raspberry Pi Pico 2', chip: 'RP2350 · Pico 2 / 2 W', file: 'pico2.uf2', method: 'uf2', hid: true, logic3v: true, pins: PINS_PICO },
];

/** Most channels a board reads from a receiver type. */
export const BUS_CHANNELS = { ppm: 16, ibus: 14, sbus: 16 };
export function maxChannels(board, rx) { return rx === 'pwm' || !rx ? board.pins.ch.length : BUS_CHANNELS[rx]; }

export const RECEIVERS = [
  { id: 'pwm', icon: 'pwm' },
  { id: 'ppm', icon: 'ppm' },
  { id: 'ibus', icon: 'bus' },
  { id: 'sbus', icon: 'bus' },
];

/** Receiver types a board can read. */
export function supports(board, rx) {
  if (rx === 'ibus' || rx === 'sbus') return !!board.pins.bus;
  return true;
}

/** Wire list: [receiver pin label, board pin, colour, role key]. count: receiver channels to wire (PWM). */
export function wires(board, rx, t, count = 4) {
  const p = board.pins;
  const list = [
    [t('rx_minus'), p.gnd, '#3a3f4b', 'w_gnd'],
    [t('rx_plus'), p.power, '#DB1C1C', 'w_power'],
  ];
  if (rx === 'pwm') {
    const n = Math.min(count, p.ch.length);
    for (let c = 0; c < n; c++) {
      const role = c === 0 ? 'w_steer' : c === 1 ? 'w_throttle' : 'w_extra';
      const col = c === 0 ? '#FC2A05' : c === 1 ? '#FFB020' : c % 2 ? '#9aa3b5' : '#E5EDFF';
      list.push([t('rx_ch', c + 1), p.ch[c], col, role, c]);
    }
  } else if (rx === 'ppm') {
    list.push(['PPM', p.ppm, '#FC2A05', 'w_signal']);
  } else {
    list.push([rx === 'ibus' ? 'iBUS (SERVO)' : 'SBUS', p.bus, '#FC2A05', 'w_signal']);
  }
  return list;
}

/** SVG wiring picture: receiver on the left, board on the right, a wire per row. */
export function wiringSvg(board, rx, t, count) {
  const W = wires(board, rx, t, count);
  const rowH = W.length > 8 ? 38 : 56, top = 70, h = top + W.length * rowH + 40;
  const rxX = 40, rxW = 230, bX = 640, bW = 260;
  let s = `<svg viewBox="0 0 940 ${h}" class="wiring" role="img" aria-label="${t('wiring_title')}">`;
  s += `<defs><filter id="glow"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
  // receiver
  s += `<rect x="${rxX}" y="20" width="${rxW}" height="${h - 40}" rx="6" class="part"/>`;
  s += `<text x="${rxX + 18}" y="50" class="part-title">${t('receiver')}</text>`;
  // board
  s += `<rect x="${bX}" y="20" width="${bW}" height="${h - 40}" rx="6" class="part board"/>`;
  s += `<text x="${bX + bW - 18}" y="50" class="part-title" text-anchor="end" lang="en">${board.name}</text>`;
  W.forEach(([from, to, col, role, ch], i) => {
    const y = top + i * rowH + 22;
    const x1 = rxX + rxW, x2 = bX;
    s += `<g class="wire" style="--d:${i * (W.length > 8 ? 50 : 120)}ms">`;
    s += `<text x="${x1 - 16}" y="${y + 5}" text-anchor="end" class="pin">${from}</text>`;
    s += `<circle cx="${x1}" cy="${y}" r="7" fill="${col}"/>`;
    s += `<path d="M${x1} ${y} C ${x1 + 150} ${y}, ${x2 - 150} ${y}, ${x2} ${y}" stroke="${col}" class="cable" filter="url(#glow)"/>`;
    s += `<circle cx="${x2}" cy="${y}" r="7" fill="${col}"/>`;
    s += `<text x="${x2 + 16}" y="${y + 5}" class="pin">${to}</text>`;
    s += `<text x="${(x1 + x2) / 2}" y="${y - (rowH > 40 ? 12 : 7)}" text-anchor="middle" class="role">${role === 'w_extra' ? t('w_buttons', ch * 2 + 1, ch * 2 + 2) : t(role)}</text>`;
    s += `</g>`;
  });
  s += `</svg>`;
  return s;
}
