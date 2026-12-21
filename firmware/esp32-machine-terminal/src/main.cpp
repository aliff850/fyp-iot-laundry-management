#include <Arduino.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include <Adafruit_ST7789.h>
#include <Fonts/FreeSans9pt7b.h>
#include <Fonts/FreeSansBold12pt7b.h>
#include <Fonts/FreeSansBold9pt7b.h>
#include <SPI.h>
#include <LittleFS.h>
#include <cmath>
#include <cstring>
#include <qrcode.h>
#include <esp_system.h>
#include "terminal_config.h"
#include "machine_engine.h"

#ifndef TERMINAL_SOURCE_ID
#define TERMINAL_SOURCE_ID "washer-sim-01"
#endif

#ifndef TERMINAL_BUTTON_BACK
#define TERMINAL_BUTTON_BACK 25
#endif

#ifndef TERMINAL_BUTTON_ACTIVE_LOW
#define TERMINAL_BUTTON_ACTIVE_LOW true
#endif

#ifndef TERMINAL_DRUM_SCK
#define TERMINAL_DRUM_SCK 14
#endif
#ifndef TERMINAL_DRUM_MOSI
#define TERMINAL_DRUM_MOSI 13
#endif
#ifndef TERMINAL_DRUM_CS
#define TERMINAL_DRUM_CS 27
#endif
#ifndef TERMINAL_DRUM_DC
#define TERMINAL_DRUM_DC 21
#endif
#ifndef TERMINAL_DRUM_RST
#define TERMINAL_DRUM_RST 22
#endif

// Thermal & power tuning: 80 MHz CPU, Bluetooth off, +11 dBm TX cap, and MIN_MODEM sleep
#define SPINSENSE_WIFI_MODEM_SLEEP true

// SpinSense Dark Interface tokens (docs/DESIGN.md -> RGB565)
static const uint16_t canvas = 0x1083;    // #121318
static const uint16_t surface = 0x18C4;   // #181A20
static const uint16_t raised = 0x2125;    // #22252E
static const uint16_t line = 0x2967;      // #2A2E39
static const uint16_t navy = 0xA948;      // #AA2A46 (selected surface)
static const uint16_t ink = 0xFFFF;       // #FFFFFF
static const uint16_t muted = 0x9D37;     // #9EA7B8
static const uint16_t accent = 0xD169;    // #D62D4C (coral accent)
static const uint16_t positive = 0x6E54;     // #68C9A3
static const uint16_t warning = 0xE5AC;      // #E2B763
static const uint16_t duitNowPink = 0xE96C;  // #ED2C67 (DuitNow QR accent)
static const uint16_t washGlowOuter = 0x0250, washGlowMid = 0x041B, washBlueBright = 0x05BF;
static const uint16_t washWaterDeep = 0x090C, washWaterMid = 0x1295, bubbleFill = 0x4F5F, bubbleGlow = 0xB7FF;

// Landscape orientation without MADCTL_MV (0x20) for panels whose native scan is 320x240:
// 0x80 = MADCTL_MY | MADCTL_RGB (180 deg upside-down landscape with RGB color order)
// 0x00 = MADCTL_RGB (upright opposite), 0x48 / 0x88 = BGR equivalents
#ifndef MAIN_TFT_LANDSCAPE_MADCTL
#define MAIN_TFT_LANDSCAPE_MADCTL 0x80
#endif

// 2.0" ST7789 landscape orientation: 1 = 180 deg flipped upside down (3 = upright opposite)
#ifndef DRUM_TFT_ROTATION
#define DRUM_TFT_ROTATION 1
#endif

#ifndef TERMINAL_TFT_CONTRAST_PRESET
#define TERMINAL_TFT_CONTRAST_PRESET 1
#endif

#ifndef TERMINAL_TFT_BACKLIGHT_PIN
#define TERMINAL_TFT_BACKLIGHT_PIN -1
#endif

#ifndef TERMINAL_TFT_BRIGHTNESS
#define TERMINAL_TFT_BRIGHTNESS 160
#endif

static constexpr uint8_t kBacklightChannel = 0;
static constexpr uint32_t kBacklightFreqHz = 5000;
static constexpr uint8_t kBacklightResolutionBits = 8;
static constexpr uint8_t kMinBacklightBrightness = 16;

struct DisplayTuning {
  uint8_t preset;
  uint8_t vcomh;
  uint8_t vcoml;
  uint8_t vcom2;
  uint8_t brightness;
};

static constexpr const char *kDisplayTuningPath = "/display.json";

uint8_t clampBrightness(int value) {
  if (value < kMinBacklightBrightness) return kMinBacklightBrightness;
  if (value > 255) return 255;
  return static_cast<uint8_t>(value);
}

DisplayTuning presetDisplayTuning(uint8_t preset, uint8_t brightness = clampBrightness(TERMINAL_TFT_BRIGHTNESS)) {
  switch (preset) {
    case 0:
      return {0, 0x3E, 0x28, 0x86, brightness}; // Adafruit ILI9341 stock defaults
    case 2:
      return {2, 0x2F, 0x38, 0x94, brightness}; // High Contrast
    case 1:
    default:
      return {1, 0x35, 0x32, 0x8E, brightness}; // Crisp Dark (default)
  }
}

DisplayTuning currentDisplay = presetDisplayTuning(TERMINAL_TFT_CONTRAST_PRESET);

void applyBacklightBrightness(uint8_t level) {
  if (TERMINAL_TFT_BACKLIGHT_PIN < 0) return;
  ledcWrite(kBacklightChannel, level);
}

class SpinSenseMainTft : public Adafruit_ILI9341 {
public:
  using Adafruit_ILI9341::Adafruit_ILI9341;

  void setLandscapeMadctl(uint8_t madctl) {
    rotation = 1;
    _width = ILI9341_TFTHEIGHT;
    _height = ILI9341_TFTWIDTH;
    sendCommand(ILI9341_MADCTL, &madctl, 1);
  }

  void applyContrastTuning(const DisplayTuning &tuning) {
    static const uint8_t gammaP0[15] = {0x0F, 0x31, 0x2B, 0x0C, 0x0E, 0x08, 0x4E, 0xF1, 0x37, 0x07, 0x10, 0x03, 0x0E, 0x09, 0x00};
    static const uint8_t gammaN0[15] = {0x00, 0x0E, 0x14, 0x03, 0x11, 0x07, 0x31, 0xC1, 0x48, 0x08, 0x0F, 0x0C, 0x31, 0x36, 0x0F};
    static const uint8_t gammaP1[15] = {0x0F, 0x2B, 0x24, 0x0A, 0x0C, 0x07, 0x4B, 0xF2, 0x38, 0x08, 0x12, 0x04, 0x12, 0x0C, 0x00};
    static const uint8_t gammaN1[15] = {0x00, 0x11, 0x18, 0x04, 0x12, 0x08, 0x34, 0xB2, 0x4B, 0x09, 0x0E, 0x0A, 0x2B, 0x30, 0x0F};
    static const uint8_t gammaP2[15] = {0x0F, 0x26, 0x1F, 0x09, 0x0B, 0x06, 0x48, 0xF3, 0x3B, 0x09, 0x14, 0x05, 0x16, 0x0E, 0x00};
    static const uint8_t gammaN2[15] = {0x00, 0x13, 0x1B, 0x05, 0x13, 0x08, 0x36, 0xA3, 0x4E, 0x0A, 0x0D, 0x09, 0x26, 0x2B, 0x0F};

    const uint8_t *gp = (tuning.preset == 0) ? gammaP0 : (tuning.preset == 2 ? gammaP2 : gammaP1);
    const uint8_t *gn = (tuning.preset == 0) ? gammaN0 : (tuning.preset == 2 ? gammaN2 : gammaN1);
    uint8_t vm1[2] = {tuning.vcomh, tuning.vcoml};
    uint8_t vm2 = tuning.vcom2;
    uint8_t gammaSet = 0x01;

    sendCommand(ILI9341_VMCTR1, vm1, 2);
    sendCommand(ILI9341_VMCTR2, &vm2, 1);
    sendCommand(ILI9341_GAMMASET, &gammaSet, 1);
    sendCommand(ILI9341_GMCTRP1, gp, 15);
    sendCommand(ILI9341_GMCTRN1, gn, 15);
  }
};

SpinSenseMainTft tft(TERMINAL_TFT_CS, TERMINAL_TFT_DC, TERMINAL_TFT_RST);
SPIClass drumSpi(HSPI);
Adafruit_ST7789 drumTft(&drumSpi, TERMINAL_DRUM_CS, TERMINAL_DRUM_DC, TERMINAL_DRUM_RST);
GFXcanvas16 drumCanvas(160, 80);

enum DrumMode {
  DRUM_UNSET = -1,
  DRUM_OFFLINE = 0,
  DRUM_IDLE = 1,
  DRUM_RUNNING = 2,
  DRUM_PAUSED = 3,
  DRUM_ERROR = 4,
  DRUM_MAINTENANCE = 5
};
DrumMode lastDrumMode = DRUM_UNSET;
int activeCycleDurationSeconds = 60;
WiFiClient wifi;
PubSubClient mqtt(wifi);
MachineEngine machine;
String topicBase = String("local/devices/") + TERMINAL_SOURCE_ID + "/";
String mqttClientId = String("spinsense-") + TERMINAL_SOURCE_ID;
String topicSelect = topicBase + "select";
String topicCheckout = topicBase + "checkout";
String topicStatus = topicBase + "status";
String topicPresence = topicBase + "presence";
String topicTelemetry = topicBase + "telemetry";
String topicTelemetryAcks = topicBase + "telemetry-acks";
String topicCommands = topicBase + "commands";
String topicResults = topicBase + "command-results";
String topicResultAcks = topicBase + "command-result-acks";
String topicEvents = topicBase + "cycle-events";
String topicEventAcks = topicBase + "cycle-event-acks";
String requestId, checkoutUrl, programLabel, priceLabel, checkoutState, machineState;
String commandStatus, cycleOutcome, rejectReason;
int selectedProgramIndex = 0;
unsigned long selectedAt = 0;
unsigned long resultShownAt = 0;
unsigned long remoteFinishedAt = 0;
int remainingSeconds = -1;
bool quickWasPressed = false, standardWasPressed = false, backWasPressed = false;
bool comboSeen = false, comboTriggered = false;
unsigned long bothPressedAt = 0, pendingMoveAt = 0;
int pendingMove = 0;
bool machinePresenceDirty = true;
unsigned long lastAnimationAt = 0;
uint8_t drumFrame = 0;
unsigned long wifiAttemptStartedAt = 0;
unsigned long nextWifiAttemptAt = 0;
volatile bool wifiNeedsReset = false;
volatile uint8_t lastWifiDisconnectReason = 0;
volatile bool wifiGotIpLogged = false;

void onWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    lastWifiDisconnectReason = info.wifi_sta_disconnected.reason;
    wifiNeedsReset = true;
    wifiGotIpLogged = false;
    nextWifiAttemptAt = millis() + 2500UL;
  } else if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED) {
    wifiNeedsReset = false;
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    wifiNeedsReset = false;
    wifiGotIpLogged = true;
  }
}

void startWifiAttempt() {
  if (mqtt.connected()) mqtt.disconnect();
  if (lastWifiDisconnectReason) {
    Serial.printf("[WiFi] Resetting after disconnect reason=%u\n", (unsigned)lastWifiDisconnectReason);
    lastWifiDisconnectReason = 0;
  } else {
    Serial.println("[WiFi] Starting STA connection attempt");
  }
  wifiAttemptStartedAt = millis();
  nextWifiAttemptAt = wifiAttemptStartedAt + 15000UL;
  WiFi.disconnect(false, false);
  delay(100);
  WiFi.begin(TERMINAL_WIFI_SSID, TERMINAL_WIFI_PASSWORD);
  wifiNeedsReset = false;
}

bool hasFinalOutcome() {
  return cycleOutcome == "completed" || cycleOutcome == "stopped" ||
         cycleOutcome == "faulted" || cycleOutcome == "interrupted";
}

String newUuid() {
  char value[37];
  uint32_t a = esp_random(), b = esp_random(), c = esp_random(), d = esp_random();
  snprintf(value, sizeof(value), "%08lx-%04lx-4%03lx-%04lx-%08lx%04lx",
    (unsigned long)a, (unsigned long)(b >> 16), (unsigned long)(b & 0x0fff),
    (unsigned long)((c & 0x3fff) | 0x8000), (unsigned long)d, (unsigned long)(c >> 16));
  return String(value);
}

uint16_t measureFontWidth(const GFXfont *font, const String &text) {
  tft.setFont(font);
  tft.setTextSize(1);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  tft.getTextBounds(text, 0, 100, &x1, &y1, &w, &h);
  tft.setFont(nullptr);
  return w;
}

String fitTextToWidth(const GFXfont *font, const String &text, uint16_t maxWidth) {
  if (measureFontWidth(font, text) <= maxWidth) return text;
  String candidate = text;
  while (candidate.length() > 1) {
    candidate.remove(candidate.length() - 1);
    String clipped = candidate + "...";
    if (measureFontWidth(font, clipped) <= maxWidth) return clipped;
  }
  return candidate;
}

void drawFontText(const GFXfont *font, int16_t x, int16_t baselineY, uint16_t color, const String &text) {
  tft.setFont(font);
  tft.setTextSize(1);
  tft.setTextWrap(false);
  tft.setTextColor(color);
  tft.setCursor(x, baselineY);
  tft.print(text);
  tft.setFont(nullptr);
}

void drawFontTextRight(const GFXfont *font, int16_t rightX, int16_t baselineY, uint16_t color, const String &text) {
  tft.setFont(font);
  tft.setTextSize(1);
  tft.setTextWrap(false);
  int16_t x1 = 0, y1 = 0;
  uint16_t w = 0, h = 0;
  tft.getTextBounds(text, 0, baselineY, &x1, &y1, &w, &h);
  tft.setTextColor(color);
  tft.setCursor(rightX - (int16_t)w - x1, baselineY);
  tft.print(text);
  tft.setFont(nullptr);
}

void heading(const String &title, const String &subtitle) {
  tft.fillScreen(canvas);
  tft.fillRect(0, 0, 320, 6, accent);
  const GFXfont *titleFont = measureFontWidth(&FreeSansBold12pt7b, title) <= 288
                                 ? &FreeSansBold12pt7b
                                 : &FreeSansBold9pt7b;
  drawFontText(titleFont, 16, 29, ink, fitTextToWidth(titleFont, title, 288));
  tft.setFont(nullptr);
  tft.setTextSize(1);
  tft.setTextWrap(false);
  tft.setTextColor(muted, canvas);
  tft.setCursor(16, 40);
  tft.print(subtitle);
  tft.drawFastHLine(16, 54, 288, line);
  tft.setTextWrap(true);
}

void drawQr(const String &url) {
  const size_t len = url.length();
  if (len == 0) {
    heading("Demo checkout", "QR could not be displayed");
    return;
  }
  uint8_t version = 0;
  uint8_t ecc = ECC_MEDIUM;
  if (len <= 84) {
    version = 5;
    ecc = ECC_MEDIUM;
  } else if (len <= 104) {
    version = 6;
    ecc = ECC_MEDIUM;
  } else if (len <= 150) {
    version = 8;
    ecc = ECC_MEDIUM;
  } else if (len <= 228) {
    version = 8;
    ecc = ECC_LOW;
  } else {
    Serial.printf("[QR] URL exceeds version 8 byte capacity (%u bytes)\n", (unsigned)len);
    heading("Demo checkout", "QR URL too long");
    return;
  }

  uint8_t data[qrcode_getBufferSize(8)];
  QRCode qr;
  if (qrcode_initText(&qr, data, version, ecc, url.c_str()) != 0) {
    Serial.printf("[QR] Failed to encode len=%u ver=%u ecc=%u\n", (unsigned)len, version, ecc);
    heading("Demo checkout", "QR could not be displayed");
    return;
  }

  Serial.printf("[QR] len=%u ver=%u ecc=%u size=%u\n", (unsigned)len, version, ecc, qr.size);

  const int scale = 3;
  const int qrPx = qr.size * scale;
  const int quietPx = (version <= 6) ? 12 : 9;
  const int bannerH = (version <= 6) ? 18 : 15;
  const int cardW = 4 + quietPx * 2 + qrPx;
  const int cardH = 4 + bannerH + quietPx * 2 + qrPx;
  const int cardX = (version == 5) ? 20 : (version == 6 ? 14 : 10);
  const int cardY = (version <= 6) ? 58 : 55;
  const int qrX = cardX + 2 + quietPx;
  const int qrY = cardY + 2 + bannerH + quietPx;

  tft.fillRoundRect(cardX, cardY, cardW, cardH, 8, duitNowPink);
  tft.fillRoundRect(cardX + 2, cardY + 2, cardW - 4, cardH - 4, 6, ink);
  tft.fillRoundRect(cardX + 2, cardY + 2, cardW - 4, bannerH, 6, duitNowPink);
  tft.fillRect(cardX + 2, cardY + bannerH - 4, cardW - 4, 6, duitNowPink);

  tft.setFont(nullptr);
  tft.setTextSize(1);
  tft.setTextWrap(false);
  tft.setTextColor(ink, duitNowPink);
  const char *bannerLabel = "DUITNOW DEMO";
  const int labelW = (int)strlen(bannerLabel) * 6;
  tft.setCursor(cardX + (cardW - labelW) / 2, cardY + 2 + (bannerH - 7) / 2);
  tft.print(bannerLabel);

  for (uint8_t row = 0; row < qr.size; ++row) {
    for (uint8_t col = 0; col < qr.size; ++col) {
      if (qrcode_getModule(&qr, col, row)) {
        tft.fillRect(qrX + col * scale, qrY + row * scale, scale, scale, 0x0000);
      }
    }
  }
  tft.setTextWrap(true);
}

void drawCountdown() {
  tft.fillRect(28, 134, 264, 68, surface);
  String countdownText = remainingSeconds >= 0 ? String(remainingSeconds) + " sec left" : String("-- sec left");
  drawFontText(&FreeSansBold12pt7b, 28, 160, ink, countdownText);
  const int barX = 28, barY = 178, barW = 264, barH = 14;
  tft.fillRoundRect(barX, barY, barW, barH, 4, raised);
  tft.drawRoundRect(barX, barY, barW, barH, 4, line);
  int total = activeCycleDurationSeconds > 0 ? activeCycleDurationSeconds : 60;
  int rem = remainingSeconds >= 0 ? remainingSeconds : 0;
  int elapsed = total - rem;
  if (elapsed < 0) elapsed = 0;
  if (elapsed > total) elapsed = total;
  int fillW = (barW - 4) * elapsed / total;
  if (fillW > 0) {
    tft.fillRect(barX + 2, barY + 2, fillW, barH - 4, washBlueBright);
  }
}

void drawDrumCanvas(DrumMode mode, uint8_t phase) {
  for (uint8_t band = 0; band < 2; ++band) {
    const int yOffset = band * 80;
    const int cx = 80;
    const int cy = 80 - yOffset;
    drumCanvas.fillScreen(surface);

  if (mode == DRUM_RUNNING) {
    // Glowing blue radial halo around the drum bezel
    drumCanvas.drawCircle(cx, cy, 78, washGlowOuter);
    drumCanvas.drawCircle(cx, cy, 77, washGlowOuter);
    drumCanvas.drawCircle(cx, cy, 75, washGlowMid);
    drumCanvas.drawCircle(cx, cy, 74, washGlowMid);
    drumCanvas.drawCircle(cx, cy, 72, washBlueBright);
    drumCanvas.drawCircle(cx, cy, 71, washBlueBright);
    drumCanvas.drawCircle(cx, cy, 69, bubbleGlow);
    drumCanvas.fillCircle(cx, cy, 64, washWaterDeep);

    // Animated sloshing wash water clipped cleanly inside inner drum radius (r=62)
    float phaseRad = phase * (2.0f * 3.14159265f / 24.0f);
    for (int dy = -61; dy <= 61; ++dy) {
      int halfW = (int)sqrtf((float)(61 * 61 - dy * dy));
      float waveY = 4.0f + 7.0f * sinf(phaseRad + (float)dy * 0.06f);
      if ((float)dy >= waveY) {
        uint16_t lineCol = ((float)dy < waveY + 4.0f) ? washBlueBright : washWaterMid;
        drumCanvas.drawFastHLine(cx - halfW, cy + dy, halfW * 2 + 1, lineCol);
      }
    }

    // 3 spinning agitator paddles orbiting smoothly inside the tub
    for (uint8_t p = 0; p < 3; ++p) {
      float angle = phaseRad + p * (2.0f * 3.14159265f / 3.0f);
      int px1 = cx + (int)(cosf(angle) * 20.0f);
      int py1 = cy + (int)(sinf(angle) * 20.0f);
      int px2 = cx + (int)(cosf(angle + 0.25f) * 53.0f);
      int py2 = cy + (int)(sinf(angle + 0.25f) * 53.0f);
      drumCanvas.drawLine(px1, py1, px2, py2, bubbleGlow);
      drumCanvas.fillCircle(px2, py2, 4, washBlueBright);
    }

    // Animated swirling foam bubbles inside the blue drum
    for (uint8_t b = 0; b < 10; ++b) {
      float bAngle = phaseRad * ((b & 1) ? 1.0f : -0.7f) + b * 0.6283f;
      float radial = 18.0f + (float)((b * 7 + phase * 3) % 35);
      int bx = cx + (int)(cosf(bAngle) * radial);
      int by = cy + (int)(sinf(bAngle) * radial) - (int)(sinf(phaseRad + b) * 4.0f);
      int distSq = (bx - cx) * (bx - cx) + (by - cy) * (by - cy);
      if (distSq <= 54 * 54) {
        uint8_t br = 3 + (b % 4);
        drumCanvas.fillCircle(bx, by, br, bubbleFill);
        drumCanvas.drawCircle(bx, by, br, bubbleGlow);
        if (br >= 4) {
          drumCanvas.drawPixel(bx - 1, by - 1, 0xFFFF);
        }
      }
    }

    drumCanvas.drawCircle(cx, cy, 12, bubbleGlow);
    drumCanvas.fillCircle(cx, cy, 6, washGlowMid);
    drumCanvas.drawCircle(cx, cy, 64, bubbleGlow);
  } else {
    // Static drum state (empty idle, paused, complete, error, maintenance, offline)
    uint16_t ringColor = muted;
    uint16_t hubColor = 0x3186;
    if (mode == DRUM_PAUSED) {
      ringColor = washBlueBright;
      hubColor = warning;
    } else if (mode == DRUM_ERROR) {
      ringColor = accent;
      hubColor = accent;
    } else if (mode == DRUM_MAINTENANCE) {
      ringColor = warning;
      hubColor = warning;
    } else if (mode == DRUM_OFFLINE) {
      ringColor = 0x4228;
      hubColor = 0x2965;
    }

    drumCanvas.drawCircle(cx, cy, 74, ringColor);
    drumCanvas.drawCircle(cx, cy, 72, ringColor);
    drumCanvas.drawCircle(cx, cy, 68, muted);
    drumCanvas.fillCircle(cx, cy, 63, 0x0841);

    // Subtle interior drum perforation dots when empty/stationary
    for (uint8_t i = 0; i < 12; ++i) {
      float a = i * (2.0f * 3.14159265f / 12.0f);
      int hx1 = cx + (int)(cosf(a) * 48.0f);
      int hy1 = cy + (int)(sinf(a) * 48.0f);
      int hx2 = cx + (int)(cosf(a + 0.26f) * 32.0f);
      int hy2 = cy + (int)(sinf(a + 0.26f) * 32.0f);
      drumCanvas.fillCircle(hx1, hy1, 2, 0x2124);
      drumCanvas.fillCircle(hx2, hy2, 1, 0x2124);
    }

    if (mode == DRUM_PAUSED) {
      drumCanvas.fillRect(cx - 12, cy - 16, 8, 32, warning);
      drumCanvas.fillRect(cx + 4, cy - 16, 8, 32, warning);
    } else if (mode == DRUM_ERROR) {
      drumCanvas.fillRect(cx - 3, cy - 18, 6, 22, accent);
      drumCanvas.fillCircle(cx, cy + 14, 4, accent);
    } else if (mode == DRUM_MAINTENANCE) {
      drumCanvas.drawCircle(cx, cy, 14, warning);
      drumCanvas.fillCircle(cx, cy, 5, warning);
    } else {
      // Empty idle drum hub
      drumCanvas.drawCircle(cx, cy, 15, hubColor);
      drumCanvas.drawCircle(cx, cy, 6, 0x2124);
    }
    drumCanvas.drawCircle(cx, cy, 64, ringColor);
    }

    drumTft.drawRGBBitmap(80, 41 + yOffset, drumCanvas.getBuffer(), 160, 80);
  }
}

DrumMode resolveDrumMode() {
  if (!machine.ready || !WiFi.isConnected() || !mqtt.connected()) {
    return DRUM_OFFLINE;
  }
  const char *stateStr = machine.data["state"] | "unknown";
  if (strcmp(stateStr, "error") == 0) return DRUM_ERROR;
  if (strcmp(stateStr, "maintenance") == 0) return DRUM_MAINTENANCE;
  if (strcmp(stateStr, "running") == 0) return DRUM_RUNNING;
  if (strcmp(stateStr, "paused") == 0) return DRUM_PAUSED;
  return DRUM_IDLE;
}

void drawDrumCabinet(DrumMode mode) {
  drumTft.fillScreen(canvas);
  uint16_t topBar = muted;
  uint16_t border = muted;

  if (mode == DRUM_RUNNING) {
    topBar = washBlueBright;
    border = washBlueBright;
  } else if (mode == DRUM_PAUSED || mode == DRUM_MAINTENANCE) {
    topBar = warning;
    border = warning;
  } else if (mode == DRUM_ERROR) {
    topBar = accent;
    border = accent;
  } else if (mode == DRUM_OFFLINE) {
    topBar = 0x4228;
    border = 0x4228;
  }

  drumTft.fillRect(0, 0, 320, 6, topBar);
  drumTft.fillRoundRect(46, 14, 228, 214, 12, surface);
  drumTft.drawRoundRect(46, 14, 228, 214, 12, border);
}

void renderDrumScreen(bool forceRedraw) {
  DrumMode mode = resolveDrumMode();
  if (!forceRedraw && mode == lastDrumMode) {
    return;
  }
  lastDrumMode = mode;
  drawDrumCabinet(mode);
  drawDrumCanvas(mode, drumFrame);
}

void drawStatusBoxScreen(const char *title, const char *subtitle, uint16_t borderColor,
                         const char *boxLabel, const String &headline, const String &detailText,
                         const char *footer) {
  heading(title, subtitle);
  tft.fillRoundRect(16, 66, 288, 122, 8, surface);
  tft.drawRoundRect(16, 66, 288, 122, 8, borderColor);
  tft.setTextSize(1);
  tft.setTextColor(muted, surface);
  tft.setCursor(28, 78);
  tft.print(boxLabel);
  tft.setTextColor(borderColor, surface);
  tft.setTextSize(headline.length() > 10 ? 2 : 3);
  tft.setCursor(28, 92);
  tft.print(headline);
  tft.setTextColor(ink, surface);
  tft.setTextSize(2);
  const int maxChars = 21;
  String line1 = detailText;
  String line2 = "";
  if ((int)detailText.length() > maxChars) {
    int splitAt = detailText.lastIndexOf(' ', maxChars);
    if (splitAt <= 0) splitAt = maxChars;
    line1 = detailText.substring(0, splitAt);
    line2 = detailText.substring(splitAt);
    line2.trim();
    if ((int)line2.length() > maxChars) line2 = line2.substring(0, maxChars);
  }
  tft.setCursor(28, 132);
  tft.print(line1);
  if (line2.length()) {
    tft.setCursor(28, 156);
    tft.print(line2);
  }
  tft.setTextSize(1);
  tft.setTextColor(ink, canvas);
  tft.setCursor(16, 206);
  tft.print(footer);
}

void drawErrorScreen(const String &faultCode, const String &faultName) {
  drawStatusBoxScreen("Machine fault", "Out of service - Staff notified", accent, "FAULT CODE",
                      faultCode, faultName, "Use SpinSense app for help");
}

void drawMaintenanceScreen(const String &faultCode, const String &faultName) {
  String headline = faultCode.length() ? faultCode : String("SERVICE");
  String detail = faultName.length() ? faultName : String("Scheduled maintenance");
  drawStatusBoxScreen("Machine under maintenance", "Technician service in progress", warning,
                      faultCode.length() ? "SERVICING FAULT" : "MAINTENANCE", headline, detail,
                      "Temporarily unavailable");
}

String resolveProgramName(const String &progId) {
  JsonObjectConst prog = machine.program(progId.c_str());
  String label = prog["name"] | "";
  if (label.length()) return label;
  if (progId == "quick") return "Quick";
  if (progId == "standard") return "Standard";
  return progId;
}

int resolveProgramDuration(const String &progId) {
  JsonObjectConst prog = machine.program(progId.c_str());
  int secs = prog["duration_seconds"] | 0;
  return secs > 0 ? secs : 60;
}

void drawRunningMachine(const String &progIdOrLabel) {
  const char *activeId = machine.data["active_cycle"]["program_id"] | "";
  String displayProgram = progIdOrLabel;
  if (strlen(activeId) > 0 && machine.program(activeId).is<JsonObjectConst>()) {
    displayProgram = resolveProgramName(String(activeId));
    activeCycleDurationSeconds = resolveProgramDuration(String(activeId));
  } else if (machine.program(progIdOrLabel.c_str()).is<JsonObjectConst>()) {
    displayProgram = resolveProgramName(progIdOrLabel);
    activeCycleDurationSeconds = resolveProgramDuration(progIdOrLabel);
  } else if (activeCycleDurationSeconds <= 0) {
    activeCycleDurationSeconds = 60;
  }
  heading("Wash in progress", displayProgram + " program");
  tft.fillRoundRect(16, 66, 288, 150, 6, surface);
  tft.drawRoundRect(16, 66, 288, 150, 6, line);
  tft.fillRect(16, 72, 4, 138, washBlueBright);
  tft.setFont(nullptr);
  tft.setTextSize(1);
  tft.setTextColor(muted, surface);
  tft.setCursor(28, 78);
  tft.print("ACTIVE PROGRAM");
  drawFontText(&FreeSansBold9pt7b, 28, 105, ink, fitTextToWidth(&FreeSansBold9pt7b, displayProgram, 264));
  tft.setFont(nullptr);
  tft.setTextSize(1);
  tft.setTextColor(muted, surface);
  tft.setCursor(28, 122);
  tft.print("TIME REMAINING");
  remainingSeconds = machine.data["remaining_seconds"].as<int>();
  drawCountdown();
}

void render() {
  renderDrumScreen(false);
  if (!machine.ready) {
    heading("Machine unavailable", "Stored state needs repair");
    return;
  }
  if (!WiFi.isConnected()) {
    heading("Machine demo", "Connecting to SpinSense-GW");
    return;
  }
  if (!mqtt.connected()) {
    heading("Machine demo", "Connecting to MQTT broker");
    return;
  }
  String deviceState = machine.data["state"] | "unknown";
  if (deviceState == "error") {
    String faultCode = machine.data["fault_code"] | "ERR";
    const char *fallbackName = MachineEngine::faultNameFor(faultCode.c_str());
    String faultName = machine.data["fault_name"] | fallbackName;
    drawErrorScreen(faultCode, faultName);
    return;
  }
  if (deviceState == "maintenance") {
    String faultCode = machine.data["fault_code"] | "";
    String faultName = "";
    if (faultCode.length()) {
      const char *fallbackName = MachineEngine::faultNameFor(faultCode.c_str());
      faultName = machine.data["fault_name"] | fallbackName;
    }
    drawMaintenanceScreen(faultCode, faultName);
    return;
  }
  if (remoteFinishedAt && millis() - remoteFinishedAt < 5000) {
    heading("Wash complete!", "Your cycle has finished");
    tft.drawCircle(160, 144, 52, positive);
    tft.drawCircle(160, 144, 51, positive);
    tft.drawLine(132, 143, 152, 161, positive);
    tft.drawLine(152, 161, 190, 121, positive);
    return;
  }
  if (checkoutState != "confirmed" && deviceState == "running") {
    String activeProgram = machine.data["active_cycle"]["program_id"] | "Standard";
    drawRunningMachine(activeProgram);
    return;
  }
  if (checkoutState != "confirmed" && deviceState == "paused") {
    heading("Wash paused", "Resume from the staff dashboard");
    return;
  }
  if (checkoutState == "ready" && checkoutUrl.length()) {
    heading(programLabel + " checkout", "Scan with phone");
    drawQr(checkoutUrl);
    tft.setFont(nullptr);
    tft.setTextSize(1);
    tft.setTextColor(muted, canvas);
    tft.setCursor(190, 72);
    tft.print("PAY AMOUNT");
    String amountText = "RM " + priceLabel;
    const GFXfont *amountFont = measureFontWidth(&FreeSansBold12pt7b, amountText) <= 114
                                    ? &FreeSansBold12pt7b
                                    : &FreeSansBold9pt7b;
    drawFontText(amountFont, 190, 104, ink, fitTextToWidth(amountFont, amountText, 114));
    tft.drawFastHLine(190, 124, 114, line);
    tft.setFont(nullptr);
    tft.setTextSize(1);
    tft.setTextColor(duitNowPink, canvas);
    tft.setCursor(190, 140);
    tft.print("DEMO ONLY");
    tft.setTextColor(muted, canvas);
    tft.setCursor(190, 156);
    tft.print("Simulated QR");
    tft.setCursor(190, 172);
    tft.print("No funds taken");
    tft.setTextColor(accent, canvas);
    tft.setCursor(190, 208);
    tft.print("BACK to change");
    return;
  }
  if (checkoutState == "confirmed") {
    if (hasFinalOutcome()) {
      if (cycleOutcome == "completed") {
        heading("Wash complete!", "Your cycle has finished");
        tft.drawCircle(160, 144, 52, positive);
        tft.drawCircle(160, 144, 51, positive);
        tft.drawLine(132, 143, 152, 161, positive);
        tft.drawLine(152, 161, 190, 121, positive);
      } else {
        heading(cycleOutcome == "stopped" ? "Cycle stopped" : "Cycle interrupted",
                "The wash did not complete");
      }
      tft.setTextSize(1);
      tft.setTextColor(muted, canvas);
      tft.setCursor(96, 216);
      tft.print("Returning to programs");
      return;
    }
    if (commandStatus == "succeeded" && machineState.equalsIgnoreCase("running")) {
      drawRunningMachine(programLabel);
      return;
    }
    heading("Payment simulated", commandStatus == "succeeded" ? "Machine: " + machineState :
      commandStatus == "failed" || commandStatus == "expired" || commandStatus == "unknown" ?
      "Start " + commandStatus : "Start pending");
    tft.setTextSize(2);
    tft.setTextColor(positive, canvas);
    tft.setCursor(16, 95);
    if (remainingSeconds >= 0) tft.print(String(remainingSeconds) + " sec left");
    return;
  }
  if (checkoutState == "waiting") {
    heading("Preparing QR", "Waiting for Pi response");
    return;
  }
  if (checkoutState == "cancelling") {
    heading("Cancelling QR", "Waiting for Pi confirmation");
    return;
  }
  if (checkoutState == "rejected" || checkoutState == "expired") {
    String detail = rejectReason.length()
                        ? rejectReason
                        : (checkoutState == "expired" ? String("Checkout expired") : String("Pi checkout rejected"));
    drawStatusBoxScreen("Checkout unavailable", "Press any button to retry", warning,
                        "REASON", checkoutState == "expired" ? "EXPIRED" : "RETRY",
                        detail, "Returning to programs shortly");
    return;
  }
  heading("Choose program", "UP / DOWN browse   SELECT opens QR");
  JsonObjectConst programs = machine.data["programs"].as<JsonObjectConst>();
  int count = programs.size();
  if (!count) return;
  if (selectedProgramIndex >= count) selectedProgramIndex = count - 1;
  int first = selectedProgramIndex < 4 ? 0 : selectedProgramIndex - 3;
  int index = 0;
  for (JsonPairConst entry : programs) {
    if (index >= first && index < first + 4) {
      int y = 66 + (index - first) * 39;
      bool active = index == selectedProgramIndex;
      tft.fillRoundRect(16, y, 288, 35, 5, active ? navy : surface);
      tft.drawRoundRect(16, y, 288, 35, 5, active ? accent : line);
      if (active) {
        tft.fillRect(16, y + 5, 4, 25, accent);
      }
      String name = entry.value()["name"] | "";
      if (!name.length()) name = String(entry.key().c_str()) == "quick" ? "Quick" :
        String(entry.key().c_str()) == "standard" ? "Standard" : String(entry.key().c_str());
      String amount = "RM " + entry.value()["price_myr"].as<String>();
      uint16_t priceW = measureFontWidth(&FreeSansBold9pt7b, amount);
      uint16_t maxNameW = (priceW + 24 < 266) ? (266 - priceW - 14) : 140;
      String fittedName = fitTextToWidth(&FreeSansBold9pt7b, name, maxNameW);
      drawFontText(&FreeSansBold9pt7b, 28, y + 23, ink, fittedName);
      drawFontTextRight(&FreeSansBold9pt7b, 294, y + 23, active ? ink : positive, amount);
    }
    ++index;
  }
}

String selectedProgramId() {
  JsonObjectConst programs = machine.data["programs"].as<JsonObjectConst>();
  int index = 0;
  for (JsonPairConst entry : programs)
    if (index++ == selectedProgramIndex) return String(entry.key().c_str());
  return "";
}

void clearCheckoutState() {
  requestId = "";
  checkoutUrl = "";
  checkoutState = "";
  commandStatus = "";
  cycleOutcome = "";
  rejectReason = "";
  resultShownAt = 0;
  remainingSeconds = -1;
}

void moveProgram(int direction) {
  if (checkoutState == "rejected" || checkoutState == "expired") {
    clearCheckoutState();
  }
  if (!checkoutState.isEmpty() || String(machine.data["state"] | "unknown") != "idle") return;
  int count = machine.data["programs"].as<JsonObjectConst>().size();
  if (!count) return;
  selectedProgramIndex = (selectedProgramIndex + count + direction) % count;
  render();
}

void onMessage(char *topic, byte *payload, unsigned int length) {
  DynamicJsonDocument doc(4096);
  if (deserializeJson(doc, payload, length)) return;
  if (topicCommands == topic) {
    String result = machine.execute(doc.as<JsonVariantConst>());
    if (result.length()) {
      mqtt.publish(topicResults.c_str(), result.c_str(), false);
      machinePresenceDirty = true;
      String nextState = String(machine.data["state"] | "unknown");
      if (nextState == "running") remoteFinishedAt = 0;
      else if (nextState == "error" || nextState == "maintenance") {
        checkoutState = "";
        checkoutUrl = "";
        requestId = "";
        cycleOutcome = "";
        commandStatus = "";
        remoteFinishedAt = 0;
      }
      int progCount = machine.data["programs"].as<JsonObjectConst>().size();
      if (progCount > 0 && selectedProgramIndex >= progCount) selectedProgramIndex = progCount - 1;
      else if (progCount == 0) selectedProgramIndex = 0;
    }
    render();
    return;
  }
  if (topicTelemetryAcks == topic) { machine.acknowledge("samples", doc.as<JsonVariantConst>()); return; }
  if (topicResultAcks == topic) { machine.acknowledge("results", doc.as<JsonVariantConst>()); return; }
  if (topicEventAcks == topic) { machine.acknowledge("events", doc.as<JsonVariantConst>()); return; }
  if (topicCheckout == topic) {
    if (doc["request_id"].as<String>() != requestId) return;
    String responseState = doc["status"] | "";
    if (checkoutState == "cancelling" && responseState == "ready") return;
    if (checkoutState == "cancelling" && (responseState == "cancelled" || responseState == "expired")) {
      requestId = "";
      checkoutUrl = "";
      checkoutState = "";
      render();
      return;
    }
    if (doc["checkout_request_id"].is<String>()) requestId = doc["checkout_request_id"].as<String>();
    checkoutState = responseState;
    if (checkoutState == "ready") {
      rejectReason = "";
      resultShownAt = 0;
      checkoutUrl = doc["checkout_url"].as<String>();
      priceLabel = doc["price_myr"].as<String>();
    } else if (checkoutState == "rejected" || checkoutState == "expired") {
      rejectReason = doc["reason"] | "";
      if (resultShownAt == 0) resultShownAt = millis();
      Serial.printf("[Checkout] %s req=%s reason=%s\n",
                    checkoutState.c_str(), requestId.c_str(),
                    rejectReason.isEmpty() ? "<none>" : rejectReason.c_str());
    }
    render();
  } else if (topicStatus == topic) {
    if (doc["server_epoch_ms"].is<uint64_t>()) {
      bool hadClock = machine.hasClock();
      machine.syncTime(doc["server_epoch_ms"].as<uint64_t>());
      if (!hadClock) machinePresenceDirty = true;
    }
    if (doc["request_id"].as<String>() != requestId) {
      return;
    }
    bool wasRunning = checkoutState == "confirmed" && commandStatus == "succeeded" && machineState.equalsIgnoreCase("running");
    if (checkoutUrl.isEmpty()) checkoutUrl = doc["checkout_url"] | "";
    if (priceLabel.isEmpty()) priceLabel = doc["price_myr"] | "";
    String reportedCheckout = doc["checkout_status"] | "unknown";
    if (checkoutState == "cancelling" && reportedCheckout == "awaiting_demo_payment") return;
    if (reportedCheckout == "none" || reportedCheckout == "cancelled") {
      clearCheckoutState();
      render();
      return;
    }
    if (checkoutState == "cancelling" && reportedCheckout == "expired") {
      clearCheckoutState();
      render();
      return;
    }
    checkoutState = reportedCheckout == "awaiting_demo_payment" ? "ready" : reportedCheckout;
    if ((checkoutState == "rejected" || checkoutState == "expired") && resultShownAt == 0) {
      resultShownAt = millis();
    }
    commandStatus = doc["command_status"] | "";
    // ArduinoJson as<String>() turns JSON null into the literal "null".
    // An absent outcome must not start the completion-screen timer.
    cycleOutcome = doc["cycle_outcome"] | "";
    machineState = doc["machine_state"] | "unknown";
    remainingSeconds = doc["remaining_seconds"].is<int>() ? doc["remaining_seconds"].as<int>() : -1;
    if (hasFinalOutcome() && resultShownAt == 0) resultShownAt = millis();
    if (wasRunning && !hasFinalOutcome() && checkoutState == "confirmed" && commandStatus == "succeeded" && machineState.equalsIgnoreCase("running")) {
      drawCountdown();
      renderDrumScreen(false);
      return;
    }
    render();
  }
}

void selectProgram(const char *program) {
  if (!mqtt.connected()) {
    clearCheckoutState();
    checkoutState = "rejected";
    rejectReason = "Gateway MQTT reconnecting";
    resultShownAt = millis();
    Serial.println("[Checkout] Blocked: MQTT disconnected");
    render();
    return;
  }
  if (checkoutState == "waiting" || checkoutState == "ready") return;
  clearCheckoutState();
  requestId = newUuid();
  programLabel = machine.program(program)["name"] | "";
  if (!programLabel.length()) programLabel = String(program) == "quick" ? "Quick" :
    String(program) == "standard" ? "Standard" : program;
  checkoutState = "waiting";
  selectedAt = millis();
  StaticJsonDocument<128> request;
  request["request_id"] = requestId;
  request["program_id"] = program;
  char buffer[160];
  size_t length = serializeJson(request, buffer, sizeof(buffer));
  mqtt.publish(topicSelect.c_str(), (const uint8_t *)buffer, length, false);
  render();
}

void returnToPrograms() {
  if (checkoutState != "ready" || requestId.isEmpty() || !mqtt.connected()) return;
  StaticJsonDocument<128> request;
  request["action"] = "cancel";
  request["request_id"] = requestId;
  char buffer[160];
  size_t length = serializeJson(request, buffer, sizeof(buffer));
  if (mqtt.publish(topicSelect.c_str(), (const uint8_t *)buffer, length, false)) {
    checkoutState = "cancelling";
    selectedAt = millis();
    render();
  }
}

bool readButtonPressed(uint8_t pin) {
  bool high = digitalRead(pin) == HIGH;
  return TERMINAL_BUTTON_ACTIVE_LOW ? !high : high;
}

const char *contrastPresetLabel(uint8_t preset) {
  switch (preset) {
    case 0: return "stock";
    case 2: return "high-contrast";
    case 1:
    default: return "crisp-dark";
  }
}

void printDisplayStatus() {
  Serial.printf("[TFT] preset=%u (%s) VCOMH=0x%02X VCOML=0x%02X VCOM2=0x%02X bright=%u/255 pin=%d\n",
                currentDisplay.preset, contrastPresetLabel(currentDisplay.preset),
                currentDisplay.vcomh, currentDisplay.vcoml, currentDisplay.vcom2,
                currentDisplay.brightness, TERMINAL_TFT_BACKLIGHT_PIN);
}

void loadDisplayTuning() {
  if (!LittleFS.exists(kDisplayTuningPath)) return;
  File f = LittleFS.open(kDisplayTuningPath, "r");
  if (!f) return;
  StaticJsonDocument<256> doc;
  DeserializationError err = deserializeJson(doc, f);
  f.close();
  if (err) return;
  uint8_t preset = doc["preset"] | currentDisplay.preset;
  if (preset > 2) preset = 1;
  uint8_t vcomh = doc["vcomh"] | currentDisplay.vcomh;
  uint8_t vcoml = doc["vcoml"] | currentDisplay.vcoml;
  uint8_t vcom2 = doc["vcom2"] | currentDisplay.vcom2;
  int rawBright = doc["brightness"] | static_cast<int>(currentDisplay.brightness);
  uint8_t bright = clampBrightness(rawBright);
  if (vcomh <= 0x7F && vcoml <= 0x7F && vcom2 >= 0x80) {
    currentDisplay = {preset, vcomh, vcoml, vcom2, bright};
  }
}

bool saveDisplayTuning() {
  File f = LittleFS.open(kDisplayTuningPath, "w");
  if (!f) return false;
  StaticJsonDocument<256> doc;
  doc["preset"] = currentDisplay.preset;
  doc["vcomh"] = currentDisplay.vcomh;
  doc["vcoml"] = currentDisplay.vcoml;
  doc["vcom2"] = currentDisplay.vcom2;
  doc["brightness"] = currentDisplay.brightness;
  bool ok = serializeJson(doc, f) > 0;
  f.close();
  return ok;
}

bool parseHexByte(const String &token, uint8_t &out) {
  if (token.isEmpty()) return false;
  char *endPtr = nullptr;
  unsigned long val = strtoul(token.c_str(), &endPtr, 16);
  if (endPtr == token.c_str() || *endPtr != '\0' || val > 0xFF) return false;
  out = static_cast<uint8_t>(val);
  return true;
}

void handleDisplaySerialCommand(String line) {
  line.trim();
  if (line.isEmpty()) return;
  String upper = line;
  upper.toUpperCase();

  if (upper == "HELP" || upper == "?") {
    Serial.println("[TFT] Commands: STATUS | BRIGHT <16..255> | CONTRAST <0|1|2> | VCOM <vcomh_hex> <vcoml_hex> | VCOM2 <vmf_hex> | RESET_DISPLAY");
    return;
  }
  if (upper == "STATUS") {
    printDisplayStatus();
    return;
  }
  if (upper == "RESET_DISPLAY") {
    currentDisplay = presetDisplayTuning(TERMINAL_TFT_CONTRAST_PRESET);
    if (LittleFS.exists(kDisplayTuningPath)) LittleFS.remove(kDisplayTuningPath);
    tft.applyContrastTuning(currentDisplay);
    applyBacklightBrightness(currentDisplay.brightness);
    render();
    Serial.println("[TFT] Display tuning reset to firmware default");
    printDisplayStatus();
    return;
  }
  if (upper.startsWith("BRIGHT ")) {
    if (TERMINAL_TFT_BACKLIGHT_PIN < 0) {
      Serial.println("[TFT] Backlight PWM disabled (TERMINAL_TFT_BACKLIGHT_PIN=-1)");
      return;
    }
    String arg = upper.substring(7);
    arg.trim();
    char *endPtr = nullptr;
    long val = strtol(arg.c_str(), &endPtr, 10);
    if (arg.isEmpty() || endPtr == arg.c_str() || *endPtr != '\0' || val < kMinBacklightBrightness || val > 255) {
      Serial.printf("[TFT] Usage: BRIGHT <%u..255> (e.g. BRIGHT 160)\n", kMinBacklightBrightness);
      return;
    }
    currentDisplay.brightness = static_cast<uint8_t>(val);
    applyBacklightBrightness(currentDisplay.brightness);
    saveDisplayTuning();
    printDisplayStatus();
    return;
  }
  if (upper.startsWith("CONTRAST ")) {
    String arg = upper.substring(9);
    arg.trim();
    if (arg != "0" && arg != "1" && arg != "2") {
      Serial.println("[TFT] Invalid preset. Use CONTRAST 0 (stock), 1 (crisp-dark), or 2 (high-contrast)");
      return;
    }
    currentDisplay = presetDisplayTuning(static_cast<uint8_t>(arg.toInt()), currentDisplay.brightness);
    tft.applyContrastTuning(currentDisplay);
    saveDisplayTuning();
    render();
    printDisplayStatus();
    return;
  }
  if (upper.startsWith("VCOM ")) {
    String rest = upper.substring(5);
    rest.trim();
    int spaceIdx = rest.indexOf(' ');
    if (spaceIdx <= 0) {
      Serial.println("[TFT] Usage: VCOM <vcomh_hex 00..7F> <vcoml_hex 00..7F> (e.g. VCOM 35 32)");
      return;
    }
    String t1 = rest.substring(0, spaceIdx);
    String t2 = rest.substring(spaceIdx + 1);
    t1.trim();
    t2.trim();
    uint8_t vh = 0, vl = 0;
    if (!parseHexByte(t1, vh) || !parseHexByte(t2, vl) || vh > 0x7F || vl > 0x7F) {
      Serial.println("[TFT] VCOM values must be hex 00..7F");
      return;
    }
    currentDisplay.vcomh = vh;
    currentDisplay.vcoml = vl;
    tft.applyContrastTuning(currentDisplay);
    saveDisplayTuning();
    printDisplayStatus();
    return;
  }
  if (upper.startsWith("VCOM2 ")) {
    String arg = upper.substring(6);
    arg.trim();
    uint8_t v2 = 0;
    if (!parseHexByte(arg, v2) || v2 < 0x80) {
      Serial.println("[TFT] VCOM2 must be hex 80..FF (bit 7 enables override, e.g. VCOM2 8E)");
      return;
    }
    currentDisplay.vcom2 = v2;
    tft.applyContrastTuning(currentDisplay);
    saveDisplayTuning();
    printDisplayStatus();
    return;
  }
  Serial.printf("[TFT] Unknown command '%s' (send HELP for display commands)\n", line.c_str());
}

void pollSerialDisplayCommands() {
  static String serialBuf;
  while (Serial.available() > 0) {
    char c = static_cast<char>(Serial.read());
    if (c == '\r' || c == '\n') {
      if (!serialBuf.isEmpty()) {
        handleDisplaySerialCommand(serialBuf);
        serialBuf = "";
      }
    } else if (serialBuf.length() < 64) {
      serialBuf += c;
    }
  }
}

void setup() {
  setCpuFrequencyMhz(80);
  btStop();
  Serial.begin(115200);
  delay(200);
  Serial.println("\n[Boot] SpinSense dual-TFT machine terminal starting");
  Serial.printf("[Boot] heap free=%u maxAlloc=%u drumBuf=%p\n",
                ESP.getFreeHeap(), ESP.getMaxAllocHeap(), drumCanvas.getBuffer());
  pinMode(TERMINAL_TFT_CS, OUTPUT);
  digitalWrite(TERMINAL_TFT_CS, HIGH);
  pinMode(TERMINAL_DRUM_CS, OUTPUT);
  digitalWrite(TERMINAL_DRUM_CS, HIGH);
  const uint8_t buttonPinMode = TERMINAL_BUTTON_ACTIVE_LOW ? INPUT_PULLUP : INPUT_PULLDOWN;
  pinMode(TERMINAL_BUTTON_QUICK, buttonPinMode);
  pinMode(TERMINAL_BUTTON_STANDARD, buttonPinMode);
  pinMode(TERMINAL_BUTTON_BACK, buttonPinMode);
  quickWasPressed = readButtonPressed(TERMINAL_BUTTON_QUICK);
  standardWasPressed = readButtonPressed(TERMINAL_BUTTON_STANDARD);
  backWasPressed = readButtonPressed(TERMINAL_BUTTON_BACK);
  Serial.printf("[Btn] Init (%s) UP(GPIO%d)=%d DOWN(GPIO%d)=%d SELECT(GPIO%d)=%d\n",
                TERMINAL_BUTTON_ACTIVE_LOW ? "active-LOW" : "active-HIGH",
                TERMINAL_BUTTON_QUICK, quickWasPressed ? 1 : 0,
                TERMINAL_BUTTON_STANDARD, standardWasPressed ? 1 : 0,
                TERMINAL_BUTTON_BACK, backWasPressed ? 1 : 0);
  if (TERMINAL_TFT_BACKLIGHT_PIN >= 0) {
    ledcSetup(kBacklightChannel, kBacklightFreqHz, kBacklightResolutionBits);
    ledcAttachPin(TERMINAL_TFT_BACKLIGHT_PIN, kBacklightChannel);
    applyBacklightBrightness(currentDisplay.brightness);
  }
  SPI.begin();
  tft.begin();
  tft.setLandscapeMadctl(MAIN_TFT_LANDSCAPE_MADCTL);
  machine.begin();
  loadDisplayTuning();
  tft.applyContrastTuning(currentDisplay);
  applyBacklightBrightness(currentDisplay.brightness);
  Serial.printf("[TFT] 2.8in MADCTL=0x%02X width=%d height=%d preset=%u VCOMH=0x%02X VCOML=0x%02X VCOM2=0x%02X bright=%u/255 pin=%d\n",
                MAIN_TFT_LANDSCAPE_MADCTL, tft.width(), tft.height(),
                currentDisplay.preset, currentDisplay.vcomh, currentDisplay.vcoml, currentDisplay.vcom2,
                currentDisplay.brightness, TERMINAL_TFT_BACKLIGHT_PIN);
  drumSpi.begin(TERMINAL_DRUM_SCK, -1, TERMINAL_DRUM_MOSI, TERMINAL_DRUM_CS);
  drumTft.init(240, 320);
  drumTft.setRotation(DRUM_TFT_ROTATION);
  Serial.printf("[TFT] 2.0in rotation=%d width=%d height=%d\n",
                DRUM_TFT_ROTATION, drumTft.width(), drumTft.height());
  renderDrumScreen(true);
  render();
  WiFi.persistent(false);
  WiFi.disconnect(true, true);
  delay(150);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(SPINSENSE_WIFI_MODEM_SLEEP ? WIFI_PS_MIN_MODEM : WIFI_PS_NONE);
  WiFi.setTxPower(WIFI_POWER_11dBm);
  WiFi.setAutoReconnect(false);
  WiFi.setScanMethod(WIFI_ALL_CHANNEL_SCAN);
  WiFi.setMinSecurity(WIFI_AUTH_WPA_PSK);
  WiFi.onEvent(onWiFiEvent);
  startWifiAttempt();
  mqtt.setServer(TERMINAL_MQTT_HOST, TERMINAL_MQTT_PORT);
  mqtt.setBufferSize(6144);
  mqtt.setCallback(onMessage);
}

void loop() {
  pollSerialDisplayCommands();
  if (wifiGotIpLogged) {
    wifiGotIpLogged = false;
    Serial.print("[WiFi] Connected IP=");
    Serial.print(WiFi.localIP());
    Serial.printf(" RSSI=%d dBm\n", WiFi.RSSI());
  }
  if (WiFi.status() != WL_CONNECTED) {
    unsigned long nowMs = millis();
    bool minElapsed = (nowMs - wifiAttemptStartedAt >= 4000UL);
    bool timedOut = (nowMs - wifiAttemptStartedAt >= 15000UL);
    if (minElapsed && ((wifiNeedsReset && (long)(nowMs - nextWifiAttemptAt) >= 0) || timedOut)) {
      if (timedOut && !wifiNeedsReset) {
        Serial.println("[WiFi] Association timeout; resetting STA");
      }
      startWifiAttempt();
      render();
    }
    delay(30);
    return;
  }
  if (!mqtt.connected()) {
    static unsigned long lastMqtt = 0;
    if (millis() - lastMqtt > 3000) {
      lastMqtt = millis();
      if (mqtt.connect(mqttClientId.c_str(), TERMINAL_MQTT_USERNAME, TERMINAL_MQTT_PASSWORD)) {
        mqtt.subscribe(topicCheckout.c_str(), 1);
        mqtt.subscribe(topicStatus.c_str(), 0);
        mqtt.subscribe(topicCommands.c_str(), 1);
        mqtt.subscribe(topicTelemetryAcks.c_str(), 1);
        mqtt.subscribe(topicResultAcks.c_str(), 1);
        mqtt.subscribe(topicEventAcks.c_str(), 1);
        render();
      }
    }
  }
  mqtt.loop();
  if (machine.ready && !machine.hasClock() && mqtt.connected()) {
    static uint64_t lastPreClockPresence = 0;
    uint64_t nowMs = MachineEngine::uptimeMs();
    if (lastPreClockPresence == 0 || nowMs - lastPreClockPresence >= 10000) {
      String presence = machine.presencePayload();
      if (mqtt.publish(topicPresence.c_str(), presence.c_str(), false)) {
        lastPreClockPresence = nowMs;
      }
    }
  }
  if (machine.ready && machine.hasClock()) {
    static bool firstSample = true;
    if (firstSample) {
      firstSample = false;
      if (machine.data["samples"].as<JsonArray>().size() == 0) {
        machine.queueSample();
        if (!machine.ready) {
          render();
          return;
        }
      }
    }
    if (machine.tick()) {
      machinePresenceDirty = true;
      // The machine's completed cycle is authoritative even if an older QR status lingers.
      remoteFinishedAt = millis();
      render();
    }
    if (!machine.ready) {
      render();
      return;
    }
    static uint64_t lastPresence = 0, lastRetry = 0;
    uint64_t now = MachineEngine::uptimeMs();
    if (mqtt.connected() && (machinePresenceDirty || lastPresence == 0 || now - lastPresence >= 15000)) {
      String presence = machine.presencePayload();
      if (mqtt.publish(topicPresence.c_str(), presence.c_str(), false)) {
        lastPresence = now;
        machinePresenceDirty = false;
      }
    }
    if (mqtt.connected() && now - lastRetry >= 2000) {
      for (JsonVariantConst item : machine.data["samples"].as<JsonArray>()) {
        String encoded; serializeJson(item, encoded);
        mqtt.publish(topicTelemetry.c_str(), encoded.c_str(), false);
        break;
      }
      for (JsonVariantConst item : machine.data["events"].as<JsonArray>()) {
        String encoded; serializeJson(item, encoded);
        mqtt.publish(topicEvents.c_str(), encoded.c_str(), false);
        break;
      }
      for (JsonVariantConst item : machine.data["results"].as<JsonArray>()) {
        if (item["delivered"] == true) continue;
        String encoded; serializeJson(item, encoded);
        mqtt.publish(topicResults.c_str(), encoded.c_str(), false);
        break;
      }
      lastRetry = now;
    }
    const char *currentMachineState = machine.data["state"] | "unknown";
    if (strcmp(currentMachineState, "running") == 0) {
      static uint64_t lastCounter = 0;
      if (now - lastCounter >= 1000) {
        remainingSeconds = machine.data["remaining_seconds"].as<int>();
        drawCountdown();
        lastCounter = now;
      }
    }
  }
  bool quickPressed = readButtonPressed(TERMINAL_BUTTON_QUICK);
  bool standardPressed = readButtonPressed(TERMINAL_BUTTON_STANDARD);
  bool backPressed = readButtonPressed(TERMINAL_BUTTON_BACK);
  if (quickPressed != quickWasPressed || standardPressed != standardWasPressed || backPressed != backWasPressed) {
    Serial.printf("[Btn] Pressed UP(GPIO%d)=%d DOWN(GPIO%d)=%d SELECT(GPIO%d)=%d state=%s checkout=%s\n",
                  TERMINAL_BUTTON_QUICK, quickPressed ? 1 : 0,
                  TERMINAL_BUTTON_STANDARD, standardPressed ? 1 : 0,
                  TERMINAL_BUTTON_BACK, backPressed ? 1 : 0,
                  machine.data["state"] | "unknown",
                  checkoutState.isEmpty() ? "<empty>" : checkoutState.c_str());
  }
  static unsigned long lastSelect = 0;
  bool bothPressed = quickPressed && standardPressed;
  if (bothPressed) {
    if (!bothPressedAt) bothPressedAt = millis();
    comboSeen = true;
    pendingMove = 0;
    bool canTriggerLocalFault = checkoutState != "waiting" && checkoutState != "ready" &&
                                checkoutState != "cancelling";
    if (!comboTriggered && millis() - bothPressedAt >= 2000 && canTriggerLocalFault &&
        machine.injectNextLocalFault()) {
      comboTriggered = true;
      machinePresenceDirty = true;
      checkoutState = "";
      checkoutUrl = "";
      requestId = "";
      cycleOutcome = "";
      commandStatus = "";
      remoteFinishedAt = 0;
      render();
    }
  } else bothPressedAt = 0;
  if (!quickWasPressed && quickPressed && pendingMove == 1) pendingMove = 0;
  if (!standardWasPressed && standardPressed && pendingMove == -1) pendingMove = 0;
  if (!comboSeen && quickWasPressed && !quickPressed && !standardPressed) {
    pendingMove = -1;
    pendingMoveAt = millis();
  }
  if (!comboSeen && standardWasPressed && !standardPressed && !quickPressed) {
    pendingMove = 1;
    pendingMoveAt = millis();
  }
  if (!quickPressed && !standardPressed) {
    if (comboSeen) { comboSeen = false; comboTriggered = false; pendingMove = 0; }
    else if (pendingMove && millis() - pendingMoveAt >= 150) {
      Serial.printf("[Btn] moveProgram(%d)\n", pendingMove);
      moveProgram(pendingMove);
      pendingMove = 0;
    }
  }
  if (!backWasPressed && backPressed && millis() - lastSelect > 250) {
    lastSelect = millis();
    if (checkoutState == "ready") {
      Serial.println("[Btn] SELECT -> returnToPrograms()");
      returnToPrograms();
    } else if (checkoutState == "rejected" || checkoutState == "expired") {
      Serial.println("[Btn] SELECT -> dismiss Checkout unavailable");
      clearCheckoutState();
      render();
    } else if (checkoutState.isEmpty() && !quickPressed && !standardPressed &&
               strcmp(machine.data["state"] | "unknown", "idle") == 0) {
      String id = selectedProgramId();
      Serial.printf("[Btn] SELECT -> selectProgram(%s)\n", id.c_str());
      if (id.length()) selectProgram(id.c_str());
    } else {
      Serial.printf("[Btn] SELECT ignored (state=%s checkout=%s quick=%d std=%d)\n",
                    machine.data["state"] | "unknown",
                    checkoutState.isEmpty() ? "<empty>" : checkoutState.c_str(),
                    quickPressed ? 1 : 0, standardPressed ? 1 : 0);
    }
  }
  quickWasPressed = quickPressed;
  standardWasPressed = standardPressed;
  backWasPressed = backPressed;
  if (checkoutState == "waiting" && millis() - selectedAt > 20000) {
    checkoutState = "rejected";
    rejectReason = "Waiting for Pi timed out";
    resultShownAt = millis();
    Serial.printf("[Checkout] Timed out waiting >20s req=%s\n", requestId.c_str());
    render();
  }
  if (checkoutState == "cancelling" && millis() - selectedAt > 15000) {
    checkoutState = "ready";
    render();
  }
  if (strcmp(machine.data["state"] | "unknown", "running") == 0 && millis() - lastAnimationAt >= 160) {
    drumFrame = (drumFrame + 1) % 24;
    if (lastDrumMode != DRUM_RUNNING) {
      renderDrumScreen(true);
    } else {
      drawDrumCanvas(DRUM_RUNNING, drumFrame);
    }
    lastAnimationAt = millis();
  }
  if (remoteFinishedAt && millis() - remoteFinishedAt >= 5000) {
    remoteFinishedAt = 0;
    if (checkoutState == "confirmed" && strcmp(machine.data["state"] | "unknown", "idle") == 0) {
      clearCheckoutState();
    }
    render();
  }
  if (resultShownAt && millis() - resultShownAt >= 5000) {
    clearCheckoutState();
    render();
  }
  delay(35);
}
