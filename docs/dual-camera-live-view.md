# Dual-camera live view

Proposal and effort estimate · 18 December 2026

**Show the dartboard on the left, the thrower on the right and a compact TV-style scoreboard in the lower-right corner.** Add this as an optional view alongside the current scoreboard. Start with two USB webcams on Dart Mac and one TV on the local network. The game should work with a keypad alone, even when automatic dart detection is disabled.

## Experimental implementation

Open **Settings → Live View → Board + player**. **Set up cameras** opens `/dual-camera.html?setup=1`. **Open dual view** opens `/dual-camera.html` in an audience window. Both accept the existing board channel. The overlay follows the current game and waits when idle. Enable **Show in single-game slides** to include the cameras in the regular display during X01 play. Use **Cameras as main view** for alternating short random cutaways or `display.html?view=dual` to stay on the cameras. The slide opens camera streams only while visible. Each side can use a Linux host camera or a simulated picture. The examples below use a canvas dartboard and an AI-generated player still.

### Enable host cameras on a trusted Linux installation

Install the optional `v4l-utils` package and grant the scorer service account access to the intended video devices. Create an empty `dual-camera.enabled` file in the scorer's private data directory and restart the Node service. On the standard Linux native installation this is `~/.local/share/dartscorator-native/data/dual-camera.enabled`. Remove the marker and restart to disable. Other platforms retain the simulation.

Enable only on a trusted private network. Clients with access to the scorer can view and control its attached cameras. There is no separate camera login. Selection starts live capture and is saved per board in the host data directory as `dual-layout-<channel>.json`, so opening the same view later can restart the cameras. The host uses one v4l2-ctl capture process per requested MJPEG camera, selects stable USB identities under `/dev/v4l/by-id`, retains the latest frame in memory and releases idle devices after about three seconds. No audio, image archive or Vision worker is used.

The host saves requested capture modes and explicit controls in `camera-<device-id>.json` in the data directory. Start with 1280 × 720 at 20 fps and reduce resolution if USB or network bandwidth is limited. The current bridge is independent of Vision and requires exclusive capture access. Stop other viewers before switching the board camera to Vision. See the [operator guide](playing.md#live-view-on-a-tv-or-projector). The following estimates and design describe the original full project.

![Simulated cameras with the live-view score graphic and a sample 170 checkout](images/dual-camera-preview.jpg)

## What the audience sees

Example of a 16∶9 screen during a two-player 501 match. Alex is on 170 with three darts in hand. The overlay sits over the lower part of the player image so the whole double ring remains visible.

```text
┌─────────────────────────────────────┬─────────────────────────────────────┐
│                                     │                                     │
│             20                      │                 ◯                   │
│         .─────────.                 │             ╱───┼──╲                │
│       ╱             ╲               │         •──╯    │   ╲               │
│      │       ⊙       │              │                 │                   │
│       ╲             ╱               │    ┌──────────────────────────────┐ │
│         '─────────'                 │    │ 501 · Double out · Leg 3     │ │
│                                     │    │          Avg   CO%  Legs Left│ │
│                                     │    │ ▶ Alex  76.4   33     1   170│ │
│                                     │    │   Sam   72.1   25     1    86│ │
│                                     │    │ Checkout    T20 · T20 · Bull │ │
│                                     │    └──────────────────────────────┘ │
└─────────────────────────────────────┴─────────────────────────────────────┘
```

- **Framing.** Start with equal-width panes and a narrow divider. Fit the board without stretching it. Include a small margin around the outer double ring. Frame the player facing the board, keeping their head, hand and full throwing motion above the graphic. Preview the actual overlay during setup.
- **Scoreboard.** Use a dark, nearly opaque background with high-contrast text, aligned digits and a bright active-player marker. Make the remaining score the largest number. Keep a safe margin from TV edges. Show sets only in multi-set matches. Offer compact and large text sizes.
- **Averages and checkouts.** Show each player's game and current-leg three-dart averages to one decimal place and checkout percentage. Use a dash before the first attempt. Show the active player's suggested finish separately and update it after each accepted dart. When no finish is available, show the current visit instead. Never leave the previous player's route on screen.
- **Game events.** Show a short bust or leg-win banner in the footer. Replace it with the winner at match end. Undo, correction, player rotation and OK for a rematch must update the graphic from the latest scoring state. Avoid obscuring live throws with full-screen celebrations.
- **Other layouts.** For three or more players, keep the thrower and next player visible with their positions in the rotation. Offer the existing full scoreboard for all standings. On portrait phones, stack board, player and score panel. Use the existing display for non-X01 games in the first release.

## Estimate

Planning ranges for one developer familiar with DartScorator. They include implementation, tests and tuning on a real board. They assume an existing Linux installation, two working webcams, a local network and a browser-based TV display. Hardware purchase and installation are excluded.

| Stage | Additional effort | Deliverable |
| --- | ---: | --- |
| Measure camera performance | 1–2 days | Open both cameras simultaneously on Dart Mac. Check real frame rates, USB bandwidth, CPU load and delay to the intended TV. |
| Build the split-screen prototype | 3–5 days | Two live pictures, basic independent framing, full-screen display and a working X01 overlay. |
| Finish setup and graphics | 3–5 days | Saved presets, preview with safe margins, remote-friendly controls, checkout guidance, game events and multiple-player layout. |
| Harden and verify | 3–5 days | Camera recovery, privacy controls, slow-network behavior, Vision coexistence and a sustained match on the target hardware. |

**A local release should take 10–17 developer-days, roughly 2–3½ working weeks.** A useful prototype should take 4–7 days including the hardware check. The largest uncertainty is whether Dart Mac can capture, encode and serve both streams smoothly while Vision is busy. If measurements require a different encoder or a hardware-accelerated pipeline, allow another 3–7 days and retest before committing to a frame-rate target.

**Optional online viewing** adds an estimated 2–4 developer-weeks for a private pilot with a few invited viewers, assuming the [online portal](online-portal.md) already provides login, match rooms and viewer permissions. That estimate includes secure media transport, reconnects and testing across two networks. It excludes building the portal, public broadcasting, recording, voice chat, replays and automatic camera switching. Local development can proceed independently.

## Camera setup

Add **Settings → Live view → Two cameras** and a **Board + player** option in the display menu. Keep the existing default view and URLs. A proposed direct link is `/display.html?view=dual`, preserving the existing board or tournament parameters when supplied.

1. Select the board camera and the player camera by device name. Show both previews and the actual resolution and frame rate. Reject selecting the same physical camera twice. Provide **Swap cameras** before saving.
2. Select a pane, zoom digitally with a slider or plus/minus buttons, then drag or use arrow keys to position the crop. Provide **Fit**, **Fill** and **Reset** for each source. Lock the output aspect ratio and constrain crops to the source. Never mirror the board. Allow horizontal mirroring of the player image.
3. Display the scoreboard over the preview. Let the operator adjust its size and inset from the bottom and right edges. Test the player's full throwing motion and check the doubles at 20, 6, 3 and 11 before saving.
4. Save the two device identities, normalized crop centers, zoom factors and overlay preferences per installation and board. Restore after restart. If a device cannot be identified reliably, ask for reassignment before showing a different camera.
5. Start and stop the view explicitly. Provide **Hide player camera** without interrupting scores or board video. Keep setup controls off the audience screen.

**Keep display crops independent of Vision calibration.** Store presentation settings separately from detector framing, exposure, reference images and training settings. Moving the on-screen board image should never require recalibration. Physically moving the camera may still require a new empty-board reference.

## Implementation plan

| Existing component | Proposed change |
| --- | --- |
| [Vision 3 worker](../vision3/webcam.py) and [camera setup](../vision3/web/camera-setup.js) | Reuse the board camera's original frames when Vision owns it. Add a second capture path for the player, with independent device state and recovery. Provide a lightweight capture-only mode that does not require detection or training. |
| [Vision 3 camera API](../vision3/doc/vision-api.md) and [Node proxy](../src/server/public-proxy.ts) | Expose the selected feeds and their health through the existing public origin. Keep device selection and camera controls on the operator side. Send image bytes separately from scoring updates. |
| [Display](../display.html), [menu](../js/displayMenu.js) and [scoreboard](../js/displayGame.js) | Add an optional layout with two video panes and an HTML/CSS overlay. Let the display browser compose the picture first. Keep scoring input on the existing game page and keypads. |
| [Live state](../js/liveState.js), [live-state API](../src/api/live-state.ts) and [channels](../js/channel.js) | Reuse the same channel and accepted scores as the normal display. Bind a camera pair to one physical board. A view for another board must never silently show the default pair. |
| [Native services](../scripts/linux/native-services.sh) | Verify camera permissions, startup, shutdown and reconnection on Linux. Keep capture optional and preserve standalone scoring on all supported hosts. |

The scorer already publishes player names, active player, remaining score, legs, sets, game and leg averages, checkout hits, opportunities, percentage, suggested finish and current darts. Use these fields directly. No new historical scoring tables or changes to keypad firmware are expected. The player camera is for spectators only. This is separate from the [second board angle proposed for hidden dart tips](../vision3/doc/vision-upgrade.md#phase-3--add-an-optional-second-camera).

### Performance and reliability

- Start the hardware trial at 1080p for the board and 720p for the player. Aim for 20–25 frames per second per feed. Test two USB ports and, if necessary, separate controllers. Record the negotiated capture modes and dropped frames. Digital zoom cannot recover detail missing from the source.
- Prototype with the existing JPEG preview approach on the LAN. Encode each frame once per source and share it across viewers. Bound queues and discard stale frames. At 100 KB per frame, two feeds at 20 fps would use roughly 32 Mbit/s per viewer before overhead. Measure real traffic before selecting the release transport.
- Timestamp both feeds on the capture host. Use a small bounded buffer if one consistently leads the other. Test with a visible cue shared by both cameras. Measure score delay from keypad acceptance separately from the player's actual throw.
- If a camera freezes, identify the unavailable feed and enlarge the healthy one. If both fail, return to the ordinary scoreboard. On loss of scoring updates, label the score as disconnected. No camera fault should block a keypad press or finish submission.
- Keep the player feed off by default. Show a visible live indicator and obtain player agreement before enabling it. Disable microphone capture, recording, player-image training and internet forwarding by default. Stop the player stream when the operator ends the session. Limit local viewing to trusted displays.

### Online extension

Keep camera access at the venue. For an online pilot, send video from the venue through an authenticated WebRTC session and use the Linux portal for room permissions and signaling. Budget for TURN relay traffic. Compare sending two synchronized tracks with composing one stream locally. A single stream can simplify TV playback, while separate tracks let viewers change the layout. Keep the scoreboard data independent so it remains usable when video quality drops.

## Acceptance checks

- Run a complete 501 double-out match and rematch with both feeds visible. Confirm scores, averages, checkout routes, busts, undo, winner and starter rotation against the ordinary display.
- Confirm the entire double ring stays visible and the player's hand remains clear of the overlay at the actual TV viewing distance. Verify saved crops after browser refresh and host restart.
- For the initial LAN trial, target less than 500 ms camera-to-screen delay, less than 100 ms difference between feeds and a score update within 500 ms of accepted input for 95% of throws. Treat these as proposed targets until measured.
- Run for at least one hour with Vision detection enabled and again in capture-only mode. Check CPU, memory, network traffic, skipped frames and keypad response. Verify changing display zoom leaves calibration and training images unchanged.
- Unplug each camera, reconnect in reverse order, interrupt Wi-Fi and reload the TV. Verify that a missing player camera never exposes another device and that no stale score or duplicate audio cue survives recovery.

**After the prototype**, decide whether the existing JPEG transport meets the latency and bandwidth targets on Dart Mac and the intended TV. Make that measurement before investing in online streaming or dedicated encoding hardware.
