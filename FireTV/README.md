# DartScorator for Amazon Fire TV and Fire tablets

A small native Android kiosk app that opens the existing DartScorator web application in a fullscreen WebView. It targets Android SDK 35, supports Android 6.0+ (API 23), and is compatible with Amazon Fire TV and Fire tablets.

## Features

- Starts at `http://dartscorator.local/display.html` in immersive fullscreen.
- Lets you choose Display (`display.html`), Keypad (`keypad.html`), or the Full app (`index.html`) as the startup page.
- Supports touch and remote control, and follows the device orientation on tablets.
- Provides a choice between `dartscorator.local` and a configured IP address.
- Accepts HTTP/HTTPS IP addresses and hostnames such as `http://dartscorator.local`.
- JavaScript, DOM storage, cookies, WebSockets, and HTML5 media are enabled.
- Automatically retries a failed connection every five seconds.
- Includes remote-friendly loading, error, retry, and settings screens.
- Keeps the screen awake and uses only the `INTERNET` permission.
- Contains no analytics, ads, trackers, or external runtime services.
- Uses the project's `public/dartscorator_icon.png` artwork as the launcher icon.

## Remote controls

- **D-pad:** move focus in DartScorator and in app screens.
- **OK:** on the Live Display, open the display selector (normal board, running tournament, or tournament board). Within the selector, select the focused action. Hold for about one second to open server settings.
- **Menu:** open server and startup-page settings directly.
- **Back:** navigate WebView history; from the first page it opens server settings. In settings it returns to DartScorator.
- **Fire tablet:** tap the native gear button at the bottom-right of the Display page to open or confirm the same selector as the remote's OK button. Hold it to open settings.

The server address is syntax-checked and contacted before it can be saved. Normal trusted HTTPS certificates are supported; invalid or self-signed certificates are rejected for safety.

The display selection is remembered on this Fire TV. If the selected tournament stops running, the display returns to the normal board. Failed tournament-list requests leave the current view unchanged. Deploy the updated `display.html`, `js/displayRemoteMenu.js`, `js/displayAudio.js`, `js/display.js`, `js/displayTournament.js`, and `css/displayMenu.css` to the web server along with the APK update.

## TV audio

In the web application's **Settings > Sounds**, enable **Also play on the display** and choose a nonzero volume. Use **Recorded** score announcements and select the event WAV sounds you want. Every new sound event is fetched from the server and played through the TV's audio output. Tournament overview sounds from multiple boards are queued to avoid overlapping announcements; individual-board views play only that board.

Press OK on the TV and select **Test TV audio** to play a local test tone. If the tone works but game sounds do not, check **Also play on the display**, the score announcement selection, and whether the sound files exist on the server. Existing events are intentionally not replayed when opening a display. This plays recorded announcements/event sounds; it does not capture or stream arbitrary Raspberry Pi system audio or AI voice output.

## Build on Windows

Run from PowerShell, Command Prompt, or the VS Code terminal:

```bat
cd FireTV
build.bat
```

The script looks for JDK 17 and Android SDK 35. When absent, it downloads a project-local Eclipse Temurin JDK 17, Android command-line tools, SDK Platform 35, Build Tools 35.0.0, and Gradle 8.7. Downloads are cached under `.tooling/` and are not committed.

## Build on Linux or macOS

Install JDK 17 and the Android SDK command-line tools, set `ANDROID_HOME` (or `ANDROID_SDK_ROOT`), then run:

```sh
cd FireTV
./build.sh
```

The script installs SDK Platform 35 and Build Tools 35.0.0 through `sdkmanager` if the command-line tools are already present.

## Output

The installable debug APK is copied to:

```text
dist/DartScorator-FireTV.apk
```

## Install on Fire TV with ADB

1. On Fire TV, open **Settings > My Fire TV > About**, select the device name seven times to enable Developer Options.
2. Open **Settings > My Fire TV > Developer Options** and enable **ADB Debugging** and **Install unknown apps** as applicable.
3. Find the Fire TV IP address under **Settings > My Fire TV > About > Network**.
4. From a computer on the same network, run:

```sh
adb connect FIRE_TV_IP:5555
adb install -r dist/DartScorator-FireTV.apk
```

On Windows, when using the SDK downloaded by `build.bat`, run these commands from the repository root instead:

```powershell
.\FireTV\.tooling\android-sdk\platform-tools\adb.exe connect FIRE_TV_IP:5555
.\FireTV\.tooling\android-sdk\platform-tools\adb.exe install -r .\FireTV\dist\DartScorator-FireTV.apk
```

Confirm the debugging authorization prompt on the television. Launch **DartScorator** from the Fire TV Apps list.

The same APK can be installed on a Fire tablet. Enable Developer Options and USB debugging, connect the tablet over USB or ADB, install the APK, and launch **DartScorator** from the Apps screen. Touch input works throughout the selected web page, and the app follows portrait or landscape orientation.

To view logs during troubleshooting:

```sh
adb logcat | findstr /i dartscorator
```

On Linux/macOS, replace `findstr` with `grep -i`.

## VS Code

Open the `FireTV` folder or the repository root. The project uses the standard Gradle layout and works with Java/Gradle extensions, but Android Studio is not required for command-line builds. Use `build.bat` from the integrated terminal on Windows.
