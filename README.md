# Recharge Connect

Drive [Recharge](https://store.steampowered.com/) with your own RC car transmitter. A small board (Arduino, ESP32, ESP8266 or Raspberry Pi Pico) reads your receiver;
a web page installs the software on the board, shows the wiring and helps you set up steering and throttle. Nothing to
install on the computer.

**Open it:** https://batushn.github.io/recharge-connect/ (Chrome, Edge or Opera on a computer).

*Türkçe: Kendi RC kumandanla Recharge oyna. Küçük bir kart (Arduino, ESP32, ESP8266 ya da Raspberry Pi Pico) alıcını okur; web sayfası yazılımı karta yükler, kabloları
gösterir ve direksiyonla gazı ayarlamana yardım eder. Bilgisayara bir şey kurmana gerek yok.*

## How it works

```
transmitter ))) receiver --wires--> board --USB--> computer
```

| Board | What the computer sees |
|---|---|
| Pro Micro, Leonardo, Micro (ATmega32u4), ESP32-S3, ESP32-S2, Raspberry Pi Pico, Pico 2 | A USB game controller (8 axes and 32 buttons; Pico: 6 axes) and the serial stream. Works in Recharge and in any game that takes a game controller. |
| Uno, Nano, Mega, ESP32, ESP32-C3, ESP8266 | A serial port with the channel values. Recharge reads it directly. |

Receivers: separate wires (PWM, the usual car receiver), PPM, iBUS (FlySky) and SBUS (FrSky, Futaba). iBUS and SBUS need
a board with a spare hardware UART (everything except Uno, Nano and ESP8266). On AVR boards SBUS also needs an inverter
or an "uninverted SBUS" output; ESP32 and Pico boards invert the signal themselves.

## Use it

Open the page in **Chrome, Edge or Opera** on Windows, macOS or Linux (the page uses Web Serial). Follow the steps:
board, receiver, wiring, install, test, calibrate.

- Linux: your user must be in the `dialout` group (`uucp` on Arch) to open serial ports.
- Cheap Nano and Uno copies use the CH340 USB chip; Windows and macOS may need its driver.
- In Recharge, boards without native USB are found while Settings > Controls > Wheel / RC is open (opening an unknown
  serial port restarts an Arduino and could disturb other devices, so the game does not probe ports on its own). After
  that the game remembers the port and connects at start-up. Close the setup page first: only one program can hold the
  port.

## Run the page locally

```sh
cd web
python3 -m http.server 8000
# open http://localhost:8000
```

Web Serial only works on `https://` or `localhost`. Any static host works (GitHub Pages, Netlify, Cloudflare Pages):
publish the `web/` folder.

Preview without hardware: `http://localhost:8000/?demo` (a pretend board with a moving transmitter). `?lang=<code>` picks the language.

The page speaks the game's 17 languages: English, Türkçe, Deutsch, Français, Español, Italiano, Português, Polski,
Čeština, Magyar, Русский, Українська, العربية, 日本語, 한국어, 简体中文 and 繁體中文. English and Turkish are in
`web/js/i18n.js`, the rest in `web/js/lang/<code>.js` (same keys as `en`). It picks the browser's language the first time.

## Repository

| Path | What |
|---|---|
| `firmware/RechargeRC/RechargeRC.ino` | The board software (PWM, PPM, iBUS, SBUS in; HID game controller and serial out) |
| `web/` | The setup page (static: HTML, CSS, JavaScript modules) |
| `web/js/flash.js` | Firmware upload: Intel HEX, STK500 v1 (Optiboot), STK500 v2 (Mega), AVR109 (Caterina) over Web Serial; ESP via esptool-js; UF2 copy for the Pico |
| `web/vendor/esptool.js` | [esptool-js](https://github.com/espressif/esptool-js) 0.7.1 bundle (Apache-2.0, see `esptool.LICENSE`) |
| `web/firmware/` | Pre-built firmware (`.hex` AVR, `.bin` ESP, `.uf2` Pico), made by `tools/build-firmware.sh` (arduino-cli with the `arduino:avr`, `esp32:esp32` 3.3, `esp8266:esp8266` 3.1 and `rp2040:rp2040` 6.5 cores) |
| `docs/protocol.md` | The serial protocol (for games and tools that read the board) |
| `test/flash.test.mjs` | Upload test against simulated bootloaders: `node test/flash.test.mjs` |

## Channels

Up to 16 channels. Channel 1 is steering and channel 2 throttle; every other channel becomes two game controller buttons
(switch down / switch up) and the first six of them also axes, so switches and knobs can be bound to anything in the game.
With separate PWM wires a board reads as many channels as it has capture pins:

| Board | PWM channels | One-wire receivers |
|---|---|---|
| Uno, Nano | 16 (D2–D12, A0–A4) | PPM 16 |
| Mega 2560 | 16 (D2, D3, D21–D18, A8–A15, D10, D11) | PPM 16, iBUS 14, SBUS 16 |
| Leonardo, Micro | 12 (D3, D2, D0, D1, D7–D10, MISO, SCK, MOSI, D11) | PPM 16, iBUS 14, SBUS 16 |
| Pro Micro | 11 (3, 2, RX, TX, 7–10, 14–16) | PPM 16, iBUS 14, SBUS 16 |
| ESP32, ESP32-S3, ESP32-S2 | 16 | PPM 16, iBUS 14, SBUS 16 |
| ESP32-C3 | 8 | PPM 16, iBUS 14, SBUS 16 |
| ESP8266 | 6 (D5, D6, D7, D1, D2, D8) | PPM 16 |
| Pico, Pico 2 | 16 (GP2–GP8, GP10–GP18) | PPM 16, iBUS 14, SBUS 16 |

The full pin order per board is in `web/js/boards.js` (it matches `PIN_LIST` in the firmware); the setup page draws it.

## Wiring

The first four channels:

| Board | CH1 steering | CH2 throttle | CH3 | CH4 | PPM | iBUS / SBUS |
|---|---|---|---|---|---|---|
| Uno, Nano | D2 | D3 | D4 | D5 | D2 | not supported |
| Pro Micro | 3 | 2 | RX | TX | 3 | RX |
| Leonardo, Micro | D3 | D2 | D0 (RX) | D1 (TX) | D3 | D0 (RX) |
| Mega 2560 | D2 | D3 | D21 | D20 | D2 | D19 (RX1) |
| ESP32 DevKit | GPIO13 | GPIO14 | GPIO27 | GPIO26 | GPIO13 | GPIO16 |
| ESP32-S3, ESP32-S2 | GPIO4 | GPIO5 | GPIO6 | GPIO7 | GPIO4 | GPIO18 |
| ESP32-C3 | GPIO3 | GPIO4 | GPIO5 | GPIO6 | GPIO3 | GPIO20 |
| ESP8266 (NodeMCU, D1 mini) | D5 | D6 | D7 | D1 | D5 | not supported |
| Pico, Pico 2 | GP2 | GP3 | GP4 | GP5 | GP2 | GP9 |

Receiver `+` to 5V (Pro Micro: VCC, ESP32 DevKit and ESP8266: VIN, S2 Mini and Pico: VBUS), `–` to GND. ESP and Pico
boards use 3.3 V logic; nearly all receivers send 3.3 V signals, which is safe. Use the receiver on its own: no servo or speed controller on it while
it is powered from USB.

## Fonts

The page uses free fonts under the SIL Open Font License that look close to the game's own: Bebas Neue, Anton,
Archivo Black and Quicksand. Each has every Turkish letter; their licences are in `web/fonts/OFL-*.txt`.

## Licence

MIT. See [LICENSE](LICENSE).
