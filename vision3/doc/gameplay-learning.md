# Local gameplay learning

## Set up the board

1. Update the worker’s Python environment from the repository root with `python -m pip install -r vision3/requirements-live-opencv.txt` and restart the worker. Managed Linux installations can rerun the native installer with Vision enabled.
2. Open **Settings → Vision → Local learning**. Image collection and automatic CPU training default to on. Disable either independently. Training can continue from saved data while the camera is off.
3. Enable Vision 3, open its tester, calibrate the board and capture an empty reference with the camera fixed in position. Keep the same view during games. Full JPEG frames can include people and surroundings. Limit access to the data directory and backups.
4. Play a main-board X01 game and enter individual scores normally. The tester can stay closed when using the host webcam. Live throw and Camera debug can also stay open. They read the same host stream. Check the learning panel for accepted visits, quarantines and model status.

## Select the host camera

With Vision 3 enabled, select **Local learning** and choose a camera attached to the scorer host. **Refresh cameras** repeats device discovery. If no names appear, try the manual indices starting at 0. **Start camera** opens the selected device and keeps it running while Vision 3 is enabled. You can also select and start the same device from Live throw. Both pages follow changes to the shared stream. Check the actual capture dimensions beside the preview. The host requests Full HD, and preview zoom uses the original camera JPEG. Verify the framing and press **Capture empty board** in Live throw with all darts removed. On Linux Mint, look for the board camera’s /dev/video number. The first automatic start prefers the lowest accessible primary camera node. If the list shows permission denied, check the worker account’s access to that device. Close other camera applications before retrying. On macOS, check Camera access under Privacy & Security for the process launching Vision 3.

**Stop camera** releases the host device and suspends automatic start. **Auto during games** releases manual control and uses the selected index during X01 activity. The worker remembers the index across restarts. Auto and Stop stay selected across reloads and worker restarts. A manual preview returns to the startup default after a worker restart. **Use startup camera** restores that device. Device numbering may change after reconnecting hardware. Verify the preview and recapture the reference after changes.

## Check board detection

**Local learning** shows the current board status beside the camera preview and the X01 capture stage in the statistics. Select the small **i** next to any setting or statistic to read its explanation.

**Board detected** means the detector found landmarks in the current frame. **Using saved calibration** means Live throw and learning can still project current dart tips using the matching empty-board reference. The reference supplies geometry only. It cannot supply missing dart detections. If the camera moved, capture a new empty reference. **Board not detected** means neither source is available. Check the framing and use **Set board landmarks** in Live throw if necessary.

## Read the X01 capture indicator

In the main X01 header a pulsing green dot means the worker is receiving the game and has a live camera for collection. **Auto training on** means the scheduler is enabled. It can wait for data or pause during play. The camera policy, **Save visit images** and **Train automatically** are independent. Select **Stop camera** to stop automatic capture or disable **Train automatically** to pause learning from existing images.

After the last throw, leave the darts in place until the board settles. **Ready for scores** means the camera has a stable view of a changed board. It can appear after the first throw. Only confirming all three scores labels the latest settled image. A checkmark confirms a committed labeled frame. The count covers accepted manual visits in this game, including validation examples. It excludes empty images, quarantined samples and cancelled visits. Undo removes a saved label from the count. A skipped visit shows a reason, such as a moving board or no visible change from the empty board. Keep scoring normally if a frame is skipped.

## Share framing with Live throw

Start the host camera in **Local learning**. For an angled or distant board, start with **Digital zoom** at 1× so you can see the full image. Adjust **Crop zoom** to fit the board and drag the square into place, or focus the preview and use the arrow keys. Leave space around the entire double ring. For a centered board you can also turn off **Manual crop** and use digital zoom alone.

Choose **Save zoom and crop** on either page. The worker stores both controls by host camera ID and shares them with Live throw and gameplay learning across restarts. A manual square determines the detector input even when digital zoom magnifies the preview. Without a manual square, the detector uses the centered zoomed rectangle. The archive keeps original images and records the effective crop. Browser-only webcam sessions have separate controls.

After changing the detection area, clear the board and capture a fresh empty reference in Vision 3. Use **Reset framing** followed by **Save zoom and crop** to restore the full frame.

## What becomes a sample

The game sends asynchronous visit events keyed by game, set, leg, round and seat. A heartbeat lets Vision 3 borrow the host camera when no other stream is active. The worker releases an automatically opened camera after about 35 seconds without a heartbeat. Disconnected clients can lose events, including corrections. Scoring never waits for the worker.

Only confirmed, ordinary three-dart visits supply score labels. Busts, finishes and incomplete visits are excluded. Undo cancels the previous label and a correction revises it. The worker compares stable, calibrated frames with the empty board. A visible change can qualify even when the detector finds zero, one or two tips, reports low confidence, or changes its predictions between frames. The confirmed keypad scores supply the training labels. Predictions remain inputs to the score model and diagnostics. The worker can wait two seconds for a frame and retain a settled view for up to twelve seconds for delayed entry. A stable return to the reference after a visit supplies an empty example. A missed throw scored zero is distinct from an empty board.

Quick removal, occlusion, camera movement or a board that looks unchanged can leave a visit without a reliable frame. Uncertain samples are excluded from training. This selection can underrepresent difficult throws. Other game modes and tournament interfaces have no visit integration.

## What the model learns

The existing ONNX detector stays frozen. Vision 3 reuses its two confidence maps, projected field counts and image statistics. A small additional model predicts whether each field occurs at least once, twice or three times, plus a separate empty probability. For example, 20, T4, 20 counts two singles and a triple regardless of entry order. The tester displays estimates separately. They never change match scores.

Visit labels cannot identify individual tip coordinates. Improving localization would require separate position supervision, as in the existing localization training workflow. The original detector training corpus is unavailable here.

The CPU worker checks for new data every minute by default. It needs 24 new samples by default and held-out examples from separate games including at least five scored visits and three empty frames. It replays up to 1,024 training examples and evaluates up to 256 validation examples. Epoch checkpoints allow interrupted work to resume. Bounded queues can drop frames under load. CPU throttling and pauses after scoring or slow inference are cooperative.

Candidates must improve validation accuracy by the configured margin (default 0.01), avoid regressions on scored and empty examples and pass probability, size and timing checks. Only the additional model switches versions. The worker checks for revised training labels and degradation on fresh validation examples. The default rollback threshold is a ten percentage point loss. Use **Restore previous model** for manual rollback. Small validation sets cannot establish real-world accuracy.

## Preserve the archive

The worker stores images, labels, revisions, checkpoints and model versions in `gameplay.sqlite3` beside its Vision database. Managed Linux installations use `data/vision3`. The default 2,048 MiB limit covers unique JPEG data. Allow extra space for metadata, models and SQLite journals. Reaching the limit stops new image storage. Changing retention affects future saves and leaves history intact.

Use private paths outside the checkout for copies. Each destination must be new.

```sh
python vision3/learning_archive.py backup data/vision3/gameplay.sqlite3 ../backup.sqlite3
python vision3/learning_archive.py export data/vision3/gameplay.sqlite3 ../private-export
python vision3/learning_archive.py restore ../backup.sqlite3 ../restored.sqlite3
```

Backup uses SQLite’s online backup API. Export includes a database snapshot, a JSON Lines manifest and JPEGs named by SHA-256 digest. To install a restored copy, stop the worker, move the existing database and any matching WAL and SHM files together to a safe directory, put the restored database in its place as `gameplay.sqlite3`, check ownership and restart.
