# DartKeyboard on ESP32-S3 and classic ESP32

Building a new keypad? Follow the [row, column and diode soldering guide](SOLDERING.md) before connecting the ESP32-S3.

## Reset automatic scoring

Starting with firmware **1.1.4**, hold Double and Triple together for two seconds to send one **S** command. Remove the darts first. Release both keys before repeating. Releasing either early cancels the chord. A single multiplier is sent on release or immediately before another scoring key. Use a [diode-equipped matrix](SOLDERING.md) for simultaneous key presses.

The main scorer or solo training must have automatic scoring active and a compatible local provider. Wait for **Ready** and check the displayed score. This command preserves recorded darts. Upgrade the USB bridge with the host for wired keypads. WLAN and Bluetooth also carry the command. Older firmware can use the on-screen button.

## Firmware versions and downloads

Open **Settings → Keypad** and choose **Check for updates** beside a connected device. Bluetooth keypads report their version during **Start test**. For USB use the current serial bridge. An unknown version means the device has not reported one. Older WLAN firmware that reports its exact target can still request the latest matching build. If the target is unknown, identify the module, display, wiring and partition layout before updating by USB.

The [GitHub firmware folder](https://github.com/MMSchneider/dartscorator/tree/keypad-firmware/firmware) contains versioned application images, build sources and SHA-256 checksums in `latest.json`. Settings checks the target, version, chip ID, application header and checksum before starting an installation. Download verification requires localhost or HTTPS. USB downloads contain only the application. Do not write one at address zero. Use PlatformIO for a blank board or custom partition layout. For a manual flash outside Settings, verify the active slot first.

### Install a published update

1. On the computer running DartScorator, open **Settings → Keypad** through localhost in Chrome or Edge. Release the keypad in the scoring menu.
2. Select **Check for updates** on its card. A newer release for the exact reported model enables **Install via USB** or **Install via WLAN** on supported connections. If the installed version is unknown, only a download is offered. Bluetooth does not support flashing.
3. For USB, use the USB-to-UART connector and select **Choose USB port** after verification. Check the name and hardware ID before confirming. Settings checks the physical chip, flash size, MAC and partition table. Standard two-slot boards receive the image in the inactive slot before the boot selection changes. Older single-slot classic boards require the migration below.
4. Keep power connected. Wait for the keypad to restart and report the new version. For offline installation of a trusted application image, expand **Install from file** and choose a transport.

The direct USB installer requires an app build with this feature. Older builds may show **Download for USB** instead.

| Release target | PlatformIO environment | Hardware |
| --- | --- | --- |
| DartKeyboard-S3-LED | keypad-s3 | ESP32-S3 N16R8 without TFT |
| DartKeyboard-S3-TFT | keypad-s3-tft | ESP32-S3 N16R8 with ST7735 |
| DartKeyboard-Classic-TFT | keypad-classic-tft | ESP32 4 MB with ST7735 and BLE |
| DartKeyboard-Classic-USB-WLAN | keypad-classic-usb-wlan | ESP32 4 MB with ST7735, BLE disabled |

To publish, increase `KEYPAD_VERSION` in `dartKeyboard..cpp` using major.minor.patch. Build all four environments with PlatformIO. From the app repository root run `node scripts/package-keypad-firmware.cjs /path/to/keypad-firmware-checkout` against a separate checkout of the firmware branch. Review and commit the new folder and catalog together. Keep prior versions intact.

## Classic ESP32 with ST7735 display

For the ESP32-D0WD-V3 with 4 MB flash choose one of these builds.

- `pio run -e keypad-classic-usb-wlan` supports USB serial at 115200 baud and optional WLAN pairing. An unpaired keypad uses USB only. Bluetooth is disabled.
- `pio run -e keypad-classic-tft` also supports Bluetooth.

Both use the original keypad rows 16/22/21/17, columns 12/14/32/33/25/26/27, WS2812 data 13, and ST7735 black-tab SPI display (CS 15, reset 4, DC 2, MOSI 23, SCK 18). Verify the wiring and panel before installing. The serial adapter and ESP chip ID alone cannot identify the display.

Both classic builds from 1.1.0 use two 0x1F0000-byte application slots on 4 MB flash. Back up the full flash before installation. For a new board, use PlatformIO or flash the matching combined `firmware.factory.bin` at address `0x0`.

### Upgrade an existing classic keypad

1. On the server computer open Settings through localhost in Chrome or Edge. Release the keypad in the scoring menu. Connect its USB data cable and add its serial port if needed.
2. On the keypad card choose **Check for updates → Install via USB**. Alternatively use **Install from file → Install via USB** with the trusted **application** `firmware.bin` from the exact classic environment above, version 1.1.0 or later. A factory image will be rejected. Check the name and select the corresponding port.
3. Confirm only after making a backup. The browser checks the application digest, model, physical MAC, flash size and old `huge_app.csv` table. It replaces the running application, resets the boot slot and installs the dual-slot table. This repurposes the old filesystem space and preserves NVS and the bootloader. Keep power connected. An interrupted migration can require PlatformIO recovery.
4. Wait for the new version to appear. If WLAN is offline or the update button is missing, pair again via USB to refresh the credentials and update key. Use **Install via WLAN** for subsequent application updates.

The browser uses the unmodified Apache-2.0 `esptool-js@0.8.0` npm bundle in `js/lib/esptool.js`. Its third-party notices are in `js/lib/esptool.LICENSE.txt`.

### Adjust LEDs and input

Settings groups the USB port and paired WLAN entry by hardware ID. Release the keypad before changing lighting or its preferred link. **Save changes** applies the sliders and idle colour. Brightness controls the LEDs, independently of the TFT backlight. Firmware 1.1.0 saves the intensity, colour and connection preference in NVS. On older builds and during Bluetooth tests, LED changes last until restart. Debounce filters repeated presses of the same key on the host. Start at 0 ms.

When both links are online, select **USB serial** or **WLAN** as the preferred connection. A healthy serial bridge takes over if WLAN drops. The game follows the active link automatically. The bridges exchange `DS:panel:<0–255>:<decimal RGB>:<usb|wlan>` with the device for saved controls. The reported link shows which connection is currently active.

### Checking key highlights

The keypad composes one LED frame after each scan. A held key stays white until release, even if the scorer resets its blink indicators. Releasing it reveals the latest game colour. Double and Triple use the scorer’s blink pattern. The bottom-row pairs L/M and P/Q each share a lamp. A single key should never light a second lamp during ordinary play.

In 1.1.3 the classic ESP32 uses SPI2 DMA on GPIO13 for the WS2812 chain. The TFT stays on SPI3. Each frame has 26 GRB pixels with 320 microseconds of low signal at each end. No rewiring is needed. The S3 PlatformIO profiles request RMT DMA for the short strip on GPIO1. For an S3 Arduino build, pass `-DFL_RMT5_DMA_AUTO=0` to the FastLED library build as well as the sketch to match PlatformIO. The physical pixel order and saved brightness settings are unchanged.

Run `bash tests/scripts/keypad_led_test.sh` from the repository root with a C++17 compiler to check the frame logic and decode the classic DMA buffer. To check the actual LED signal on a board:

1. Wait for the connection flashes to end. In **Settings → Keypad**, start the key test. Start with key 7 (the first LED) and OK (the last). Check that 18 lights 18 alone and Undo lights Undo alone. Hold 1, 10 and 20 individually for two seconds each, then alternate them rapidly. Check for one event per press and watch the neighbouring lamps on press and release.
2. Repeat in a local game while the display updates. Test Double and Triple separately. Check that normal game feedback resumes after release.
3. Compare USB and the paired wireless connection using the same brightness, supply and cable. If unexpected flashes remain, record the target, version, connection and whether the same neighbours always flash. A frame test cannot verify the electrical signal.

## Connection signals and recovery

The full keypad pulses amber while trying to reach the configured WLAN server. Three flashes indicate the active route. Green means the server accepted the keypad, blue means USB serial is ready, and purple means Bluetooth subscribed on a BLE build. A keypress ends the connected animation early. Blue alone does not confirm a game has selected the keypad.

### USB while a paired server is offline

Starting with 1.1.1, a separate task handles Wi-Fi and WebSocket retries. A connection timeout no longer pauses key scanning, USB probes or LED feedback. The keypad discards wireless keys older than 250 ms before sending and never forwards them to a new connection. No pairing reset is needed for USB fallback.

To check recovery, leave the access point on, stop the paired scorer and connect a USB bridge. Press keys throughout at least three retry cycles (30 seconds). Verify that the bridge receives each press once and that the LEDs respond during reconnects. Restart the scorer and check that no previous key is replayed. With USB preferred, stop the bridge and allow 15 seconds for the authenticated wireless link to take over.

### Using two wired keypads

1. In **Settings → Keypad**, use **Add USB keypad** once for each serial adapter. The bridge remembers each port independently. Switching between the UART and native USB sockets on an S3 changes the adapter identity. Add the new adapter if needed.
2. Check both hardware IDs and press a key on each device. An open port alone does not confirm that firmware is responding. Give the keypads distinct names and choose the intended keypad in each scoring menu.
3. Under **Hardware keypads**, tick each device you want to use. The scorer matches USB and WLAN by hardware ID and groups connections with the same configured name. Use a distinct name per physical keypad, including its Bluetooth alias.

By default, starting with firmware 1.0.1, a bridge probe or serial feedback command gives USB priority for scoring and feedback even when WLAN is healthy. The bridge sends `DS?link` every five seconds. Firmware replies with `DS:fw:<target>:<version>` and `DS:link:<hardware ID>:<route>`. A paired keypad retains the existing `fallback` label for USB so older scorers can follow it. WLAN stays connected for administration and updates. After 15 seconds without serial traffic from the bridge, the paired keypad resumes WLAN scoring. USB power alone does not select serial.

## PlatformIO · ESP32-S3 N16R8

Open this directory in PlatformIO. The default `keypad-s3` environment targets the displayless N16R8 with 16 MB quad flash, 8 MB octal PSRAM and two 0x640000-byte application slots. Use `keypad-s3-tft` for the ST7735. The pioarduino stable platform was tested at 61.4.0 with Arduino-ESP32 4.0.0. Verify the module before flashing. Changing the partition table can replace existing firmware and data, so back up an already-used board first.

For a displayless S3 with WS2812 LEDs on GPIO 1, use `keypad-s3-ws2812` in the commands below. For version 1.1.2, download `DartKeyboard-S3-LED-WS2812-1.1.2.bin` from the `keypad-firmware` branch under `firmware/1.1.2/` and use **Install from file**. This optional build shares the S3 LED target ID. A standard S3 LED update restores WS2811 timing.

Use the USB-to-UART connector (often marked UART or COM) for the first upload and recovery. The native USB OTG connector uses USB CDC device mode. The PlatformIO builds accept serial setup on either port and do not implement USB host mode. Connect one data cable at a time. Close serial monitors and release any bridge holding the port.

```sh
pio device list
pio run -e keypad-s3
pio run -e keypad-s3 -t upload
```

With several boards attached, add `--upload-port PORT` to select the intended device. If auto-reset fails, hold BOOT, tap RESET and release BOOT before retrying. Serial speed is 115200 baud.

## Update a paired keypad from Settings

1. Install the two-slot PlatformIO build over USB once. Pair through **Settings → Keypad**. Repeat USB pairing for an older profile created before firmware updates were supported. Pairing supplies an independent firmware authorization key over the cable. Keep the host registry and device flash private.
2. On the server computer, open Settings through localhost in Chrome or Edge. Release the keypad in its game's menu. Check the name and ID, then choose **Check for updates** and **Install via WLAN** when available. Skip to step 4 for GitHub updates.
3. For a local build choose **Install from file → Install via WLAN** and select `.pio/build/keypad-s3/firmware.bin` (or the TFT environment's equivalent). Only an application image fits this workflow. The factory file, bootloader and partition table are for wired installation. Choose trusted builds only.
4. Keep power connected. The host authenticates the image digest, size and one-time device challenge using HMAC-SHA256. The keypad verifies the SHA-256 digest before switching slots. A partial transfer leaves the current application selected. Wait for the keypad to reconnect. Use USB recovery if a completed image fails to boot.

## Arduino IDE alternative

Create an Arduino sketch with an empty .ino file and put `dartKeyboard..cpp` alongside it. Keep the firmware in one .cpp file to avoid duplicate definitions. The displayless ESP32-S3 build with WLAN, BLE and USB compiled with Arduino-ESP32 4.0.0, Adafruit Keypad 1.3.2, FastLED 3.10.10, ArduinoJson 6.21.5 and NimBLE-Arduino 2.6.0. The earlier NimBLE-Arduino 2.3.6 pairing with Arduino-ESP32 3.3.5 should not be mixed with core 4.0.0. For the TFT, install Adafruit GFX and the Adafruit ST7735 and ST7789 library.

Check your board schematic before wiring. The S3 example targets a DevKitC-1 with default SPI. Other ESP32 boards retain the original mapping.

| Connection | S3 GPIOs in order |
|---|---|
| Matrix rows | 16, 18, 21, 17 |
| Matrix columns | 5, 6, 7, 8, 9, 10, 14 |
| External keypad LED data | 1 |
| Onboard WS2812 (off at boot) | Reserve 48 and 38 for the two DevKitC-1 revisions |
| TFT CS, reset, DC | 15, 4, 2 |
| TFT MOSI, clock | 11, 12 |

Set the switches near the top of the file before compiling. Set `DARTKEYBOARD_DISPLAY` to 0 to omit TFT support. Set `DARTKEYBOARD_BLE` to 0 to omit Bluetooth. USB serial remains at 115200 baud. Standard S3 builds retain WS2811 timing. The classic board uses WS2812B timing. Idle colors stay latched until a pixel or brightness changes.

## Pairing an ESP32-S3 over WLAN

Install **WebSockets by Markus Sattler (Links2004) 2.7.2** in Arduino Library Manager. WLAN is enabled by default on S3. For Settings updates on N16R8 select the default 16 MB partition layout and enable `DARTKEYBOARD_WLAN_UPDATE` with Arduino-ESP32 4.0.0. Huge APP has no second slot. Set `DARTKEYBOARD_DISPLAY=0` for a displayless keypad. For a smaller WLAN + USB build set `DARTKEYBOARD_BLE=0`. Set `DARTKEYBOARD_WLAN=0` to build without the WebSockets library. Existing unpaired keypads keep USB and optional BLE operation.

1. Run the native app with LAN access enabled. The keypad needs the public HTTP listener reachable over Wi-Fi. For development set `DARTSCORATOR_PUBLIC_WEB=1` and `DARTSCORATOR_CORE_HOST=0.0.0.0` on a trusted LAN. Allow the public port through the firewall and use a stable LAN address (for example a DHCP reservation).
2. On the server computer, open **http://localhost:PORT/settings.html** in desktop Chrome or Edge, replacing PORT with the app port. Choose **Keypad → Set up a keypad**. Close Arduino Serial Monitor. Connect the keypad with a data cable, choose the USB port, and check its 12-character hardware ID. For native S3 USB, enable **USB CDC On Boot** when flashing so the sketch can use the data port. The bridge releases adapters with matching USB vendor and product IDs during setup. Identical adapters pause together. Without USB metadata all ports pause.
3. Enter a recognizable name, confirm the server's LAN address and enter the 2.4 GHz network name and password. Select **Save and verify WLAN**. Wi-Fi credentials go straight over USB to ESP32 flash. Wait for the keypad to restart and authenticate before removing USB data. It still needs power. Repeat per keypad. If verification fails, check the address, network isolation and password, then repeat setup.
4. **Settings → Keypad** shows names, IDs, online status and scoring channels. The main game prefers a single online keypad. For a tournament, select the named keypad in each scoring screen's **Menu**. The browser remembers the choices per channel. Clear a device’s checkbox before moving it to another screen.

Use a trusted private network. The device uses plain WebSocket on the app port. A random device token travels over this connection, so a network observer could reuse it. The server stores its digest, the name and the separate firmware authorization key in `DARTS_DATA_DIR/wlan-keypads.json`, outside the game database. Keep that file for upgrades. Setup requires local loopback access. The device stores its profile in NVS. A new profile replaces the prior profile immediately, even if the new network is unavailable.

The server checks liveness every 15 seconds and drops stale sockets after 45–60 seconds without a pong. The keypad retries WLAN in the background. Throws are never replayed after reconnection or sent over multiple routes. Check the online state after an outage and enter missed throws manually. To remove the saved WLAN profile and re-enable BLE on supported builds use the USB wizard's **Restore USB / BLE** button, then **Forget** the unassigned entry to revoke server access. Forget alone cannot erase a remote device.

For hardware acceptance, pair two units, leave them idle, then press one key on each and verify one throw on the intended board. Cycle power and restart the access point. Confirm that assignments and LED feedback return and that no stale throws appear.

## Connect over BLE

In a browser with Web Bluetooth on localhost or HTTPS, choose **Pair Bluetooth keypad** from the game menu, or **Add Bluetooth keypad** in Settings. Select the matching DartKeyboard suffix. Bluetooth aliases and debounce intervals belong to this browser. Automatic reconnection after a page reload depends on the browser retaining device permission and supporting device enumeration. You may need to select the keypad again. Clear its checkbox under **Hardware keypads** to release it.

The browser connects directly using Nordic UART. One-byte key notifications go to the scorer. Feedback uses newline-delimited UTF-8 JSON up to 512 bytes per line. While subscribed, current firmware suppresses duplicate serial input. A lost connection triggers Bluetooth retries every three seconds while the page is running. Missed presses are not replayed. Test by disconnecting USB data, cycling keypad power and checking that a press scores once after reconnection. Repeat after idle and host sleep. BLE does not require a passkey, so use it in a trusted environment.

## Optional Arduino IDE network upload

The separate ArduinoOTA service is off by default. It is independent of Settings updates. Choose a partition scheme with two application slots large enough for the compiled image before the first USB upload. For an 8 MB board, use the 8 MB scheme with 3 MB application slots. Verify actual flash capacity first.

In the sketch directory create a private `keypad-secrets.h`. Keep it out of version control. Replace each placeholder and use a unique random upload password of at least 16 characters.

```cpp
#define KEYPAD_SSID "your-network"
#define KEYPAD_WIFI_PASSWORD "your-wifi-password"
#define OTA_PASSWORD "replace-me"
```

Set `DARTKEYBOARD_OTA` to 1 and flash once over USB. On the same trusted local network, select the **dartkeyboard** network port in Arduino IDE and enter the upload password. Keep power connected throughout the upload. The board restarts afterward. Keep USB available for recovery. Credentials are embedded in the binary, so keep compiled images private. Avoid exposing OTA to the internet.
