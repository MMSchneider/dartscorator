# Dart Scorator
[![License: GPLv3](docs/images/license-gplv3.svg)](LICENSE)

**Your darts night, on the big screen.**

Play on a real dartboard. Enter each dart on a phone, tablet or Dartkeypad, and let Dart Scorator keep the scores, suggest finishes and follow the competition. Run a quick match with friends or a tournament across up to four boards, with a live audience view on a TV or projector. Add spoken match commentary or try experimental camera recognition.

[How to play](docs/playing.md) · [Install with Docker](docs/docker-install.md) · [Install on Raspberry Pi](docs/install.md) · [Install on Linux](docs/linux-install.md) · [Install on macOS](docs/macos-install.md) · [Install on Windows](docs/windows-install.md) · [Vision](#camera-recognition-with-vision) · [Commentary](#dynamic-commentary)

![Real 501 scoring screen with Alex and Jamie playing](docs/images/x01-scoring.png)

*Screenshots from the current source with fictional players in a separate demo installation.*

## Make it a darts night

- **Play your way:** 301, 501 and 701, three Cricket variants, Connect Four darts, Around the World, and the card game Dart Royale.
- **Keep matches moving:** individual dart entry, automatic player changes, checkout suggestions, legs, sets, Undo and saved games you can resume.
- **Use the screen you have:** on-screen scoring buttons, a phone or tablet keypad, or a compatible hardware Dartkeypad.
- **Give the room a scoreboard:** large live scores, visit details, checkout routes, perfect-leg indicators (6, 9 or 12 darts) in straight-in, double-out 301, 501 and 701, celebrations and optional sound on a TV or projector.
- **Run an event:** five tournament formats, guests, seeding, round-specific match lengths and up to four boards within one tournament.
- **See your progress:** game history, player comparisons, averages, records, results and optional e-mail reports.
- **Make it yours:** scoreboard themes, custom WAVs, recorded or locally generated score announcements, and configurable display slides.
- **Keep your results:** downloadable backups of the database, saved settings and custom sounds. Packaged installations also schedule daily backups.

Dart Scorator runs on your own server. Phones and audience screens connect through a browser on the same network. Manual scoring works without cameras or a hardware keypad.

The interface defaults to English. To switch to German, open **Settings → General → App language** and select **Deutsch**.

## Choose a game

| Game | The aim |
| --- | --- |
| **301 / 501 / 701** | Count down to exactly zero. Choose Straight out or Double out and the match length. |
| **Cricket** | Close 20 through 15 and Bull. Race to close them, score for yourself, or give points to your opponents. |
| **Connect Four darts** | Hit targets to claim fields, then make a line of four across, down or diagonally. |
| **Around the World** | Hit 1 through 20 or 20 through 1 in order, with an optional Bull finish. Singles, doubles and triples each advance one step. |
| **Dart Royale** | Draw cards, build a pot with every hit and bank it before a card takes it away. Steal, duel and gamble against your friends. See [docs/royale.md](docs/royale.md). |

![Cricket marks and scoring in a real game](docs/images/cricket.png)

![Connect Four darts grid and field selection](docs/images/connect-four.png)

![Around the World showing the next target and each player's progress](docs/images/around-the-world.png)

New to darts? The [playing guide](docs/playing.md) explains singles, doubles, triples, busts, legs and sets with examples. It also explains the current limits of the selectable check-in and Bulls-out rules.

## From a friendly match to a tournament

Choose **single elimination**, **double elimination**, **round robin**, **groups + knock-out** or **Swiss system**. Add regular players or guests, review the draw, then send ready matches to the boards. Each board gets its own scoring page and paired keypad. Audience screens can follow a single board or the whole event.

![Friday Night Cup showing the tournament draw and board status](docs/images/tournament.png)

Tournaments support up to 32 players, depending on format: round robin supports up to 12. Tournament matches currently use **301, 501 or 701**. Cricket, Connect Four, Around the World and Dart Royale are played as normal matches.

[Organise your first tournament →](docs/playing.md#tournaments)

## A phone in your hand. A scoreboard for the room.

Scan the keypad QR code, check whose turn it is and enter each dart. The main scoring page stays open while phones send the scores. Open **Live Display** on another screen so everybody can follow along.

<img src="docs/images/phone-keypad.png" alt="Phone keypad with score, dart numbers, Double, Triple, Undo and OK" width="300" />

![Audience live display following the match](docs/images/live-display.png)

A browser-based display works on another computer or suitable TV device. An optional [Fire TV app](FireTV/README.md) opens the app full-screen and adds remote-friendly display selection.

[Keypads](docs/playing.md#phone-and-hardware-keypads) · [Live view](docs/playing.md#live-view-on-a-tv-or-projector)

## Dynamic commentary

Hear remarks about big visits, checkouts, streaks and match events alongside the regular score caller. Choose English or German, a local Piper or Kokoro voice, how often to hear remarks, and whether to use player names. You can override those choices for a normal match and prepare common phrases before play.

![Dynamic Commentary voice settings with language, provider and preview controls](docs/images/commentary.png)

[Set up commentary and preview a voice →](docs/playing.md#dynamic-commentary)

## Camera recognition with Vision

Vision 3 on native Linux learns from X01 scores without a training pack. To retrain the dart-tip detector separately, follow the [private detector training pack installation guide](vision3/README.md#install-the-private-detector-training-pack).

Vision 3.1 is an experimental workspace for up to three supported cameras. Linux and Raspberry Pi use V4L2 drivers, and the Windows installer offers DirectShow capture or simulated cameras. Vision brings together camera setup, board calibration, a live scoring test and diagnostics. Compare each camera's guess against the board, then accept, correct or reject proposed hits in the test. The test leaves your match scores untouched. OpenCV runs locally and optional local AI models can assist calibration and tip detection.

![Vision live scoring test with the combined board and camera review controls in simulation](docs/images/vision.png)

*Live scoring test with simulated cameras.*

[Try Vision](docs/playing.md#vision-camera-setup-and-scoring-tests) · [Install and connect cameras](docs/vision-install.md)

## Get started

**Already installed?** Open the app, choose **Add / Edit Players**, select your players and press **Start Game**. The **Help** button opens the illustrated guide inside the app. Help from a scoring screen opens separately so the game can stay open.

**Starting with a blank Raspberry Pi?** Follow [Install from scratch](docs/install.md). For a computer, see the installation guides for [Linux](docs/linux-install.md), [macOS](docs/macos-install.md), or [Windows](docs/windows-install.md). You do not need a physical Dartkeypad to get started.

**Working on the code?** Use the [development guide](docs/development.md) for local Docker setup, tests and documentation maintenance. The normal desktop development setup has different hardware and automatic-backup support from the production Pi setup.

## Find your way around

| I want to… | Read this |
| --- | --- |
| Learn the games and scoring buttons | [Playing guide](docs/playing.md) |
| Run a tournament | [Tournament walkthrough](docs/playing.md#tournaments) |
| Install on a new Pi | [Installation from scratch](docs/install.md) |
| Run a prebuilt release with Docker Compose | [Docker installation](docs/docker-install.md) |
| Install on Ubuntu, Linux Mint or Debian | [Linux installation](docs/linux-install.md) |
| Install on macOS | [macOS installation](docs/macos-install.md) |
| Install on Windows | [Windows installation](docs/windows-install.md) |
| Update or check backups | [Update instructions by installation type](docs/playing.md#update-your-installation) |
| Use a phone or TV | [Keypads](docs/playing.md#phone-and-hardware-keypads) and [Live Display](docs/playing.md#live-view-on-a-tv-or-projector) |
| Set up a commentary voice or camera | [Dynamic Commentary](docs/playing.md#dynamic-commentary) and [Vision installation](docs/vision-install.md) |
| Investigate a more technical Pi problem | [Pi installation reference](docs/raspberry-pi-install.md) and [Docker reference](docs/raspberry-pi-docker.md) |
| Understand or improve usability | [UX findings and observation log](ux.md) |

## License

Created by Mike Schneider / [dubmajor.de](https://dubmajor.de).

Copyright © 2026 Mike Schneider

Dart Scorator is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [GNU General Public License](LICENSE) for more details.
