# Vision 3 upgrade proposal

The goal is to improve dart-tip detection while players play X01 and enter scores as usual, without asking them to mark dart tips on photos.

## Implementation status

The first Phase 1 increment is available as [experimental individual throw capture](gameplay-learning.md#individual-throw-capture). It saves complete four-frame sequences, proposes tip positions from detector endpoints or the taper of the changed silhouette, and compares projected fields with current X01 labels. The gallery lets players inspect each frame. The first-dart training path is opt-in. Confirmed or corroborated points on eligible single-dart photos can enter local and remote detector jobs. Other sequence photos remain local.

Captured images supports zoom, placement, confirmation and rejection in the original and saved detector views. A separate review revision preserves local score training. A score match alone never qualifies an example. The scorer rechecks archived evidence before transfer and model activation.

The [experimental remote trainer](../README.md#pair-a-remote-trainer) implements the first Phase 2 transport and training path for the bundled D2 detector. It offers a downloadable Docker setup kit, named computers, a single selected destination and explicit upload consent. Switching computers pauses transfers. Pairing uses a single-use connection file on the scoring computer or the console, UDP discovery or a supplied host, pinned HTTPS, file-backed jobs and a private pack mounted on the trainer. The scoring host sends confirmed detector examples and empty boards only after separate opt-in. The trainer returns progress and evaluation results. The trainer exports an ONNX candidate using the frozen D2 graph, checks numerical agreement with Keras and evaluates separate labelled D2 sessions. Approved candidates can be downloaded, checked and staged for optional activation at a game boundary. Failed candidates remain on the trainer.

The following sections describe the target design. Independent evaluation of automatically proposed X01 tips, incremental training from an activated remote model, automatic regression rollback and simultaneous multi-camera capture remain open.

## Next experiment for hidden tips

The [DeepDarts paper](https://openaccess.thecvf.com/content/CVPR2021W/CVSports/papers/McNally_DeepDarts_Modeling_Keypoints_as_Objects_for_Automatic_Scorekeeping_in_Darts_CVPRW_2021_paper.pdf) describes self-occlusion and occlusion by other darts during annotation. A bounding box can establish that a dart exists but cannot uniquely determine its board entry point. A line through the shaft constrains direction in the image. Projecting it onto the calibrated board does not recover depth above the board.

Evaluate a small second model on paired before/after crops. Predict visible barrel and flight keypoints, a board-contact heatmap and visibility. Compare with the current detector plus the change-mask endpoint on separate games. Retain previously observed darts across occlusions. Abstain when the tip is ambiguous, particularly near a wire. For completely hidden new darts use a synchronized second view or manual scoring.

Use independently marked entry points, including a second view for hidden contacts. Include empty boards, lighting changes, fingers, overlapping darts and different flight styles. Report distance in board millimetres, false positives per empty frame, covered throws, incorrect accepted scores and CPU latency on DartMac. Keep the second model in evaluation until it improves this comparison. Never train it against its own uncertain projections.

## What learns today

Vision 3 saves eligible X01 visit images and uses confirmed scores to train a small local scoring model. It learns from the existing detector’s output and image statistics. Its estimates appear separately and never change match scores.

For example, a player throws T20, T20 and S20. The detector finds two tips. Over time, the scoring model may learn to predict all three scores from similar visits. The detector itself stays unchanged and may still miss the third tip.

DartMac can run the detector and train the scoring model locally. Its processor lacks AVX, which the current TensorFlow detector training environment requires. See [Gameplay learning](gameplay-learning.md) for the current workflow.

## What detector training needs

A score identifies a field, but each field contains many possible landing points. Detector training needs the tip’s position in the image. The proposed upgrade would estimate those coordinates from the sequence of throws, then use the entered scores to check the estimates.

## Phase 1 — Generate tip labels with one camera

Start with a stable empty-board image. Save another stable frame after each dart lands. Compare consecutive frames to isolate the new dart, even when earlier darts remain on the board.

| Frame | Comparison | Expected new hit |
| --- | --- | --- |
| A | Empty board | None |
| B | B against A | T20 |
| C | C against B | S5 |
| D | D against C | D16 |

Players can enter all three scores after the visit. **Chronological matching assumes scores are entered in throwing order.** If the order is uncertain, a frame is missing or the evidence conflicts, keep the visit for later processing instead of guessing.

For each new dart, combine four clues.

- Use OpenCV to isolate what changed between stable frames.
- Obtain candidate tip positions from the existing detector.
- Estimate the tip from the visible shaft and its orientation.
- Use the calibrated board to check whether the candidate falls inside the entered field.

Accept only high-confidence coordinates supported by multiple clues. A matching field alone is insufficient. Keep ambiguous examples, including overlaps and hidden tips, for later reprocessing. Do not require manual review or treat an unlabelled dart as empty board.

## Phase 2 — Train, validate and deploy remotely

Send eligible labelled images to a compatible training computer, such as the Mac once its training environment is verified. Train a candidate detector and compare it with the deployed version on a separate set of accurately annotated images.

Measure missed darts, false detections and tip position errors, including tightly grouped throws. Automatically generated labels can repeat the current detector’s mistakes, so keep the evaluation set independent of those labels. Deploy to DartMac only when performance improves. Retain the previous model for automatic rollback.

### Proposed architecture

Run an optional **Vision 3 Trainer** Docker container on the stronger computer. DartScorator keeps control of the camera, images, job queue and active detector. The trainer handles TensorFlow, evaluation and model export. Only the training computer needs Docker. DartMac continues scoring and collecting examples while the trainer is asleep or disconnected.

```text
DartMac                                      Training computer
┌─────────────────────────────┐              ┌─────────────────────────────┐
│ DartScorator settings       │              │ Vision 3 Trainer container  │
│ Vision 3 worker             │   HTTPS      │ Job API and persistent queue│
│ SQLite job queue            │ ───────────► │ TensorFlow training         │
│ Images and tip annotations  │              │ Validation and ONNX export  │
│ OpenCV detector             │ ◄─────────── │ Results and model files     │
└─────────────────────────────┘   responses  └─────────────────────────────┘
```

DartMac initiates every connection, including progress checks and downloads. The trainer needs no access to the scoring database, camera, shared folders or the Docker socket.

### One-time setup

1. **Start the trainer.** Provide a Docker Compose file with a versioned image, a persistent volume for jobs and models, and a restart policy. Package the existing [training worker](../training/vision_worker.py), pinned TensorFlow dependencies, validation tools and ONNX exporter. Start with a CPU image. Offer GPU acceleration separately after testing it on supported hosts.
2. **Check compatibility.** On startup, run a small training, export and OpenCV inference test. Report the result and supported model versions. Docker cannot add missing CPU instructions. Verify the target Mac’s processor architecture and runtime before assuming acceleration is available.
3. **Pair once.** In **Vision 3 → Detector training**, choose **Add computer**. Find trainers on the local network using UDP discovery, with a manual host for networks where discovery fails. Show the computer name and require a one-time pairing code from the trainer. Bind the connection to its verified certificate and issue a revocable device credential. Discovery alone never authorizes image transfer.
4. **Prepare the private data.** Show which images and labels will leave DartMac, including any full camera frames. With consent, transfer the verified [private training pack](../README.md#install-the-private-detector-training-pack) once if the trainer lacks it. Alternatively, mount the pack read-only on the trainer. Keep private photos and checkpoints out of the Docker image.
5. **Enable automatic retraining.** Explain that qualified examples will be transferred automatically and passing models activated between games. Save the choice and paired trainer across reboots. Keep local X01 score learning independent.

### Automatic job lifecycle

| Step | What happens automatically |
| --- | --- |
| Detect | Vision 3 checks the paired trainer at startup and periodically afterwards. If unavailable, it retries with increasing delays and keeps examples locally. |
| Queue | When enough new eligible examples accumulate, freeze a job manifest in SQLite. Include the active model version, checkpoint hash, training pack version, training settings and sample IDs. Allow one active job per detector. |
| Transfer | Send the manifest first. The trainer requests only missing files by SHA-256 hash. Resume interrupted uploads and verify every file before starting. |
| Train | Rebuild the existing job folder and run the training worker from the matching trainable checkpoint. An ONNX inference model alone cannot resume training. Report progress and failures to DartMac. |
| Validate | Compare the candidate and current detector on the same independent holdout. Reject regressions in tip accuracy, missed darts or empty-board false positives. Keep the current detector if evidence is insufficient. |
| Return | DartMac downloads the candidate ONNX model, matching trainable weights, evaluation report and checksums. Verify the files and run a local OpenCV smoke test before staging the model. |
| Activate | Confirm that the base model is still current. Use the existing activation boundary between games. Preserve the previous model and weights for rollback. Mark the job complete and record the decision. |

Each sample needs an image hash, tip coordinates or verified empty-board label, calibration revision, coordinate system and any crop or perspective transform. Keep the image and tip coordinates in the same frame. Keep entire games in one dataset split to prevent nearly identical frames entering both training and validation.

### Network API and recovery

Use a small versioned HTTPS API. The following routes are proposed for the trainer.

| Request | Purpose |
| --- | --- |
| `GET /v1/health` | Distinguish an online container from a trainer ready to run the requested model. |
| `POST /v1/pair` | Exchange the one-time pairing code for device credentials. |
| `PUT /v1/jobs/{id}` | Register a fixed manifest and return missing file hashes. |
| `PUT /v1/blobs/{sha256}` | Upload a missing file in resumable chunks. |
| `POST /v1/jobs/{id}/start` | Start once all required inputs have been verified. Repeated requests return the existing job. |
| `GET /v1/jobs/{id}` | Return progress, failure details or the completed result manifest. |
| `GET /v1/jobs/{id}/artifacts/{name}` | Download a listed model file or report. |
| `DELETE /v1/jobs/{id}` | Cancel a job and remove its private working data. |

Persist the job ID and manifest hash on both machines. After a restart, reconnect to the same job before creating another. If a training run was interrupted, resume from a verified checkpoint when possible or restart that job from its frozen inputs. A network failure must never replace a working detector.

Require authentication for all job and file operations. Restrict uploads to the paired device’s jobs. Remove temporary training copies after DartMac acknowledges receipt, with an expiry for abandoned jobs. When a user deletes captures, cancel affected pending jobs and queue remote cleanup if the trainer is offline. Explain that deleting images cannot undo training already applied to a model.

### What the player sees

Use one **Automatic detector training** switch and a status line in **Detector training**. Show the paired computer, next action, eligible sample count and last result. Example messages include *Waiting for training computer · 42 examples queued*, *Training · Epoch 2 of 4*, *Update ready · Activates after this game* and *Previous model retained · Candidate missed more darts*. Offer **Pause**, **Disconnect** and **Restore previous model** where relevant.

### First implementation milestone

Reuse [TrainingJobs](../src/training_jobs.py) for scheduling, validation decisions and activation. Add a remote execution option alongside its local subprocess. Test the complete round trip using existing confirmed detector examples and verified empty boards while Phase 1 annotations are being evaluated. Disconnect the network during upload, restart the container during training and reject a deliberately worse candidate before enabling unattended updates.

## Phase 3 — Add an optional second camera

Capture the same throw from two calibrated angles. Compare the views and triangulate where possible to resolve overlapping darts, obscured tips and hits near scoring boundaries.

## Recommended first milestone

Start with single-camera capture and evaluate the proposed tip labels against independent annotations. Measure both positional accuracy and the share of throws that qualify automatically. Use those results to decide when the labels are reliable enough for unattended retraining.
