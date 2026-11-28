# Screenshot notes

These PNG files are **real browser captures of Dart Scorator**, not mockups or generated artwork. They use fictional players and sample results in an isolated demo installation. No production database or private player details were used.

Captured on **28 November 2026** from revision `d2bd2f9` with the Help links in this documentation update. Playwright used Chrome on Windows with an isolated Docker development stack and a fresh MariaDB database. The Vision service ran in simulation mode for both Vision captures.

| File | Scene | Capture size |
| --- | --- | --- |
| `home.png` | Match setup, selected players and a running tournament | 1440 × 960 |
| `x01-scoring.png` | Double-out 501 with a nine-darter still possible and a checkout route shown | 1440 × 960 |
| `cricket.png` | Standard Cricket with entered marks | 1440 × 960 |
| `connect-four.png` | 5 × 5 singles grid; claimed fields and a pending numbered field choice | 1440 × 960 |
| `around-the-world.png` | Two players with different progress around the board | 1440 × 960 |
| `phone-keypad.png` | Connected phone keypad during the 501 demo | 390 × 844 |
| `live-display.png` | Audience display following the same 501 demo | 1440 × 960 |
| `tournament-setup.png` | Basics step for a two-board event | 1440 × 960 |
| `tournament.png` | Eight-player single-elimination draw after starting the event | 1440 × 1758 |
| `tournament-board.png` | Board 1 match list, QR pairing and device information | 1440 × 1220 |
| `commentary.png` | Voice tab with an installed Piper voice and generated preview | 1440 × 960 |
| `vision-cameras.png` | Camera setup with three simulated USB camera views | 1440 × 960 |
| `vision.png` | Vision 3.1 live scoring test workspace in simulation | 1440 × 1380 |

The demo names are Alex, Jamie, Sam, Robin, Charlie, Taylor, Morgan and Casey. Scores went through the game's keypad input and the tournament was created and started through the app's controls.

The QR codes and localhost addresses in the board screenshot belong to the demo. **Do not scan screenshots to connect to your own game.** Open your installation and use its current board QR code instead. The localhost warning shown by the app is expected in this local demo.

To refresh the images, use a separate test installation, select the same game/format, and recreate an equivalent state through the app. A Connect Four grid is randomly generated; it need not match the old grid. Capture the actual interface, keep names fictional, keep e-mail fields blank and check that images contain no passwords or admin tokens. Wait for fonts, images and loading indicators to settle before capturing.

Do not use a live venue installation just to generate sample games. Check the pictures at phone width as well as full size, and keep the alternative text in the Markdown guide meaningful.
