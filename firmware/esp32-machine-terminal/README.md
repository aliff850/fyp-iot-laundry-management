# SpinSense demo machine terminal

This is a separate ESP32 from the physical LPG node. It owns the simulated washer's saved programs, cycle state and correlated MQTT command results. It displays Pi-issued demo checkout QR links; it cannot declare a payment successful or start a paid cycle from a QR scan alone.

## Hardware preflight

The terminal drives **two** 240×320 SPI TFT screens on separate hardware SPI buses (`VSPI` and `HSPI`) alongside three tactile buttons (no touch pins wired):

| Screen / Control Pin | ESP32 Pin | Bus / Notes |
|---|---|---|
| **2.8" Control TFT (ILI9341)** `SCK` | `GPIO18` | `VSPI` clock |
| **2.8" Control TFT** `SDI(MOSI)` | `GPIO23` | `VSPI` MOSI |
| **2.8" Control TFT** `CS` | `GPIO5` | `TERMINAL_TFT_CS` |
| **2.8" Control TFT** `DC` | `GPIO16` | `TERMINAL_TFT_DC` |
| **2.8" Control TFT** `RESET` | `GPIO17` | `TERMINAL_TFT_RST` |
| **2.8" Control TFT** `LED` | `GPIO4` (`TERMINAL_TFT_BACKLIGHT_PIN`) | `5 kHz` PWM backlight via onboard `Q1` transistor (or `3V3` if `-1`) |
| **2.8" Control TFT** `VCC` / `GND` | `VIN` (`5V`, `J1` open) or `3V3` (`J1` bridged) / `GND` | Verify `J1` jumper on 2.8" PCB before powering; leave `SDO(MISO)` and `T_*` disconnected |
| **2.0" Drum TFT (ST7789V)** `SCL` | `GPIO14` | `HSPI` clock (`TERMINAL_DRUM_SCK`) |
| **2.0" Drum TFT** `SDA` | `GPIO13` | `HSPI` MOSI (`TERMINAL_DRUM_MOSI`) |
| **2.0" Drum TFT** `CS` | `GPIO27` | `TERMINAL_DRUM_CS` |
| **2.0" Drum TFT** `DC` | `GPIO21` | `TERMINAL_DRUM_DC` |
| **2.0" Drum TFT** `RST` | `GPIO22` | `TERMINAL_DRUM_RST` |
| **2.0" Drum TFT** `VCC` / `GND` | `3V3` / `GND` | Empty drum on idle; glowing blue bubble animation while running |
| Up button (formerly Quick) | `GPIO32` (or `GPIO26` if remapped) | `INPUT_PULLUP` (or `INPUT_PULLDOWN` when `TERMINAL_BUTTON_ACTIVE_LOW` is `false` for 3-pin active-HIGH modules) |
| Down button (formerly Standard) | `GPIO33` | `INPUT_PULLUP` / `INPUT_PULLDOWN` |
| Select / Back button | `GPIO25` | `INPUT_PULLUP` / `INPUT_PULLDOWN` |

All three buttons use `INPUT_PULLUP` (or `INPUT_PULLDOWN` when `TERMINAL_BUTTON_ACTIVE_LOW` is `false`), so check module polarity before wiring. Keep the TFT and buttons on the spare ESP32 only. If the actual board uses different safe pins, change only the private `include/terminal_config.h` before compilation. The 2.8" main display applies `MAIN_TFT_LANDSCAPE_MADCTL` (`0x80` = `MADCTL_MY | MADCTL_RGB` for 180° upside-down landscape with RGB color order, or `0x00` upright) with `320 × 240` logical bounds via `SpinSenseMainTft` so landscape-native panels render across the full 320px width while `drumTft` uses `DRUM_TFT_ROTATION` (`1` for 180° upside-down landscape, pure drum-only graphic returning straight from the spinning water/bubbles animation to the empty drum when finished). Contrast/gamma, `VCOM`, and static backlight brightness (`TERMINAL_TFT_CONTRAST_PRESET`: `0` stock, `1` crisp-dark default, `2` high-contrast; `TERMINAL_TFT_BRIGHTNESS`: `160`/255 on `GPIO4`) can also be adjusted live over `115200` baud USB Serial (`STATUS`, `BRIGHT <16..255>`, `CONTRAST 0|1|2`, `VCOM <vcomh_hex> <vcoml_hex>`, `VCOM2 <vmf_hex>`, `RESET_DISPLAY`) and persist to LittleFS `/display.json`.

Unplug USB before adding Back. Place its four legs across the breadboard center gap like the working Quick and Standard buttons. Connect ESP32 GPIO25 to a row with one button leg, and connect GND to the opposite contact that is open while released and closed when pressed. Keep the existing button wires and TFT wiring unchanged. Do not connect GPIO25 to `3V3`.

For the verified breadboard arrangement, the Quick button legs occupy `E3`, `E5`, `F3`, `F5`; GPIO32 enters `A3`, and the working ground contact is `F5/J5`. The Standard legs occupy `E13`, `E15`, `F13`, `F15`; GPIO33 enters `A13`, and the working ground contact is `F15/J15`. A jumper joins `J5` to `I15`, while `J15` connects to ESP32 GND. The TFT VCC is connected to ESP32 `3V3` and TFT GND to ESP32 GND. These coordinates describe the tested breadboard orientation; four-leg switches can have different internal contact orientations, so a released button must not select a program by itself.

## Local build and commissioning

Copy `include/terminal_config.example.h` to ignored `include/terminal_config.h`. Fill the Pi access-point Wi-Fi password and a dedicated `demo-terminal-01` Mosquitto password locally; do not reuse the LPG or simulator passwords. The branch ID in the example matches the currently paired test branch 3 and must be reviewed before flashing. From the repository root, run:

```powershell
& "$env:USERPROFILE\.platformio\penv\Scripts\platformio.exe" run --project-dir firmware/esp32-machine-terminal --environment esp32dev
```

Only after the Pi terminal bridge, topic ACL, and private credentials are installed and the wiring is checked, connect the spare ESP32 by USB and upload with PlatformIO's `-t upload` for its actual serial port. An initial placeholder-only build proves compilation, not display wiring, QR readability, Wi-Fi login or MQTT authentication.

While idle, Up and Down move through the ESP32's saved catalog of at most six programs, wrapping at either end. Select requests a short-lived local demo checkout for the highlighted program. Holding Up and Down together for two seconds triggers the simulated water fault; a brief overlap must not select a program. The screen displays a QR and then the Pi's command/result state. A phone must join `SpinSense-GW` to open the `10.42.0.1:5000` link. The phone's **Complete demo payment** action is simulated; no bank or wallet is contacted. The terminal does not itself authorize a machine cycle.

On an unpaid QR, Back asks the Pi to expire that checkout and waits for its response before returning to Choose program. The phone link then cannot start a cycle. Back has no effect after a demo payment has been confirmed or while the machine is running. If the Pi does not confirm cancellation, the QR remains available and Back can be retried; a screen change alone is never treated as cancellation.

The Choose program screen shows the ESP32's saved names and prices. Pi staff may create or edit a program only while the approved washer is fresh and idle; the change is confirmed by a correlated command result and updated machine state. The checkout validates and snapshots the selected program's current saved price before it displays a QR. The terminal's LittleFS program state was backed up before the 2026-11-14 firmware rollout.
