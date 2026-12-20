# Serial protocol

Every board running the Recharge RC firmware speaks this on its USB serial port: **115200 baud, 8N1**, text lines ending in
`\n`. On boards with native USB (ATmega32u4, ESP32-S2/S3, RP2040/RP2350) it runs next to the HID game controller (both
at once).

## Board to computer

| Line | When | Meaning |
|---|---|---|
| `I,RechargeRC,<version>,<board>,<mode>,<channels>` | on boot and on `?` | identity. `board`: `328p`, `32u4`, `mega`, `esp32`, `esp32s2`, `esp32s3`, `esp32c3`, `esp8266`, `rp2040`. `mode`: 0 PWM, 1 PPM, 2 iBUS, 3 SBUS. `channels`: how many the current mode can deliver (PWM: the board's capture pins, PPM 16, iBUS 14, SBUS 16). Sent again after `M` |
| `C,<flags>,<ch1>,...,<ch16>` | 50 times a second | raw pulse widths in microseconds, 0 = channel not seen. `flags` bit 0: signal OK (a frame in the last 150 ms), bit 1: receiver failsafe (SBUS) |
| `K,<ch>,<min>,<mid>,<max>,<reverse>` | on `k` | the stored calibration of one channel |
| `X,<a0>,...,<a7>` | on `k`, after the `K` lines | channel (1..16, 0 = none) per axis: `a0` steering, `a1` throttle |
| `OK` / `ERR,<reason>` | after a command | |

## Computer to board

| Command | Meaning |
|---|---|
| `?` | identity |
| `M,<mode>` | input mode (saved). Uno, Nano and ESP8266 accept 0 and 1 only (`ERR,bus-needs-uart`) |
| `K,<ch>,<min>,<mid>,<max>,<reverse>` | calibration of channel 1..16 (saved). `min < mid < max` |
| `k` | print the calibration and the axis map |
| `A,<axis>,<ch>` | HID axis 0..7 (X, Y, Z, Rx, Ry, Rz, Slider, Dial) takes channel 1..16, 0 = unused (saved) |
| `R` | factory settings |

## Reading it in a game

1. Open each serial port at 115200 (Uno / Nano restart when the port opens: wait about 1.5 s).
2. Send `?\n`; a board answers `I,RechargeRC,...` within a second. Ignore ports that do not.
3. Read `C` lines. Map a channel with the stored calibration (`k`) or your own:
   `v = us >= mid ? (us - mid) / (max - mid) : -(mid - us) / (mid - min)`, clamp to -1..1, negate when `reverse` is 1.
4. Signal lost (`flags` bit 0 clear, or no `C` line for 300 ms): steering centre, throttle neutral.

Steering and throttle are the channels in the `X` line (`a0`, `a1`); the setup page writes the player's choice there.
The HID axes follow the same map: X steering, Y throttle.

Recharge does this itself: unknown ports are probed only while the player looks at
the Wheel / RC settings, a port that does not answer is left alone until it is unplugged, and ports of boards with
native USB (`32u4`, `esp32s2`, `esp32s3`, `rp2040`) are closed again because their game controller is read instead.
Each board becomes a virtual game controller with the HID report's axes and buttons.

## Game controller (HID) report

Boards with native USB also show up as a game controller with 8 axes (Pico: 6, no slider and dial) and 32 buttons.
Every channel except steering and throttle gives two buttons: channel N presses button 2N-1 when it is below a quarter
of its travel (switch down) and button 2N when it is above three quarters (switch up). A three-position switch presses
neither in the middle. The calibration (`K`) sets the travel. So a 10-channel transmitter gives steering, throttle and up
to 16 buttons, and the game binds them like any controller buttons.
