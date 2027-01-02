/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// ESP32 dart keypad with serial feedback, addressable LEDs and an optional TFT.

/*
 * SOLDERING GUIDE  |  DartKeyboard 4 x 7
 *
 * Numbers are GPIO labels on the board. The connector order below is a
 * suggested harness layout. Check existing ribbon cables for pin 1 and
 * continuity before soldering. Use the S3 column for the ESP32-S3 DevKitC-1.
 *
 * Matrix header    Signal     S3 GPIO    Classic ESP32 GPIO
 *      1             R1          16              16
 *      2             R2          18              22
 *      3             R3          21              21
 *      4             R4          17              17
 *      5             C1           5              12
 *      6             C2           6              14
 *      7             C3           7              32
 *      8             C4           8              33
 *      9             C5           9              25
 *     10             C6          10              26
 *     11             C7          14              27
 *
 * Each switch connects one row to one column. Letters are firmware codes.
 * Example: on the S3, the "1" switch connects GPIO16 to GPIO5.
 *
 *            C1   C2   C3   C4   C5   C6   C7
 *      R1     1    2    3    4    5    6    7
 *      R2     8    9    0    A    B    C    D
 *      R3     E    F    G    H    I    J    K
 *      R4     L    M    N    O    P    Q    R
 *
 * Peripheral       Signal     S3 GPIO    Classic ESP32 GPIO
 * Onboard WS2812   DIN         48 or 38          --   (reserved, off at boot)
 * WS281x chain     DIN            1              13   (first LED input)
 * ST7735 TFT       CS            15              15
 *                  RST            4               4
 *                  DC / A0        2               2
 *                  MOSI / SDA    11              23   (board SPI default)
 *                  SCK / SCL     12              18   (board SPI default)
 *
 * Displayless build: set DARTKEYBOARD_DISPLAY to 0 and skip all TFT wires.
 * The TFT uses write-only SPI. Verify MOSI and SCK for your board variant.
 * Connect LED and optional TFT grounds to ESP32 GND. Use each module's
 * specified supply voltage. GPIOs carry signals only. Keep S3 GPIO19 and
 * GPIO20 free for native USB. WLAN and BLE need no external signal wires.
 */

// Set to 0 for an LED-only keypad. The host can keep sending display commands.
#ifndef DARTKEYBOARD_DISPLAY
#define DARTKEYBOARD_DISPLAY 1
#endif

#include <Arduino.h>
#include <atomic>

// S3 uses BLE, not BluetoothSerial. Set all radio options to 0 for USB only.
// ArduinoOTA uses keypad-secrets.h. Settings updates use the USB-paired
// key and Arduino-ESP32 4.x. Both need two application partitions.
#ifndef DARTKEYBOARD_WLAN_UPDATE
#define DARTKEYBOARD_WLAN_UPDATE 0
#endif
#ifndef DARTKEYBOARD_WLAN
#define DARTKEYBOARD_WLAN CONFIG_IDF_TARGET_ESP32S3
#endif
#ifndef DARTKEYBOARD_BLE
#define DARTKEYBOARD_BLE CONFIG_IDF_TARGET_ESP32S3
#endif
#ifndef DARTKEYBOARD_OTA
#define DARTKEYBOARD_OTA 0
#endif
#if DARTKEYBOARD_OTA
#include <WiFi.h>
#include <ArduinoOTA.h>
#include "keypad-secrets.h"
static_assert(sizeof(OTA_PASSWORD) >= 17, "Use at least 16 characters for OTA");
#endif
#if DARTKEYBOARD_BLE
#include <NimBLEDevice.h>
#endif

// These exact identifiers bind the release to the chip, display and radio build.
#define KEYPAD_VERSION "1.1.4"
#if CONFIG_IDF_TARGET_ESP32S3
#if DARTKEYBOARD_DISPLAY
#define KEYPAD_TARGET "DartKeyboard-S3-TFT"
#else
#define KEYPAD_TARGET "DartKeyboard-S3-LED"
#endif
#elif CONFIG_IDF_TARGET_ESP32 && DARTKEYBOARD_DISPLAY
#if DARTKEYBOARD_BLE
#define KEYPAD_TARGET "DartKeyboard-Classic-TFT"
#else
#define KEYPAD_TARGET "DartKeyboard-Classic-USB-WLAN"
#endif
#else
#define KEYPAD_TARGET "Custom"
#endif

void handleJSONCommand(const String &jsonString);
void ledKey(int ledNumber, int r, int g, int b);
void ledKeyNoBlanking(int ledNumber, int r, int g, int b);
void ledKeyByPosition(int row, int col, int r, int g, int b);
void ledBlink(int ledNumber, int speed, int r, int g, int b, bool on);
void stopAllBlinking();
void updateBlinkingLeds();
void booting();

#include "Adafruit_Keypad.h"
#include <FastLED.h>
#if CONFIG_IDF_TARGET_ESP32
#include <driver/spi_master.h>
#endif
#include <ArduinoJson.h>
#if DARTKEYBOARD_WLAN
#include <Preferences.h>
#include <WiFi.h>
#include <WebSocketsClient.h>

static WebSocketsClient wlan;
static String keypadId, wlanToken;
// Only the wireless task touches the WebSocket after startup. Only the Arduino
// loop handles the matrix, panel, display and USB. Zero means unauthenticated.
static std::atomic<uint32_t> wlanSession{0};
/** A connection tag prevents delayed commands or keys crossing a reconnect. */
struct WirelessCommand { uint32_t session; char text[513]; };
/** A single key or a panel status line. Keys expire after 250 ms, never retry. */
struct WirelessMessage { uint32_t session, created; char text[40]; };
static QueueHandle_t toPanel, toServer;

/** Hand a fresh message to the radio without waiting for TCP or free queue space. */
static void queueWireless(uint32_t session, const char *text) {
    if (!session) return;
    WirelessMessage msg{session, millis(), {}};
    strlcpy(msg.text, text, sizeof(msg.text));
    xQueueSend(toServer, &msg, 0);
}
/** True while a serial host owns scoring. WLAN stays connected for pairing and updates. */
static bool wiredFallback = false;
// A manual WLAN preference only takes effect after authentication. USB remains a rescue path.
static bool preferWlan = false;
static String panelReport();
static void applyPanel(const String &line, bool restore = false);

#if DARTKEYBOARD_WLAN_UPDATE
#include <Update.h>
#include <SHA2Builder.h>
#include <HMACBuilder.h>
#include <esp_ota_ops.h>
#include <esp_random.h>

// Provisioned by USB separately from the token used on the wireless connection.
static String updateKey, challenge;
static size_t remainingBytes = 0;
static uint32_t lastBlock = 0;

/** Advertise one fresh challenge per connection only when a second app slot exists. */
static String updateCapability() {
    auto slot = esp_ota_get_next_update_partition(nullptr);
    if (!slot || slot == esp_ota_get_running_partition() || updateKey.length() != 64) return "";
    char nonce[33];
    for (int i = 0; i < 4; ++i) snprintf(nonce + i * 8, 9, "%08lx", (unsigned long)esp_random());
    challenge = nonce;
    return String(",\"nonce\":\"") + challenge + "\",\"capacity\":" + slot->size;
}

/** Discard a partial image and reconnect for a new nonce, keeping the running slot intact. */
static void cancelUpload() {
    if (remainingBytes) Update.abort();
    remainingBytes = 0;
    challenge = "";
}

/** Verify the local host's authorization of this exact image before writing flash. */
static bool beginUpload(const String &line) {
    StaticJsonDocument<512> doc;
    if (challenge.isEmpty() || remainingBytes || deserializeJson(doc, line)) return false;
    size_t size = doc["size"] | 0U;
    String hash = doc["hash"] | "";
    if (!size || hash.length() != 64) return false;
    SHA256Builder sha;
    HMACBuilder mac(&sha);
    mac.setKey(updateKey);
    mac.begin();
    mac.add(challenge + ":" + String(size) + ":" + hash);
    mac.calculate();
    if (doc["mac"] != mac.toString()) return false;
    challenge = "";
    if (!Update.begin(size, U_FLASH)) return false;
    remainingBytes = size;
    if (!Update.setSHA256(hash.c_str())) return false;
    lastBlock = millis();
    wlan.sendTXT("next");
    return true;
}

/** Acknowledge one block at a time. Update.end checks the digest before selecting the new slot. */
static void uploadBlock(uint8_t *bytes, size_t count) {
    if (!count || count > remainingBytes || Update.write(bytes, count) != count) {
        cancelUpload();
        wlan.disconnect();
        return;
    }
    remainingBytes -= count;
    lastBlock = millis();
    if (remainingBytes) wlan.sendTXT("next");
    else if (Update.end()) {
        wlan.sendTXT("installed");
        delay(150);
        ESP.restart();
    } else wlan.disconnect();
}
#endif


/** Authenticate after every reconnect. Only the server acknowledgement enables scoring. */
static void wlanEvent(WStype_t type, uint8_t *payload, size_t length) {
    if (type == WStype_DISCONNECTED) {
        wlanSession = 0;
#if DARTKEYBOARD_WLAN_UPDATE
        cancelUpload();
#endif
    }
    if (type == WStype_CONNECTED) {
        wlanSession = 0;
        String auth = "{\"type\":\"auth\",\"id\":\"" + keypadId + "\",\"token\":\"" + wlanToken + "\"";
#if DARTKEYBOARD_WLAN_UPDATE
        auth += updateCapability();
#endif
        auth += ",\"target\":\"" KEYPAD_TARGET "\",\"version\":\"" KEYPAD_VERSION "\"}";
        wlan.sendTXT(auth);
    }
#if DARTKEYBOARD_WLAN_UPDATE
    if (wlanSession && type == WStype_BIN) uploadBlock(payload, length);
#endif
    if (type == WStype_TEXT && length <= 512) {
        String line(reinterpret_cast<const char *>(payload), length);
        if (line == "ready") {
            static uint32_t generation = 0;
            if (++generation == 0) ++generation;
            wlanSession = generation;
        } else if (!wlanSession) return;
#if DARTKEYBOARD_WLAN_UPDATE
        else if (line.startsWith("OTA:")) {
            if (!beginUpload(line.substring(4))) {
                cancelUpload();
                wlan.disconnect();
            }
            return;
        }
#endif
        WirelessCommand cmd{wlanSession.load(), {}};
        line.toCharArray(cmd.text, sizeof(cmd.text));
        xQueueSend(toPanel, &cmd, 0);
    }
}

/** Keep blocking DNS, TCP retries and OTA writes off the keypad scan loop.
 * The WebSockets client can spend five seconds connecting to an offline scorer. */
static void wirelessTask(void *) {
    for (;;) {
        static uint32_t lastJoin = 0;
        if (WiFi.isConnected()) {
            lastJoin = millis();
            wlan.loop();
            WirelessMessage msg;
            while (xQueueReceive(toServer, &msg, 0)) {
                if (msg.session != wlanSession.load()) continue;
                if (!msg.text[1] && millis() - msg.created > 250) continue;
                wlan.sendTXT(msg.text);
            }
#if DARTKEYBOARD_WLAN_UPDATE
            if (remainingBytes && millis() - lastBlock > 20000) {
                cancelUpload();
                wlan.disconnect();
            }
#endif
        } else {
            if (wlanSession) {
                wlanSession = 0;
                wlan.disconnect();
            }
            // Auto-reconnect alone may miss an AP that was absent at boot.
            if (millis() - lastJoin >= 15000) {
                lastJoin = millis();
                WiFi.reconnect();
            }
        }
        vTaskDelay(1);
    }
}

/** Read one complete profile from NVS and connect without waiting for association. */
static void startWlan() {
    char id[13];
    snprintf(id, sizeof(id), "%012llX", (unsigned long long)ESP.getEfuseMac());
    keypadId = id;
    Preferences prefs;
    if (!prefs.begin("dartpad", true)) return;
    String profile = prefs.getString("profile", "");
    prefs.end();
    StaticJsonDocument<1024> doc;
    if (deserializeJson(doc, profile) || doc["id"] != keypadId) return;
    wlanToken = doc["token"].as<String>();
#if DARTKEYBOARD_WLAN_UPDATE
    updateKey = doc["updateKey"] | "";
#endif
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(doc["ssid"].as<const char *>(), doc["password"].as<const char *>());
    wlan.begin(doc["host"].as<const char *>(), doc["port"].as<uint16_t>(), "/wlan-keypads");
    wlan.onEvent(wlanEvent);
    wlan.setReconnectInterval(3000);
    wlan.enableHeartbeat(15000, 5000, 3);
    toPanel = xQueueCreate(8, sizeof(WirelessCommand));
    toServer = xQueueCreate(8, sizeof(WirelessMessage));
    // If RAM is exhausted, keep USB usable with the saved pairing intact.
    if (toPanel && toServer) xTaskCreate(wirelessTask, "keypad-wlan", 8192, nullptr, 1, nullptr);
}

/** USB-only provisioning. Never echo secrets or interpret wireless feedback as setup. */
static bool setupLine(Stream &port, const String &line) {
    if (line == "DS?") {
        port.println("DS:" + keypadId);
        return true;
    }
    if (!line.startsWith("DS!")) return false;
    String profile = line.substring(3);
    StaticJsonDocument<1024> doc;
    if (deserializeJson(doc, profile) || doc["id"] != keypadId) return true;
    bool reset = doc["reset"] == true;
    if (!reset && (!doc["ssid"].is<const char *>() || !doc["password"].is<const char *>() ||
        !doc["host"].is<const char *>() || !doc["port"].as<uint16_t>() ||
        doc["token"].as<String>().length() != 64)) return true;
    Preferences prefs;
    if (!prefs.begin("dartpad", false)) return true;
    bool saved = reset ? prefs.clear() : prefs.putString("profile", profile) == profile.length();
    prefs.end();
    if (saved) {
        port.println("DS:OK");
        port.flush();
        ESP.restart();
    }
    return true;
}
#else
static const String wlanToken;
#endif

#if DARTKEYBOARD_DISPLAY
#include <Adafruit_GFX.h>
#include <Adafruit_ST7735.h>
#include <Fonts/FreeSans9pt7b.h> // Include a sans-serif font
#include <SPI.h>
#endif



#if DARTKEYBOARD_DISPLAY
// TFT display setup
#define TFT_CS 15
#define TFT_RST 4
#define TFT_DC 2
Adafruit_ST7735 tft = Adafruit_ST7735(TFT_CS, TFT_DC, TFT_RST);

void welcomeScreen();
void displayPlayerInfo(const char *playerName, const char *remainingScore, const char *roundScore,
                       const char *box1, uint16_t color1,
                       const char *box2, uint16_t color2,
                       const char *box3, uint16_t color3);
void drawBoxWithBorder(int x, int y, int width, int height, uint16_t borderColor, uint16_t fillColor, const char *value);
#endif

// Keypad setup
const byte ROWS = 4; // rows
const byte COLS = 7; // columns
char keys[ROWS][COLS] = {
    {'1', '2', '3', '4', '5', '6', '7'},
    {'8', '9', '0', 'A', 'B', 'C', 'D'},
    {'E', 'F', 'G', 'H', 'I', 'J', 'K'},
    {'L', 'M', 'N', 'O', 'P', 'Q', 'R'}};
#if CONFIG_IDF_TARGET_ESP32S3
// DevKitC-1 example. Reserve USB 19/20 and default SPI 11/12/13.
byte rowPins[ROWS] = {16, 18, 21, 17};
byte colPins[COLS] = {5, 6, 7, 8, 9, 10, 14};
#define DATA_PIN 1
#else
byte rowPins[ROWS] = {16, 22, 21, 17};             // Row pin connections
byte colPins[COLS] = {12, 14, 32, 33, 25, 26, 27}; // Column pin connections

#define DATA_PIN 13
#endif

// LED setup
#if CONFIG_IDF_TARGET_ESP32S3
#ifndef LED_TYPE
#define LED_TYPE WS2811
#endif
#define COLOR_ORDER GRB
#endif
#define NUM_LEDS 26
int brightness = 50;
// Host and animation state stays separate from the last frame sent to the strip.
CRGB leds[NUM_LEDS];
static CRGB displayed[NUM_LEDS];

int lkeys[29] = {27,

                 6, 5, 4, 3, 2, 1, 0,
                 7, 8, 9, 10, 11, 12, 13,
                 20, 19, 18, 17, 16, 15, 14,

                 21, 21, 22, 23, 24, 24, 25};
//    22  23  24  25  26  27  28
//    -1  0
#define DOUBLE_LED 24
#define TRIPLE_LED 25

struct BlinkingLED
{
    int ledNumber;
    int speed;
    CRGB blinkColor;
    CRGB originalColor;
    bool state;
    unsigned long lastToggleTime;
    bool active;
};

#define MAX_BLINKING_LEDS 10 // Adjust based on needs
BlinkingLED blinkingLeds[MAX_BLINKING_LEDS];

// States
#define BOOTING 1
#define SELECT 2
#define NONE 0
int ledState = NONE;

// Miscellaneous
uint8_t gHue = 0;
Adafruit_Keypad customKeypad = Adafruit_Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);

#if DARTKEYBOARD_DISPLAY
// Define screen dimensions
const int SCREEN_WIDTH = 160;
const int SCREEN_HEIGHT = 128;

uint16_t black = ST77XX_BLACK;
uint16_t green = 0x03E0;
uint16_t red = ST77XX_RED;
uint16_t yellow = ST77XX_YELLOW;
#endif

int rDefault = 100;
int gDefault = 160;
int bDefault = 160;

#if CONFIG_IDF_TARGET_ESP32
// Classic only. SPI2 sends a complete clockless frame on MOSI. SPI3 remains
// available to the TFT. Both reset intervals are inside the DMA transaction.
static spi_device_handle_t stripDevice = nullptr;
static constexpr int stripClockHz = 3200000;
static constexpr int resetBytes = 128; // 320 microseconds low at 3.2 MHz
static DMA_ATTR uint8_t stripBytes[2 * resetBytes + NUM_LEDS * 12];

/** Encode GRB bytes MSB first. Each 1.25 us bit has one or three high ticks.
 * Only payload bytes are written. The zero-filled ends stay low, so the first
 * data bit belongs to key 7 and the last belongs to OK.
 */
static void encodeStrip(const CRGB *pixels) {
    uint8_t *out = stripBytes + resetBytes;
    for (int i = 0; i < NUM_LEDS; ++i) {
        const CRGB &pixel = pixels[i];
        for (uint8_t channel : {pixel.g, pixel.r, pixel.b}) {
            for (int shift = 6; shift >= 0; shift -= 2) {
                const int pair = channel >> shift;
                *out++ = ((pair & 2) ? 0xe0 : 0x80) | ((pair & 1) ? 0x0e : 0x08);
            }
        }
    }
}

/** Reserve only GPIO13. Leave the keypad and TFT usable if allocation fails. */
static void beginStrip() {
    spi_bus_config_t bus = {};
    bus.mosi_io_num = DATA_PIN;
    bus.miso_io_num = bus.sclk_io_num = bus.quadwp_io_num = bus.quadhd_io_num = -1;
    bus.data4_io_num = bus.data5_io_num = bus.data6_io_num = bus.data7_io_num = -1;
    bus.max_transfer_sz = sizeof(stripBytes);
    if (spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO) != ESP_OK) return;
    spi_device_interface_config_t device = {};
    device.clock_speed_hz = stripClockHz;
    device.spics_io_num = -1;
    device.queue_size = 1;
    if (spi_bus_add_device(SPI2_HOST, &device, &stripDevice) != ESP_OK) {
        stripDevice = nullptr;
        spi_bus_free(SPI2_HOST);
    }
}

/** Apply the existing FastLED correction and wait until DMA releases the buffer. */
static bool sendStrip(CRGB *frame) {
    if (!stripDevice) return false;
    const CRGB gain = CRGB::computeAdjustment(brightness, TypicalLEDStrip, UncorrectedTemperature);
    for (int i = 0; i < NUM_LEDS; ++i) frame[i].nscale8(gain);
    encodeStrip(frame);
    spi_transaction_t transfer = {};
    transfer.length = sizeof(stripBytes) * 8;
    transfer.tx_buffer = stripBytes;
    return spi_device_transmit(stripDevice, &transfer) == ESP_OK;
}
#endif

/** Compose the final pixels once per scan. A scorer's blinkingOff may arrive while
 * the switch is still down. Keep the physical highlight until release, then reveal
 * the latest game colour. Two pairs of bottom-row keys share a physical pixel.
 * Double and Triple are controlled by the scorer, including their blink timing.
 */
static void refreshStrip(const CRGB *connection = nullptr) {
    static int shownBrightness = -1;
    CRGB frame[NUM_LEDS];
    if (connection) {
        fill_solid(frame, NUM_LEDS, *connection);
    } else {
        memcpy(frame, leds, sizeof(frame));
        for (int row = 0; row < ROWS; ++row) {
            for (int col = 0; col < COLS; ++col) {
                const int number = row * COLS + col + 1;
                if (number != DOUBLE_LED && number != TRIPLE_LED && customKeypad.isPressed(keys[row][col]))
                    frame[lkeys[number]] = CRGB(255, 255, 255);
            }
        }
    }
    // WS281x pixels latch the previous frame. Do not send unchanged idle frames.
    if (shownBrightness == brightness && memcmp(displayed, frame, sizeof(frame)) == 0) return;
    memcpy(displayed, frame, sizeof(frame));
#if CONFIG_IDF_TARGET_ESP32
    if (!sendStrip(frame)) {
        shownBrightness = -1;
        return;
    }
#else
    FastLED.setBrightness(brightness);
    FastLED.show();
#endif
    shownBrightness = brightness;
}

#if DARTKEYBOARD_WLAN
/** The saved idle RGB and strip intensity are separate from temporary game effects. */
static uint32_t panelColor = 0x64a0a0;
static uint8_t panelBrightness = 50;

/** Return the saved controls in the same format on both management links. */
static String panelReport() {
    return "DS:panel:" + String(panelBrightness) + ":" + String(panelColor) + ":" + (preferWlan ? "wlan" : "usb");
}

/** Validate a complete profile and commit it once, never on a slider's intermediate steps. */
static void applyPanel(const String &line, bool restore) {
    unsigned level, color;
    char mode[6] = {};
    if (sscanf(line.c_str(), "DS:panel:%u:%u:%5s", &level, &color, mode) != 3 ||
        level > 255 || color > 0xffffff || (strcmp(mode, "usb") && strcmp(mode, "wlan"))) return;
    if (!restore && line != panelReport()) {
        Preferences prefs;
        if (!prefs.begin("dartpanel", false)) return;
        bool saved = prefs.putString("settings", line) == line.length();
        prefs.end();
        if (!saved) return;
    }
    preferWlan = !strcmp(mode, "wlan");
    panelColor = color;
    brightness = panelBrightness = level;
    rDefault = color >> 16;
    gDefault = (color >> 8) & 255;
    bDefault = color & 255;
    fill_solid(leds, NUM_LEDS, CRGB(rDefault, gDefault, bDefault));
    if (wlanSession) queueWireless(wlanSession.load(), panelReport().c_str());
}
#endif

#if DARTKEYBOARD_BLE
// Nordic UART service. Transfer complete lines to the Arduino loop so the BLE
// task never touches the display, FastLED or shared command state.
static NimBLECharacteristic *keyNotifications;
// USB may still supply power during a Bluetooth match. Deliver each press to one scorer.
static std::atomic<bool> bleSubscribed{false};

/** Track notification ownership on the BLE task independently of the matrix scan. */
class KeySubscription : public NimBLECharacteristicCallbacks {
    /** Numeric bit zero is the GATT notification subscription flag. */
    void onSubscribe(NimBLECharacteristic *, NimBLEConnInfo &, uint16_t flags) override {
        bleSubscribed = (flags & 1) != 0;
    }
};
static KeySubscription keySubscription;
/** One null-terminated feedback frame with a 512-byte payload limit. */
struct CommandLine { char bytes[513]; };
static QueueHandle_t commands;

/** Assemble fragmented writes, dropping oversized lines through their newline. */
class FeedbackReceiver : public NimBLECharacteristicCallbacks {
    CommandLine line{};
    size_t used = 0;
public:
    /** A new connection must never finish a previous client's command. */
    void reset() { used = 0; }
    /** Consume one GATT write on the BLE task without blocking it. */
    void onWrite(NimBLECharacteristic *input, NimBLEConnInfo &) override {
        auto value = input->getValue();
        for (size_t i = 0; i < value.size(); ++i) {
            char c = value.data()[i];
            if (c == '\n') {
                if (used && used < sizeof(line.bytes)) {
                    line.bytes[used] = 0;
                    xQueueSend(commands, &line, 0);
                }
                reset();
            } else if (used < sizeof(line.bytes)) {
                line.bytes[used++] = c;
            }
        }
    }
};
static FeedbackReceiver feedback;

/** Permit the scorer to reconnect after sleep or loss of radio range. */
class KeypadServer : public NimBLEServerCallbacks {
    /** Drop pending feedback from the previous game before advertising. */
    void onDisconnect(NimBLEServer *, NimBLEConnInfo &, int) override {
        bleSubscribed = false;
        feedback.reset();
        xQueueReset(commands);
        NimBLEDevice::startAdvertising(0);
    }
};
static KeypadServer keypadServer;

/** Advertise one bidirectional keypad, retaining USB if allocation fails. */
static void startKeypadBle() {
    commands = xQueueCreate(8, sizeof(CommandLine));
    if (!commands) return;
    // Distinguish nearby unpaired keyboards in the browser's Bluetooth chooser.
    char name[24];
    snprintf(name, sizeof(name), "DartKeyboard-%06X", (unsigned)(ESP.getEfuseMac() >> 24) & 0xFFFFFF);
    NimBLEDevice::init(name);
    auto server = NimBLEDevice::createServer();
    server->setCallbacks(&keypadServer, false);
    auto service = server->createService("6e400001-b5a3-f393-e0a9-e50e24dcca9e");
    auto input = service->createCharacteristic("6e400002-b5a3-f393-e0a9-e50e24dcca9e", NIMBLE_PROPERTY::WRITE);
    input->setCallbacks(&feedback);
    keyNotifications = service->createCharacteristic("6e400003-b5a3-f393-e0a9-e50e24dcca9e", NIMBLE_PROPERTY::NOTIFY);
    keyNotifications->setCallbacks(&keySubscription);
    // Optional read-only metadata keeps older UART clients compatible.
    service->createCharacteristic("6e400004-b5a3-f393-e0a9-e50e24dcca9e", NIMBLE_PROPERTY::READ)
        ->setValue(KEYPAD_TARGET ":" KEYPAD_VERSION);
    service->start();
    auto advertising = NimBLEDevice::getAdvertising();
#if CONFIG_BT_NIMBLE_EXT_ADV
    // Newer cores expose only the extended API. Keep legacy packets for browser discovery.
    NimBLEExtAdvertisement advert, response;
    advert.setLegacyAdvertising(true);
    advert.setConnectable(true);
    advert.setScannable(true);
    advert.setFlags(0x06);
    advert.addServiceUUID(service->getUUID());
    response.setName(name);
    advertising->setInstanceData(0, advert);
    advertising->setScanResponseData(0, response);
    advertising->start(0);
#else
    advertising->addServiceUUID(service->getUUID());
    advertising->enableScanResponse(true);
    advertising->setName(name);
    advertising->start();
#endif
}
#endif

/** Initialize serial, the key matrix, LEDs and any attached TFT. */
void setup()
{
#if CONFIG_IDF_TARGET_ESP32S3
    // DevKitC-1 revisions route the onboard WS2812 to GPIO48 or GPIO38.
    // Send black once on both reserved pins, then free RMT for the keypad strip.
    for (uint8_t pin : {48, 38}) {
        rgbLedWrite(pin, 0, 0, 0);
        delay(1);
        rmtDeinit(pin);
    }
#endif
    Serial.begin(115200);
#if DARTKEYBOARD_DUAL_USB
    Serial0.begin(115200);
#endif
#if DARTKEYBOARD_WLAN
    startWlan();
#endif
#if DARTKEYBOARD_BLE
    if (wlanToken.isEmpty()) startKeypadBle();
#endif
#if DARTKEYBOARD_OTA
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    if (wlanToken.isEmpty()) WiFi.begin(KEYPAD_SSID, KEYPAD_WIFI_PASSWORD);
    ArduinoOTA.setHostname("dartkeyboard");
    ArduinoOTA.setPassword(OTA_PASSWORD);
#endif

    // Initialize the keypad
    customKeypad.begin();

#if CONFIG_IDF_TARGET_ESP32
    beginStrip();
#else
    FastLED.addLeds<LED_TYPE, DATA_PIN, COLOR_ORDER>(displayed, NUM_LEDS).setCorrection(TypicalLEDStrip);
    FastLED.setDither(0);
#endif
#if DARTKEYBOARD_WLAN
    Preferences panel;
    if (panel.begin("dartpanel", true)) {
        applyPanel(panel.getString("settings", ""), true);
        panel.end();
    }
#endif
    fill_solid(leds, NUM_LEDS, CRGB(0, 0, 0));
    refreshStrip();

#if DARTKEYBOARD_DISPLAY
    // Initialize the TFT display
    tft.initR(INITR_BLACKTAB);
    tft.setRotation(1);
    tft.fillScreen(ST77XX_BLACK);

    // Show the welcome screen
    welcomeScreen();
#endif
    fill_solid(leds, NUM_LEDS, CRGB(rDefault, gDefault, bDefault));
    refreshStrip();

    Serial.println(F("Setup complete."));
}
const size_t JSON_BUFFER_SIZE = 500;

/** Only a probe or feedback command proves that a host is listening on this stream. */
static Stream *wiredHost = nullptr;
static uint32_t wiredSeen = 0;

#if DARTKEYBOARD_WLAN
/** An authenticated wireless session can supersede a live USB bridge only by preference.
 * Unpaired keypads retain legacy serial output, even without bridge probes. */
static bool usbEnabled(uint32_t session = wlanSession.load()) {
    return wlanToken.isEmpty() || (wiredFallback && !(preferWlan && session));
}
#else
/** Wired-only builds do not need a bridge probe. */
static bool usbEnabled() { return true; }
#endif

/** Release a stale host after three missed five-second probes. Unsigned subtraction
 * tolerates millis() wraparound. Never replay a key on the other transport. */
static void expireWiredHost(uint32_t now) {
    if (!wiredHost || now - wiredSeen < 15000) return;
    wiredHost = nullptr;
#if DARTKEYBOARD_WLAN
    wiredFallback = false;
#endif
}

/** Mirror only public identity and routing state. No credentials leave the keypad. */
static void serialLine(Stream &port, const String &line) {
    if (line.isEmpty()) return;
#if DARTKEYBOARD_WLAN
    if (setupLine(port, line)) return;
    if (line.startsWith("DS:panel:")) {
        applyPanel(line);
        serialLine(port, "DS?link");
        return;
    }
#endif
    const bool probe = line == "DS?link";
    if (probe || (line.startsWith("{") && line.indexOf("\"cmd\"") >= 0)) {
        wiredHost = &port;
        wiredSeen = millis();
#if DARTKEYBOARD_WLAN
        // Keep the existing fallback wire label so paired scorers follow this hardware ID.
        wiredFallback = !wlanToken.isEmpty();
#endif
    }
    if (probe) {
#if DARTKEYBOARD_WLAN
        const char *route = wiredFallback && usbEnabled() ? "fallback" : wlanSession ? "wlan" : usbEnabled() ? "usb" : "waiting";
#if DARTKEYBOARD_BLE
        if (bleSubscribed) route = "ble";
#endif
        port.println(panelReport());
        port.println("DS:fw:" KEYPAD_TARGET ":" KEYPAD_VERSION);
        port.println("DS:link:" + keypadId + ":" + route);
#endif
        return;
    }
#if DARTKEYBOARD_BLE
    if (bleSubscribed) return;
#endif
    if (usbEnabled()) handleJSONCommand(line);
}

/** Overlay three short full-strip pulses without modifying game colors or blocking key scans.
 * Amber repeats while waiting for WLAN. The first press cancels a connected animation.
 */
static void showConnection(bool pressed) {
    enum class Route { Initial, Waiting, Wireless, Wired, Bluetooth };
    static Route previous = Route::Initial;
    static uint32_t started = 0;
    static bool done = false;
    Route route = Route::Wired;
#if DARTKEYBOARD_WLAN
    if (!usbEnabled()) route = wlanSession ? Route::Wireless : Route::Waiting;
#endif
#if DARTKEYBOARD_BLE
    if (bleSubscribed) route = Route::Bluetooth;
#endif
    const uint32_t now = millis();
    if (route != previous) {
        previous = route;
        started = now;
        done = false;
    }
    const uint32_t elapsed = now - started;
    const bool waiting = route == Route::Waiting;
    if (!waiting && (pressed || elapsed >= 1800)) done = true;
    if (done || pressed || (waiting && elapsed % 1800 >= 200)) {
        refreshStrip();
        return;
    }
    const CRGB color = waiting ? CRGB(255, 95, 0) : route == Route::Wireless ? CRGB(0, 255, 0) :
                       route == Route::Bluetooth ? CRGB(180, 0, 255) : CRGB(0, 60, 255);
    const CRGB pulse = waiting || elapsed % 600 < 350 ? color : CRGB(0, 0, 0);
    refreshStrip(&pulse);
}

/** Keep separate partial lines for native USB CDC and the USB-to-UART bridge. */
static void readCommands(Stream &port, String &serialBuffer)
{
    while (port.available())
    {
        char inChar = port.read();
        if (inChar == '\n')
        {
            serialLine(port, serialBuffer);
            serialBuffer = "";
        }
        else
        {
            if (serialBuffer.length() < 1024) serialBuffer += inChar;
        }
    }
}

/** Send one logical key on the active transport, including S for a board reset. */
static void sendScoringKey(char key) {
#if DARTKEYBOARD_WLAN
    // Take one routing snapshot so a concurrent disconnect cannot duplicate a key.
    const uint32_t session = wlanSession.load();
    const bool wired = usbEnabled(session);
    if (session && !wired) {
        const char text[] = {key, 0};
        queueWireless(session, text);
    }
#else
    const bool wired = true;
#endif
#if DARTKEYBOARD_BLE
    if (bleSubscribed)
        keyNotifications->notify(reinterpret_cast<uint8_t *>(&key), 1);
    else
#endif
    if (wired) {
        // Older bridges do not probe. Retain dual-port output until a host identifies itself.
        if (wiredHost) wiredHost->println(key);
        else {
            Serial.println(key);
#if DARTKEYBOARD_DUAL_USB
            Serial0.println(key);
#endif
        }
    }
}

/** Reserve overlapping Double and Triple presses until both are released.
 * A single multiplier is delivered on release or before the next number,
 * preserving input order. Unsigned subtraction tolerates millis() rollover. */
struct MultiplierHold {
    uint8_t down = 0;
    char pending = 0;
    bool blocked = false;
    bool timing = false;
    uint32_t started = 0;

    /** Feed both matrix edges. A third key cancels the chord until full release. */
    void event(char key, bool pressed, uint32_t now) {
        const uint8_t bit = key == 'N' ? 1 : key == 'O' ? 2 : 0;
        if (!bit) {
            if (!pressed) return;
            if (pending) sendScoringKey(pending);
            pending = 0;
            timing = false;
            if (down) blocked = true;
            sendScoringKey(key);
            return;
        }
        if (pressed) {
            if (down & bit) return;
            down |= bit;
            if (blocked) return;
            if (down != 3) pending = key;
            else {
                pending = 0;
                blocked = timing = true;
                started = now;
            }
        } else {
            down &= ~bit;
            timing = false;
            if (pending == key) {
                sendScoringKey(key);
                pending = 0;
            }
            if (!down) blocked = false;
        }
    }

    /** Poll without delaying scanning, radio servicing or display updates. */
    void tick(uint32_t now) {
        if (timing && uint32_t(now - started) >= 2000) {
            timing = false;
            sendScoringKey('S');
        }
    }
};

/** Service radio and serial feedback between keypad scans and LED refreshes. */
void loop()
{

    customKeypad.tick();
    static String serialBuffer = "";
#if DARTKEYBOARD_OTA
    // Keep scanning keys even when there is no Wi-Fi at the venue.
    static bool otaStarted = false;
    if (WiFi.isConnected()) {
        if (!otaStarted) {
            ArduinoOTA.begin();
            otaStarted = true;
        }
        ArduinoOTA.handle();
    }
#endif

#if DARTKEYBOARD_WLAN
    if (toPanel) {
        WirelessCommand cmd;
        if (xQueueReceive(toPanel, &cmd, 0) && cmd.session == wlanSession.load()) {
            String line(cmd.text);
            if (line == "ready") queueWireless(cmd.session, panelReport().c_str());
            else if (line.startsWith("DS:panel:")) applyPanel(line);
            else if (!wiredFallback || preferWlan) handleJSONCommand(line);
        }
    }
#endif
    readCommands(Serial, serialBuffer);
#if DARTKEYBOARD_DUAL_USB
    static String uartBuffer;
    readCommands(Serial0, uartBuffer);
#endif

#if DARTKEYBOARD_BLE
    CommandLine command;
    if (commands && xQueueReceive(commands, &command, 0))
        handleJSONCommand(String(command.bytes));
#endif

    expireWiredHost(millis());
    bool pressed = false;
    static MultiplierHold hold;
    while (customKeypad.available())
    {
        keypadEvent e = customKeypad.read();
        hold.event((char)e.bit.KEY, e.bit.EVENT == KEY_JUST_PRESSED, millis());
        if (e.bit.EVENT == KEY_JUST_PRESSED)
        {
            pressed = true;
            // The matrix state drives held-key feedback independently of transport.
            ledState = SELECT;
        }
    }

    hold.tick(millis());
    if (ledState == BOOTING)
    {
        booting();
    }
    updateBlinkingLeds();
    showConnection(pressed);
    delay(10);
}

void ledBlink(int ledNumber, int speed, int r, int g, int b, bool on)
{
    for (int i = 0; i < MAX_BLINKING_LEDS; i++)
    {
        if (on)
        {
            // Start blinking
            if (!blinkingLeds[i].active || blinkingLeds[i].ledNumber == ledNumber)
            {
                blinkingLeds[i] = {
                    ledNumber,
                    speed,
                    CRGB(r, g, b),
                    leds[lkeys[ledNumber]], // Store original color
                    false,
                    millis(),
                    true};
                return;
            }
        }
        else
        {
            // Stop blinking and restore original color
            if (blinkingLeds[i].active && blinkingLeds[i].ledNumber == ledNumber)
            {
                leds[lkeys[ledNumber]] = blinkingLeds[i].originalColor; // Restore color
                blinkingLeds[i].active = false;
                return;
            }
        }
    }
}

void stopAllBlinking()
{
    for (int i = 0; i < MAX_BLINKING_LEDS; i++)
    {
        if (blinkingLeds[i].active)
        {
            leds[lkeys[blinkingLeds[i].ledNumber]] = blinkingLeds[i].originalColor; // Restore color
            blinkingLeds[i].active = false;
        }
    }
}

void updateBlinkingLeds()
{
    unsigned long currentMillis = millis();
    for (int i = 0; i < MAX_BLINKING_LEDS; i++)
    {
        if (blinkingLeds[i].active)
        {
            if (currentMillis - blinkingLeds[i].lastToggleTime >= blinkingLeds[i].speed)
            {
                blinkingLeds[i].lastToggleTime = currentMillis;
                blinkingLeds[i].state = !blinkingLeds[i].state;
                leds[lkeys[blinkingLeds[i].ledNumber]] = blinkingLeds[i].state ? blinkingLeds[i].blinkColor : CRGB(0, 0, 0);
            }
        }
    }
}

/** Apply a USB, WLAN or BLE JSON command. Display commands are ignored without a TFT. */
void handleJSONCommand(const String &jsonString)
{

    Serial.print(F("Payload size (raw string): "));
    Serial.println(jsonString.length());

    StaticJsonDocument<JSON_BUFFER_SIZE> doc;
    DeserializationError error = deserializeJson(doc, jsonString);

    if (error)
    {
        Serial.println(F("Failed to parse JSON"));
        return;
    }

    const char *cmd = doc["cmd"];
    if (!cmd) return;
    int value = doc["value"] | 0;

    if (strcmp(cmd, "b") == 0)
    {
        brightness = constrain(value, 0, 255);
    }
    else if (strcmp(cmd, "c") == 0)
    {
        int r = doc["r"];
        int g = doc["g"];
        int b = doc["b"];
        fill_solid(leds, NUM_LEDS, CRGB(r, g, b));
        ledState = NONE;
    }
    else if (strcmp(cmd, "i") == 0)
    {
        ledState = BOOTING;
    }
    else if (strcmp(cmd, "bg") == 0)
    {
        rDefault = doc["r"];
        gDefault = doc["g"];
        bDefault = doc["b"];
        fill_solid(leds, NUM_LEDS, CRGB(rDefault, gDefault, bDefault));
        ledState = NONE;
    }
    else if (strcmp(cmd, "l") == 0)
    {
        int ledNumber = doc["ledNumber"];
        if (ledNumber < 1 || ledNumber > ROWS * COLS) return;
        int r = doc["r"];
        int g = doc["g"];
        int b = doc["b"];
        ledKeyNoBlanking(ledNumber, r, g, b);
    }
    else if (strcmp(cmd, "S") == 0)
    {
        int row = doc["row"];
        int col = doc["col"];
        if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return;
        int r = doc["r"];
        int g = doc["g"];
        int b = doc["b"];
        ledKeyByPosition(row, col, r, g, b);
    }
#if DARTKEYBOARD_DISPLAY
    else if (strcmp(cmd, "displayPlayer") == 0)
    {
        const char *playerName = doc["playerName"];
        const char *remainingScore = doc["remainingScore"];
        const char *roundScore = doc["roundSums"];
        const char *box1 = doc["box1"];
        const char *color1 = doc["color1"];
        const char *box2 = doc["box2"];
        const char *color2 = doc["color2"];
        const char *box3 = doc["box3"];
        const char *color3 = doc["color3"];

        if (!playerName || !remainingScore || !roundScore || !box1 || !box2 || !box3 ||
            !color1 || !color2 || !color3) return;
        uint16_t color3converted = black;
        uint16_t color2converted = black;
        uint16_t color1converted = black;

        if (strcmp(color3, "green") == 0)
            color3converted = green;
        if (strcmp(color3, "black") == 0)
            color3converted = black;
        if (strcmp(color3, "red") == 0)
            color3converted = red;
        if (strcmp(color3, "yellow") == 0)
            color3converted = yellow;

        if (strcmp(color2, "green") == 0)
            color2converted = green;
        if (strcmp(color2, "black") == 0)
            color2converted = black;
        if (strcmp(color2, "red") == 0)
            color2converted = red;
        if (strcmp(color2, "yellow") == 0)
            color2converted = yellow;

        if (strcmp(color1, "green") == 0)
            color1converted = green;
        if (strcmp(color1, "black") == 0)
            color1converted = black;
        if (strcmp(color1, "red") == 0)
            color1converted = red;
        if (strcmp(color1, "yellow") == 0)
            color1converted = yellow;

        displayPlayerInfo(playerName, remainingScore, roundScore, box1, color1converted, box2, color2converted, box3, color3converted);
    }
    else if (strcmp(cmd, "home") == 0)
    {
        welcomeScreen();
    }
#endif
    else if (strcmp(cmd, "blink") == 0)
    {
        int ledNumber = doc["ledNumber"];
        if (ledNumber < 1 || ledNumber > ROWS * COLS) return;
        int speed = doc["speed"];
        int r = doc["r"];
        int g = doc["g"];
        int b = doc["b"];
        String active = doc["active"];
        bool activeSwitch = false;
        if (active == "true")
            activeSwitch = true;
        if (active == "false")
            activeSwitch = false;
        ledBlink(ledNumber, speed, r, g, b, activeSwitch);
    }
    else if (strcmp(cmd, "blinkingOff") == 0)
    {
        stopAllBlinking();
        fill_solid(leds, NUM_LEDS, CRGB(rDefault, gDefault, bDefault));
    }
}

// Data sent to serial port: {"cmd":"l","ledNumber":"23","r":"40","b":"40","g":"40"}

// Data sent to serial port: {"cmd":"l","ledNumber":"24","r":"0","b":"0","g":"0"}

#if DARTKEYBOARD_DISPLAY
/** Draw the startup screen, also used by the home command. */
void welcomeScreen()
{
    // Clear the screen
    tft.fillScreen(ST77XX_BLACK);

    // Set colors and font
    tft.setFont(&FreeSans9pt7b);
    tft.setTextColor(ST77XX_WHITE);

    // Display the title
    int16_t x1, y1;
    uint16_t w, h;
    const char *title = "Dart Scorator";
    tft.getTextBounds(title, 0, 0, &x1, &y1, &w, &h);
    tft.setCursor((SCREEN_WIDTH - w) / 2, 40);
    tft.print(title);

    // Display the subtitle
    tft.setTextColor(ST77XX_BLUE);
    const char *subtitle = "2025 dubmajor.de";
    tft.getTextBounds(subtitle, 0, 0, &x1, &y1, &w, &h);
    tft.setCursor((SCREEN_WIDTH - w) / 2, 80);
    tft.print(subtitle);
}

/** Render the player, scores and three throws using RGB565 box colors. */
void displayPlayerInfo(const char *playerName, const char *remainingScore, const char *roundScore,
                       const char *box1, uint16_t color1,
                       const char *box2, uint16_t color2,
                       const char *box3, uint16_t color3)
{
    // Clear the screen
    tft.fillScreen(ST77XX_BLACK);

    // Colors
    uint16_t textColor = ST77XX_WHITE;
    uint16_t borderColor = ST77XX_WHITE;
    uint16_t scoreColor = 0x07FF; // Bright Blue (custom RGB565 color)

    // Set font
    tft.setFont(&FreeSans9pt7b); // Use the sans-serif font
    tft.setTextColor(textColor);

    // Draw player name
    tft.setCursor(10, 20); // Position near the top
    tft.print(playerName);

    // Calculate box dimensions dynamically
    int totalBoxes = 3;                                                        // Number of boxes
    int spacing = 5;                                                           // Space between boxes
    int boxWidth = (SCREEN_WIDTH - (spacing * (totalBoxes + 1))) / totalBoxes; // Dynamic width
    int boxHeight = 40;                                                        // Fixed height
    int startY = 40;                                                           // Start Y position
    int startX = spacing;                                                      // Start X position

    // Draw the three boxes with custom colors
    drawBoxWithBorder(startX, startY, boxWidth, boxHeight, borderColor, color1, box1);
    drawBoxWithBorder(startX + boxWidth + spacing, startY, boxWidth, boxHeight, borderColor, color2, box2);
    drawBoxWithBorder(startX + 2 * (boxWidth + spacing), startY, boxWidth, boxHeight, borderColor, color3, box3);

    // Draw remaining score below the boxes
    int scoreY = startY + boxHeight + 20; // Position below the boxes

    tft.setCursor(10, scoreY);
    tft.print("Score: ");
    tft.setTextColor(scoreColor);
    tft.print(roundScore);

    tft.setCursor(10, scoreY + 20);
    tft.setTextColor(textColor);
    tft.print("Remaining: ");
    tft.print(remainingScore);
}

/** Draw a bordered rectangle in pixels with a centered throw label. */
void drawBoxWithBorder(int x, int y, int width, int height, uint16_t borderColor, uint16_t fillColor, const char *value)
{
    // Draw border
    tft.drawRect(x, y, width, height, borderColor);

    // Fill the box
    tft.fillRect(x + 1, y + 1, width - 2, height - 2, fillColor);

    // Check if the value is null or empty; if so, leave the box blank
    if (value == nullptr || value[0] == '\0')
    {
        return; // Exit the function, leaving the box blank
    }

    // Display value inside the box
    tft.setFont(&FreeSans9pt7b); // Use the sans-serif font
    tft.setTextColor(ST77XX_WHITE, fillColor);

    int16_t textX, textY;
    uint16_t textWidth, textHeight;

    // Calculate text bounds
    tft.getTextBounds(value, x, y, &textX, &textY, &textWidth, &textHeight);

    // Center the text
    int centerX = x + (width - textWidth) / 2;
    int centerY = y + (height + textHeight) / 2; // Adjust for baseline

    // Set the cursor to the centered position
    tft.setCursor(centerX, centerY);
    tft.print(value);
}
#endif

void booting()
{
    EVERY_N_MILLISECONDS(20)
    {
        gHue++;
    } // slowly cycle the "base color" through the rainbow
    // a colored dot sweeping back and forth, with fading trails
    fadeToBlackBy(leds, NUM_LEDS, 5);
    int pos = beatsin16(13, 0, NUM_LEDS - 1);
    leds[pos] += CHSV(gHue, 255, 192);
}

void ledKey(int ledNumber, int r, int g, int b)
{
    ledState = SELECT;
    fill_solid(leds, NUM_LEDS, CRGB(rDefault, gDefault, bDefault));

    leds[lkeys[ledNumber]] = CRGB(r, g, b);
    // Serial.println(lkeys[ledNumber] + String("  ") + String(ledNumber));
}

void ledKeyNoBlanking(int ledNumber, int r, int g, int b)
{
    ledState = SELECT;
    // Serial.println("LED: " + String(lkeys[ledNumber]) + String("  ") + String(ledNumber));

    leds[lkeys[ledNumber]] = CRGB(r, g, b);
}

void ledKeyByPosition(int row, int col, int r, int g, int b)
{

    int ledNumber = row * COLS + col + 1;

    // Serial.println(ledNumber);

    ledState = SELECT;
    fill_solid(leds, NUM_LEDS, CRGB(rDefault, gDefault, bDefault));
    leds[lkeys[ledNumber]] = CRGB(r, g, b);
    // Serial.println(String("Row: ") + row + String(" Col: ") + col + String(" LED: ") + ledNumber);
}
