# Local gameplay learning

## Compare an angled camera

1. In **Camera setup**, start the intended camera. Save framing that shows the complete double ring, then capture the empty board. If automatic calibration fails, use **Set board landmarks**.
2. Under **Perspective correction**, compare the two views of the same instant. **Refresh comparison** takes another pair. Look for a round, centered double ring with every segment visible. The main setup preview follows the switch. Turn correction off to edit zoom, crop or landmarks.
3. Switch correction on between visits. Camera setup, Live throw, change detection, Camera debug and new learning examples use the straightened view. **Capture corrected empty board** saves a lossless reference using the displayed projection and retains the original camera JPEG. After moving the camera, turn correction off and recalibrate first. The camera keeps its own switch and calibration across restarts. Recapture after moving a camera, changing framing or reconnecting devices with different camera indices. If you manually started a camera, restore **Start camera for X01 games** for automatic use.
4. Play several X01 games in each mode. **Compare camera results** shows matches against your entered fields, counting repeated scores separately and ignoring order. A whole visit matches only when all three scores agree with no extra tips. This compares the detector on different eligible visits, not the learned score model. The same camera number can include multiple positions. Differences in lighting and throws can affect the results.

Correction starts off. It maps the board plane to a square using the four calibrated points. It cannot restore obscured tips or missing image detail. A missing or incompatible reference suspends correction until calibration succeeds. Earlier examples keep their original features and recorded view. The independent detector-training archive continues to use original images with camera-space coordinates.

## Set up the board

1. Update the worker’s Python environment from the repository root with `python -m pip install -r vision3/requirements-live-opencv.txt` and restart the worker. Managed Linux installations can rerun the native installer with Vision enabled.
2. Open **Settings → Vision → Vision 3 → Local learning**. Select **Set up camera**, start the host camera, adjust the view and select **Capture empty board** with all darts removed. Choose **Continue to learning**. The guide skips completed steps. Capture a new reference after changing the setup.
3. Choose **Enable automatic learning** to start a numbered camera for X01 games, save photos with entered scores and train on eligible examples without manual approval. A camera configured by device path stays running. Photos already held for review still require approval in **Captured images**. Full JPEG frames can include people and surroundings. Limit access to the scorer, data directory and backups.
4. Play a main-board X01 game and enter individual scores normally. The tester can stay closed when using the host webcam. Live throw and Camera debug can also stay open. They read the same host stream. Check **Next training run** for the remaining training images and validation examples. Each game stays in one group from its first saved photo. Once the training minimum is met with both scored visits and empty boards, Vision 3 reserves new games for validation until it has at least five eligible visits and three eligible empty boards. After that, the usual one-in-five selection resumes. Starting a new game lets you fill the validation bars without moving existing training photos. The new image count resets as examples are used. Training can continue with the camera off. **Advanced learning settings** lets you pause saving or training independently. Detector training can stay off throughout.

## Select the host camera

With Vision 3 enabled, select **Camera setup** and choose a camera attached to the scorer host. **Refresh cameras** repeats device discovery. If no names appear, try the manual indices starting at 0. **Start camera** opens the selected device and keeps it running while Vision 3 is enabled. Other tabs use this stream automatically. Check the actual capture dimensions beside the preview. The host requests Full HD, and the preview retains the negotiated dimensions. Verify the framing and press **Capture empty board** in Camera setup with all darts removed. On Linux Mint, look for the board camera’s /dev/video number. The first automatic start prefers the lowest accessible primary camera node. If the list shows permission denied, check the worker account’s access to that device. Close other camera applications before retrying. On macOS, check Camera access under Privacy & Security for the process launching Vision 3.

**Stop camera** releases the host device and suspends automatic start. **Start camera for X01 games** enables **Save visit images** and releases the manual preview. **Standby** is normal between games. The camera starts on X01 activity and stops after the game heartbeat expires. Switching this off stops the automatic camera and keeps your visit-saving preference for manual use. The worker restores your last camera mode after reboot. Manual mode reopens the camera when Vision 3 is enabled. Stop keeps it closed, and automatic mode waits for game activity. Saved hardware settings, framing, angle correction and the empty-board calibration follow the camera. Linux uses stable USB identifiers where available. On systems with only numeric camera IDs, verify the preview after reconnecting hardware. Recapture the empty board if the camera moved.

## Check board detection

**Camera setup** shows board status beside the preview. **Local learning** shows the X01 capture stage in the statistics. Select the small **i** next to any setting or statistic to read its explanation.

**Board detected** means the detector found landmarks in the current frame. **Using saved calibration** means Live throw and learning can still project current dart tips using the matching empty-board reference. The reference supplies geometry only. It cannot supply missing dart detections. If the camera moved, capture a new empty reference. **Board not detected** means neither source is available. Check the framing and use **Set board landmarks** in Camera setup if necessary.

## Read the X01 capture indicator

In the main X01 header a pulsing green dot means the worker is receiving the game and has a live camera for collection. **Auto training on** means the scheduler is enabled. It can wait for data or pause during play. **Train automatically** controls whether the score model trains on eligible images. Switching off **Save visit images** pauses X01 camera start and new collection. **Save examples for the dart detector** in Detector training is a separate option for detector retraining. X01 learning works with that option off. Select **Stop camera** to stop automatic capture or disable **Train automatically** to pause learning from existing images.

After the last throw, leave the darts in place until the board settles. **Ready for scores** means the camera has a stable view of a changed board. It can appear after the first throw. Only confirming all three scores labels the latest settled image. A checkmark confirms a committed labeled frame. The count covers accepted manual visits in this game, including validation examples. It excludes empty images, quarantined samples and cancelled visits. Undo removes a saved label from the count. A skipped visit shows a reason, such as a moving board or no visible change from the empty board. Keep scoring normally if a frame is skipped.

## Individual throw capture

Under **Vision 3 → Local learning → Advanced learning settings**, enable **Save visit images** and **Save individual throws (experimental)**, then choose **Save learning settings**. Individual throw capture defaults to off. Enter the three scores in throwing order. You can enter them together after throwing.

Look for **4 frames** in **Captured images**. Open the visit and use **Visit frame** to inspect the starting board, first two throws and final board. On each throw, the ring shows the proposed tip. Teal means the projected field matches your entry. Amber means it differs. Toggle **Show proposed tip** to inspect the pixels underneath, or **Show full camera image** to compare the original photo. The confidence percentage comes from the detector and does not measure how accurately it placed the tip. If no proposal qualifies, the photo remains available without a marker.

The starting frame is an estimated empty board. Three stable changes can sometimes include motion or shadows. Vision 3 first looks for a confident detector point near either end of the change. When that fails, it can estimate the tip just beyond the narrow end of a shaft with a wider flight. Symmetric changes and conflicting detector points stay unmarked. Vision 3 compares the projected field with the entered score only after choosing the position. With individual capture and local training enabled, older four-frame visits are checked for missing proposals while the worker is idle. This is a consistency check, not a verified position. Missing tips do not prevent capture. Learning approval, exclusion and deletion apply to the entire visit. Tip reviews apply to a single frame.

The archive can store up to three additional full-resolution JPEGs per visit. If a change is missed, extra changes occur or space is limited, normal final-image capture can still proceed. The original framing is applied when viewing each frame. X01 photos stay on the host by default.

### Check the first dart for detector training

1. Filter **Captured images** by **Individual throws · Tip review**. Check the starting board, then **After dart 1**. Confirm only a single visible dart with a clear board entry point. Choose **Reject tip** for uncertain, hidden or extra darts.
2. Select **Move tip** or **Place tip**, tap the entry point, then zoom and drag to refine it. **Confirm tip** saves it if the projected field matches your entered score. Tip review never changes your game score. A rejected tip can be corrected later.
3. Under **Detector training**, choose the training computer. Turn on **Include eligible X01 first-dart photos** and enable training. On a remote computer this authorizes transfer of full original camera photos with coordinates. This is separate from sharing ordinary detector samples. Switching computers clears the permission.

The current trainer accepts one visible dart per positive example. Frames two and three remain available for review only. Validation games, excluded visits, misses, incompatible models and unmatched fields are ineligible. A manual confirmation can qualify an older first frame. New captures can qualify automatically when the starting board was verified empty, there was one detection with confidence at least 95%, the shaft estimate is within 3 mm of it, and points sampled 3 mm around it remain in the same scoring field. These are conservative heuristics, not measured error probabilities. Shaft-only estimates require confirmation.

Corrections, exclusion and deletion affect future exports and invalidate pending approvals that rely on the removed evidence. Already submitted jobs may finish. An active model is unchanged until you explicitly switch or roll it back.

The exported visit metadata includes an optional four-entry `sequence` array. Each step identifies a JPEG by SHA-256 hash and records its capture time in Unix seconds. Occupied steps include board anchors and a nullable `tip` proposal with normalized original-image coordinates, projected field, source (`detector` or `shaft`) and detector confidence (null for shaft estimates). Older points without a source came from the detector. Read current scores and review state from the parent visit because corrections can change them.

## Share framing with Live throw

Start the host camera in **Camera setup**. For an angled or distant board, start with **Digital zoom** at 1× so you can see the full image. Adjust **Crop zoom** to fit the board and drag the square into place, or focus the preview and use the arrow keys. Leave space around the entire double ring. For a centered board you can also turn off **Manual crop** and use digital zoom alone.

Choose **Save zoom and crop** in Camera setup. The worker stores both controls by host camera ID and shares them with Live throw and gameplay learning across restarts. A manual square determines the detector input even when digital zoom magnifies the preview. Without a manual square, the detector uses the centered zoomed rectangle. The X01 archive keeps the original JPEG with the effective crop and, when active, the perspective transform. Training uses the saved feature vectors from that view. No duplicate corrected JPEG is required per visit. Captured images shows that historical detector view by default. Open a photo and select **Show full camera image** to inspect the original. Training uses the features extracted from the detector view at capture time. Browser-only webcam sessions have separate controls.

After changing the detection area, clear the board and capture a fresh empty reference in Vision 3. Use **Reset framing** followed by **Save zoom and crop** to restore the full frame.

## What becomes a sample

The game sends asynchronous visit events keyed by game, set, leg, round and seat. A heartbeat lets Vision 3 borrow the host camera when no other stream is active. The worker releases an automatically opened camera after about 35 seconds without a heartbeat. Disconnected clients can lose events, including corrections. Scoring never waits for the worker.

Only confirmed, ordinary three-dart visits supply score labels. Busts, finishes and incomplete visits are excluded. Undo cancels the previous label and a correction revises it. The worker compares stable, calibrated frames with the empty board. A visible change can qualify even when the detector finds zero, one or two tips, reports low confidence, or changes its predictions between frames. The confirmed keypad scores supply the training labels. Predictions remain inputs to the score model and diagnostics. The worker can wait two seconds for a frame and retain a settled view for up to twelve seconds for delayed entry. A stable return to the reference after a visit supplies an empty example. A missed throw scored zero is distinct from an empty board.

Quick removal, occlusion, camera movement or a board that looks unchanged can leave a visit without a reliable frame. Uncertain samples are excluded from training. This selection can underrepresent difficult throws. Other game modes and tournament interfaces have no visit integration.

## What the model learns

The existing ONNX detector stays frozen. Vision 3 reuses its two confidence maps, projected field counts and image statistics. A small additional model predicts whether each field occurs at least once, twice or three times, plus a separate empty probability. For example, 20, T4, 20 counts two singles and a triple regardless of entry order. The tester displays estimates separately. They never change match scores.

Visit labels cannot identify individual tip coordinates. Improving localization would require separate position supervision, as in the existing localization training workflow. The [private detector training pack](../README.md#install-the-private-detector-training-pack) supplies separately labeled D2 images for compatible hosts.

The CPU worker checks for new data every minute by default. It needs 24 new samples by default and held-out examples from separate games including at least five scored visits and three empty frames. It replays up to 1,024 training examples and evaluates up to 256 validation examples. Epoch checkpoints allow interrupted work to resume. Bounded queues can drop frames under load. CPU throttling and pauses after scoring or slow inference are cooperative.

Candidates must improve validation accuracy by the configured margin (default 0.01), avoid regressions on scored and empty examples and pass probability, size and timing checks. Only the additional model switches versions. The worker checks for revised training labels and degradation on fresh validation examples. The default rollback threshold is a ten percentage point loss. Use **Restore previous model** for manual rollback. Small validation sets cannot establish real-world accuracy.

## Review captured images

Open **Settings → Vision → Captured images** with Vision 3 enabled. The gallery shows X01 visits and verified empty boards from the local learning archive. It does not include detector training files. Devices with access to the app can view these photos, including the surroundings in the full camera frame. Keep the scorer on a trusted network.

By default, eligible images enter training or validation automatically. Enable **Review new captures before learning** to hold new images until approval. Quality rejects discarded by **Accepted only** cannot be recovered. The X01 confirmation count excludes images awaiting review. Switching the review option off leaves earlier decisions unchanged.

Use **Approve**, **Exclude** or **Delete** below a photo without opening it. Tick individual photos or choose **Select this page** for up to twelve. Changing pages or filters clears the selection. The approval count includes only selected photos that can be approved. Each retains its original training or validation assignment. Deletion requires confirmation and applies to all selected photos. A group action stops at the first failed update and reports how many changes were confirmed.

Open a thumbnail to compare the photo with its scores in detail. **Use for training** approves a training example. **Use for validation** keeps evaluation games separate. Cancelled or conflicting scores need correction in X01. Images from a different detector version cannot be approved for the active version. **Exclude from learning** retains the photo for later review. Confirming deletion removes its sample and unshared JPEG from the live archive. Match scores, past backups and audit records remain. The worker checks active score models for changed or deleted samples and rolls affected versions back.

## Reset X01 learning

When your camera position is final, open **Captured images** and choose **Delete all captures** below the gallery. The confirmation shows the whole archive count, including other pages, filters, cameras, empty boards and validation images. Type `DELETE` and confirm to permanently clear the archive, X01 learning history, saved score models and unfinished training. If captures changed during confirmation, review the new count and try again.

The reset preserves match results, settings, camera calibration, separate detector samples, the private pack and external backups. New X01 visits can still be saved immediately. Turn off **Save visit images** in advanced learning settings to pause collection while adjusting the camera. After moving it, recapture an empty board.

## Preserve the archive

The worker stores images, labels, revisions, checkpoints and model versions in `gameplay.sqlite3` beside its Vision database. Managed Linux installations use `data/vision3`. The default 2,048 MiB limit covers unique JPEG data. Allow extra space for metadata, models and SQLite journals. Reaching the limit stops new image storage. Changing retention affects future saves and leaves history intact.

Use private paths outside the checkout for copies. Each destination must be new.

```sh
python vision3/learning_archive.py backup data/vision3/gameplay.sqlite3 ../backup.sqlite3
python vision3/learning_archive.py export data/vision3/gameplay.sqlite3 ../private-export
python vision3/learning_archive.py restore ../backup.sqlite3 ../restored.sqlite3
```

Backup uses SQLite’s online backup API. Export includes a database snapshot, a JSON Lines manifest and JPEGs named by SHA-256 digest. To install a restored copy, stop the worker, move the existing database and any matching WAL and SHM files together to a safe directory, put the restored database in its place as `gameplay.sqlite3`, check ownership and restart.
