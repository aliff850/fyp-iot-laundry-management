#include <Arduino.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include <Adafruit_ST7789.h>
#include <SPI.h>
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

static const uint16_t canvas = 0x10A3, surface = 0x1082, ink = 0xF79E, muted = 0xB5B7;
static const uint16_t accent = 0xEB0D, positive = 0x7E34, warning = 0xDDAC;
static const uint16_t washGlowOuter = 0x0250, washGlowMid = 0x041B, washBlueBright = 0x05BF;
static const uint16_t washWaterDeep = 0x090C, washWaterMid = 0x1295, bubbleFill = 0x4F5F, bubbleGlow = 0xB7FF;

// Landscape orientation without MADCTL_MV (0x20) for panels whose native scan is 320x240:
// 0x48 = MADCTL_MX | MADCTL_BGR (90 deg CCW from stock rotation 3), 0x88 = MADCTL_MY | MADCTL_BGR (opposite 180 deg)
#ifndef MAIN_TFT_LANDSCAPE_MADCTL
#define MAIN_TFT_LANDSCAPE_MADCTL 0x48
#endif

class SpinSenseMainTft : public Adafruit_ILI9341 {
public:
  using Adafruit_ILI9341::Adafruit_ILI9341;

  void setLandscapeMadctl(uint8_t madctl) {
    rotation = 1;
    _width = ILI9341_TFTHEIGHT;
    _height = ILI9341_TFTWIDTH;
    sendCommand(ILI9341_MADCTL, &madctl, 1);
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
  DRUM_COMPLETE = 4,
  DRUM_ERROR = 5,
  DRUM_MAINTENANCE = 6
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
String commandStatus, cycleOutcome;
int selectedProgramIndex = 0;
unsigned long selectedAt = 0;
unsigned long resultShownAt = 0;
unsigned long remoteFinishedAt = 0;
int remainingSeconds = -1;
bool quickWasHigh = true, standardWasHigh = true, backWasHigh = true;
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

void heading(const String &title, const String &subtitle) {
  tft.fillScreen(canvas);
  tft.fillRect(0, 0, 320, 7, accent);
  tft.setTextColor(ink, canvas);
  tft.setTextSize(2);
  tft.setCursor(16, 17);
  tft.println(title);
  tft.setTextSize(1);
  tft.setTextColor(muted, canvas);
  tft.setCursor(16, 45);
  tft.println(subtitle);
}

void drawQr(const String &url) {
  uint8_t data[qrcode_getBufferSize(8)];
  QRCode qr;
  if (qrcode_initText(&qr, data, 8, ECC_LOW, url.c_str()) != 0) {
    heading("Demo checkout", "QR could not be displayed");
    return;
  }
  const int scale = 3;
  const int side = (qr.size + 8) * scale;
  const int x = 16;
  const int y = 57;
  tft.fillRect(x, y, side, side, ink);
  for (uint8_t row = 0; row < qr.size; ++row)
    for (uint8_t col = 0; col < qr.size; ++col)
      if (qrcode_getModule(&qr, col, row))
        tft.fillRect(x + (col + 4) * scale, y + (row + 4) * scale, scale, scale, surface);
}

void drawCountdown() {
  tft.fillRect(28, 134, 264, 68, surface);
  tft.setTextColor(ink, surface);
  tft.setTextSize(3);
  tft.setCursor(28, 138);
  if (remainingSeconds >= 0) {
    tft.print(String(remainingSeconds) + " sec left");
  } else {
    tft.print("-- sec left");
  }
  const int barX = 28, barY = 178, barW = 264, barH = 14;
  tft.drawRoundRect(barX, barY, barW, barH, 4, muted);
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
    } else if (mode == DRUM_COMPLETE) {
      ringColor = positive;
      hubColor = positive;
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
    } else if (mode == DRUM_COMPLETE) {
      drumCanvas.drawLine(cx - 20, cy + 2, cx - 6, cy + 16, positive);
      drumCanvas.drawLine(cx - 19, cy + 2, cx - 6, cy + 15, positive);
      drumCanvas.drawLine(cx - 6, cy + 16, cx + 22, cy - 14, positive);
      drumCanvas.drawLine(cx - 6, cy + 15, cx + 22, cy - 15, positive);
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

    drumTft.drawRGBBitmap(80, 48 + yOffset, drumCanvas.getBuffer(), 160, 80);
  }
}

DrumMode resolveDrumMode() {
  if (!machine.ready || !WiFi.isConnected() || !mqtt.connected()) {
    return DRUM_OFFLINE;
  }
  const char *stateStr = machine.data["state"] | "unknown";
  if (strcmp(stateStr, "error") == 0) return DRUM_ERROR;
  if (strcmp(stateStr, "maintenance") == 0) return DRUM_MAINTENANCE;
  if ((remoteFinishedAt && millis() - remoteFinishedAt < 5000) ||
      (checkoutState == "confirmed" && hasFinalOutcome() && cycleOutcome == "completed")) {
    return DRUM_COMPLETE;
  }
  if (strcmp(stateStr, "running") == 0) return DRUM_RUNNING;
  if (strcmp(stateStr, "paused") == 0) return DRUM_PAUSED;
  return DRUM_IDLE;
}

void drawDrumCabinet(DrumMode mode) {
  drumTft.fillScreen(canvas);
  uint16_t topBar = muted;
  uint16_t border = muted;
  const char *statusText = "IDLE - DRUM EMPTY";
  uint16_t textCol = muted;

  if (mode == DRUM_RUNNING) {
    topBar = washBlueBright;
    border = washBlueBright;
    statusText = "WASHING";
    textCol = bubbleGlow;
  } else if (mode == DRUM_PAUSED) {
    topBar = warning;
    border = warning;
    statusText = "PAUSED";
    textCol = warning;
  } else if (mode == DRUM_COMPLETE) {
    topBar = positive;
    border = positive;
    statusText = "CYCLE COMPLETE";
    textCol = positive;
  } else if (mode == DRUM_ERROR) {
    topBar = accent;
    border = accent;
    statusText = "MACHINE FAULT";
    textCol = accent;
  } else if (mode == DRUM_MAINTENANCE) {
    topBar = warning;
    border = warning;
    statusText = "MAINTENANCE";
    textCol = warning;
  } else if (mode == DRUM_OFFLINE) {
    topBar = 0x4228;
    border = 0x4228;
    statusText = "STANDBY";
    textCol = muted;
  }

  drumTft.fillRect(0, 0, 320, 6, topBar);
  drumTft.fillRoundRect(46, 14, 228, 214, 12, surface);
  drumTft.drawRoundRect(46, 14, 228, 214, 12, border);
  drumTft.setTextSize(1);
  drumTft.setTextColor(textCol, surface);
  int textWidth = strlen(statusText) * 6;
  drumTft.setCursor(160 - textWidth / 2, 24);
  drumTft.print(statusText);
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
  tft.fillRoundRect(16, 68, 288, 146, 8, surface);
  tft.drawRoundRect(16, 68, 288, 146, 8, washBlueBright);
  tft.setTextSize(1);
  tft.setTextColor(muted, surface);
  tft.setCursor(28, 82);
  tft.print("ACTIVE PROGRAM");
  tft.setTextSize(2);
  tft.setTextColor(ink, surface);
  tft.setCursor(28, 96);
  tft.print(displayProgram.substring(0, 20));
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
    tft.setTextSize(1);
    tft.setTextColor(muted, canvas);
    tft.setCursor(202, 82);
    tft.print("AMOUNT");
    tft.setTextColor(ink, canvas);
    tft.setTextSize(2);
    tft.setCursor(202, 104);
    tft.print("RM " + priceLabel);
    tft.drawFastHLine(202, 152, 102, muted);
    tft.setTextSize(1);
    tft.setTextColor(muted, canvas);
    tft.setCursor(202, 174);
    tft.print("DEMO ONLY");
    tft.setCursor(202, 191);
    tft.print("No funds taken");
    tft.setCursor(202, 216);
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
    heading("Checkout unavailable", "Press a program button again");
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
      int y = 69 + (index - first) * 38;
      bool active = index == selectedProgramIndex;
      tft.fillRoundRect(16, y, 288, 34, 4, active ? accent : surface);
      tft.setTextColor(active ? canvas : ink, active ? accent : surface);
      tft.setTextSize(1);
      String name = entry.value()["name"] | "";
      if (!name.length()) name = String(entry.key().c_str()) == "quick" ? "Quick" :
        String(entry.key().c_str()) == "standard" ? "Standard" : String(entry.key().c_str());
      tft.setCursor(26, y + 12); tft.print(name.substring(0, 18));
      String amount = "RM " + entry.value()["price_myr"].as<String>();
      tft.setCursor(298 - amount.length() * 6, y + 12); tft.print(amount);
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

void moveProgram(int direction) {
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
      checkoutUrl = doc["checkout_url"].as<String>();
      priceLabel = doc["price_myr"].as<String>();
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
    if (checkoutState == "cancelling" && reportedCheckout == "expired") {
      requestId = "";
      checkoutUrl = "";
      checkoutState = "";
      render();
      return;
    }
    checkoutState = reportedCheckout == "awaiting_demo_payment" ? "ready" : reportedCheckout;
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
  if (!mqtt.connected()) return;
  if (checkoutState == "waiting" || checkoutState == "ready") return;
  requestId = newUuid();
  programLabel = machine.program(program)["name"] | "";
  if (!programLabel.length()) programLabel = String(program) == "quick" ? "Quick" :
    String(program) == "standard" ? "Standard" : program;
  checkoutUrl = "";
  priceLabel = "";
  commandStatus = "";
  cycleOutcome = "";
  resultShownAt = 0;
  remainingSeconds = -1;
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
  pinMode(TERMINAL_BUTTON_QUICK, INPUT_PULLUP);
  pinMode(TERMINAL_BUTTON_STANDARD, INPUT_PULLUP);
  pinMode(TERMINAL_BUTTON_BACK, INPUT_PULLUP);
  quickWasHigh = digitalRead(TERMINAL_BUTTON_QUICK);
  standardWasHigh = digitalRead(TERMINAL_BUTTON_STANDARD);
  backWasHigh = digitalRead(TERMINAL_BUTTON_BACK);
  SPI.begin();
  tft.begin();
  tft.setLandscapeMadctl(MAIN_TFT_LANDSCAPE_MADCTL);
  Serial.printf("[TFT] 2.8in MADCTL=0x%02X width=%d height=%d\n",
                MAIN_TFT_LANDSCAPE_MADCTL, tft.width(), tft.height());
  drumSpi.begin(TERMINAL_DRUM_SCK, -1, TERMINAL_DRUM_MOSI, TERMINAL_DRUM_CS);
  drumTft.init(240, 320);
  drumTft.setRotation(3);
  machine.begin();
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
  bool quickHigh = digitalRead(TERMINAL_BUTTON_QUICK), standardHigh = digitalRead(TERMINAL_BUTTON_STANDARD);
  bool backHigh = digitalRead(TERMINAL_BUTTON_BACK);
  static unsigned long lastSelect = 0;
  bool bothLow = !quickHigh && !standardHigh;
  if (bothLow) {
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
  if (quickWasHigh && !quickHigh && pendingMove == 1) pendingMove = 0;
  if (standardWasHigh && !standardHigh && pendingMove == -1) pendingMove = 0;
  if (!comboSeen && !quickWasHigh && quickHigh && standardHigh) {
    pendingMove = -1;
    pendingMoveAt = millis();
  }
  if (!comboSeen && !standardWasHigh && standardHigh && quickHigh) {
    pendingMove = 1;
    pendingMoveAt = millis();
  }
  if (quickHigh && standardHigh) {
    if (comboSeen) { comboSeen = false; comboTriggered = false; pendingMove = 0; }
    else if (pendingMove && millis() - pendingMoveAt >= 150) {
      moveProgram(pendingMove);
      pendingMove = 0;
    }
  }
  if (backWasHigh && !backHigh && millis() - lastSelect > 250) {
    lastSelect = millis();
    if (checkoutState == "ready") returnToPrograms();
    else if (checkoutState.isEmpty() && quickHigh && standardHigh &&
             strcmp(machine.data["state"] | "unknown", "idle") == 0) {
      String id = selectedProgramId();
      if (id.length()) selectProgram(id.c_str());
    }
  }
  quickWasHigh = quickHigh;
  standardWasHigh = standardHigh;
  backWasHigh = backHigh;
  if (checkoutState == "waiting" && millis() - selectedAt > 10000) {
    checkoutState = "rejected";
    render();
  }
  if (checkoutState == "cancelling" && millis() - selectedAt > 10000) {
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
      requestId = "";
      checkoutUrl = "";
      checkoutState = "";
      commandStatus = "";
      cycleOutcome = "";
      resultShownAt = 0;
    }
    render();
  }
  if (resultShownAt && millis() - resultShownAt >= 5000) {
    requestId = "";
    checkoutUrl = "";
    checkoutState = "";
    commandStatus = "";
    cycleOutcome = "";
    resultShownAt = 0;
    render();
  }
  delay(35);
}
