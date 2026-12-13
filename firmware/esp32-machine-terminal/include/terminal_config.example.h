#pragma once
// Copy to terminal_config.h and set values locally. Never commit that file.
#define TERMINAL_WIFI_SSID "SpinSense-GW"
#define TERMINAL_WIFI_PASSWORD "REPLACE_WITH_AP_PASSWORD"
#define TERMINAL_MQTT_HOST "10.42.0.1"
#define TERMINAL_MQTT_PORT 1883
#define TERMINAL_SOURCE_ID "washer-sim-01"
#define TERMINAL_MQTT_USERNAME "sim-washer-01"
#define TERMINAL_MQTT_PASSWORD "REPLACE_WITH_DEDICATED_MQTT_PASSWORD"
#define TERMINAL_BRANCH_ID "dbf2290f-9cc3-4c9b-85fc-b9496f0840f6"
// ESP32 VSPI: SCL/SCK=18, SDA/MOSI=23; change only after checking your board
// wiring.
// 2.8" Main Control TFT (VSPI: SCK=18, MOSI=23)
#define TERMINAL_TFT_CS 5
#define TERMINAL_TFT_DC 16
#define TERMINAL_TFT_RST 17
// 2.8" TFT contrast preset: 0 = Stock Adafruit, 1 = Crisp Dark (default), 2 = High Contrast
#define TERMINAL_TFT_CONTRAST_PRESET 1
// 2.8" TFT backlight PWM GPIO (wired to TFT LED pin via Q1; -1 = tied to 3V3)
#define TERMINAL_TFT_BACKLIGHT_PIN 4
#define TERMINAL_TFT_BRIGHTNESS 160
// 2.0" Secondary Drum TFT (HSPI: SCL=14, SDA=13)
#define TERMINAL_DRUM_SCK 14
#define TERMINAL_DRUM_MOSI 13
#define TERMINAL_DRUM_CS 27
#define TERMINAL_DRUM_DC 21
#define TERMINAL_DRUM_RST 22
#define TERMINAL_BUTTON_QUICK 32
#define TERMINAL_BUTTON_STANDARD 33
#define TERMINAL_BUTTON_BACK 25
