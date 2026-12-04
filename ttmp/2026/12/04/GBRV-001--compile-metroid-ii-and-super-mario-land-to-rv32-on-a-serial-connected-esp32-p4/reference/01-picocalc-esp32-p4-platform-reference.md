---
Title: PicoCalc ESP32-P4 platform reference
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/port/esp32p4/main/bus_p4.c
      Note: ds-js-os I2C (keyboard) and SPI (panel) workers; bounce-buffer pixel path
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/apps/js/picocalc/drivers/display.js
      Note: ST7365P init sequence and flush (CASET/RASET/RAMWR)
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/apps/js/picocalc/drivers/keyboard.js
      Note: keyboard polling protocol and key-code names
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/apps/js/picocalc/drivers/power.js
      Note: backlight (0x05) and battery (0x0B) registers
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/port/esp32p4/main/main_p4.c
      Note: UART0 console, task/core layout, shot protocol
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/port/esp32p4/sdkconfig.defaults
      Note: build configuration the standalone firmware should copy
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/port/esp32p4/partitions.csv
      Note: partition layout to keep identical
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/bench/board/device.py
      Note: serial lock, console, esptool, run_app/install/restore
    - Path: /home/manuel/code/wesen/2026-10-20--ds-js-os/bench/board/playable.py
      Note: playable firmware store and restore
    - Path: /home/manuel/code/wesen/go-go-golems/esp32-s3-m5/0099-esp32-p4-picocalc-display-keyboard/main/app_main.c
      Note: standalone ESP-IDF LCD driver, the closest template for the GB firmware
    - Path: /home/manuel/code/wesen/go-go-golems/esp32-s3-m5/0099-esp32-p4-picocalc-display-keyboard/main/picocalc_keyboard.c
      Note: standalone ESP-IDF keyboard driver
ExternalSources: []
Summary: "Evidence-backed reference for writing a standalone ESP-IDF 5.4.2 firmware on the PicoCalc ESP32-P4: ST7365P LCD, STM32 keyboard, UART0 console, sdkconfig/partitions, executing generated RV32 code from PSRAM, host tooling and the picocalc-os restore procedure, PIE and performance facts."
LastUpdated: 2026-12-04T01:02:06.584440189-05:00
WhatFor: "Writing the Game Boy firmware's LCD, keyboard and console drivers, its build configuration, and its code loader without guessing."
WhenToUse: "Before writing or changing any board-facing code or configuration of the GB firmware, and before flashing the board."
---

# PicoCalc ESP32-P4 platform reference

## Goal

This document collects, with file and line evidence, every hardware and platform fact a **standalone** ESP-IDF
v5.4.2 firmware needs to run statically recompiled Game Boy games on the PicoCalc with the ESP32-P4 core:
drawing on the LCD, reading the keyboard, talking to the host on UART0, configuring the build, running RV32 code
that was generated elsewhere, and putting the user's `picocalc-os` firmware back afterwards.

## Context

The PicoCalc (ClockworkPi) normally carries a Raspberry Pi Pico. In this unit the Pico socket holds a Waveshare
ESP32-P4-WIFI6 board on a "same-position" adapter: each Pico pin lands on the Waveshare header pin in the same
physical position. Two codebases already drive this hardware:

- **ds-js-os** (`/home/manuel/code/wesen/2026-10-20--ds-js-os`, the board's current firmware `picocalc-os-p4`).
  Its ESP32-P4 port (`firmware/port/esp32p4/`) is thin C: `main/bus_p4.c` owns the I2C and SPI hardware, while the
  LCD init sequence and the keyboard protocol live in JavaScript drivers (`apps/js/picocalc/drivers/*.js`) that the
  kernel runs.
- **Project 0099** (`/home/manuel/code/wesen/go-go-golems/esp32-s3-m5/0099-esp32-p4-picocalc-display-keyboard`), a
  plain ESP-IDF app with no OS layer. ds-js-os's port design doc says the pin map, the SPLL SPI clock and the
  keyboard timing "were verified on hardware in project 0099"
  (`ds-js-os/ttmp/2026/10/24/PICOCALC-P4-PORT--*/design-doc/01-*.md:127`). **0099 is the closest template for the
  GB firmware**; ds-js-os adds the later robustness fixes (40 MHz, aligned DMA, keyboard hold).

Path abbreviations used below: `DS` = `/home/manuel/code/wesen/2026-10-20--ds-js-os`, `P4` =
`DS/firmware/port/esp32p4`, `O99` = the 0099 project directory, `IDF` = `~/esp/esp-idf-5.4.2`.

Each fact is marked **(verified)** when the cited code or log ran on this board, **(IDF source)** when it is read
from ESP-IDF, and **(derived)** when it is my arithmetic or recommendation and has not run on the board.

## Quick Reference

### Board facts at a glance

| Item | Value | Evidence |
|---|---|---|
| SoC | ESP32-P4, chip revision v1.3, 2 HP RISC-V cores at 360 MHz | boot log `DS/ttmp/2026/11/01/PICOCALC-SPEED--*/various/06-*.log` ("chip revision: v1.3", "cpu freq: 360000000 Hz") (verified) |
| ISA | `misa` 0x40901125 = RV32IMAFC + Espressif custom extension | `DS/docs/rv32-executors.md:90-92` (verified) |
| Flash | 32 MB, DIO, 80 MHz | `P4/sdkconfig.defaults:8-10`; boot log "SPI Mode: DIO", "SPI Speed: 80MHz" (verified) |
| PSRAM | 32 MB AP Memory, hex (x16), 200 MHz, mapped at 0x48000000-0x4C000000 | boot log "hex_psram ... density 256 Mbit", "Speed: 200MHz"; `IDF/components/soc/esp32p4/include/soc/soc.h:158-159` |
| Internal SRAM | 0x4FF00000-0x4FFC0000 (768 KB, minus the L2 cache) | `IDF/.../soc.h:170-171`, SPEED design doc `:118-126` |
| LCD | ST7365P, 320x320, RGB565 big-endian, SPI2 mode 0 | below |
| Keyboard | STM32 "southbridge", I2C 0x1F at 10 kHz | below |
| Console | UART0, GPIO37 TX / GPIO38 RX, CH343 bridge, 115200 8N1 | below |

### Pin map (verified)

| Function | Pico pin | ESP32-P4 GPIO | Evidence |
|---|---|---|---|
| Keyboard I2C SDA | GP6 | 50 | `P4/main/p4.h:9`, `O99/main/picocalc_keyboard.h:16` |
| Keyboard I2C SCL | GP7 | 49 | `P4/main/p4.h:10` |
| LCD SCK | GP10 | 3 | `P4/main/p4.h:11` |
| LCD MOSI | GP11 | 2 | `P4/main/p4.h:12` |
| LCD MISO | GP12 | not used | `O99/README.md:22` |
| LCD CS | GP13 | 7 | `P4/main/p4.h:13` |
| LCD D/C | GP14 | 24 | `P4/main/p4.h:14` |
| LCD RST | GP15 | 25 | `P4/main/p4.h:15` |
| Console TX / RX | (Waveshare CH343) | 37 / 38 | `P4/sdkconfig.defaults:4`; `IDF/components/soc/esp32p4/include/soc/uart_pins.h:15-16` (`U0RXD_GPIO_NUM 38`, `U0TXD_GPIO_NUM 37`) |

There is **no tearing-effect (TE) line and no MISO**: the panel cannot be read back and frames cannot be
synchronised to its refresh. GPIO2/3 are JTAG pins and GPIO24/25 are the USB-Serial-JTAG D-/D+ pins by default;
using them for the LCD disables on-chip USB JTAG, which this setup does not use
(`esp32-s3-m5/ttmp/2026/06/01/ESP32-P4-PICOCALC--*/sources/esp32-p4-waveshare-board-pinout.md`, "Available but with
caveats" table). GPIO35 drives the CH343 auto-reset circuit and must not be used (same file).

### One-screen summary for the GB firmware (derived from the sections below)

- **LCD:** `spi_bus_initialize(SPI2_HOST, {mosi=2, sclk=3, miso=-1, max_transfer_sz=32768}, SPI_DMA_CH_AUTO)`;
  device `{clock_source=SPI_CLK_SRC_SPLL, clock_speed_hz=40000000, mode=0, spics_io_num=7, queue_size=4}`;
  D/C on GPIO24 by hand; RST pulse 10/30/150 ms; `SWRESET`, 150 ms, `SLPOUT`, 150 ms, `COLMOD 0x55`, 10 ms,
  `MADCTL 0x48`, `INVON`, 10 ms, `DISPON`, 50 ms. Pixels big-endian RGB565 from **internal, DMA-capable, cache-line
  aligned** bounce buffers.
- **Keyboard:** I2C0 master on SDA 50 / SCL 49, internal pull-ups, glitch filter 7, device 0x1F at **10 kHz**.
  Every register read is *write reg, wait 2 ms, read*. Poll status `0x04` every 20 ms (count = bits 0-4), then read
  FIFO `0x09` (2 bytes: state, code) that many times. States 1 down, 2 hold, 3 up.
- **Console:** UART0 at 115200; install the UART driver and route stdio through it; one command per line; answer
  with lines ending in `#OK <cmd>` so ds-js-os's host library can drive it unchanged.
- **Config:** copy `P4/sdkconfig.defaults` minus the FAT/LFN lines, plus `CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_360=y`;
  copy `P4/partitions.csv` byte for byte.
- **Code from PSRAM:** allocate with `MALLOC_CAP_SPIRAM`, copy, write back the D-cache, invalidate the I-cache,
  `fence.i`, call. The PMP leaves PSRAM executable in machine mode.

---

## 1. The LCD

### 1.1 Controller, resolution and pixel format

- **Controller: ST7365P** (`DS/apps/js/picocalc/drivers/display.js:1` "the ST7365P panel on SPI2";
  `DS/firmware/sim/st7365p.c:1`). Some PicoCalc notes call it ILI9488/ILI9488P-compatible
  (`PICOCALC-P4-PORT` design doc `:112`; `esp32-s3-m5/.../sources/picocalc-notes-github.md` "ILI9488P"). Only the
  standard MIPI DCS commands below are used, which both controllers accept.
- **Resolution: 320 x 320** (`O99/main/app_main.c:48-49`; `DS/firmware/sim/st7365p.c:14-15`; the controller's
  GRAM is 320 x 480, `st7365p.c:16`).
- **Pixel format: RGB565, 16 bits per pixel** via `COLMOD 0x55` (`display.js:14`, `O99/main/app_main.c:294-295`).
- **Byte order: big-endian** — high byte first on the wire. ds-js-os byte-swaps each little-endian `uint16_t` of its
  framebuffer into the bounce buffer (`P4/main/bus_p4.c:204-205`):

  ```c
  uint16_t v = r->px[(size_t)(r->y + row) * r->stride + r->x + col];
  b[k] = (uint8_t)(v >> 8); b[k + 1] = (uint8_t)v;   // the panel takes RGB565 big-endian
  ```

  0099's colour constants confirm the channel order: red `0xF800`, green `0x07E0`, blue `0x001F`
  (`O99/main/app_main.c` `color_from_name`).

### 1.2 SPI bus: host, mode, clock

- **SPI2_HOST, mode 0, CS on GPIO7 handled by the driver, D/C toggled by hand** (`P4/main/bus_p4.c:168-171`,
  `O99/main/app_main.c:190-200`).
- **Clock source must be `SPI_CLK_SRC_SPLL`.** The LCD pins go through the GPIO matrix; the P4's default SPI source
  is XTAL (40 MHz) and ESP-IDF then rejects any SCLK above 20 MHz (`bus_p4.c:169`; `O99/main/app_main.c:50-55`;
  0099 throughput guide `design-doc/04-*.md:47, 142`). With SPLL, 40 MHz and 80 MHz both produce exactly the
  requested clock ("40000 kHz actual", P4-PORT diary; "actual_khz=80000", 0099 guide `:244`). Requesting 75 MHz
  gives an actual 60 MHz (0099 guide `:296`). The GPSPI driver's hard ceiling is 80 MHz (0099 guide `:140`).
- **ds-js-os runs the panel at 40 MHz** because 80 MHz "worked once but ghosted on the removable display"
  (`display.js:9`). 0099 defaults to 80 MHz (`O99/main/app_main.c:54`) and measured clean fills there; treat
  80 MHz as an opt-in after a visual check on this unit.

```c
// P4/main/bus_p4.c:168-177
spi_device_interface_config_t cfg = {
  .clock_source = SPI_CLK_SRC_SPLL,   // the default (XTAL) source rejects clocks above 20 MHz on these GPIO-matrix pins
  .clock_speed_hz = hz, .mode = 0, .spics_io_num = PIN_LCD_CS, .queue_size = 4,
};
esp_err_t err = spi_bus_add_device(SPI2_HOST, &cfg, &spi_dev);
...
spi_device_get_actual_freq(spi_dev, &khz);
ESP_LOGI(TAG, "spi2: panel device at %d Hz requested, %d kHz actual", hz, khz);
```

```c
// P4/main/bus_p4.c:299-301 — the bus; max_transfer_sz is 32 KB (CHUNK, bus_p4.c:160)
spi_bus_config_t sb = { .mosi_io_num = PIN_LCD_MOSI, .miso_io_num = -1, .sclk_io_num = PIN_LCD_SCK,
                        .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = CHUNK };
ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &sb, SPI_DMA_CH_AUTO));
```

### 1.3 Reset and the complete init sequence (verified)

Hardware reset first (`P4/main/bus_p4.c:292-297`, identical in `O99/main/app_main.c:180-188`): D/C and RST as
outputs, then **RST high 10 ms, low 30 ms, high 150 ms**.

Then the command sequence. ds-js-os (`DS/apps/js/picocalc/drivers/display.js:10-20`) and 0099
(`O99/main/app_main.c:281-306`) send exactly the same six commands:

| # | Command | Params | Delay after | Meaning |
|---|---|---|---|---|
| 1 | `0x01` SWRESET | — | 150 ms | software reset |
| 2 | `0x11` SLPOUT | — | 150 ms | leave sleep |
| 3 | `0x3A` COLMOD | `0x55` | 10 ms | 16 bpp RGB565 |
| 4 | `0x36` MADCTL | `0x48` | — | MX (column order mirrored) + BGR |
| 5 | `0x21` INVON | — | 10 ms | inversion on: "this panel shows true colours with inversion on" |
| 6 | `0x29` DISPON | — | 50 ms | display on |

(The hardware RST pulse comes first.) The simulator explains the three panel
quirks (`DS/firmware/sim/st7365p.c:5-8`): columns are scanned mirrored, so **MX=1 gives an upright image**; the
panel is **BGR**, so MADCTL.BGR=1 shows RGB565 data with the right colours; the panel **inverts**, so INVON shows
true colours. No gamma, frame-rate or power-control commands are sent; the panel's defaults are used.

```js
// DS/apps/js/picocalc/drivers/display.js:9-20
s.spi = hw.spi("spi2", 40e6);   // 40 MHz: 80 MHz worked once but ghosted on the removable display
await s.spi.cmd(SWRESET);  await sleep(150);
await s.spi.cmd(SLPOUT);   await sleep(150);
await s.spi.cmd(COLMOD, [0x55]);  // 16 bits per pixel, RGB565
await sleep(10);
await s.spi.cmd(MADCTL, [0x48]);  // column order mirrored (MX), BGR panel
await s.spi.cmd(INVON);           // this panel shows true colours with inversion on
await sleep(10);
await s.spi.cmd(DISPON);   await sleep(50);
```

### 1.4 Drawing a rectangle

A rectangle is `CASET x0..x1`, `RASET y0..y1` (each four bytes, big-endian 16-bit start and end, inclusive),
`RAMWR`, then `w*h*2` bytes of pixels with D/C high (`display.js:4, 40`; `O99/main/app_main.c:310-317`):

```c
// O99/main/app_main.c:310-317
uint8_t col[] = {x0 >> 8, x0 & 0xff, x1 >> 8, x1 & 0xff};
uint8_t row[] = {y0 >> 8, y0 & 0xff, y1 >> 8, y1 & 0xff};
lcd_cmd_data(LCD_CMD_CASET, col, sizeof(col));
lcd_cmd_data(LCD_CMD_RASET, row, sizeof(row));
return lcd_cmd(LCD_CMD_RAMWR);
```

D/C protocol: **D/C low for the command byte, high for its parameters and for pixels** (`bus_p4.c:151, 229-237,
194`). Because D/C is a plain GPIO, it may only change when no queued transaction is still on the wire: ds-js-os
sends commands with `spi_device_polling_transmit` (synchronous) and drains every queued pixel transaction before
returning (`bus_p4.c:181-185, 217`).

For the Game Boy: a 160x144 picture centred 1:1 is a window `CASET 80..239`, `RASET 88..231`; a 2x picture
(320x288) is `CASET 0..319`, `RASET 16..303` (derived).

### 1.5 How pixels are sent: DMA rules that matter

ds-js-os uses **raw `spi_master` (not `esp_lcd`)**, with these rules (`P4/main/bus_p4.c:151-220`):

1. **PSRAM buffers cannot be DMA'd directly.** In ESP-IDF 5.4.2 `spi_master` copies any TX buffer that is not
   internal DMA-capable memory, or whose address or length is not a multiple of the cache-line alignment, into a
   fresh `heap_caps_aligned_alloc(alignment, len, MALLOC_CAP_DMA)` block as large as the transaction
   (`IDF/components/esp_driver_spi/src/gpspi/spi_master.c:1156-1169`). `esp_ptr_dma_capable()` is true only for
   0x4FF00000-0x4FFC0000 (`IDF/components/esp_hw_support/include/esp_memory_utils.h:224-226`, `soc.h:196-197`), so a
   PSRAM framebuffer is always copied. In ds-js-os this caused `ESP_ERR_NO_MEM` crashes of the display driver when
   no 32 KB internal block was free (`bus_p4.c:152-157`; PICOCALC-SPEED design doc §0, commit 8ab3b51).
2. **So the framebuffer lives in PSRAM and is copied (and byte-swapped) by the CPU into two internal bounce
   buffers** of 32 KB each, allocated aligned to the DMA cache alignment:

   ```c
   // P4/main/bus_p4.c:302-305
   esp_cache_get_alignment(MALLOC_CAP_DMA, &dma_align);   // as spi_master does for internal memory
   if (dma_align < 4) dma_align = 4;
   for (int i = 0; i < 2; i++) bounce[i] = heap_caps_aligned_alloc(dma_align, CHUNK, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
   small = heap_caps_aligned_alloc(dma_align, 64, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
   ```

3. **Every transaction is aligned.** A chunk is sent as its aligned head plus a tail shorter than one line
   (`bus_p4.c:208-214`); payloads of 4 bytes or less go inline with `SPI_TRANS_USE_TXDATA` (no DMA buffer at all,
   `bus_p4.c:181-185`). `esp_cache_get_alignment` needs `esp_mm` in `PRIV_REQUIRES` (PICOCALC-SPEED diary step 5).
4. **Double buffering:** while one bounce buffer is on the wire (`spi_device_queue_trans`), the CPU fills the other;
   results are collected in queue order (`bus_p4.c:195-217`). `queue_size = 4` covers two chunks each with a tail.
5. `max_transfer_sz = 32768` bounds one transaction (`bus_p4.c:160, 300`).

0099 uses the same scheme without the swap: a reusable 32 KB internal DMA fill buffer
(`O99/main/app_main.c:56-57, 104-124`) and two internal row buffers for queued transfers (`:126-153, 556-601`).

### 1.6 Backlight

The LCD backlight is **not a GPIO**: it is register `0x05` of the keyboard STM32 on I2C 0x1F (value 0-255). A
write sets bit 7 of the register number; ds-js-os writes `[0x05 | 0x80, level]` and reads it back
(`DS/apps/js/picocalc/drivers/power.js:1-3, 28-33`; `DS/firmware/sim/stm32kbd.c:1-4, 41-47`). The keyboard backlight
is register `0x0A` (`stm32kbd.c:8`; esp32-s3-m5 backlight design doc `:75-76`). The real STM32 answered a backlight
read with 32 on first boot (P4-PORT diary: `{"pct":100,"charging":true,"backlight":32,"screen":true}`). The backlight
is already on after power-up, so the GB firmware need not touch it.

### 1.7 Measured throughput

| Setup | Result | Evidence |
|---|---|---|
| 0099, 80 MHz, 32 KB DMA chunks, full 320x320 fill (204,800 B) | **21 ms/fill**, 9,105-9,345 KiB/s (wire floor 20.48 ms) | 0099 guide `:55-57, 162-169, 245-246, 260` |
| 0099, 80 MHz, same with 512-byte chunks | ~32 ms/fill | 0099 guide `:55, 177` |
| 0099, 80 MHz, checker pattern from a buffer | 33-34 ms/frame, 6,052 KiB/s | 0099 guide `:60, 73, 261` |
| ds-js-os, 40 MHz + bounce copy, compositor flushes | 468,834 B in 120 ms bus time (93.8 ms on the wire), about 78 % | P4-PORT design doc `:830` |
| ds-js-os, 40 MHz, measured clock | "40000 kHz actual" | P4-PORT diary step "What worked" |

For the GB picture (derived from the wire rate, 5 MB/s at 40 MHz, 10 MB/s at 80 MHz): 1:1 160x144 = 46,080 B,
9.2 ms at 40 MHz / 4.6 ms at 80 MHz; 2x 320x288 = 184,320 B, 36.9 ms at 40 MHz (at most ~27 fps) / 18.4 ms at
80 MHz (~54 fps). At 78 % efficiency the 40 MHz 2x case is ~47 ms. A 59.7 Hz 2x picture therefore needs 80 MHz
or dirty-region updates.

---

## 2. The keyboard (STM32 southbridge)

### 2.1 Bus and device (verified)

- **I2C0 master, SDA GPIO50, SCL GPIO49, internal pull-ups, glitch filter 7** (`P4/main/bus_p4.c:308-310`,
  `O99/main/picocalc_keyboard.c:33-40`).
- **Device address 0x1F, 7-bit; bus speed 10 kHz** — "the controller runs its I2C at 10 kHz"
  (`DS/apps/js/picocalc/drivers/keyboard.js:22`; `O99/main/picocalc_keyboard.h:18-19`).
- **Wait 100 ms after init before the first access** (`keyboard.js:23`; `picocalc_keyboard.c:64-67`; the power
  driver waits 120 ms, `power.js:40`).

```c
// O99/main/picocalc_keyboard.c:33-55
i2c_master_bus_config_t bus_cfg = { .clk_source = I2C_CLK_SRC_DEFAULT, .i2c_port = I2C_NUM_0,
    .scl_io_num = 49, .sda_io_num = 50, .glitch_ignore_cnt = 7, .flags.enable_internal_pullup = true };
i2c_new_master_bus(&bus_cfg, &s_bus);
i2c_device_config_t dev_cfg = { .dev_addr_length = I2C_ADDR_BIT_LEN_7, .device_address = 0x1F, .scl_speed_hz = 10000 };
i2c_master_bus_add_device(s_bus, &dev_cfg, &s_dev);
```

### 2.2 Register protocol

A **register read is a one-byte write of the register number, a 2 ms wait, then a read**. "The controller prepares
its answer when the register number arrives and hands it over on the next read, so the write and the read must
not be split by another driver's access to the same chip" (`keyboard.js:13-16`). Writes set bit 7 of the register
number and send the value as the second byte (`DS/firmware/sim/stm32kbd.c:1-4, 41-47`).

```c
// O99/main/picocalc_keyboard.c:90-101
err = i2c_master_transmit(s_dev, &reg, 1, 50);
vTaskDelay(pdMS_TO_TICKS(2));          // "the keyboard's 2 ms register gap"
err = i2c_master_receive(s_dev, dst, len, 50);
```

The **"2 ms register gap"** in `P4/sdkconfig.defaults:26-27` is this wait; it is why `CONFIG_FREERTOS_HZ=1000`: at
the default 100 Hz tick, `vTaskDelay(pdMS_TO_TICKS(2))` would round to 0 or 10 ms. Do not use two independent
tasks on this bus without a lock that covers the whole write-wait-read (ds-js-os runs one I2C worker task for this
reason, `bus_p4.c:1-5`).

| Reg | Name | Read returns | Write | Evidence |
|---|---|---|---|---|
| `0x01` | VER | `[?, version]` | — | `stm32kbd.c:8, 52` |
| `0x02` | CFG | config bits (0xD2 default: overflow int, key int, use mods, report mods) | yes | `stm32kbd.c:22` |
| `0x04` | KEY (status) | **1 byte**: bits 0-4 FIFO count, bit 5 caps lock, bit 6 num lock | — | `keyboard.js:29-30, 37`; `picocalc_keyboard.h:23-25` |
| `0x05` | BKL | `[0x05, LCD backlight 0-255]` | `[0x85, level]` | `power.js:3, 28-33` |
| `0x08` | RST | — | **never touch**: resets the STM32 and can wedge the bus until power-cycle | P4-PORT design doc `:145-147` |
| `0x09` | FIF (FIFO) | **2 bytes**: `[state, keycode]`, pops one event | — | `keyboard.js:32`; `picocalc_keyboard.c:143-151` |
| `0x0A` | BK2 | `[0x0A, keyboard backlight]` | `[0x8A, level]` | `stm32kbd.c:8, 46-47, 57` |
| `0x0B` | BAT | `[0x0B, v]`: `v & 0x7F` = percent, bit 7 = charging | — | `power.js:3, 21-22` |

The FIFO holds 31 events (`stm32kbd.c:10`); overflowing events are dropped by the model.

### 2.3 Polling loop and event states

ds-js-os polls **every 20 ms**: read status, take `count = status & 0x1F`, read the FIFO `count` times, stop early
on a zero state (`keyboard.js:25-38`). Event states: **1 = down (pressed), 2 = hold (repeat), 3 = up (released)**
(`keyboard.js:5`; `picocalc_keyboard.h:27-29`). A game must track a pressed-set from 1 and 3 and ignore 2.

```js
// DS/apps/js/picocalc/drivers/keyboard.js:29-37
const [status] = await readReg(s.dev, REG_KEY, 1);
let count = status & 0x1f;
while (count-- > 0) {
  const [state, code] = await readReg(s.dev, REG_FIF, 2);
  if (!state) break;
  ... publish("keys", { code, key, ch, state: STATES[state], caps: !!(status & 0x20) });
}
```

Measured: polls land every 20.0 ms; 49.5 polls/s idle; I2C occupancy 26-28 % (P4-PORT design doc `:828-829`);
the playable health window shows 240 i2c0 transfers, 1,839 ms busy in 5.24 s, 0 errors (`DS/firmware/PLAYABLE.json`).
At 10 kHz one poll costs several milliseconds of bus time, so **keyboard I/O belongs on its own task**, never
inside the emulation loop (derived).

### 2.4 Key codes

From `O99/main/picocalc_keyboard.c:180-249`, `keyboard.js:6-11`, `P4/main/main_p4.c:43-50`:

| Key | Code | Key | Code |
|---|---|---|---|
| Enter | `0x0A` | Up | `0xB5` |
| Backspace | `0x08` | Down | `0xB6` |
| Tab | `0x09` | Left | `0xB4` |
| Space | `0x20` | Right | `0xB7` |
| Esc | `0xB1` | F1-F9 | `0x81`-`0x89` |
| F10 | `0x90` | Power | `0x91` |
| Alt | `0xA1` | Left Shift / Right Shift | `0xA2` / `0xA3` |
| Sym | `0xA4` | Ctrl | `0xA5` |
| Caps Lock | `0xC1` | Break / Insert / Home | `0xD0` / `0xD1` / `0xD2` |
| Del / End | `0xD4` / `0xD5` | PgUp / PgDn | `0xD6` / `0xD7` |
| Printable characters | their ASCII code, `0x20`-`0x7E` | | |

Letters arrive as ASCII; with the default CFG `USE_MODS`, Shift or Caps Lock may turn `a` into `A`. Normalise
letters with `tolower()` and track releases by the same normalised code (derived; whether a release after a Shift
change carries the other case is not documented anywhere I found).

### 2.5 Hazards

- **Keyboard wedge:** "A reset of the P4 alone in the middle of a keyboard transaction leaves the STM32 not
  acknowledging its address until the whole PicoCalc is power-cycled (seen after flashing and after console
  resets)" (`P4/main/bus_p4.c:82-84`). Fix in ds-js-os: a console `hold` command stops the I2C worker between
  transactions before a reboot or flash (`bus_p4.c:85-96`, `main_p4.c:190-197`). Evidence: 1 wedge in 5 plain
  resets versus 0 in 10 held resets (`DS/ttmp/2026/10/31/PICOCALC-FS--*/log/01-diary.md:260`). **The GB firmware
  should implement `hold` the same way** (and print `i2c0 held between transactions; reboot or flash now` then
  `#OK hold`, so `device.quiesce()` works against it, `DS/bench/board/device.py:204-209, 312-320`).
- After a wedge, earlier work recovered by keeping the bus quiet for more than 3 s and recreating the master
  (P4-PORT design doc `:713-715`); otherwise power-cycle the PicoCalc (USB power can keep it alive).

---

## 3. UART0 console

### 3.1 Facts

- **UART0 is the ESP-IDF default console**: `CONFIG_ESP_CONSOLE_UART_DEFAULT=y`, `CONFIG_ESP_CONSOLE_SECONDARY_NONE=y`
  (`P4/sdkconfig.defaults:4-6`); resolved config `CONFIG_ESP_CONSOLE_UART_NUM=0`,
  `CONFIG_ESP_CONSOLE_UART_BAUDRATE=115200` (`P4/sdkconfig.agent-elf`). TX GPIO37, RX GPIO38 (IDF `uart_pins.h:15-16`).
- Host side: CH343 USB-UART, `/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00` (AGENTS.md;
  `DS/tools/device/p4put.py:12`).
- **The CH343's DTR/RTS lines drive IO0 and EN.** `DS/tools/device/p4cap.py:21-27` resets into the app with
  `dtr=False` (IO0 high) and pulses `rts=True` for 120 ms (EN low). "Opening the CH343 can pulse EN" (`device.py:73-74`),
  so host tools drain ~13 s of boot output before sending commands.
- **Baud:** every ds-js-os console tool uses 115200 (`device.py:68`, `p4put.py:17`, `p4cap.py:18`); esptool flashes
  at **921600** through the same CH343 (`device.py:196`). Nothing in ds-js-os, 0099 or the esp32-s3-m5 P4 tickets
  documents a console baud above 115200 on this path; a higher rate is untested.

### 3.2 How ds-js-os sets up and uses the console

```c
// P4/main/main_p4.c:288-291 — a real UART driver, so input can be read and output does not block on ROM routines
ESP_ERROR_CHECK(uart_driver_install(UART_NUM_0, 1024, 4096, 0, NULL, 0));
uart_vfs_dev_use_driver(UART_NUM_0);
setvbuf(stdout, NULL, _IOLBF, 0);
```

A console task on core 0 (priority 3) reads bytes with `uart_read_bytes(UART_NUM_0, &c, 1, portMAX_DELAY)`,
assembles lines of at most 1023 characters (CR or LF ends a line, NUL or overflow discards it), and queues each line
to the kernel task (`main_p4.c:209-225, 299`). The host protocol is:

- **Command → reply lines → `#OK <cmd>`.** Every command ends with `printf("#OK %s\n", cmd)` (`main_p4.c:203`); the
  host library sends `"\n" + command + "\n"` and reads until a line *ending* in `#OK <first word>` (another task's
  output may share the line) (`device.py:80-123`).
- **`#OCT1 {json}` fault frames:** one line, `#OCT1 ` plus a JSON object, e.g.
  `{"ev":"fault","t":…,"world":…,"file":…,"handling":…,"why":…,"crashes":…,"mem_kb":…,"limit_kb":…}`
  (`DS/firmware/nucleus/kernel.c:162-180`). Only faults use it.
- **`shot` (framebuffer capture):** `#SHOT w h`, then base64 lines (76 characters = 57 bytes) of 4-byte records
  `(count u16 LE, rgb565 u16 LE)` run-length encoding, then `#END <crc32 of the raw pixels, hex> <runs>`; encoded on
  a separate low-priority task because it "takes seconds at 115200 baud" (`main_p4.c:66-122`). The host decoder is
  `DS/tools/device/p4cap.py --shot-dir DIR`. Reusing this format lets the GB firmware's screen be verified from the
  host without a camera.
- **`key NAME [HOLD_MS]` / `type TEXT`:** inject key events that the keyboard path reads as if typed
  (`main_p4.c:42-64, 152-159`, `bus_p4.c:58-80`). Useful for scripted GB input tests.
- **`put PATH [BASE64]`:** append ≤ 680 decoded bytes per line, one `#OK put` per line (`P4/main/fs_p4.c:70-97`;
  host `DS/tools/device/p4put.py`). This is the only bulk-upload path ds-js-os has; at 115200 baud and 4/3 base64
  overhead it moves about 8 KB/s at best (derived).
- `hold`, `reboot` (holds I2C, then `esp_restart()`), `heap`, `stats` (`main_p4.c:124-128, 190-197`).

0099 instead uses ESP-IDF's `esp_console` REPL on UART (`O99/main/app_main.c:1657-1658`) at 115200
(`:1669`). For a binary loader the ds-js-os style (own UART driver, own line or frame parser) is the better base.

---

## 4. Build configuration

### 4.1 `sdkconfig.defaults` essentials (verified)

```ini
# P4/sdkconfig.defaults (35 lines), the parts that matter for the GB firmware
CONFIG_IDF_TARGET="esp32p4"
CONFIG_ESP_CONSOLE_UART_DEFAULT=y                 # :5
CONFIG_ESP_CONSOLE_SECONDARY_NONE=y               # :6
CONFIG_ESPTOOLPY_FLASHMODE_DIO=y                  # :8
CONFIG_ESPTOOLPY_FLASHFREQ_80M=y                  # :9
CONFIG_ESPTOOLPY_FLASHSIZE_32MB=y                 # :10
CONFIG_PARTITION_TABLE_CUSTOM=y                   # :11
CONFIG_PARTITION_TABLE_CUSTOM_FILENAME="partitions.csv"
CONFIG_IDF_EXPERIMENTAL_FEATURES=y                # :15  REQUIRED for 200 MHz PSRAM
CONFIG_SPIRAM=y
CONFIG_SPIRAM_MODE_HEX=y
CONFIG_SPIRAM_SPEED_200M=y
CONFIG_SPIRAM_USE_MALLOC=y
CONFIG_ESP_SYSTEM_ALLOW_RTC_FAST_MEM_AS_HEAP=n    # :24  LP SRAM is ~71x slower; keep it out of the heap
CONFIG_FREERTOS_HZ=1000                           # :27  2 ms keyboard gap
CONFIG_COMPILER_OPTIMIZATION_PERF=y               # :28  -O2
CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU1=n        # :30  core 1 may stay busy
CONFIG_ESP_SYSTEM_USE_EH_FRAME=y                  # :31  backtraces
```

The playable profile adds (`P4/sdkconfig.smooth-chess:1-11`, `P4/profiles/playable.env:7`):
`CONFIG_ESP32P4_REV_MIN_1=y`, `CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_360=y`, `CONFIG_CACHE_L2_CACHE_LINE_64B=y`,
`CONFIG_ELF_LOADER_LOAD_PSRAM=y`, `CONFIG_PERIPH_CTRL_FUNC_IN_IRAM=y`, `CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=4096`
(IDF default 16384, `IDF/components/esp_psram/Kconfig.spiram.common:77-80`), and `sdkconfig.reproducible`
(`CONFIG_APP_REPRODUCIBLE_BUILD=y`).

**Gotchas, each from a real failure:**

- Without `CONFIG_IDF_EXPERIMENTAL_FEATURES=y`, `SPIRAM_SPEED_200M` is unavailable and the build **silently uses
  20 MHz PSRAM** (`IDF/components/esp_psram/esp32p4/Kconfig.spiram:33-35`; RASTER-PIE diary
  `DS/ttmp/2026/11/20/PICOCALC-RASTER-PIE--*/reference/01-*.md:143`).
- With LP SRAM in the heap (the IDF default, `IDF/components/esp_system/Kconfig:99-101`), small blocks land in
  32 KB of "RTC fast memory" once main SRAM runs short; a read+write there took **993.7 ns against 14.0 ns** in
  internal SRAM or cached PSRAM, and made QuickJS 2.8x-14x slower (`P4/sdkconfig.defaults:20-24`; PICOCALC-SPEED
  diary `:285-318`).

### 4.2 Why 360 MHz and not 400 MHz

In ESP-IDF 5.4.2 the ESP32-P4 CPU frequency choice has only `40 MHz` (FPGA/bring-up) and **`360 MHz`, the default**
(`IDF/components/esp_system/port/soc/esp32p4/Kconfig.cpu:1-18`). In ESP-IDF 5.5.4 (also installed,
`~/esp/esp-idf-5.5.4/.../Kconfig.cpu`), 400 MHz exists but `360 MHz` is the default and only normal choice when
`ESP32P4_SELECTS_REV_LESS_V3` (chips below revision 3.0, like this v1.3 board); 400 MHz on such chips needs the
experimental `ESP_FORCE_400MHZ_ON_REV_LESS_V3`, "only if you have confirmed with Espressif that your specific chips
are qualified". So **360 MHz is the correct and only setting for this board with IDF 5.4.2**.

### 4.3 `partitions.csv` (copy verbatim)

```csv
# P4/partitions.csv
# Name,   Type, SubType, Offset,   Size, Flags
nvs,      data, nvs,     0x9000,   0x6000,
phy_init, data, phy,     0xf000,   0x1000,
factory,  app,  factory, 0x10000,  8M,
agentstore, data, nvs,   0x810000, 128K,
files,      data, fat,     0x830000, 0x7D0000,
```

The resulting `partition-table.bin` SHA-256 is `72721dc3ce2597504dc568023e778100401a308455fea40d174d282386571d30`,
which `device.check_build()` asserts (`device.py:29, 296-303`) and which `PLAYABLE.json` records. Keeping the table
identical keeps the user's `/files` FAT data and lets ds-js-os's host library flash and restore around the GB
firmware. The app must stay ≤ 8 MiB (`device.py:30`).

### 4.4 CMake structure

- Project `CMakeLists.txt`: `cmake_minimum_required(VERSION 3.16)`, `include($ENV{IDF_PATH}/tools/cmake/project.cmake)`,
  `project(...)` (`O99/CMakeLists.txt`; ds-js-os adds options and dependency locks, `P4/CMakeLists.txt:1-62`).
- `main/CMakeLists.txt` for a standalone LCD+keyboard+console app (0099, `O99/main/CMakeLists.txt`):
  `idf_component_register(SRCS ... INCLUDE_DIRS "." PRIV_REQUIRES console driver esp_driver_gpio esp_driver_i2c
  esp_driver_spi esp_driver_uart esp_psram esp_timer heap spi_flash)`. ds-js-os also lists `esp_mm` (for
  `esp_cache_get_alignment` / `esp_cache_msync`) (`P4/main/CMakeLists.txt:52`).
- ESP-IDF already compiles every P4 source with `-march=rv32imafc_zicsr_zifencei_xesppie -mabi=ilp32f`
  (`IDF/tools/cmake/toolchain-esp32p4.cmake:10-17`), so PIE assembly (`.S`) links into the app with no extra flags
  (ds-js-os does this with `nucleus/raytrace_demo_pie.S`, `P4/main/CMakeLists.txt:44`).
- Build: `source ~/esp/esp-idf-5.4.2/export.sh && idf.py set-target esp32p4 && idf.py build` (`O99/README.md:31-38`).

### 4.5 Watchdogs (resolved values, `P4/sdkconfig.agent-elf`)

- Task WDT on, **5 s**, checks IDLE0; IDLE1 not checked (`CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU1=n`). A game loop
  pinned to core 1 that never blocks is therefore fine; one on core 0 must yield (or the task WDT must be
  reconfigured; ds-js-os does that around a long compile, `P4/main/candela_typed_p4.c:98-104`).
- Interrupt WDT on, **300 ms**, both CPUs (`CONFIG_ESP_INT_WDT_TIMEOUT_MS=300`): never keep interrupts off longer.
- The RV32 conformance app simply disables the task WDT (`CONFIG_ESP_TASK_WDT_EN=n`,
  `DS/bench/board/rv32-vectors/sdkconfig.defaults:9`).

### 4.6 Which core runs what in ds-js-os

| Task | Core | Priority | Stack | Evidence |
|---|---|---|---|---|
| kernel (all worlds, compositor) | 1 | 5 | 80 KB internal | `main_p4.c:301-303` |
| `bus_i2c0` worker (keyboard/power) | 0 | 6 | 4 KB | `bus_p4.c:312` |
| `bus_spi2` worker (panel) | 0 | 6 | 4 KB | `bus_p4.c:313` |
| console reader | 0 | 3 | 4 KB | `main_p4.c:299` |
| shot encoder | 0 | 2 | 4 KB | `main_p4.c:300` |

Suggested split for the GB firmware (derived): emulation/recompiled code on core 1 (no IDLE1 watchdog); LCD
transfer, keyboard polling and console on core 0.

### 4.7 Minimal `sdkconfig.defaults` for the standalone GB firmware (derived from the above)

```ini
CONFIG_IDF_TARGET="esp32p4"
CONFIG_ESP_CONSOLE_UART_DEFAULT=y
CONFIG_ESP_CONSOLE_SECONDARY_NONE=y
CONFIG_ESPTOOLPY_FLASHMODE_DIO=y
CONFIG_ESPTOOLPY_FLASHFREQ_80M=y
CONFIG_ESPTOOLPY_FLASHSIZE_32MB=y
CONFIG_PARTITION_TABLE_CUSTOM=y
CONFIG_PARTITION_TABLE_CUSTOM_FILENAME="partitions.csv"
CONFIG_IDF_EXPERIMENTAL_FEATURES=y
CONFIG_SPIRAM=y
CONFIG_SPIRAM_MODE_HEX=y
CONFIG_SPIRAM_SPEED_200M=y
CONFIG_SPIRAM_USE_MALLOC=y
CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=4096
CONFIG_ESP_SYSTEM_ALLOW_RTC_FAST_MEM_AS_HEAP=n
CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_360=y
CONFIG_FREERTOS_HZ=1000
CONFIG_COMPILER_OPTIMIZATION_PERF=y
CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU1=n
CONFIG_ESP_SYSTEM_USE_EH_FRAME=y
CONFIG_ESP_MAIN_TASK_STACK_SIZE=16384
```

Leave `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT` at its default (`y`) and `CONFIG_SPIRAM_XIP_FROM_PSRAM` at its default
(`n`); section 5 explains why code still runs from PSRAM. Keep `CONFIG_ESP32P4_REV_MIN` at the default (rev v0.1,
`IDF/components/esp_hw_support/port/esp32p4/Kconfig.hw_support:1-18`), which the v1.3 chip satisfies; never use
`--force` on a revision mismatch. Optional knob: `CONFIG_CACHE_L2_CACHE_256KB` / `512KB` trade internal SRAM for a
larger L2 (`IDF/components/esp_system/port/soc/esp32p4/Kconfig.cache:3-21`); ds-js-os considered but never needed
it (PICOCALC-SPEED design doc §0).

---

## 5. Executing generated RV32 code

### 5.1 What ds-js-os does

ds-js-os compiles Typed programs to RV32 **on the device**, wraps them as ELF shared objects, and runs them through
Espressif's `elf_loader` 2.0.0 (`P4/managed_components/espressif__elf_loader/idf_component.yml:19`) with
`CONFIG_ELF_LOADER_LOAD_PSRAM=y` (`P4/sdkconfig.smooth-chess:5`):

```c
// P4/main/candela_typed_p4.c:73-81 (relocate on a task with an INTERNAL-RAM stack)
const bool init = esp_elf_init(&elf) == 0;
j->relocated = init && esp_elf_relocate(&elf, (uint8_t *)j->image, j->length) == 0
               && esp_elf_request(&elf, 0, 1, argv) == 0 && ...;
```

- **Where the code goes:** `esp_elf_malloc()` allocates `MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT | MALLOC_CAP_CACHE_ALIGNED`
  (`.../espressif__elf_loader/src/esp_elf_adapter.c:67-77`), i.e. ordinary PSRAM heap at 0x48xxxxxx. On the P4 the
  instruction and data buses see PSRAM at the **same address** (`ELF_LOADER_BUS_ADDRESS_MIRROR` and
  `ELF_LOADER_CACHE_OFFSET` are off for the P4, elf_loader `Kconfig:4-7, 49-58`), so the data pointer you wrote the
  code through is the function pointer you call.
- **Cache sync on the P4:** `esp_elf_arch_flush()` does `Cache_WriteBack_All()` and then
  `spi_flash_disable_interrupts_caches_and_other_cpu()` / `..._enable_...()` (`esp_elf_adapter.c:132-189`, the
  generic `#else` branch). Disabling the caches is only legal from a task whose stack is in internal RAM, so ds-js-os
  relocates on a 6 KB internal-stack task: "The relocation disables the caches, which a task may do only from an
  internal stack (cache_utils.c asserts it)" (`candela_typed_p4.c:65-66, 110`).
- **Memory protection:** the module "runs in machine mode with the firmware, and the PMP leaves PSRAM and internal
  RAM open to it; it can read and write anything ... A store to an address with nothing behind it (0) is an access
  fault, which panics the board" (`P4/optional/native_elf/native_elf_p4.c:1-12`). Loading into internal SRAM would
  fail: with `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=y` "DRAM is not executable" (`esp_elf_adapter.c:40-53`).
- **Module ABI it checks:** `EM_RISCV`, ELFCLASS32, float ABI single (`EF_RISCV_FLOAT_ABI_SINGLE`)
  (`native_elf_p4.c:26-28, 180`); modules are built `-march=rv32imafc_zicsr_zifencei -mabi=ilp32f -Os -fPIC -shared
  -nostartfiles -nostdlib -e app_main ... -Wl,-z,max-page-size=16` (`P4/cmake/native-elf.cmake:8-10`).

### 5.2 Why PSRAM is executable with the default protection settings (IDF source)

- **PMA:** entry 13 whitelists 0x40000000-0x50000000 (flash, PSRAM, ROM, L2MEM) as RWX and cacheable
  (`IDF/components/esp_hw_support/port/esp32p4/cpu_region_protect.c:76-78`).
- **PMP:** with `PMP_IDRAM_SPLIT=y` and `SPIRAM_XIP_FROM_PSRAM=n`, the locked PMP entries 6-8 cover only the flash
  image (IROM RX, DROM R) (`cpu_region_protect.c:194-225`), and internal SRAM is split into RX IRAM and RW DRAM. No
  locked entry covers 0x48000000-0x4C000000, so machine-mode fetch, load and store there are allowed.
- **Do not enable `CONFIG_SPIRAM_XIP_FROM_PSRAM`:** with it (and `SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION`) the
  PSRAM heap becomes a locked **RW** PMP region (`cpu_region_protect.c:202-217`), and code in the heap can no
  longer execute.

### 5.3 Running code loaded over serial (derived recipe; not run on this board)

A GB firmware that receives recompiled code at run time can skip the ELF loader entirely if the code is
position-independent or linked for the address it will be loaded at:

```c
#include "esp_cache.h"      // PRIV_REQUIRES esp_mm
#include "esp_heap_caps.h"

size_t n = (len + 63) & ~(size_t)63;                           // whole 64-byte cache lines
void *code = heap_caps_aligned_alloc(64, n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);  // 0x48xxxxxx
memcpy(code, received, len);                                   // writes go through the data cache
// 1. Write back L1 D-cache and L2 to PSRAM (C2M, data).
esp_cache_msync(code, n, ESP_CACHE_MSYNC_FLAG_DIR_C2M);
// 2. Invalidate the stale lines (M2C must be cache-line aligned, hence n and the 64-byte alignment).
esp_cache_msync(code, n, ESP_CACHE_MSYNC_FLAG_DIR_M2C | ESP_CACHE_MSYNC_FLAG_TYPE_INST);
__asm__ volatile ("fence.i" ::: "memory");
((void (*)(void *))code)(ctx);
```

Why each step is needed (IDF source): `esp_cache_msync` C2M writes back L1 D and L2 for PSRAM addresses
(`IDF/components/esp_mm/esp_cache.c` `s_c2m_ops` → `cache_hal_writeback_addr`); M2C calls `cache_hal_invalidate_addr`,
which for a PSRAM address invalidates **L1 I-cache of both cores, L1 D-cache and L2**
(`IDF/components/hal/cache_hal.c` `cache_hal_invalidate_addr` uses `CACHE_TYPE_ALL`;
`IDF/components/hal/esp32p4/include/hal/cache_ll.h:483-491, 1002-1019`, cache id `CACHE_LL_ID_ALL`). The order
matters: **invalidating before writing back discards the code you just wrote**. M2C refuses
`ESP_CACHE_MSYNC_FLAG_UNALIGNED` (`esp_cache.c`, "M2C direction doesn't allow ESP_CACHE_MSYNC_FLAG_UNALIGNED"). Both
calls take a mutex, so call them from a task, not an ISR. If this recipe misbehaves, fall back to exactly what
ds-js-os ships: `elf_loader` with `LOAD_PSRAM`, relocating on an internal-stack task.

A simpler alternative that needs no cache maintenance at all: **link the recompiled game into the firmware image**
(flash XIP, like ds-js-os's reserved `.text` slots `P4/main/candela_typed_slot.S`, `mobile_painter_slot.S`) and
reflash only the app partition per game.

### 5.4 Memory-system numbers to plan with

| Fact | Value | Evidence |
|---|---|---|
| L1 instruction cache | per core, 64-byte lines | PICOCALC-SPEED design doc `:120` |
| L1 data cache | shared, 64-byte lines | same `:121` |
| L2 cache | 128 KB (default), 64-byte lines, shared by flash and PSRAM | same `:122`; `CONFIG_CACHE_L2_CACHE_SIZE=0x20000` |
| Read+write, cache-hot, internal SRAM | 14.0 ns | PICOCALC-SPEED diary `:316` (verified) |
| Read+write, cache-hot, PSRAM | 14.0 ns | same `:318` (verified) |
| Read+write, LP SRAM (uncached) | 993.7 ns | same `:317` (verified) |
| 64K random PSRAM reads | 33 ms (≈ 0.5 µs per miss) | PICOCALC-SPEED design doc `:101` (verified; per-read figure derived) |
| Flash code-line miss | 3.5-4 µs per 64-byte line (DIO 80 MHz) — **arithmetic, not measured** | same `:129-132`, diary `:119` |
| CPI, float-heavy C kernel from flash | 1.28-1.72; 1.50 above the kernel task | CANDELA-GALLERY diary `:160, 197` (verified) |
| Compiled Typed Chess search (RV32 from PSRAM via elf_loader) | 262-271 modeled instructions per µs, ≈ 1.35 cycles per modeled instruction at 360 MHz | RELEASE-LAB `analysis/04-chess-search.md:122` (model, not retired-instruction count) |
| Sharing core 1 with other tasks | costs 28-36 % in the Candela worker (cache eviction + preemption) | `DS/docs/candela-on-the-p4.md:101, 241` |
| A 32-bit cycle counter at 360 MHz wraps | ~11.9 s | CJI-PERF design doc `:232` |

Consequences for the GB firmware (derived): keep the GB memory map (WRAM, HRAM, VRAM, OAM) and the hot dispatch
code small and in internal SRAM where possible; random access across a large PSRAM ROM image costs ~0.5 µs per
cache miss; the 128 KB L2 is shared by flash-resident firmware code and PSRAM-resident game code.

---

## 6. Host-side tooling and the restore procedure

### 6.1 The tools (all under `DS/`)

| Tool | What it does |
|---|---|
| `bench/board/device.py` | The only code that talks to the board: the **serial lock** (`flock` on `$PICOCALC_SERIAL_LOCK`, default `/tmp/pico-lab2-wave/original/serial.lock`, `:22, 54-59`), port `$PICOCALC_PORT` (default `/dev/ttyACM0`, `:23`), `Console` (line protocol, `:62-191`), `esp()` (esptool `write_flash`/`verify_flash` of **0x10000 only**, 921600 baud, `:194-201`), `hold`/`quiesce` (`:204-209, 312-320`), `health` (`:262-293`), `check_build` (`:296-303`), `install` (`:323-339`), `run_app` (`:342-388`) |
| `bench/board/playable.py` | Store, install and restore the playable firmware (`:1-21`); store `~/.cache/picocalc/firmware/<app sha256>/` |
| `bench/board/run.py` | Run a study app and restore playable; `--probe CAPTURE` checks store, board and health without flashing (`:1-58`) |
| `bench/board/rv32-build.sh`, `rv32-capture.py`, `rv32-vectors/` | A **standalone ESP-IDF app** that runs RV32 instruction stubs and prints `RV32VEC BEGIN … END`; `rv32-capture.py` runs it via `device.run_app(..., begin=b"RV32VEC BEGIN", end=b"RV32VEC END")` and restores playable — the exact pattern for a GB test app |
| `tools/device/p4cap.py` | Reset via DTR/RTS (after sending `hold`), capture N seconds, send timed commands (`-c "SECONDS CMD"`), decode `#SHOT` frames to PNG (`:1-30`) |
| `tools/device/p4put.py` | Upload a file with `put PATH BASE64` lines (`:1-40`) |
| `Makefile` | `make playable`, `make install-playable`, `make restore-playable` (`:6-9, 72-80`) |

`device.run_app(app, out, restore_build, restore_sha, peripherals, port, deadline_s, begin, end)` is a ready-made
harness: it health-checks the playable image, holds it, writes the test app to 0x10000, captures UART until `end`
(aborting on `Guru Meditation` or `assert failed`), and in a `finally` rewrites and verifies the playable image and
checks its health (`device.py:342-388`). A GB firmware that prints its own BEGIN/END markers can use it unchanged.

### 6.2 What `PLAYABLE.json` records (current)

```json
{"profile": "playable", "commit": "3df1fc7", "dirty": false,
 "app": {"file": "picocalc-os-p4.bin", "sha256": "fb0ba3bdae065083ae924bdf8f2e5be90c4b2f00a65e8c4446ab6a95c5a429d4"},
 "partitionTable": {"sha256": "72721dc3ce2597504dc568023e778100401a308455fea40d174d282386571d30"},
 "bootloader": {"sha256": "8fddc159afedd2b5e83bb529ff872a35520d2a574fa51b4840e03bcd6f3b86a1"},
 "store": "~/.cache/picocalc/firmware/fb0ba3bdae065083ae924bdf8f2e5be90c4b2f00a65e8c4446ab6a95c5a429d4",
 "peripherals": "on", ...}
```

On 2026-12-04 the store held `picocalc-os-p4.bin` with exactly that SHA-256 and the matching partition table
(checked with `sha256sum`, no board access).

### 6.3 Getting picocalc-os back

**Preferred (health-checked, from the ds-js-os checkout):**

```sh
cd /home/manuel/code/wesen/2026-10-20--ds-js-os
source ~/esp/esp-idf-5.4.2/export.sh            # pyserial + esptool environment
PICOCALC_PORT=/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00 \
  make restore-playable                          # = python3 bench/board/playable.py restore $(OUT)
```

`restore` = `install --stored`: it takes the serial lock, tries `hold` on whatever firmware runs (best effort,
`device.py:312-320`), `write_flash 0x10000` + `verify_flash` of the app and the partition table at 0x8000
(`device.py:194-201, 306-309`), then boots it, waits for the boot compiles and runs the health check (native worlds
healthy, painter installed, keyboard I2C transfers without errors over 5 s). It needs nothing but the store.
`PLAYABLE.json` is not modified by `restore`.

**Manual fallback (no health check):**

```sh
P=/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00
S=~/.cache/picocalc/firmware/fb0ba3bdae065083ae924bdf8f2e5be90c4b2f00a65e8c4446ab6a95c5a429d4
ESPTOOL=~/.espressif/python_env/idf5.4_py3.11_env/bin/esptool.py
$ESPTOOL --chip esp32p4 -p $P -b 921600 --after no_reset   write_flash  0x10000 $S/picocalc-os-p4.bin
$ESPTOOL --chip esp32p4 -p $P -b 921600 --after hard_reset verify_flash 0x10000 $S/picocalc-os-p4.bin \
                                                                         0x8000  $S/partition_table/partition-table.bin
```

A second copy of the factory app is the backup `backups/picocalc-os-factory-0x10000.bin` in this repository (being
read from flash by the main agent at the time of writing; compare its first `6,752,320` bytes' SHA-256 with the
store's before relying on it). If the keyboard does not answer after a restore (no i2c0 transfers, NACKs),
power-cycle the PicoCalc (section 2.5).

### 6.4 Rules the tools enforce that the GB workflow should keep

- One process owns the port: take the same `flock` (`device.acquire()`) in GB host tools so they cannot collide with
  ds-js-os tools.
- Flash only `0x10000` (the app); keep the bootloader and partition table (`device.py:194-201`; AGENTS.md).
- Send `hold` before flashing or resetting (keyboard wedge, section 2.5).
- `--after no_reset` on the write and `hard_reset` on the verify (`device.py:196-197`).

---

## 7. PIE (Espressif SIMD) and CPU performance notes

### 7.1 PIE in ds-js-os

- **Shipped firmware code uses PIE:** `DS/firmware/nucleus/raytrace_demo_pie.S:11-16` (linked into the playable app,
  `P4/main/CMakeLists.txt:44`):

  ```asm
  raytrace_demo_pie_row:
      esp.vldbc.16.ip q0,a1,0        # broadcast a 16-bit scalar to 8 lanes
  1:  esp.vld.128.ip  q1,a0,16       # load 128 bits, post-increment 16
      esp.vsub.s16    q2,q0,q1       # 8 x signed 16-bit subtract (saturating)
      esp.vst.128.ip  q2,a2,16       # store 128 bits, post-increment 16
      ...
  ```

- **A PIE span fill for RGB565 framebuffers** (8 pixels per store) from PICOCALC-RASTER-PIE
  (`DS/ttmp/2026/11/20/PICOCALC-RASTER-PIE--*/scripts/span.S`):

  ```asm
  raster_pie_groups:                  # (dst 16-byte aligned, groups > 0, const pixel *color)
      esp.vldbc.16.ip q0,a2,0
  1:  esp.vst.128.ip  q0,a0,16
      addi a1,a1,-1
      bnez a1,1b
      ret
  ```

  Measured on the board with frames in PSRAM: full Chess raster 17.589 ms stock → 4.301 ms prevalidated scalar →
  3.897 ms with PIE; PIE alone contributed 0.404 ms (RASTER-PIE diary `:139`).
- **Register facts:** q registers are 128 bits (8 x 16-bit lanes); `esp.vld.128.ip`/`esp.vst.128.ip` need
  **16-byte-aligned** addresses; the broadcast needs only halfword alignment
  (`DS/ttmp/2026/11/20/PICOCALC-RAYTRACE--*/analysis/05-why-eight-ray-tests-fit-in-a-pie-register.md`, "The four
  PIE operations").
- **Context switching:** FreeRTOS on the P4 saves PIE state lazily ("q0 with the OS's lazy PIE context handling",
  RASTER-PIE diary `:167`; `SOC_CPU_HAS_PIE 1`, `IDF/components/soc/esp32p4/include/soc/soc_caps.h:181`; port code
  `IDF/components/freertos/FreeRTOS-Kernel/portable/riscv/port.c`). PIE use from ordinary tasks therefore works;
  ELF modules built by ds-js-os do **not** use `xesppie` (`native-elf.cmake:8`).
- Other PIE studies (all in `DS/ttmp/2026/11/2x/`): PICOCALC-TYPED-PIE, PICOCALC-PIE-LOOPS, PICOCALC-SIMD-LAB,
  PICOCALC-RAYTRACE; the compiler emits PIE in `DS/compiler/typed/typed-pie-loops.js`.

### 7.2 FPU and ISA behaviour

RV32F single precision only (doubles are soft-float in ROM: SPEED design doc `:126`); ilp32f ABI; subnormals kept,
canonical NaN `0x7fc00000`, saturating `fcvt` (`DS/docs/rv32-executors.md:95-115`). Misaligned loads/stores and
illegal encodings were not captured (`:114-115`). The GB recompiler needs integers only.

---

## Usage Examples

**Bring up the panel and draw the GB frame 2x (derived from 0099 + ds-js-os):**

```c
lcd_reset();                              // RST 10/30/150 ms
lcd_cmd(0x01); vTaskDelay(pdMS_TO_TICKS(150));
lcd_cmd(0x11); vTaskDelay(pdMS_TO_TICKS(150));
lcd_cmd_data(0x3A, (uint8_t[]){0x55}, 1); vTaskDelay(pdMS_TO_TICKS(10));
lcd_cmd_data(0x36, (uint8_t[]){0x48}, 1);
lcd_cmd(0x21); vTaskDelay(pdMS_TO_TICKS(10));
lcd_cmd(0x29); vTaskDelay(pdMS_TO_TICKS(50));
lcd_set_window(0, 16, 319, 303);          // CASET/RASET/RAMWR
gpio_set_level(24, 1);
for each 32 KB chunk: expand 2x + byte-swap from the PSRAM GB framebuffer into bounce[cur] (internal, aligned),
                      spi_device_queue_trans(), collect the previous buffer's results, cur ^= 1
```

**Poll the keyboard (task on core 0, every 20 ms):**

```c
uint8_t st; kbd_read(0x04, &st, 1);       // write reg, vTaskDelay(2 ms), read
for (int n = st & 0x1f; n > 0; n--) {
  uint8_t ev[2]; kbd_read(0x09, ev, 2);
  if (!ev[0]) break;
  int code = tolower(ev[1]);
  if (ev[0] == 1) pressed |= map(code); else if (ev[0] == 3) pressed &= ~map(code);
}
```

**Run a GB test image and come back to picocalc-os (ds-js-os harness):**

```python
import sys; sys.path.insert(0, "/home/manuel/code/wesen/2026-10-20--ds-js-os/bench/board")
import device, playable
rec = playable.load(); sha = rec["app"]["sha256"]; store = playable.stored(sha)
device.run_app("build/gbrv.bin", "out/run1", store, sha, "on",
               "/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00", 300,
               begin=b"GBRV BEGIN", end=b"GBRV END")
```

## Related

- `DS/ttmp/2026/10/24/PICOCALC-P4-PORT--*/design-doc/01-*.md` — the port's design, pin map, measured results (§15.3).
- `esp32-s3-m5/ttmp/2026/06/01/ESP32-P4-PICOCALC--*/design-doc/04-picocalc-lcd-spi-throughput-optimization-guide.md`
  — LCD clocking and throughput measurements.
- `esp32-s3-m5/ttmp/2026/06/01/ESP32-P4-PICOCALC--*/design-doc/02-picocalc-keyboard-implementation-guide.md` and
  `ESP32-P4-PICOCALC-BACKLIGHT--*/design-doc/01-*.md` — keyboard and backlight registers.
- `DS/ttmp/2026/11/01/PICOCALC-SPEED--*/` — P4 memory system, LP SRAM, SPI alignment fix.
- `DS/docs/measuring.md` — board studies, the device library and the playable firmware.
- Subagent diary: `../log/02-diary-p4-platform-survey.md`.
