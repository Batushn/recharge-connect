// Recharge Connect firmware.
//
// Reads an RC receiver (PWM, PPM, iBUS or SBUS) and gives the channels to the computer:
//   - Boards with native USB (Pro Micro, Leonardo, Micro, ESP32-S2, ESP32-S3, Raspberry Pi Pico / Pico 2): a USB game
//     controller AND the serial stream below.
//   - Every other board (Uno, Nano, Mega, ESP32, ESP32-C3, ESP8266): the serial stream only; Recharge reads it directly.
//
// Serial protocol (115200 8N1, text lines ending in '\n'): see docs/protocol.md.
//   board -> host   I,RechargeRC,<version>,<board>,<mode>,<channels> | C,<flags>,<ch1..ch8> (50 Hz) | K,... | X,... | OK | ERR
//   host -> board   ? | M,<mode> | K,<ch>,<min>,<mid>,<max>,<rev> | k | A,<axis>,<ch> | R
//
// MIT licence. See ../../LICENSE.

#include <EEPROM.h>

#define FW_VERSION "1.1.0"
#define NUM_CH 16 // channels in the C line and the settings (iBUS carries 14, SBUS 16)
#define NUM_AXES 8
#define FAILSAFE_MS 150

// ---------------------------------------------------------------------------------------------------------------------
// Boards: name, capture pins (CH1..), the UART pin for iBUS / SBUS, HID
// ---------------------------------------------------------------------------------------------------------------------

// PIN_LIST: capture pins in channel order (CH1 first). Every pin takes an interrupt: external INT where the chip has one,
// pin change interrupts (AVR) otherwise. Keep it in sync with web/js/boards.js.
#if defined(__AVR_ATmega32U4__)
  #define RC_BOARD "32u4"
  #define HID_AVR 1
  #define BUS_SERIAL Serial1
  #define PIN_LIST 3, 2, 0, 1, 7, 8, 9, 10, 14, 15, 16, 11 // 14/15/16: MISO/SCK/MOSI; 11: not on the Pro Micro
#elif defined(__AVR_ATmega2560__) || defined(__AVR_ATmega1280__)
  #define RC_BOARD "mega"
  #define BUS_SERIAL Serial1
  #define PIN_LIST 2, 3, 21, 20, 19, 18, A8, A9, A10, A11, A12, A13, A14, A15, 10, 11
#elif defined(__AVR_ATmega328P__) || defined(__AVR_ATmega168__)
  #define RC_BOARD "328p" // the only UART talks to the computer: no iBUS / SBUS
  #define PIN_LIST 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, A0, A1, A2, A3, A4
#elif defined(ARDUINO_ARCH_ESP32)
  #if CONFIG_IDF_TARGET_ESP32S3
    #define RC_BOARD "esp32s3"
    #define PIN_LIST 4, 5, 6, 7, 15, 16, 17, 8, 9, 10, 11, 12, 13, 14, 1, 2
    #define BUS_RX 18
  #elif CONFIG_IDF_TARGET_ESP32S2
    #define RC_BOARD "esp32s2"
    #define PIN_LIST 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 21, 33, 34
    #define BUS_RX 18
  #elif CONFIG_IDF_TARGET_ESP32C3
    #define RC_BOARD "esp32c3"
    #define PIN_LIST 3, 4, 5, 6, 7, 10, 0, 1
    #define BUS_RX 20
  #else
    #define RC_BOARD "esp32"
    #define PIN_LIST 13, 14, 27, 26, 25, 33, 32, 4, 18, 19, 21, 22, 23, 34, 35, 36
    #define BUS_RX 16
  #endif
  #define BUS_SERIAL Serial1
  #define FLASH_EEPROM 1
  #if (CONFIG_IDF_TARGET_ESP32S3 || CONFIG_IDF_TARGET_ESP32S2) && ARDUINO_USB_MODE == 0
    #define HID_ESP32 1
    #include "USB.h"
    #include "USBHID.h"
  #endif
#elif defined(ARDUINO_ARCH_ESP8266)
  #define RC_BOARD "esp8266" // the only UART talks to the computer: no iBUS / SBUS
  #define FLASH_EEPROM 1
  #define PIN_LIST 14, 12, 13, 5, 4, 15 // D5, D6, D7, D1, D2, D8
#elif defined(ARDUINO_ARCH_RP2040)
  #define RC_BOARD "rp2040"
  #define FLASH_EEPROM 1
  #define BUS_SERIAL Serial2
  #define BUS_RX 9
  #define HID_PICO 1
  #include <Joystick.h>
  #define PIN_LIST 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18
#else
  #error "Board not supported"
#endif

#if defined(HID_AVR)
  #include <HID.h>
#endif

#if defined(ARDUINO_ARCH_ESP32) || defined(ARDUINO_ARCH_ESP8266)
  #define ISR_ATTR IRAM_ATTR
#else
  #define ISR_ATTR
#endif

constexpr uint8_t PinTmp[] = { PIN_LIST };
constexpr uint8_t NumPwm = sizeof(PinTmp);
const uint8_t PwmPins[NUM_CH] = { PIN_LIST };

enum InputMode : uint8_t { MODE_PWM = 0, MODE_PPM = 1, MODE_IBUS = 2, MODE_SBUS = 3 };

struct Cal { int16_t lo, mid, hi; uint8_t rev; };
struct Settings
{
  uint16_t magic;
  uint8_t mode;
  Cal cal[NUM_CH];
  uint8_t axis[NUM_AXES]; // channel (1..16) per axis, 0 = unused: 0 steering (X), 1 throttle (Y), then Z, Rx, Ry, Rz, slider, dial
};
const uint16_t MAGIC = 0x5244; // changes when Settings changes
Settings S;

// Report 3: 32 buttons, then 8 axes (X Y Z Rx Ry Rz Slider Dial) of -32767..32767.
// Buttons: channel N gives button 2N-1 (stick / switch low) and 2N (high); steering and throttle give none.
struct __attribute__((packed)) PadReport { uint32_t buttons; int16_t axes[NUM_AXES]; };

// Pin change interrupt group (AVR): its input register, enabled bits and the channel per bit.
struct PcGroup { volatile uint8_t* in; uint8_t last; uint8_t mask; int8_t ch[8]; };

volatile uint16_t Pulse[NUM_CH];
volatile uint32_t LastFrameMs = 0;

bool HasBus()
{
#if defined(BUS_SERIAL)
  return true;
#else
  return false;
#endif
}

// ---------------------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------------------

void DefaultSettings()
{
  S.magic = MAGIC;
  S.mode = MODE_PWM;
  for (uint8_t i = 0; i < NUM_CH; ++i) { S.cal[i] = { 1000, 1500, 2000, 0 }; }
  for (uint8_t i = 0; i < NUM_AXES; ++i) { S.axis[i] = i + 1; }
}

void SaveSettings()
{
  EEPROM.put(0, S);
#if defined(FLASH_EEPROM)
  EEPROM.commit();
#endif
}

void LoadSettings()
{
#if defined(FLASH_EEPROM)
  EEPROM.begin(512);
#endif
  EEPROM.get(0, S);
  if (S.magic != MAGIC || S.mode > MODE_SBUS || (!HasBus() && S.mode >= MODE_IBUS)) { DefaultSettings(); SaveSettings(); }
}

// ---------------------------------------------------------------------------------------------------------------------
// PWM / PPM capture
// ---------------------------------------------------------------------------------------------------------------------

volatile uint32_t RiseAt[NUM_CH];
volatile uint32_t PpmLast = 0;
volatile uint8_t PpmIndex = 0;

static inline void ISR_ATTR PpmEdge(uint32_t now)
{
  const uint32_t w = now - PpmLast;
  PpmLast = now;
  if (w > 3000) { PpmIndex = 0; LastFrameMs = millis(); }
  else if (PpmIndex < NUM_CH) { Pulse[PpmIndex++] = w; }
}

static inline void ISR_ATTR Edge(uint8_t i, bool high, uint32_t now)
{
  if (S.mode == MODE_PPM) { if (high) PpmEdge(now); return; }
  if (high) { RiseAt[i] = now; return; }
  const uint32_t w = now - RiseAt[i];
  if (w > 700 && w < 2400) { Pulse[i] = w; if (i == 0) LastFrameMs = millis(); }
}

// External interrupts, one handler per channel.
#define EXT(n) void ISR_ATTR Ext##n() { Edge(n, digitalRead(PwmPins[n]), micros()); }
EXT(0) EXT(1) EXT(2) EXT(3) EXT(4) EXT(5) EXT(6) EXT(7) EXT(8) EXT(9) EXT(10) EXT(11) EXT(12) EXT(13) EXT(14) EXT(15)
void (*const ExtHandlers[NUM_CH])() = { Ext0, Ext1, Ext2, Ext3, Ext4, Ext5, Ext6, Ext7, Ext8, Ext9, Ext10, Ext11, Ext12, Ext13, Ext14, Ext15 };

#if defined(ARDUINO_ARCH_AVR)
// Pin change interrupts: one vector per group of 8 pins (each group used here sits on one port).
PcGroup Pc[3];

static inline void PcService(PcGroup& G)
{
  const uint32_t now = micros();
  const uint8_t v = *G.in;
  const uint8_t changed = (v ^ G.last) & G.mask;
  G.last = v;
  for (uint8_t b = 0; b < 8; ++b)
    if (changed & (1 << b)) Edge(G.ch[b], v & (1 << b), now);
}
#if defined(PCINT0_vect)
ISR(PCINT0_vect) { PcService(Pc[0]); }
#endif
#if defined(PCINT1_vect)
ISR(PCINT1_vect) { PcService(Pc[1]); }
#endif
#if defined(PCINT2_vect)
ISR(PCINT2_vect) { PcService(Pc[2]); }
#endif
#endif

void StartCapture()
{
  const uint8_t n = S.mode == MODE_PPM ? 1 : NumPwm;
#if defined(ARDUINO_ARCH_AVR)
  for (auto& G : Pc) { G.in = nullptr; G.mask = 0; for (auto& c : G.ch) c = -1; }
#endif
  for (uint8_t i = 0; i < n; ++i)
  {
    const uint8_t pin = PwmPins[i];
    pinMode(pin, INPUT);
    const int irq = digitalPinToInterrupt(pin);
    if (irq != NOT_AN_INTERRUPT) { attachInterrupt(irq, ExtHandlers[i], CHANGE); continue; }
#if defined(ARDUINO_ARCH_AVR)
    if (!digitalPinToPCICR(pin)) continue;
    PcGroup& G = Pc[digitalPinToPCICRbit(pin)];
    const uint8_t bit = digitalPinToPCMSKbit(pin);
    G.in = portInputRegister(digitalPinToPort(pin));
    G.ch[bit] = i;
    G.mask |= 1 << bit;
    G.last = *G.in;
    *digitalPinToPCMSK(pin) |= 1 << bit;
    *digitalPinToPCICR(pin) |= 1 << digitalPinToPCICRbit(pin);
#endif
  }
}

void StopCapture()
{
  for (uint8_t i = 0; i < NumPwm; ++i)
  {
    const int irq = digitalPinToInterrupt(PwmPins[i]);
    if (irq != NOT_AN_INTERRUPT) detachInterrupt(irq);
#if defined(ARDUINO_ARCH_AVR)
    else if (digitalPinToPCICR(PwmPins[i])) *digitalPinToPCMSK(PwmPins[i]) &= ~(1 << digitalPinToPCMSKbit(PwmPins[i]));
#endif
  }
}

/** Channels the current input mode can deliver. */
uint8_t ChannelCount()
{
  switch (S.mode)
  {
    case MODE_PWM: return NumPwm;
    case MODE_IBUS: return 14;
    default: return NUM_CH;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// iBUS / SBUS (hardware UART; ESP32 and RP2040 invert SBUS themselves, AVR needs an inverter)
// ---------------------------------------------------------------------------------------------------------------------

uint8_t Buf[32];
uint8_t BufLen = 0;
bool SbusFailsafe = false;

void StartBus()
{
  BufLen = 0;
#if defined(BUS_SERIAL)
  const bool sbus = S.mode == MODE_SBUS;
  #if defined(ARDUINO_ARCH_ESP32)
    BUS_SERIAL.begin(sbus ? 100000 : 115200, sbus ? SERIAL_8E2 : SERIAL_8N1, BUS_RX, -1, sbus);
  #elif defined(ARDUINO_ARCH_RP2040)
    BUS_SERIAL.setRX(BUS_RX);
    BUS_SERIAL.setInvertRX(sbus);
    BUS_SERIAL.begin(sbus ? 100000 : 115200, sbus ? SERIAL_8E2 : SERIAL_8N1);
  #else
    BUS_SERIAL.begin(sbus ? 100000 : 115200, sbus ? SERIAL_8E2 : SERIAL_8N1);
  #endif
#endif
}

void StopBus()
{
#if defined(BUS_SERIAL)
  BUS_SERIAL.end();
#endif
}

void ReadIbus(Stream& P)
{
  while (P.available())
  {
    const uint8_t b = P.read();
    if (BufLen == 0 && b != 0x20) continue;
    if (BufLen == 1 && b != 0x40) { BufLen = 0; continue; }
    Buf[BufLen++] = b;
    if (BufLen < 32) continue;
    BufLen = 0;
    uint16_t sum = 0xFFFF;
    for (uint8_t i = 0; i < 30; ++i) sum -= Buf[i];
    if (sum != (uint16_t)(Buf[30] | (Buf[31] << 8))) continue;
    noInterrupts();
    for (uint8_t c = 0; c < 14; ++c) Pulse[c] = (Buf[2 + c * 2] | (Buf[3 + c * 2] << 8)) & 0x0FFF;
    LastFrameMs = millis();
    interrupts();
  }
}

void ReadSbus(Stream& P)
{
  while (P.available())
  {
    const uint8_t b = P.read();
    if (BufLen == 0 && b != 0x0F) continue;
    Buf[BufLen++] = b;
    if (BufLen < 25) continue;
    BufLen = 0;
    if (Buf[24] != 0x00 && (Buf[24] & 0x0F) != 0x04) continue;
    const uint8_t* d = Buf + 1;
    uint16_t ch[NUM_CH];
    uint32_t bits = 0;
    uint8_t nbits = 0, k = 0;
    for (uint8_t c = 0; c < NUM_CH; ++c) // 16 channels of 11 bits, least significant bit first
    {
      while (nbits < 11) { bits |= (uint32_t)d[k++] << nbits; nbits += 8; }
      ch[c] = bits & 0x07FF;
      bits >>= 11;
      nbits -= 11;
    }
    SbusFailsafe = Buf[23] & 0x08;
    noInterrupts();
    for (uint8_t c = 0; c < NUM_CH; ++c) Pulse[c] = (uint16_t)((int32_t)(ch[c] - 172) * 5 / 8 + 988); // 172..1811 -> 988..2012 us
    if (!SbusFailsafe) LastFrameMs = millis();
    interrupts();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// USB game controller
// ---------------------------------------------------------------------------------------------------------------------


#if defined(HID_AVR) || defined(HID_ESP32)
static const uint8_t HidReport[]
#if defined(HID_AVR)
PROGMEM
#endif
= {
  0x05, 0x01,       // Usage Page (Generic Desktop)
  0x09, 0x05,       // Usage (Game Pad)
  0xA1, 0x01,       // Collection (Application)
  0x85, 0x03,       //   Report ID 3
  0x05, 0x09,       //   Usage Page (Button)
  0x19, 0x01,       //   Usage Minimum 1
  0x29, 0x20,       //   Usage Maximum 32
  0x15, 0x00,       //   Logical Minimum 0
  0x25, 0x01,       //   Logical Maximum 1
  0x75, 0x01,       //   Report Size 1
  0x95, 0x20,       //   Report Count 32
  0x81, 0x02,       //   Input (Data, Var, Abs)
  0x05, 0x01,       //   Usage Page (Generic Desktop)
  0x09, 0x30, 0x09, 0x31, 0x09, 0x32, 0x09, 0x33, 0x09, 0x34, 0x09, 0x35, 0x09, 0x36, 0x09, 0x37, // X Y Z Rx Ry Rz Slider Dial
  0x16, 0x01, 0x80, //   Logical Minimum (-32767)
  0x26, 0xFF, 0x7F, //   Logical Maximum (32767)
  0x75, 0x10,       //   Report Size 16
  0x95, 0x08,       //   Report Count 8
  0x81, 0x02,       //   Input (Data, Var, Abs)
  0xC0              // End Collection
};
#endif

#if defined(HID_AVR)
static HIDSubDescriptor HidNode(HidReport, sizeof(HidReport));
#elif defined(HID_ESP32)
USBHID Hid;
class RcGamepad : public USBHIDDevice
{
public:
  RcGamepad() { static bool added = false; if (!added) { added = true; Hid.addDevice(this, sizeof(HidReport)); } }
  uint16_t _onGetDescriptor(uint8_t* buffer) override { memcpy(buffer, HidReport, sizeof(HidReport)); return sizeof(HidReport); }
  void send(const PadReport& r) { Hid.SendReport(3, &r, sizeof(r)); }
};
RcGamepad Gamepad;
#endif

void StartHid()
{
#if defined(HID_AVR)
  HID().AppendDescriptor(&HidNode);
#elif defined(HID_ESP32)
  USB.productName("Recharge Connect");
  Hid.begin();
  USB.begin();
#elif defined(HID_PICO)
  Joystick.useManualSend(true);
  Joystick.begin();
#endif
}

void SendHid(const PadReport& r)
{
#if defined(HID_AVR)
  HID().SendReport(3, &r, sizeof(r));
#elif defined(HID_ESP32)
  Gamepad.send(r);
#elif defined(HID_PICO)
  // The Pico core's game controller has 6 axes (slider and dial are left out) and 32 buttons.
  auto to10 = [](int16_t v) { return (int)(((int32_t)v + 32767) * 1023 / 65534); };
  Joystick.X(to10(r.axes[0])); Joystick.Y(to10(r.axes[1])); Joystick.Z(to10(r.axes[2]));
  Joystick.Zrotate(to10(r.axes[3])); Joystick.sliderLeft(to10(r.axes[4])); Joystick.sliderRight(to10(r.axes[5]));
  for (uint8_t b = 0; b < 32; ++b) Joystick.button(b + 1, (r.buttons >> b) & 1);
  Joystick.send_now();
#else
  (void)r;
#endif
}

int16_t Calibrated(uint8_t ch, uint16_t us)
{
  if (ch >= NUM_CH || us == 0) return 0;
  const Cal& c = S.cal[ch];
  int32_t v;
  if (us >= (uint16_t)c.mid) v = c.hi > c.mid ? (int32_t)(us - c.mid) * 32767 / (c.hi - c.mid) : 0;
  else v = c.mid > c.lo ? -(int32_t)(c.mid - us) * 32767 / (c.mid - c.lo) : 0;
  v = constrain(v, -32767, 32767);
  return c.rev ? -v : v;
}

// ---------------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------------

char Line[48];
uint8_t LineLen = 0;

void Identity()
{
  Serial.print(F("I,RechargeRC," FW_VERSION "," RC_BOARD ","));
  Serial.print(S.mode);
  Serial.print(',');
  Serial.println(ChannelCount());
}

void StartInput()
{
  for (uint8_t i = 0; i < NUM_CH; ++i) Pulse[i] = 0;
  if (S.mode == MODE_PWM || S.mode == MODE_PPM) StartCapture(); else StartBus();
}
void StopInput() { StopCapture(); StopBus(); }

void Command(char* l)
{
  int v[6] = { 0 };
  uint8_t n = 0;
  for (char* p = strchr(l, ','); p && n < 6; p = strchr(p + 1, ',')) v[n++] = atoi(p + 1);
  switch (l[0])
  {
    case '?': Identity(); return;
    case 'M':
      if (n < 1 || v[0] < 0 || v[0] > MODE_SBUS) { Serial.println(F("ERR,mode")); return; }
      if (v[0] >= MODE_IBUS && !HasBus()) { Serial.println(F("ERR,bus-needs-uart")); return; }
      StopInput(); S.mode = v[0]; SaveSettings(); StartInput(); Serial.println(F("OK")); Identity(); return;
    case 'K':
      if (n < 5 || v[0] < 1 || v[0] > NUM_CH || !(v[1] < v[2] && v[2] < v[3])) { Serial.println(F("ERR,cal")); return; }
      S.cal[v[0] - 1] = { (int16_t)v[1], (int16_t)v[2], (int16_t)v[3], (uint8_t)(v[4] ? 1 : 0) };
      SaveSettings(); Serial.println(F("OK")); return;
    case 'k':
      for (uint8_t i = 0; i < NUM_CH; ++i)
      {
        Serial.print(F("K,")); Serial.print(i + 1); Serial.print(','); Serial.print(S.cal[i].lo); Serial.print(',');
        Serial.print(S.cal[i].mid); Serial.print(','); Serial.print(S.cal[i].hi); Serial.print(','); Serial.println(S.cal[i].rev);
      }
      Serial.print(F("X"));
      for (uint8_t a = 0; a < NUM_AXES; ++a) { Serial.print(','); Serial.print(S.axis[a]); }
      Serial.println();
      return;
    case 'A':
      if (n < 2 || v[0] < 0 || v[0] >= NUM_AXES || v[1] < 0 || v[1] > NUM_CH) { Serial.println(F("ERR,axis")); return; }
      S.axis[v[0]] = v[1]; SaveSettings(); Serial.println(F("OK")); return;
    case 'R': StopInput(); DefaultSettings(); SaveSettings(); StartInput(); Serial.println(F("OK")); return;
  }
  Serial.println(F("ERR,unknown"));
}

void ReadCommands()
{
  while (Serial.available())
  {
    const char c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') { Line[LineLen] = 0; if (LineLen) Command(Line); LineLen = 0; continue; }
    if (LineLen < sizeof(Line) - 1) Line[LineLen++] = c;
  }
}

// ---------------------------------------------------------------------------------------------------------------------

void setup()
{
  StartHid();
  Serial.begin(115200);
  LoadSettings();
  StartInput();
  Identity();
}

uint32_t NextSend = 0;

void loop()
{
  ReadCommands();
#if defined(BUS_SERIAL)
  if (S.mode == MODE_IBUS) ReadIbus(BUS_SERIAL);
  else if (S.mode == MODE_SBUS) ReadSbus(BUS_SERIAL);
#endif
  const uint32_t now = millis();
  if ((int32_t)(now - NextSend) < 0) return;
  NextSend = now + 20;

  uint16_t p[NUM_CH];
  noInterrupts();
  for (uint8_t i = 0; i < NUM_CH; ++i) p[i] = Pulse[i];
  const uint32_t last = LastFrameMs;
  interrupts();
  const bool ok = last != 0 && now - last < FAILSAFE_MS;

  PadReport r = {};
  for (uint8_t a = 0; a < NUM_AXES; ++a) r.axes[a] = ok && S.axis[a] ? Calibrated(S.axis[a] - 1, p[S.axis[a] - 1]) : 0; // lost: centre
  if (ok)
    for (uint8_t c = 0; c < NUM_CH; ++c)
    {
      if (!p[c] || c + 1 == S.axis[0] || c + 1 == S.axis[1]) continue;
      const int16_t v = Calibrated(c, p[c]);
      if (v < -16384) r.buttons |= 1UL << (c * 2);
      if (v > 16384) r.buttons |= 1UL << (c * 2 + 1);
    }
  SendHid(r);

  Serial.print(F("C,"));
  Serial.print((ok ? 1 : 0) | ((S.mode == MODE_SBUS && SbusFailsafe) ? 2 : 0));
  for (uint8_t i = 0; i < NUM_CH; ++i) { Serial.print(','); Serial.print(p[i]); }
  Serial.println();
}
