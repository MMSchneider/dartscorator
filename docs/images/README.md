# Screenshot notes

These PNG files are **real browser captures of Dart Scorator**, not mockups or generated artwork. They use fictional players and sample results in an isolated demo installation. No production database or private player details were used.

Captured for the documentation on **6–7 November 2026**, from application revision `3f49df6` plus the Help/navigation changes in this documentation update. Tool: Playwright controlling the installed Google Chrome browser on macOS. A separate local PHP server and MariaDB container ran the application. Browser automation was temporary and is not required by the app.

| File | Scene | Capture size |
| --- | --- | --- |
| `home.png` | Match setup and selected players | 1440 × 960 |
| `x01-scoring.png` | 501, two players, Double out, partway through play | 1440 × 960 |
| `cricket.png` | Standard Cricket with entered marks | 1440 × 960 |
| `connect-four.png` | 5 × 5 singles grid; claimed fields and a pending numbered field choice | 1440 × 960 |
| `phone-keypad.png` | Connected phone keypad during the 501 demo | 390 × 844 |
| `live-display.png` | Audience display following the same 501 demo | 1440 × 960 |
| `tournament-setup.png` | Basics step, eight-player event planned for two boards | 1440 × 1000 |
| `tournament.png` | Eight-player single-elimination draw with a sample manually entered result | 1440 pixels wide; captured through the end of the draw |
| `tournament-board.png` | Board 1 match list, QR pairing and device information | 1440 × 1240 |

The demo names are Alex, Jamie, Sam, Robin, Charlie, Taylor, Morgan and Casey. Scores were entered through the real game input logic; a real browser-keypad button was also verified against the scorer. Tournament creation and sample result entry used the application's controls. The screenshots have not had their UI text or scores painted over.

The QR codes and localhost addresses in the board screenshot belong to the demo. **Do not scan screenshots to connect to your own game.** Open your installation and use its current board QR code instead. The localhost warning shown by the app is expected in this local demo.

To refresh the images, use a separate test installation, select the same game/format, and recreate an equivalent state through the app. A Connect Four grid is randomly generated; it need not match the old grid. Capture the actual interface, keep names fictional, keep e-mail fields blank and check that images contain no passwords or admin tokens. Wait for fonts, images and loading indicators to settle before capturing.

Do not use a live venue installation just to generate sample games. Check the pictures at phone width as well as full size, and keep the alternative text in the Markdown guide meaningful.
