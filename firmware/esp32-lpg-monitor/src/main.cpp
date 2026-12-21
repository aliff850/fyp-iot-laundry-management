#include "DHT.h"
#include "HX711.h"
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Arduino.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <Wire.h>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include "device_config.h"

// --- Pin Definitions ---
const int LOADCELL_DOUT_PIN = 27;
const int LOADCELL_SCK_PIN = 14;
const int I2C_SDA_PIN = 21;
const int I2C_SCL_PIN = 22;
const int DHT_PIN = 18;
const int MQ6_ANALOG_PIN = 34;
const int BUZZER_PIN = 26;
const uint8_t BUZZER_LEDC_CH = 0;
#define BUZZER_ACTIVE_LOW false // set true only if module buzzes/warms while idle

// --- Network & MQTT Configuration ---
const char *WIFI_SSID = SPINSENSE_WIFI_SSID;
const char *WIFI_PASS = SPINSENSE_WIFI_PASSWORD;
const char *MQTT_SERVER = SPINSENSE_MQTT_HOST;
const int MQTT_PORT = 1883;
const char *MQTT_USERNAME = SPINSENSE_MQTT_USERNAME;
const char *MQTT_PASSWORD = SPINSENSE_MQTT_PASSWORD;
const char *BRANCH_ID = SPINSENSE_BRANCH_ID;
String mqttTopic;
String mqttModeTopic;
String nodeMode = "online";
uint32_t bootId = 0;

const char *DEVICE_ID = SPINSENSE_DEVICE_ID;

WiFiClient espClient;
PubSubClient mqttClient(espClient);

// --- Sensor Types & Objects ---
#define DHTTYPE DHT22
DHT dht(DHT_PIN, DHTTYPE);

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET -1
#define SCREEN_ADDRESS 0x3C

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);
HX711 scale;
Preferences scalePrefs;
uint8_t scaleMissCount = 0;
bool scaleReadingValid = true;

// --- Scale & Operation Constants (first-boot fallbacks before dashboard config) ---
const float CALIBRATION_FACTOR = 20632.40;
const float TARE_CYLINDER_KG =
    15.2; // 15.2 kg steel tare for commercial LPG cylinder
const float NOMINAL_GAS_CAP_KG = 14.0; // 14.0 kg LPG payload

// Mode selector:
// - When true, sets unconfigured first-boot fallback to 0.0 kg tare / 5.0 kg capacity
// - When false, sets unconfigured first-boot fallback to 15.2 kg tare / 14.0 kg capacity
// Runtime values saved on the web dashboard override these via MQTT and persist in NVS.
#define BENCH_TEST_MODE true
const float BENCH_MAX_KG = 5.0f; // 0-5kg unconfigured bench default capacity

float activeTareKg = BENCH_TEST_MODE ? 0.0f : TARE_CYLINDER_KG;
float activeCapacityKg = BENCH_TEST_MODE ? BENCH_MAX_KG : NOMINAL_GAS_CAP_KG;
volatile bool forceDisplayRefresh = false;

// Thermal & power tuning: 80 MHz CPU, Bluetooth off, +11 dBm TX cap, and MIN_MODEM sleep
#define SPINSENSE_WIFI_MODEM_SLEEP true

// Non-blocking timer intervals (ms)
const unsigned long DISPLAY_INTERVAL_MS =
    500;                                     // 2 Hz smooth screen & scale update
const unsigned long DHT_INTERVAL_MS = 2000;  // 0.5 Hz DHT22 read rate
const unsigned long MQ6_INTERVAL_MS = 1000;  // 1 Hz MQ-6 ADC read rate
const unsigned long SERIAL_INTERVAL_MS = 1000; // 1 Hz serial telemetry
const unsigned long MQTT_IDLE_INTERVAL_MS =
    10000;                                        // 10-second steady-state heartbeat (<15s stale limit)
const unsigned long MQTT_EVENT_INTERVAL_MS =
    1000;                                         // 1-second burst during active gas/weight events
const unsigned long EVENT_BURST_HOLD_MS = 15000;  // keep 1s burst 15s after spike settles
const unsigned long NET_RETRY_INTERVAL_MS = 5000; // 5-second retry throttle
const unsigned long WIFI_WATCHDOG_MS = 15000;     // 15-second clean Wi-Fi watchdog

unsigned long lastDisplayTime = 0;
unsigned long lastDhtTime = 0;
unsigned long lastMq6Time = 0;
unsigned long lastSerialTime = 0;
unsigned long lastMqttPublishTime = 0;
unsigned long lastMqttRetryTime = 0;
unsigned long lastWifiRetryTime = 0;
unsigned long nextWifiAttemptAt = 0;
unsigned long eventBurstUntilMs = 0;
volatile bool wifiNeedsReset = false;
volatile bool publishTelemetryNow = false;
String pendingTareAckId = "";
String pendingBuzzerAckId = "";

// --- Passive Buzzer Settings & State (NVS-persisted, Option A defaults) ---
const float BUZZER_HYSTERESIS_V = 0.05f;
const unsigned long BUZZER_ACK_CHIRP_MS = 60;
const unsigned long BUZZER_WARN_ON_MS = 150;
const unsigned long BUZZER_WARN_PERIOD_MS = 2000;
const unsigned long BUZZER_ALARM_TOGGLE_MS = 250;
const unsigned long BUZZER_DEFAULT_TEST_ALARM_MS = 2000;
const uint32_t BUZZER_FREQ_ACK_HZ = 2500;
const uint32_t BUZZER_FREQ_WARN_HZ = 1800;
const uint32_t BUZZER_FREQ_ALARM_LOW_HZ = 2400;
const uint32_t BUZZER_FREQ_ALARM_HIGH_HZ = 3200;

enum BuzzerTestMode {
  BUZZER_TEST_NONE = 0,
  BUZZER_TEST_CHIRP = 1,
  BUZZER_TEST_WARN = 2,
  BUZZER_TEST_ALARM = 3
};

bool buzzerEnabled = true;
float buzzerWarnV = 0.0f;  // 0.00 V = disabled until set via MQTT/Serial
float buzzerAlarmV = 0.0f; // 0.00 V = disabled until set via MQTT/Serial
String remoteBuzzerAlert = "none"; // "none" | "warning" | "alarm"
bool localGasWarnActive = false;
bool localGasAlarmActive = false;
BuzzerTestMode buzzerTestMode = BUZZER_TEST_NONE;
unsigned long buzzerTestStartedAt = 0;
unsigned long buzzerTestUntilMs = 0;
unsigned long buzzerAckUntilMs = 0;
unsigned long buzzerPatternStartMs = 0;
uint32_t buzzerLastFreqHz = 0;
const char *buzzerStateStr = "off";

// Monotonic sequence counter for Ingestion Worker deduplication (PRD TI-02)
unsigned long telemetrySequence = 0;

// Cached environmental readings
float cachedTemp = NAN;
float cachedHumidity = NAN;
int cachedGasADC = 0;
float cachedGasVoltage = 0.0f;
float gasBaselineV = NAN;
float lastPublishedGrossKg = NAN;

void renderScreen(float grossKg, float gasKg, float percentage) {
  display.clearDisplay();

  // Header with Wi-Fi / MQTT connection status indicators
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);

  bool wifiOk = (WiFi.status() == WL_CONNECTED);
  bool mqttOk = mqttClient.connected();

  const bool usingBenchDefault =
      BENCH_TEST_MODE && activeTareKg <= 0.0f && fabsf(activeCapacityKg - BENCH_MAX_KG) < 0.01f;
  display.print(usingBenchDefault ? "TEST" : "LPG");
  if (nodeMode == "maintenance") {
    display.print(" [MNT]");
  } else if (nodeMode == "low") {
    display.print(" [LOW]");
  } else {
    display.print(" [OK]");
  }
  display.print(" W:");
  display.print(wifiOk ? "1" : "0");
  display.print(" M:");
  display.print(mqttOk ? "1" : "0");

  display.drawLine(0, 9, 127, 9, SSD1306_WHITE);

  // Weight readouts or maintenance notice
  display.setCursor(0, 13);
  if (nodeMode == "maintenance") {
    display.print("MAINT: Alerts paused");
  } else if (nodeMode == "low") {
    display.print("LOW: Replace soon");
  } else {
    display.print("Gross: ");
    display.print(grossKg, 2);
    display.print(" kg");
  }

  display.setCursor(0, 25);
  display.print("Gas  : ");
  display.print(gasKg, 2);
  display.print(" kg");

  // Percentage Readout
  display.setCursor(0, 40);
  display.setTextSize(2);
  display.print((int)lroundf(percentage));
  display.print("%");

  // Visual Progress Bar
  int barX = 54;
  int barY = 41;
  int barWidth = 72;
  int barHeight = 14;

  display.drawRect(barX, barY, barWidth, barHeight, SSD1306_WHITE);
  int maxFill = barWidth - 4;
  int fillWidth = (int)((percentage / 100.0f) * maxFill);
  fillWidth = constrain(fillWidth, 0, maxFill);

  if (fillWidth > 0) {
    display.fillRect(barX + 2, barY + 2, fillWidth, barHeight - 4,
                     SSD1306_WHITE);
  }

  // Environmental summary line
  display.setTextSize(1);
  display.setCursor(0, 56);
  if (!isnan(cachedTemp)) {
    display.print((int)cachedTemp);
    display.print("C | ");
  } else {
    display.print("--C | ");
  }
  display.print("Gas: ");
  display.print(cachedGasVoltage, 2);
  display.print("V");

  display.display();
}

// Wi-Fi Event Diagnostics
void onWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  switch (event) {
  case ARDUINO_EVENT_WIFI_STA_START:
    Serial.println("[WiFi Event] Station started. Scanning for SSID: " +
                   String(WIFI_SSID));
    break;
  case ARDUINO_EVENT_WIFI_STA_CONNECTED:
    wifiNeedsReset = false;
    Serial.println("[WiFi Event] Connected to AP: " + String(WIFI_SSID));
    break;
  case ARDUINO_EVENT_WIFI_STA_GOT_IP:
    wifiNeedsReset = false;
    Serial.print("[WiFi Event] Got IP address: ");
    Serial.println(WiFi.localIP());
    Serial.print("[WiFi Event] Gateway: ");
    Serial.println(WiFi.gatewayIP());
    Serial.print("[WiFi Event] RSSI: ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");
    break;
  case ARDUINO_EVENT_WIFI_STA_DISCONNECTED:
    wifiNeedsReset = true;
    nextWifiAttemptAt = millis() + 2500UL;
    Serial.print("[WiFi Event] Disconnected from AP. Reason Code: ");
    Serial.println(info.wifi_sta_disconnected.reason);
    break;
  default:
    break;
  }
}

void startWifiAttempt(unsigned long currentMillis) {
  if (mqttClient.connected()) {
    mqttClient.disconnect();
  }
  lastWifiRetryTime = currentMillis;
  nextWifiAttemptAt = currentMillis + WIFI_WATCHDOG_MS;
  WiFi.disconnect(false, false);
  delay(100);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  wifiNeedsReset = false;
}

bool extractJsonFloat(const String &body, const char *key, float &outValue) {
  String needle = String("\"") + key + "\"";
  int keyIdx = body.indexOf(needle);
  if (keyIdx < 0) {
    return false;
  }
  int idx = keyIdx + needle.length();
  const int len = body.length();
  while (idx < len && (body[idx] == ' ' || body[idx] == '\t' || body[idx] == '\r' || body[idx] == '\n')) {
    idx++;
  }
  if (idx >= len || body[idx] != ':') {
    return false;
  }
  idx++;
  while (idx < len && (body[idx] == ' ' || body[idx] == '\t' || body[idx] == '\r' || body[idx] == '\n')) {
    idx++;
  }
  if (idx >= len) {
    return false;
  }
  const char *startPtr = body.c_str() + idx;
  char *endPtr = nullptr;
  float parsed = strtof(startPtr, &endPtr);
  if (endPtr == startPtr || !isfinite(parsed)) {
    return false;
  }
  outValue = parsed;
  return true;
}

bool extractJsonString(const String &body, const char *key, String &outValue) {
  String needle = String("\"") + key + "\"";
  int keyIdx = body.indexOf(needle);
  if (keyIdx < 0) return false;
  int idx = keyIdx + needle.length();
  const int len = body.length();
  while (idx < len && (body[idx] == ' ' || body[idx] == '\t' || body[idx] == '\r' || body[idx] == '\n')) idx++;
  if (idx >= len || body[idx] != ':') return false;
  idx++;
  while (idx < len && (body[idx] == ' ' || body[idx] == '\t' || body[idx] == '\r' || body[idx] == '\n')) idx++;
  if (idx >= len || body[idx] != '"') return false;
  idx++;
  int endIdx = body.indexOf('"', idx);
  if (endIdx < 0 || endIdx - idx > 64) return false;
  outValue = body.substring(idx, endIdx);
  return outValue.length() > 0;
}

bool extractJsonBool(const String &body, const char *key, bool &outValue) {
  String needle = String("\"") + key + "\"";
  int keyIdx = body.indexOf(needle);
  if (keyIdx < 0) return false;
  int idx = keyIdx + needle.length();
  const int len = body.length();
  while (idx < len && (body[idx] == ' ' || body[idx] == '\t' || body[idx] == '\r' || body[idx] == '\n')) idx++;
  if (idx >= len || body[idx] != ':') return false;
  idx++;
  while (idx < len && (body[idx] == ' ' || body[idx] == '\t' || body[idx] == '\r' || body[idx] == '\n')) idx++;
  if (body.startsWith("true", idx)) {
    outValue = true;
    return true;
  }
  if (body.startsWith("false", idx)) {
    outValue = false;
    return true;
  }
  return false;
}

void buzzerOff() {
  if (buzzerLastFreqHz != 0) {
    ledcWrite(BUZZER_LEDC_CH, BUZZER_ACTIVE_LOW ? 255 : 0);
    buzzerLastFreqHz = 0;
  }
}

void buzzerTone(uint32_t freqHz) {
  if (freqHz == 0) {
    buzzerOff();
    return;
  }
  if (buzzerLastFreqHz != freqHz) {
    ledcWriteTone(BUZZER_LEDC_CH, freqHz);
    buzzerLastFreqHz = freqHz;
  }
}

void triggerAckChirp() {
  if (!buzzerEnabled) return;
  buzzerAckUntilMs = millis() + BUZZER_ACK_CHIRP_MS;
}

bool isValidBuzzerThreshold(float value) {
  return value == 0.0f || (isfinite(value) && value >= 0.05f && value <= 3.30f);
}

void startBuzzerTest(BuzzerTestMode mode, unsigned long durationMs = 0) {
  if (mode == BUZZER_TEST_NONE) {
    buzzerTestMode = BUZZER_TEST_NONE;
    buzzerOff();
    return;
  }
  if (!buzzerEnabled) {
    Serial.println("[Buzzer] Test skipped: buzzer is muted.");
    return;
  }
  unsigned long now = millis();
  buzzerTestMode = mode;
  buzzerTestStartedAt = now;
  if (mode == BUZZER_TEST_CHIRP) {
    buzzerTestUntilMs = now + BUZZER_ACK_CHIRP_MS;
  } else if (mode == BUZZER_TEST_WARN) {
    buzzerTestUntilMs = now + BUZZER_WARN_ON_MS;
  } else {
    unsigned long dur = durationMs > 0 ? durationMs : BUZZER_DEFAULT_TEST_ALARM_MS;
    if (dur < 500UL) dur = 500UL;
    if (dur > 5000UL) dur = 5000UL;
    buzzerTestUntilMs = now + dur;
  }
  Serial.printf("[Buzzer] Starting test mode=%d duration=%lu ms\n",
                static_cast<int>(mode), buzzerTestUntilMs - now);
}

void updateBuzzer(unsigned long nowMs, float gasVoltage) {
  if (buzzerAlarmV >= 0.05f) {
    if (!localGasAlarmActive && gasVoltage >= buzzerAlarmV) {
      localGasAlarmActive = true;
      buzzerPatternStartMs = nowMs;
    } else if (localGasAlarmActive && gasVoltage < (buzzerAlarmV - BUZZER_HYSTERESIS_V)) {
      localGasAlarmActive = false;
    }
  } else {
    localGasAlarmActive = false;
  }

  if (buzzerWarnV >= 0.05f) {
    if (!localGasWarnActive && gasVoltage >= buzzerWarnV) {
      localGasWarnActive = true;
      buzzerPatternStartMs = nowMs;
    } else if (localGasWarnActive && gasVoltage < (buzzerWarnV - BUZZER_HYSTERESIS_V)) {
      localGasWarnActive = false;
    }
  } else {
    localGasWarnActive = false;
  }

  if (!buzzerEnabled) {
    buzzerTestMode = BUZZER_TEST_NONE;
    buzzerAckUntilMs = 0;
    buzzerStateStr = "off";
    buzzerOff();
    return;
  }

  if (buzzerTestMode != BUZZER_TEST_NONE) {
    if ((long)(buzzerTestUntilMs - nowMs) > 0) {
      if (buzzerTestMode == BUZZER_TEST_CHIRP) {
        buzzerStateStr = "test";
        buzzerTone(BUZZER_FREQ_ACK_HZ);
      } else if (buzzerTestMode == BUZZER_TEST_WARN) {
        buzzerStateStr = "test";
        buzzerTone(BUZZER_FREQ_WARN_HZ);
      } else {
        buzzerStateStr = "test_alarm";
        bool highPhase = (((nowMs - buzzerTestStartedAt) / BUZZER_ALARM_TOGGLE_MS) & 1UL) != 0UL;
        buzzerTone(highPhase ? BUZZER_FREQ_ALARM_HIGH_HZ : BUZZER_FREQ_ALARM_LOW_HZ);
      }
      return;
    }
    buzzerTestMode = BUZZER_TEST_NONE;
    buzzerOff();
  }

  const bool autoMuted = (nodeMode == "maintenance");
  const bool alarmActive = (remoteBuzzerAlert == "alarm") || (!autoMuted && localGasAlarmActive);
  const bool warnActive = (remoteBuzzerAlert == "warning") || (!autoMuted && localGasWarnActive);

  if (alarmActive) {
    buzzerStateStr = "alarm";
    bool highPhase = (((nowMs - buzzerPatternStartMs) / BUZZER_ALARM_TOGGLE_MS) & 1UL) != 0UL;
    buzzerTone(highPhase ? BUZZER_FREQ_ALARM_HIGH_HZ : BUZZER_FREQ_ALARM_LOW_HZ);
    return;
  }

  if (warnActive) {
    buzzerStateStr = "warning";
    unsigned long elapsed = (nowMs - buzzerPatternStartMs) % BUZZER_WARN_PERIOD_MS;
    if (elapsed < BUZZER_WARN_ON_MS) {
      buzzerTone(BUZZER_FREQ_WARN_HZ);
    } else {
      buzzerOff();
    }
    return;
  }

  buzzerStateStr = "off";
  if ((long)(buzzerAckUntilMs - nowMs) > 0) {
    buzzerTone(BUZZER_FREQ_ACK_HZ);
    return;
  }
  buzzerOff();
}

void onMqttMessage(char *topic, byte *payload, unsigned int length) {
  if (String(topic) != mqttModeTopic || length == 0) {
    return;
  }
  String body;
  body.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) {
    body += static_cast<char>(payload[i]);
  }
  String nextMode = nodeMode;
  if (body.indexOf("\"maintenance\"") >= 0) {
    nextMode = "maintenance";
  } else if (body.indexOf("\"low\"") >= 0) {
    nextMode = "low";
  } else if (body.indexOf("\"online\"") >= 0) {
    nextMode = "online";
  }
  if (nextMode != nodeMode) {
    nodeMode = nextMode;
    forceDisplayRefresh = true;
  }

  float incomingTare = 0.0f;
  if (extractJsonFloat(body, "tare_kg", incomingTare) &&
      incomingTare >= 0.0f && incomingTare <= 200.0f) {
    float roundedTare = roundf(incomingTare * 1000.0f) / 1000.0f;
    if (!scalePrefs.getBool("has_tare", false) || fabsf(roundedTare - activeTareKg) > 0.0005f) {
      activeTareKg = roundedTare;
      scalePrefs.putFloat("tare_kg", activeTareKg);
      scalePrefs.putBool("has_tare", true);
      forceDisplayRefresh = true;
      Serial.print("Synced cylinder tare from gateway: ");
      Serial.print(activeTareKg, 3);
      Serial.println(" kg");
    }
  }

  float incomingCap = 0.0f;
  if (extractJsonFloat(body, "rated_capacity_kg", incomingCap) &&
      incomingCap >= 0.1f && incomingCap <= 500.0f) {
    float roundedCap = roundf(incomingCap * 1000.0f) / 1000.0f;
    if (!scalePrefs.getBool("has_cap", false) || fabsf(roundedCap - activeCapacityKg) > 0.0005f) {
      activeCapacityKg = roundedCap;
      scalePrefs.putFloat("cap_kg", activeCapacityKg);
      scalePrefs.putBool("has_cap", true);
      forceDisplayRefresh = true;
      Serial.print("Synced rated LPG capacity from gateway: ");
      Serial.print(activeCapacityKg, 3);
      Serial.println(" kg");
    }
  }

  if (body.indexOf("\"tare\":true") >= 0) {
    if (scale.wait_ready_timeout(500)) {
      scale.tare(20);
      long newOffset = scale.get_offset();
      scalePrefs.putLong("scale_offset", newOffset);
      scalePrefs.putBool("has_offset", true);
      scaleMissCount = 0;
      scaleReadingValid = true;
      forceDisplayRefresh = true;
      String reqId;
      if (extractJsonString(body, "tare_request_id", reqId)) {
        pendingTareAckId = reqId;
      }
      triggerAckChirp();
      publishTelemetryNow = true;
      Serial.print("Remote tare complete. Saved NVS offset: ");
      Serial.println(newOffset);
    } else {
      Serial.println("Remote tare skipped: HX711 not ready within 500ms.");
    }
  }

  bool buzzerConfigChanged = false;
  bool incomingBuzzerEnabled = buzzerEnabled;
  if (extractJsonBool(body, "buzzer_enabled", incomingBuzzerEnabled)) {
    if (incomingBuzzerEnabled != buzzerEnabled) {
      buzzerEnabled = incomingBuzzerEnabled;
      scalePrefs.putBool("bz_en", buzzerEnabled);
      buzzerConfigChanged = true;
      if (!buzzerEnabled) {
        buzzerTestMode = BUZZER_TEST_NONE;
        buzzerAckUntilMs = 0;
        buzzerOff();
      }
      Serial.printf("[Buzzer] Remote buzzer_enabled=%s\n", buzzerEnabled ? "true" : "false");
    }
  }

  float incomingWarnV = buzzerWarnV;
  float incomingAlarmV = buzzerAlarmV;
  bool hasWarnV = extractJsonFloat(body, "buzzer_warn_v", incomingWarnV);
  bool hasAlarmV = extractJsonFloat(body, "buzzer_alarm_v", incomingAlarmV);
  if (hasWarnV || hasAlarmV) {
    float candidateWarn = hasWarnV ? roundf(incomingWarnV * 100.0f) / 100.0f : buzzerWarnV;
    float candidateAlarm = hasAlarmV ? roundf(incomingAlarmV * 100.0f) / 100.0f : buzzerAlarmV;
    bool validPair = isValidBuzzerThreshold(candidateWarn) &&
                     isValidBuzzerThreshold(candidateAlarm) &&
                     (candidateWarn == 0.0f || candidateAlarm == 0.0f || candidateAlarm >= candidateWarn);
    if (validPair) {
      if (hasWarnV && fabsf(candidateWarn - buzzerWarnV) > 0.001f) {
        buzzerWarnV = candidateWarn;
        scalePrefs.putFloat("bz_warn_v", buzzerWarnV);
        buzzerConfigChanged = true;
      }
      if (hasAlarmV && fabsf(candidateAlarm - buzzerAlarmV) > 0.001f) {
        buzzerAlarmV = candidateAlarm;
        scalePrefs.putFloat("bz_alarm_v", buzzerAlarmV);
        buzzerConfigChanged = true;
      }
      Serial.printf("[Buzzer] Thresholds warnV=%.2f alarmV=%.2f\n", buzzerWarnV, buzzerAlarmV);
    } else {
      Serial.printf("[Buzzer] Rejected invalid thresholds warnV=%.2f alarmV=%.2f\n",
                    candidateWarn, candidateAlarm);
    }
  }

  String alertMode;
  if (extractJsonString(body, "buzzer_alert", alertMode)) {
    alertMode.toLowerCase();
    if (alertMode == "none" || alertMode == "off" || alertMode == "warning" || alertMode == "alarm") {
      String normalized = (alertMode == "off") ? "none" : alertMode;
      if (normalized != remoteBuzzerAlert) {
        remoteBuzzerAlert = normalized;
        buzzerPatternStartMs = millis();
        Serial.printf("[Buzzer] Remote alert=%s\n", remoteBuzzerAlert.c_str());
      }
    }
  }

  float testMsRaw = static_cast<float>(BUZZER_DEFAULT_TEST_ALARM_MS);
  unsigned long testDurationMs = BUZZER_DEFAULT_TEST_ALARM_MS;
  if (extractJsonFloat(body, "buzzer_test_ms", testMsRaw) && isfinite(testMsRaw)) {
    if (testMsRaw < 500.0f) testMsRaw = 500.0f;
    if (testMsRaw > 5000.0f) testMsRaw = 5000.0f;
    testDurationMs = static_cast<unsigned long>(testMsRaw);
  }

  bool testTriggered = false;
  bool testAlarmFlag = false;
  if (extractJsonBool(body, "buzzer_test_alarm", testAlarmFlag) && testAlarmFlag) {
    startBuzzerTest(BUZZER_TEST_ALARM, testDurationMs);
    testTriggered = true;
  } else {
    String testCmd;
    if (extractJsonString(body, "buzzer_test", testCmd)) {
      testCmd.toLowerCase();
      if (testCmd == "stop" || testCmd == "off") {
        startBuzzerTest(BUZZER_TEST_NONE);
      } else if (testCmd == "chirp") {
        startBuzzerTest(BUZZER_TEST_CHIRP);
        testTriggered = true;
      } else if (testCmd == "warning" || testCmd == "warn") {
        startBuzzerTest(BUZZER_TEST_WARN);
        testTriggered = true;
      } else if (testCmd == "alarm") {
        startBuzzerTest(BUZZER_TEST_ALARM, testDurationMs);
        testTriggered = true;
      }
    }
  }

  String buzzerReqId;
  bool hasBuzzerReqId = extractJsonString(body, "buzzer_request_id", buzzerReqId);
  if (hasBuzzerReqId) {
    pendingBuzzerAckId = buzzerReqId;
    publishTelemetryNow = true;
  }
  if ((buzzerConfigChanged || hasBuzzerReqId) && !testTriggered) {
    triggerAckChirp();
  }
}

// Non-blocking Wi-Fi and MQTT connection manager
void maintainNetwork(unsigned long currentMillis) {
  if (WiFi.status() != WL_CONNECTED) {
    bool minElapsed = (currentMillis - lastWifiRetryTime >= 4000UL);
    bool timedOut = (currentMillis - lastWifiRetryTime >= WIFI_WATCHDOG_MS);
    if (minElapsed && ((wifiNeedsReset && (long)(currentMillis - nextWifiAttemptAt) >= 0) || timedOut)) {
      Serial.println("[WiFi Watchdog] Resetting STA session and reconnecting...");
      startWifiAttempt(currentMillis);
    }
    return;
  }

  // Handle MQTT once Wi-Fi is active
  if (!mqttClient.connected()) {
    if (currentMillis - lastMqttRetryTime >= NET_RETRY_INTERVAL_MS) {
      lastMqttRetryTime = currentMillis;
      Serial.print("Attempting MQTT connection to ");
      Serial.print(MQTT_SERVER);
      Serial.print(":");
      Serial.print(MQTT_PORT);
      Serial.print("...");

      if (mqttClient.connect(DEVICE_ID, MQTT_USERNAME, MQTT_PASSWORD)) {
        Serial.println(" connected!");
        mqttClient.subscribe(mqttModeTopic.c_str(), 1);
      } else {
        Serial.print(" failed, rc=");
        Serial.println(mqttClient.state());
      }
    }
  } else {
    mqttClient.loop();
  }
}

void setup() {
  setCpuFrequencyMhz(80);
  btStop();
  Serial.begin(115200);
  bootId = esp_random();
  mqttTopic = String("local/devices/") + DEVICE_ID + "/telemetry";
  mqttModeTopic = String("local/devices/") + DEVICE_ID + "/mode";
  mqttClient.setBufferSize(1024);
  mqttClient.setCallback(onMqttMessage);
  delay(1000);
  Serial.println("\n--- SpinSense LPG Edge Node Starting ---");

  // Initialize Passive Buzzer on GPIO26 (LEDC PWM)
  ledcSetup(BUZZER_LEDC_CH, 2000, 8);
  ledcAttachPin(BUZZER_PIN, BUZZER_LEDC_CH);
  buzzerLastFreqHz = 1; // force buzzerOff() to write idle duty immediately
  buzzerOff();

  // Configure ADC for MQ-6
  analogReadResolution(12);       // 0 - 4095
  analogSetAttenuation(ADC_11db); // Full-scale range up to ~3.3V

  // Initialize DHT22
  dht.begin();

  // Initialize I2C and OLED
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  if (!display.begin(SSD1306_SWITCHCAPVCC, SCREEN_ADDRESS)) {
    Serial.println("SSD1306 allocation failed.");
    while (1)
      ;
  }

  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(15, 25);
  display.print("Initializing scale...");
  display.display();

  // Initialize HX711
  scale.begin(LOADCELL_DOUT_PIN, LOADCELL_SCK_PIN);
  unsigned long start_time = millis();
  bool hxReady = false;
  while (millis() - start_time <= 3000) {
    if (scale.is_ready()) {
      hxReady = true;
      break;
    }
    delay(100);
  }
  if (!hxReady) {
    Serial.println("HX711 not responding. Check wiring.");
  }

  scale.set_scale(CALIBRATION_FACTOR);
  scalePrefs.begin("spinsense", false);
  buzzerEnabled = scalePrefs.getBool("bz_en", true);
  buzzerWarnV = scalePrefs.getFloat("bz_warn_v", 0.0f);
  buzzerAlarmV = scalePrefs.getFloat("bz_alarm_v", 0.0f);
  if (!isValidBuzzerThreshold(buzzerWarnV)) buzzerWarnV = 0.0f;
  if (!isValidBuzzerThreshold(buzzerAlarmV)) buzzerAlarmV = 0.0f;
  if (buzzerWarnV > 0.0f && buzzerAlarmV > 0.0f && buzzerAlarmV < buzzerWarnV) {
    buzzerAlarmV = buzzerWarnV;
  }
  Serial.printf("[Buzzer] GPIO%d ready (enabled=%s warnV=%.2f alarmV=%.2f)\n",
                BUZZER_PIN, buzzerEnabled ? "on" : "off", buzzerWarnV, buzzerAlarmV);
  if (scalePrefs.getBool("has_tare", false)) {
    float savedTare = scalePrefs.getFloat("tare_kg", activeTareKg);
    if (isfinite(savedTare) && savedTare >= 0.0f && savedTare <= 200.0f) {
      activeTareKg = savedTare;
      Serial.print("Restored saved cylinder tare from NVS: ");
      Serial.print(activeTareKg, 3);
      Serial.println(" kg");
    }
  }
  if (scalePrefs.getBool("has_cap", false)) {
    float savedCap = scalePrefs.getFloat("cap_kg", activeCapacityKg);
    if (isfinite(savedCap) && savedCap >= 0.1f && savedCap <= 500.0f) {
      activeCapacityKg = savedCap;
      Serial.print("Restored saved rated capacity from NVS: ");
      Serial.print(activeCapacityKg, 3);
      Serial.println(" kg");
    }
  }
  bool hasSavedOffset = scalePrefs.getBool("has_offset", false);
  if (hasSavedOffset) {
    long savedOffset = scalePrefs.getLong("scale_offset", 0L);
    scale.set_offset(savedOffset);
    Serial.print("Restored saved scale offset from NVS: ");
    Serial.println(savedOffset);
  } else if (hxReady) {
    scale.tare(20);
    long newOffset = scale.get_offset();
    scalePrefs.putLong("scale_offset", newOffset);
    scalePrefs.putBool("has_offset", true);
    Serial.print("First-boot tare complete. Saved NVS offset: ");
    Serial.println(newOffset);
  } else {
    scaleReadingValid = false;
  }
  Serial.println("Scale initialized.");

  // Register Wi-Fi Event Diagnostics
  WiFi.onEvent(onWiFiEvent);

  // Initialize Network & MQTT
  Serial.print("Initiating Wi-Fi connection to ");
  Serial.println(WIFI_SSID);

  WiFi.persistent(false);
  WiFi.disconnect(true, true);
  delay(150);

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(SPINSENSE_WIFI_MODEM_SLEEP ? WIFI_PS_MIN_MODEM : WIFI_PS_NONE);
  WiFi.setTxPower(WIFI_POWER_11dBm);
  WiFi.setAutoReconnect(false);

  // Force the ESP32 to accept Linux NetworkManager beacon security flags
  WiFi.setScanMethod(WIFI_ALL_CHANNEL_SCAN);
  WiFi.setMinSecurity(WIFI_AUTH_WPA_PSK);

  startWifiAttempt(millis());

  mqttClient.setServer(MQTT_SERVER, MQTT_PORT);

  Serial.println("System initialized.");
#if BENCH_TEST_MODE
  Serial.println(">>> RUNNING IN BENCH_TEST_MODE: Desk weights (0-5kg) scale "
                 "to 0-100% <<<");
#endif
}

void handleSerialCommands(float grossKg) {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  cmd.toUpperCase();
  if (cmd == "TARE") {
    if (scale.wait_ready_timeout(500)) {
      scale.tare(20);
      long newOffset = scale.get_offset();
      scalePrefs.putLong("scale_offset", newOffset);
      scalePrefs.putBool("has_offset", true);
      scaleMissCount = 0;
      scaleReadingValid = true;
      forceDisplayRefresh = true;
      publishTelemetryNow = true;
      Serial.printf("[Scale] TARE complete. offset=%ld gross=%.2f kg\n",
                    newOffset, scale.get_units(3));
    } else {
      Serial.println("[Scale] HX711 not ready; TARE aborted.");
    }
  } else if (cmd == "STATUS") {
    Serial.printf("[Scale] offset=%ld cal=%.2f gross=%.2f tareKg=%.3f capKg=%.3f mode=%s\n",
                  scale.get_offset(), CALIBRATION_FACTOR, grossKg, activeTareKg,
                  activeCapacityKg, nodeMode.c_str());
    Serial.printf("[Buzzer] enabled=%s state=%s warnV=%.2f alarmV=%.2f remote=%s\n",
                  buzzerEnabled ? "on" : "off", buzzerStateStr,
                  buzzerWarnV, buzzerAlarmV, remoteBuzzerAlert.c_str());
  } else if (cmd == "BUZZER ON") {
    buzzerEnabled = true;
    scalePrefs.putBool("bz_en", true);
    triggerAckChirp();
    Serial.println("[Buzzer] Enabled (saved to NVS).");
  } else if (cmd == "BUZZER OFF") {
    buzzerEnabled = false;
    scalePrefs.putBool("bz_en", false);
    buzzerTestMode = BUZZER_TEST_NONE;
    buzzerAckUntilMs = 0;
    buzzerOff();
    Serial.println("[Buzzer] Muted (saved to NVS).");
  } else if (cmd == "BUZZER STOP") {
    startBuzzerTest(BUZZER_TEST_NONE);
    remoteBuzzerAlert = "none";
    Serial.println("[Buzzer] Test/remote alert stopped.");
  } else if (cmd == "TEST_ALARM" || cmd == "BUZZER TEST ALARM") {
    startBuzzerTest(BUZZER_TEST_ALARM, BUZZER_DEFAULT_TEST_ALARM_MS);
  } else if (cmd == "BUZZER TEST WARN" || cmd == "BUZZER TEST WARNING") {
    startBuzzerTest(BUZZER_TEST_WARN);
  } else if (cmd == "BUZZER TEST CHIRP") {
    startBuzzerTest(BUZZER_TEST_CHIRP);
  } else if (cmd.startsWith("BUZZER WARN ")) {
    float v = cmd.substring(12).toFloat();
    if (isValidBuzzerThreshold(v) && (v == 0.0f || buzzerAlarmV == 0.0f || v <= buzzerAlarmV)) {
      buzzerWarnV = roundf(v * 100.0f) / 100.0f;
      scalePrefs.putFloat("bz_warn_v", buzzerWarnV);
      triggerAckChirp();
      Serial.printf("[Buzzer] Saved warnV=%.2f V\n", buzzerWarnV);
    } else {
      Serial.println("[Buzzer] Invalid warnV (use 0 or 0.05..3.30, <= alarmV).");
    }
  } else if (cmd.startsWith("BUZZER ALARM ")) {
    float v = cmd.substring(13).toFloat();
    if (isValidBuzzerThreshold(v) && (v == 0.0f || buzzerWarnV == 0.0f || v >= buzzerWarnV)) {
      buzzerAlarmV = roundf(v * 100.0f) / 100.0f;
      scalePrefs.putFloat("bz_alarm_v", buzzerAlarmV);
      triggerAckChirp();
      Serial.printf("[Buzzer] Saved alarmV=%.2f V\n", buzzerAlarmV);
    } else {
      Serial.println("[Buzzer] Invalid alarmV (use 0 or 0.05..3.30, >= warnV).");
    }
  }
}

void loop() {
  unsigned long currentMillis = millis();

  // Background Wi-Fi & MQTT keep-alive
  maintainNetwork(currentMillis);

  // 1. Process DHT22 periodically (every 2000 ms)
  if (currentMillis - lastDhtTime >= DHT_INTERVAL_MS) {
    lastDhtTime = currentMillis;
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (!isnan(t) && !isnan(h)) {
      cachedTemp = t;
      cachedHumidity = h;
    }
  }

  // 2. Sample MQ-6 Gas Sensor periodically (1 Hz calibrated millivolts)
  if (currentMillis - lastMq6Time >= MQ6_INTERVAL_MS) {
    lastMq6Time = currentMillis;
    cachedGasADC = analogRead(MQ6_ANALOG_PIN);
    uint32_t gasMilliVolts = analogReadMilliVolts(MQ6_ANALOG_PIN);
    cachedGasVoltage = gasMilliVolts / 1000.0f;
    if (isnan(gasBaselineV)) {
      gasBaselineV = cachedGasVoltage;
    } else if ((cachedGasVoltage - gasBaselineV) >= 0.06f) {
      eventBurstUntilMs = currentMillis + EVENT_BURST_HOLD_MS;
    } else {
      gasBaselineV = gasBaselineV * 0.98f + cachedGasVoltage * 0.02f;
    }
  }

  // 3. Process Weight Scale & Refresh Display (every 500 ms)
  static float grossKg = 0.0f;
  static float gasKg = 0.0f;
  static float percentage = 0.0f;

  handleSerialCommands(grossKg);
  updateBuzzer(currentMillis, cachedGasVoltage);

  auto readMedianGrossKg = [&]() -> bool {
    float samples[5];
    uint8_t count = 0;
    for (uint8_t i = 0; i < 5; i++) {
      if (scale.wait_ready_timeout(120)) {
        float reading = scale.get_units(1);
        if (isfinite(reading)) {
          samples[count++] = reading;
        }
      }
    }
    if (count == 0) {
      return false;
    }
    // Insertion sort ascending to pick hardware-agnostic median (rejects spikes of any size).
    for (uint8_t i = 1; i < count; i++) {
      float key = samples[i];
      int8_t j = static_cast<int8_t>(i) - 1;
      while (j >= 0 && samples[j] > key) {
        samples[j + 1] = samples[j];
        j--;
      }
      samples[j + 1] = key;
    }
    grossKg = samples[count / 2];
    return true;
  };

  auto refreshScaleAndFuel = [&]() {
    if (readMedianGrossKg()) {
      scaleMissCount = 0;
      if (grossKg < 0.03f && grossKg > -0.03f) {
        grossKg = 0.0f;
      }
      scaleReadingValid = isfinite(grossKg) && (grossKg >= -0.20f);
    } else {
      if (scaleMissCount < 255) {
        scaleMissCount++;
      }
      if (scaleMissCount >= 10) {
        scaleReadingValid = false;
      }
    }

    if (!scaleReadingValid || !isfinite(grossKg)) {
      gasKg = 0.0f;
      percentage = 0.0f;
    } else if (grossKg <= 0.0f || grossKg < activeTareKg) {
      gasKg = 0.0f;
      percentage = 0.0f;
    } else {
      float rawGas = grossKg - activeTareKg;
      gasKg = roundf(rawGas * 100.0f) / 100.0f;
      float rawPct = (activeCapacityKg > 0.0f) ? ((gasKg / activeCapacityKg) * 100.0f) : 0.0f;
      percentage = constrain(roundf(rawPct * 10.0f) / 10.0f, 0.0f, 100.0f);
    }
  };

  static uint8_t weightBurstStreak = 0;
  if (forceDisplayRefresh || (currentMillis - lastDisplayTime >= DISPLAY_INTERVAL_MS)) {
    forceDisplayRefresh = false;
    lastDisplayTime = currentMillis;
    refreshScaleAndFuel();
    if (scaleReadingValid && isfinite(lastPublishedGrossKg) &&
        fabsf(grossKg - lastPublishedGrossKg) >= 0.50f) {
      if (weightBurstStreak < 255) {
        weightBurstStreak++;
      }
      if (weightBurstStreak >= 2) {
        eventBurstUntilMs = currentMillis + EVENT_BURST_HOLD_MS;
      }
    } else {
      weightBurstStreak = 0;
    }

    // Update OLED display
    renderScreen(grossKg, gasKg, percentage);
  }

  // 4. Output Local Serial Telemetry (every 1000 ms)
  if (currentMillis - lastSerialTime >= SERIAL_INTERVAL_MS) {
    lastSerialTime = currentMillis;

    Serial.println("----------------------------------------------");
    Serial.print("LPG Tank: ");
    Serial.print(grossKg, 2);
    Serial.print(" kg | Gas: ");
    Serial.print(gasKg, 2);
    Serial.print(" kg (");
    Serial.print(percentage, 1);
    Serial.println("%)");

    if (!isnan(cachedTemp) && !isnan(cachedHumidity)) {
      Serial.print("Ambient : ");
      Serial.print(cachedTemp, 1);
      Serial.print(" °C | Humidity: ");
      Serial.print(cachedHumidity, 1);
      Serial.println(" %");
    } else {
      Serial.println("Ambient : DHT22 read failure!");
    }

    Serial.print("MQ-6 Gas: Raw ADC = ");
    Serial.print(cachedGasADC);
    Serial.print(" | Calibrated Voltage = ");
    Serial.print(cachedGasVoltage, 2);
    Serial.println(" V");

    Serial.print("Net     : WiFi = ");
    Serial.print(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString()
                                               : "DISCONNECTED");
    Serial.print(" | MQTT = ");
    Serial.println(mqttClient.connected() ? "CONNECTED" : "DISCONNECTED");
  }

  // 5. Transmit MQTT Telemetry to Pi 5 (10s idle heartbeat, 1s burst on gas/weight event or tare ACK)
  const unsigned long publishInterval =
      ((long)(eventBurstUntilMs - currentMillis) > 0) ? MQTT_EVENT_INTERVAL_MS : MQTT_IDLE_INTERVAL_MS;
  const bool mqttDue = (lastMqttPublishTime == 0) ||
                       (currentMillis - lastMqttPublishTime >= publishInterval);
  if (publishTelemetryNow || mqttDue) {
    if (mqttClient.connected()) {
      if (publishTelemetryNow) {
        refreshScaleAndFuel();
        renderScreen(grossKg, gasKg, percentage);
        publishTelemetryNow = false;
      }
      lastMqttPublishTime = currentMillis;
      telemetrySequence++;

      // Build JSON payload adhering to pi5/ingestion_worker.py schema
      char payloadBuffer[832];
      char temperatureText[24];
      char humidityText[24];
      char voltageText[24], gasText[24], grossText[24], percentText[24];
      char tareAckClause[128] = "";
      char buzzerAckClause[128] = "";
      char buzzerStatusClause[128] = "";
      auto jsonNumber = [](float value, char *output, size_t length) {
        if (isfinite(value)) snprintf(output, length, "%.2f", value);
        else strcpy(output, "null");
      };
      jsonNumber(cachedTemp, temperatureText, sizeof(temperatureText));
      jsonNumber(cachedHumidity, humidityText, sizeof(humidityText));
      jsonNumber(cachedGasVoltage, voltageText, sizeof(voltageText));
      jsonNumber(gasKg, gasText, sizeof(gasText));
      jsonNumber(grossKg, grossText, sizeof(grossText));
      jsonNumber(percentage, percentText, sizeof(percentText));
      if (pendingTareAckId.length() > 0) {
        snprintf(tareAckClause, sizeof(tareAckClause),
                 "\"tare_ack\":\"%s\",\"scale_offset\":%ld,",
                 pendingTareAckId.c_str(), scale.get_offset());
      }
      if (pendingBuzzerAckId.length() > 0) {
        snprintf(buzzerAckClause, sizeof(buzzerAckClause),
                 "\"buzzer_ack\":\"%s\",",
                 pendingBuzzerAckId.c_str());
      }
      snprintf(buzzerStatusClause, sizeof(buzzerStatusClause),
               "\"buzzer\":{\"enabled\":%s,\"warn_v\":%.2f,\"alarm_v\":%.2f,\"state\":\"%s\"},",
               buzzerEnabled ? "true" : "false", buzzerWarnV, buzzerAlarmV, buzzerStateStr);
      int payloadLength = snprintf(
          payloadBuffer, sizeof(payloadBuffer),
          "{\"device_id\":\"%s\",\"boot_id\":\"%08lX\",%s%s%s\"quality\":{\"temperature_valid\":%s,\"humidity_valid\":%s,\"weight_valid\":%s},"
          "\"data\":{\"mq6_raw_adc\":%d,\"voltage\":%s,\"temperature\":%s,\"humidity\":%s,\"lpg_weight_kg\":%s,\"gross_weight_kg\":%s,"
          "\"lpg_percent\":%s,\"sequence\":%lu}}",
          DEVICE_ID, static_cast<unsigned long>(bootId), tareAckClause, buzzerAckClause, buzzerStatusClause,
          isnan(cachedTemp) ? "false" : "true",
          isnan(cachedHumidity) ? "false" : "true",
          (scaleReadingValid && isfinite(grossKg)) ? "true" : "false",
          cachedGasADC, voltageText, temperatureText, humidityText, gasText, grossText,
          percentText, telemetrySequence);

      Serial.print("MQTT Publishing: ");
      Serial.println(payloadBuffer);
      if (payloadLength > 0 && payloadLength < static_cast<int>(sizeof(payloadBuffer))) {
        if (mqttClient.publish(mqttTopic.c_str(), payloadBuffer)) {
          pendingTareAckId = "";
          pendingBuzzerAckId = "";
          if (scaleReadingValid && isfinite(grossKg)) {
            lastPublishedGrossKg = grossKg;
          }
        }
      } else {
        Serial.println("MQTT payload exceeded buffer; sample not published");
      }
    }
  }

  delay(50);
}
