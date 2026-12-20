#!/bin/bash
# Builds every image in web/firmware/ with arduino-cli. Run from the repository root.
# Cores: arduino:avr, esp32:esp32, esp8266:esp8266, rp2040:rp2040 (earlephilhower/arduino-pico index).
set -e
build() # fqbn, output name, file the core writes, extension
{
  local out; out=$(mktemp -d)
  arduino-cli compile -b "$1" --output-dir "$out" firmware/RechargeRC >/dev/null
  cp "$out/RechargeRC.ino.$3" "web/firmware/$2.$4"
  echo "$2.$4 $(stat -c %s "web/firmware/$2.$4") bytes"
}
build arduino:avr:uno uno hex hex
build arduino:avr:nano nano hex hex
build arduino:avr:mega mega hex hex
build arduino:avr:leonardo leonardo hex hex
build arduino:avr:micro micro hex hex
build esp32:esp32:esp32 esp32 merged.bin bin
build esp32:esp32:esp32s3:USBMode=default,CDCOnBoot=cdc esp32s3 merged.bin bin
build esp32:esp32:esp32s2:CDCOnBoot=cdc esp32s2 merged.bin bin
build esp32:esp32:esp32c3:CDCOnBoot=cdc esp32c3 merged.bin bin
build esp8266:esp8266:nodemcuv2 esp8266 bin bin
build rp2040:rp2040:rpipico pico uf2 uf2
build rp2040:rp2040:rpipico2 pico2 uf2 uf2

# The ESP32 merged images are padded with 0xFF up to the flash size; cut the padding (4 KB aligned) to keep downloads small.
for f in web/firmware/esp32*.bin; do
  python3 - "$f" <<'PY'
import sys
p = sys.argv[1]; d = open(p, 'rb').read(); n = len(d.rstrip(b'\xff')); n = (n + 4095) // 4096 * 4096
open(p, 'wb').write(d[:n]); print(p, n, 'bytes after trim')
PY
done
