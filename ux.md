# Human interaction findings

This is a living record of how people find their way around Dart Scorator, enter scores and recover from mistakes. It is for improving the app, not for blaming a player who gets stuck.

**Review dates:** 6–7 November 2026. **Basis:** source inspection and a browser walkthrough of the real app with fictional demo players. This is an initial expert review, not a user study. No claims below come from interviews, measured task-completion rates or physical dartboard/TV testing unless explicitly recorded later.

Player instructions are in [How to play](docs/playing.md). New setup instructions are in [Install from scratch](docs/install.md).

## Who we are designing for

| Person | What they need in the moment |
| --- | --- |
| A new player | Start a short game, know whose turn it is and enter a dart without learning the system first. |
| The person entering scores | Clear feedback, fast entry and an obvious way to correct a mistake. |
| A tournament organiser | Set up a fair draw, identify each board and recover from a stopped scoring device. |
| A spectator | Read scores from a distance without seeing controls meant for the scorer. |
| The person looking after the Pi | Know whether updates and backups worked without reading technical logs. |

## Active findings and follow-up

“Observed” means visible in the app or verified in code. “Risk” is a reason to investigate, not a claim that a particular user failed. A finding moves to the completion log at the end only after its stated implementation can be verified. Follow-up research may remain useful without keeping an implemented issue open.

| ID | Evidence and observation | Why it matters | Follow-up | Status |
| --- | --- | --- | --- | --- |
| UX-05 | Connect Four changes from dart entry to **SELECT FIELD**, numbers the matching fields and changes phone Undo to Cancel. | The next number represents a location rather than another dart. This mode change is easy to miss during a conversation. | Keep the prompt and numbered choices visible on every input device. Test a repeated target and cancellation with a new player. | Existing feedback observed; documented with an example and screenshot. |
| UX-06 | **Create tournament** makes the draw; **Start tournament** is a separate organiser action. | An organiser can believe the event has started when it is still in setup. | Keep the “not started” message clear and place the next action beside it. Test discovery without telling the organiser where to click. | Existing message observed; walkthrough added. |
| UX-07 | Board pages show QR codes, device names and board numbers; keypads remember a pairing. | A keypad can keep controlling yesterday's board if the person never checks its context. | Encourage naming scoring devices. Keep the board number prominent, especially after reconnecting. | Existing features observed; guide added; venue test pending. |
| UX-08 | A localhost QR code includes a warning that it only works on the current device. This warning appeared in the local demo. | Scanning such a link from a real phone cannot reach the host. | Preserve the warning and explain “same network” and the Pi's network address in plain language. Check the kiosk publishes the correct address at a real venue. | Existing warning observed; documentation added. |
| UX-09 | The audience display receives state from a running scoring page; the phone keypad is a controller, not a standalone scorer. | A player may close the game because the phone or TV already looks active. | Make this dependency clear in pairing instructions and waiting states. | Documented; further UI reminder is open. |
| UX-10 | A running tournament match can be reset, but submitted tournament results cannot currently be reopened/corrected. Deleting from the tournament page keeps completed games, while deleting from Game History removes those games too and does not request a PIN. | Organisers need to understand the difference between correcting one dart, resetting a live match and deleting history. | Add clearer final-result confirmation and consistent protection for deletion. Do not suggest that the Admin PIN protects the whole application. | Open; current limits documented. |
| UX-11 | Before the backup fix, the container remained running while every attempt failed. Users saw no backups. | “Running” is not the same as a successful backup. A person should not need logs to discover this. | Show last successful automatic backup time, job status and a plain-language failure message in Settings. | Packaging/connection fixed separately; status UX remains open. |
| UX-12 | Help opens separately from the game, has a topic list, text labels, keyboard focus styles, a skip link, readable tables and local images. | Reading instructions must not navigate away from the active scorer or require a successful CDN load. | Retain static HTML and local CSS. Recheck on small screens and with keyboard-only navigation after changes. | Implemented; browser checks recorded below. |
| UX-13 | The 1440-pixel audience screenshot clips part of the settings strip beside the clock/display selector; the large player scores remain readable. | Supporting details may disappear at some screen sizes. | Check actual TV resolutions, long player names and overscan. Prefer an intentional compact summary to clipped labels. | Observed in desktop screenshot; physical-TV check pending. |

## What works well already

- The active scoring player is distinguished by a border and indicator, and the large remaining score is the primary information.
- Undo is present on both the on-screen and phone scoring controls.
- Connect Four highlights and numbers ambiguous targets, so a player can choose a field without touching the main screen.
- The tournament wizard separates basics, players, match settings and review rather than asking for everything at once.
- The phone shows connection state and game/board context before the scoring buttons.
- The display view keeps audience information separate from score-entry controls.

These are interface observations. Readability at throwing distance, colour recognition, touch accuracy and ease of use still need real people in the room.

## Browser walkthrough record

The documentation exercise used Chrome controlled by Playwright, a separate local PHP/MariaDB installation and fictional players with no e-mail addresses. Sample scores were entered through the app's scoring logic; a phone-keypad button was also used to check the real input path. Tournament setup was completed through the four-step wizard. Sample manual tournament results are demonstration data, not records of real matches.

Screens reviewed include match setup, X01 scoring, Cricket, Connect Four field selection, phone keypad, live audience display, tournament setup/draw/board and Help. Desktop screenshots use a 1440-pixel-wide viewport; the phone keypad uses 390 × 844. Exact capture notes are in [docs/images/README.md](docs/images/README.md).

The Help checks cover narrow and wide layouts, local image loading, heading links, opening from the game without replacing it and rendering with external network requests blocked. They do not establish screen-reader conformance, physical keypad compatibility or successful operation of a freshly flashed Pi.

## A short session with real players

Use a test installation and tell participants that the app is being tested, not their darts ability. Do not explain where controls are unless they ask or cannot proceed; record the point where help became necessary.

| Task | What to watch for |
| --- | --- |
| Start a two-player 301 game | Can someone distinguish saving a player from adding them to this match? |
| Enter T20, single 20 and a miss | Do they choose the multiplier first and understand that it resets? |
| Correct the second dart | Do they find Undo, check the active player and recover without extra darts? |
| Finish a Double-out leg | Do they understand a bust and when to press OK? |
| Choose between repeated Connect Four targets | Do they enter the choice number rather than the original dart number again? |
| Pair a phone with Board 2 | Do they check the board label and keep the scoring page open? |
| Create and start a small tournament | Can they tell a prepared draw from a running event? |
| Read the score from throwing distance | Are player names, active-player state and remaining scores readable in venue lighting? |
| Find help and return to play | Is Help discoverable, and does the player return to the original game tab? |
| Find and download the newest backup | Can the organiser tell when a successful backup was made? |

Try a phone in portrait and landscape, a narrow browser, keyboard-only navigation and enlarged text. Include people who are unfamiliar with darts terminology. Test the physical Dartkeypad and Fire TV separately; browser emulation does not cover those devices.

## Record a future observation

Copy this form for each session or significant finding. Do not record passwords, personal e-mail addresses or real player histories in this public document.

- **Date / app version:**
- **Person's role and relevant experience:**
- **Device, screen size and input method:**
- **Task and expected outcome:**
- **What actually happened:**
- **Exact words, if consent was given to quote them:**
- **Help needed / recovery taken:**
- **Impact:** blocks play / causes mistakes / slows play / cosmetic.
- **Evidence:** observation, screenshot, code check or hypothesis.
- **Proposed change and owner:**
- **Status:** open / in progress / changed / retested.
- **Retest result:**

Keep a hypothesis separate from an observed event. After a fix, repeat the same task and record the result rather than marking it successful just because the code changed.

## Completed findings

Completed findings stay here as a decision and verification record instead of disappearing from the review. A completed implementation may still benefit from later observation with real players; that research should create a new finding if it reveals a concrete problem.

| ID | Original finding | Implemented resolution | Completed | Verification | Further observation |
| --- | --- | --- | --- | --- | --- |
| UX-01 | The start page had no direct guide entry point, so people could need to leave the app and search GitHub to learn a game. | Added a visible **Help** button with a question-mark icon to the start-page navigation. It opens the local illustrated playing guide in a separate named tab, preserving the start page and any active game. Matching contextual Help links are available on the settings, scoring, board, tournament and statistics pages. | 14 November 2026 | Inspected the link semantics and accessible name; checked the start page at a 1920-pixel desktop width; opened Help from the rendered page and confirmed both the guide and original start-page tabs remained available. | During a future first-time-player session, ask the participant to find help without prompting. Keep guide button names aligned with the UI. |
| UX-02 | The scoring page used **Keypad** for phone pairing and an icon-only keyboard button for the on-screen input, making two different actions easy to confuse. | Renamed phone pairing to **Connect Phone** and replaced the icon-only control with a stateful **Show Keypad** / **Hide Keypad** button. The toggle now exposes its controlled element and expanded state to assistive technology, and the labelled header controls wrap at tablet and phone widths. | 14 November 2026 | Verified the initial and toggled labels, tooltip, active style, `aria-expanded` state and keypad visibility; checked the scoring-page header at 360, 768, 1100 and 1920 pixels; opened the phone-pairing dialog and confirmed it remains a separate action. | During a future first-time-player session, ask participants to connect a phone and then show the on-screen keypad without prompting. |
| UX-03 | The phone keypad labelled OK as “next / redo” even though the key accepts a result or restores an undone action and is unnecessary during ordinary entry. | The scoring page now publishes the exact available OK action. The phone button shows **Redo**, **Next leg**, **Next set**, **Play again**, **New game** or **Back to board**, and is disabled with **Not needed now** when no OK action is available. | 14 November 2026 | Verified the published control state for normal entry, Undo and every result type; checked the enabled, disabled and accessible labels on phone portrait, phone landscape and tablet layouts. | During a future player session, watch whether anyone still tries to confirm each dart or visit. |
| UX-04 | Double in, Bulls in and Bulls out looked authoritative in game settings although the scorer does not enforce them. | Normal-game and tournament match settings now mark each option as **enforced** or **manual**. A persistent status directly below normal rule selections and a visible tournament notice explain that Double in, Bulls in and Bulls out require manual judging. | 14 November 2026 | Verified every option's label and the dynamic support status, including loaded manual settings; checked the two-column and stacked settings layouts and tournament round controls at phone, tablet and desktop widths. | Implementing these rules later should change the labels and tests in the same release; until then, observe whether “manual” is understood without opening Help. |
