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
// Set to 0 for an LED-only keypad. The host can keep sending display commands.
#ifndef DARTKEYBOARD_DISPLAY
#define DARTKEYBOARD_DISPLAY 1
#endif

#include <Arduino.h>

// S3 uses BLE, not BluetoothSerial. Set both radio options to 0 for USB only.
// OTA requires local secrets and an OTA partition.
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
#include <ArduinoJson.h>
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
#define LED_TYPE WS2811
#define COLOR_ORDER GRB
#define NUM_LEDS 26
int brightness = 50;
CRGB leds[NUM_LEDS];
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

#if DARTKEYBOARD_BLE
// Nordic UART service. Transfer complete lines to the Arduino loop so the BLE
// task never touches the display, FastLED or shared command state.
static NimBLECharacteristic *keyNotifications;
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
        feedback.reset();
        xQueueReset(commands);
        NimBLEDevice::startAdvertising();
    }
};
static KeypadServer keypadServer;

/** Advertise one bidirectional keypad, retaining USB if allocation fails. */
static void startKeypadBle() {
    commands = xQueueCreate(8, sizeof(CommandLine));
    if (!commands) return;
    NimBLEDevice::init("DartKeyboard");
    auto server = NimBLEDevice::createServer();
    server->setCallbacks(&keypadServer, false);
    auto service = server->createService("6e400001-b5a3-f393-e0a9-e50e24dcca9e");
    auto input = service->createCharacteristic("6e400002-b5a3-f393-e0a9-e50e24dcca9e", NIMBLE_PROPERTY::WRITE);
    input->setCallbacks(&feedback);
    keyNotifications = service->createCharacteristic("6e400003-b5a3-f393-e0a9-e50e24dcca9e", NIMBLE_PROPERTY::NOTIFY);
    service->start();
    auto advertising = NimBLEDevice::getAdvertising();
    advertising->addServiceUUID(service->getUUID());
    advertising->enableScanResponse(true);
    advertising->setName("DartKeyboard");
    advertising->start();
}
#endif

/** Initialize serial, the key matrix, LEDs and any attached TFT. */
void setup()
{
    Serial.begin(115200);
#if DARTKEYBOARD_BLE
    startKeypadBle();
#endif
#if DARTKEYBOARD_OTA
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(KEYPAD_SSID, KEYPAD_WIFI_PASSWORD);
    ArduinoOTA.setHostname("dartkeyboard");
    ArduinoOTA.setPassword(OTA_PASSWORD);
#endif

    // Initialize the keypad
    customKeypad.begin();

    // Initialize FastLED
    FastLED.addLeds<LED_TYPE, DATA_PIN, COLOR_ORDER>(leds, NUM_LEDS).setCorrection(TypicalLEDStrip);
    FastLED.setBrightness(brightness);
    fill_solid(leds, NUM_LEDS, CRGB(0, 0, 0));
    FastLED.show();

#if DARTKEYBOARD_DISPLAY
    // Initialize the TFT display
    tft.initR(INITR_BLACKTAB);
    tft.setRotation(1);
    tft.fillScreen(ST77XX_BLACK);

    // Show the welcome screen
    welcomeScreen();
#endif
    fill_solid(leds, NUM_LEDS, CRGB(rDefault, gDefault, bDefault));
    FastLED.show();

    Serial.println(F("Setup complete."));
}
const size_t JSON_BUFFER_SIZE = 500;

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

    // Handle Serial commands
    while (Serial.available())
    {
        char inChar = Serial.read();
        if (inChar == '\n')
        {
            handleJSONCommand(serialBuffer);
            serialBuffer = "";
        }
        else
        {
            serialBuffer += inChar;
        }
    }

#if DARTKEYBOARD_BLE
    CommandLine command;
    if (commands && xQueueReceive(commands, &command, 0))
        handleJSONCommand(String(command.bytes));
#endif

    // Handle keypad events
    while (customKeypad.available())
    {
        keypadEvent e = customKeypad.read();
        if (e.bit.EVENT == KEY_JUST_PRESSED)
        {
            char key = (char)e.bit.KEY;
            Serial.println(key);
#if DARTKEYBOARD_BLE
            if (keyNotifications)
                keyNotifications->notify(reinterpret_cast<const uint8_t *>(&key), 1);
#endif

            for (int row = 0; row < ROWS; row++)
            {
                for (int col = 0; col < COLS; col++)
                {
                    if (keys[row][col] == key)
                    {
                        int ledNumber = row * COLS + col + 1;

                        if (ledNumber != DOUBLE_LED && ledNumber != TRIPLE_LED)
                            ledKeyNoBlanking(ledNumber, 255, 255, 255); // Highlight the key with white color
                    }
                }
            }
        }
        else if (e.bit.EVENT == KEY_JUST_RELEASED)
        {
            char key = (char)e.bit.KEY;
            for (int row = 0; row < ROWS; row++)
            {
                for (int col = 0; col < COLS; col++)
                {
                    if (keys[row][col] == key)
                    {
                        int ledNumber = row * COLS + col + 1;
                        if (ledNumber != DOUBLE_LED && ledNumber != TRIPLE_LED)
                            ledKeyNoBlanking(ledNumber, rDefault, gDefault, bDefault); // Highlight the key with white color
                    }
                }
            }
        }
    }

    if (ledState == BOOTING)
    {
        booting();
    }
    updateBlinkingLeds();
    FastLED.show();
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

/** Apply a USB or BLE JSON command. Display commands are ignored without a TFT. */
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
        FastLED.setBrightness(brightness);
        FastLED.show();
    }
    else if (strcmp(cmd, "c") == 0)
    {
        int r = doc["r"];
        int g = doc["g"];
        int b = doc["b"];
        fill_solid(leds, NUM_LEDS, CRGB(r, g, b));
        FastLED.show();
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
        FastLED.show();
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
