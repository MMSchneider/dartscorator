# DartKeyboard on ESP32-S3

Create an Arduino sketch with an empty .ino file and put `dartKeyboard..cpp` alongside it. Keep the firmware in one .cpp file to avoid duplicate definitions. Use Arduino-ESP32 3.3.5, Adafruit Keypad, FastLED 3.10.10, ArduinoJson 6.21.5 and NimBLE-Arduino 2.3.6. For the TFT, install Adafruit GFX and the Adafruit ST7735 and ST7789 library.

Check your board schematic before wiring. The S3 example targets a DevKitC-1 with default SPI. Other ESP32 boards retain the original mapping.

| Connection | S3 GPIOs in order |
|---|---|
| Matrix rows | 16, 18, 21, 17 |
| Matrix columns | 5, 6, 7, 8, 9, 10, 14 |
| LED data | 1 |
| TFT CS, reset, DC | 15, 4, 2 |
| TFT MOSI, clock | 11, 12 |

Set the switches near the top of the file before compiling. Set `DARTKEYBOARD_DISPLAY` to 0 to omit TFT support. Set `DARTKEYBOARD_BLE` to 0 to omit Bluetooth. USB serial remains at 115200 baud. The LED driver retains the existing WS2811 setting.

## Connect over BLE

On the computer with the Bluetooth adapter, open the main scoring page on localhost or HTTPS in a browser with Web Bluetooth enabled. Choose **Menu → Connect BLE keypad** and select **DartKeyboard**. Use **Disconnect BLE keypad** to return to USB. Each page reload requires a new selection. The button is hidden on unsupported browsers and secondary games without hardware access. Browser support varies on Linux and Raspberry Pi OS. USB remains available across platforms.

The browser connects directly using Nordic UART. One-byte key notifications go to the scorer. Feedback uses newline-delimited UTF-8 JSON up to 512 bytes per line. A lost connection restores USB input and triggers retries every three seconds while the page is running. Missed presses are not replayed. Test by disconnecting USB data, cycling keypad power and checking that a press scores once after reconnection. Repeat after idle and host sleep. BLE does not require a passkey, so use it in a trusted environment.

## Firmware updates over Wi-Fi

OTA is off by default. Choose a partition scheme with two application slots large enough for the compiled image before the first USB upload. For an 8 MB board, use the 8 MB scheme with 3 MB application slots. Verify actual flash capacity first.

In the sketch directory create a private `keypad-secrets.h`. Keep it out of version control. Replace each placeholder and use a unique random upload password of at least 16 characters.

```cpp
#define KEYPAD_SSID "your-network"
#define KEYPAD_WIFI_PASSWORD "your-wifi-password"
#define OTA_PASSWORD "replace-me"
```

Set `DARTKEYBOARD_OTA` to 1 and flash once over USB. On the same trusted local network, select the **dartkeyboard** network port in Arduino IDE and enter the upload password. Keep power connected throughout the upload. The board restarts afterward. Keep USB available for recovery. Credentials are embedded in the binary, so keep compiled images private. Avoid exposing OTA to the internet.
