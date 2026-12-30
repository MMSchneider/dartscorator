# DartScorator keypad firmware

[Latest release · 1.1.1](firmware/1.1.1/) · [Installation guide](firmware/1.1.1/README.md) · [Versions and SHA-256 checksums](firmware/latest.json) · [Earlier builds](firmware/)

Version 1.1.1 keeps scanning keys during Wi-Fi retries. It includes saved LED brightness, idle colour and connection preference. Select **Settings → Keypad → Check for updates** in DartScorator to find the image for your keypad.

| Model | Firmware |
| --- | --- |
| ESP32-S3 without TFT | [S3 LED](firmware/1.1.1/DartKeyboard-S3-LED-1.1.1.bin) |
| ESP32-S3 with ST7735 | [S3 TFT](firmware/1.1.1/DartKeyboard-S3-TFT-1.1.1.bin) |
| Classic ESP32 with ST7735 and BLE | [Classic TFT](firmware/1.1.1/DartKeyboard-Classic-TFT-1.1.1.bin) |
| Classic ESP32 with ST7735, USB and WLAN only | [Classic USB/WLAN](firmware/1.1.1/DartKeyboard-Classic-USB-WLAN-1.1.1.bin) |

**Back up older classic boards before the one-time USB upgrade.** Moving from the old single-slot layout to two slots replaces the filesystem. Use the exact hardware variant. The files are application images. Never flash them at address zero.

The [DartScorator application](https://github.com/MMSchneider/dartscorator) is maintained separately. This branch contains only keypad releases.
