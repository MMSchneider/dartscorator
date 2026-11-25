# Dart Scorator

**Your darts night, on the big screen.**

Play on a real dartboard. Enter each dart on a phone, tablet or Dartkeypad, and let Dart Scorator keep the scores, suggest finishes and follow the competition. Run a quick match with friends or a tournament across up to four boards, with a live audience view on a TV or projector.

[How to play](docs/playing.md) · [Install with Docker](docs/docker-install.md) · [Install on Raspberry Pi](docs/install.md) · [Install on Linux](docs/linux-install.md) · [Install on macOS](docs/macos-install.md) · [Install on Windows](docs/windows-install.md) · [Vision setup](docs/vision-install.md) · [Tournament guide](docs/playing.md#tournaments) · [UX findings](ux.md)

![Real 501 scoring screen with Alex and Jamie playing](docs/images/x01-scoring.png)

*Real app screenshots with fictional players from a separate demonstration installation.*

## Make it a darts night

- **Play your way:** 301, 501 and 701, three Cricket variants, Connect Four darts, and Around the World.
- **Keep matches moving:** individual dart entry, automatic player changes, checkout suggestions, legs, sets, Undo and saved games you can resume.
- **Use the screen you have:** on-screen scoring buttons, a phone or tablet keypad, or a compatible physical Dartkeypad on the Pi.
- **Give the room a scoreboard:** large live scores, player highlights, celebrations and optional sound on a TV or projector.
- **Run an event:** five tournament formats, guests, seeding, round-specific match lengths and up to four boards within one tournament.
- **See your progress:** game history, player comparisons, averages, records, results and optional e-mail reports.
- **Make it yours:** scoreboard themes, event sounds, recorded score announcements and configurable display slides.
- **Keep your results:** database backup downloads and daily automatic backups on the production Pi installation.

Dart Scorator runs on your own server, with Raspberry Pi installation scripts included. Phones and audience screens connect through a browser on the same network. You enter the darts yourself; no camera or automatic dart detection is required.

## Choose a game

| Game | The aim |
| --- | --- |
| **301 / 501 / 701** | Count down to exactly zero. Choose Straight out or Double out and the match length. |
| **Cricket** | Close 20 through 15 and Bull. Race to close them, score for yourself, or give points to your opponents. |
| **Connect Four darts** | Hit targets to claim fields, then make a line of four across, down or diagonally. |
| **Around the World** | Hit 1 through 20 or 20 through 1 in order, with an optional Bull finish. Singles, doubles and triples each advance one step. |

![Cricket marks and scoring in a real game](docs/images/cricket.png)

![Connect Four darts grid and field selection](docs/images/connect-four.png)

New to darts? The [playing guide](docs/playing.md) explains singles, doubles, triples, busts, legs and sets with examples. It also explains the current limits of the selectable check-in and Bulls-out rules.

## From a friendly match to a tournament

Choose **single elimination**, **double elimination**, **round robin**, **groups + knock-out** or **Swiss system**. Add regular players or guests, review the draw, then send ready matches to the boards. Each board gets its own scoring page and paired keypad. Audience screens can follow a single board or the whole event.

![Friday Night Cup showing the tournament draw and board status](docs/images/tournament.png)

Tournaments support up to 32 players, depending on format: round robin supports up to 12. Tournament matches currently use **301, 501 or 701**. Cricket, Connect Four and Around the World are played as normal matches.

[Organise your first tournament →](docs/playing.md#tournaments)

## A phone in your hand. A scoreboard for the room.

Scan the keypad QR code, check whose turn it is and enter each dart. The main scoring page stays open while phones send the scores. Open **Live Display** on another screen so everybody can follow along.

<img src="docs/images/phone-keypad.png" alt="Phone keypad with score, dart numbers, Double, Triple, Undo and OK" width="300" />

![Audience live display following the match](docs/images/live-display.png)

A browser-based display works on another computer or suitable TV device. An optional [Fire TV app](FireTV/README.md) opens the app full-screen and adds remote-friendly display selection.

[Keypads](docs/playing.md#phone-and-hardware-keypads) · [Live view](docs/playing.md#live-view-on-a-tv-or-projector)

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
| Update or check backups | [Installation and maintenance](docs/install.md#updates-and-backups) |
| Use a phone or TV | [Keypads](docs/playing.md#phone-and-hardware-keypads) and [Live Display](docs/playing.md#live-view-on-a-tv-or-projector) |
| Configure and calibrate cameras | [Vision Phase 1](docs/vision-install.md) |
| Investigate a more technical Pi problem | [Pi installation reference](docs/raspberry-pi-install.md) and [Docker reference](docs/raspberry-pi-docker.md) |
| Understand or improve usability | [UX findings and observation log](ux.md) |

Created by Mike Schneider / dubmajor.de.
