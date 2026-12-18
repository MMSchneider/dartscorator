Implement a single-camera detection, data collection, and model improvement
workflow in my standalone dart scoring app.

The scoring app currently runs separately from DartScorator. Keep it
standalone. There is no keypad integration today. Implement the camera
workflow, training pipeline, and webpages in the standalone app, and
provide a versioned API for future DartScorator integration. Do not modify
DartScorator, its database, or the keypad firmware.

My immediate problem is that the current AI model sometimes detects dart
tips on an empty board. I want to capture an empty-board reference once
from the camera’s final playing position. After that, the app should
silently collect examples of these false positives and use them to
fine-tune the model when enough usable data is available. I do not want
to review images or manually mark tips.

First inspect the repository. Identify the existing test suite, camera
pipeline, calibration, inference backend, model and label formats,
training scripts, and deployment setup. Reuse those components and the
app’s existing UI patterns.

1. Extend the existing Testing / Debug page

Show two side-by-side views from the same physical camera:

- OpenCV view. Show the frame, a toggleable change mask, and the active
  comparison reference. Let me see whether the frame is being compared
  with the captured empty board or the last accepted stable board state.
- AI view. Show raw dart-tip candidates, confidence, and the projected
  board segment when calibration is available. Indicate which candidates
  passed the OpenCV change check and why others were rejected.

Synchronize the views by frame ID or timestamp. If inference runs more
slowly than the camera, show the matching OpenCV overlay for the actual
frame used by AI. A raw AI phantom should remain visible while the test
result shows that no hit was accepted.

Add a “Capture empty-board reference” button and a reference thumbnail.
My click confirms that I physically cleared the board. Wait for a stable
frame. Show a clear message if motion prevents capture or the camera is
unavailable. A raw AI false positive must never prevent reference capture.

Persist the reference with the camera identity, resolution, crop,
rotation, preprocessing settings, and calibration revision. Restore it
when the same setup is reopened. If the geometry becomes incompatible or
the camera moves enough to invalidate the reference, request recapture
before resuming verification and automatic training labels.

Show clear states such as “Reference needed”, “Waiting for board to
settle”, “Empty board”, “Occupied and unchanged”, “New change detected”,
and “Inconclusive”.

2. Verify an empty board and detect new darts

Keep two references:

- The user-captured empty board, used to check whether the board is empty
  again after dart removal.
- The last accepted stable board state, used to detect a newly thrown
  dart when earlier darts are still in place.

Compare stable frames within the calibrated board area using consistent
preprocessing. Require localized changes to persist across stable frames.
Treat hand occlusion, broad exposure changes, camera movement, and
ambiguous changes as inconclusive while the scene settles.

When a stable localized change appears, use the existing AI model to
propose the tip. Require the candidate to be consistent with the changed
region and exclude darts already accepted. Update the last accepted board
state only when a new dart is confirmed. An occupied board left untouched
must not produce another hit. An empty board must not produce an accepted
hit even if the raw model reports one.

After removal, wait for a stable match to the empty-board reference and
reset the throw state. Keep the original empty reference until the user
recaptures it.

3. Collect training samples silently

Add a “Collect training samples” toggle. When enabled, collection runs
while the configured camera is active, even with both webpages closed.
Reuse the existing camera stream and inference results.

Empty-board false positives:

- Save the exact frame that produced the phantom detection when OpenCV
  confidently identifies a stable empty board and AI predicts a dart on
  that same frame at the configured inference threshold.
- Preserve the frame geometry and preprocessing needed to reproduce the
  model input. Store the phantom location and confidence as diagnostic
  metadata.
- Export zero dart-tip annotations. If the model also requires board
  landmarks or board geometry, preserve those labels using the valid
  calibration and the existing label format.
- Skip unstable, inconclusive, or incompatible frames. Deduplicate
  near-identical images so a persistent phantom on one wire does not
  fill the dataset or trigger a training run by itself.

Real throws:

- Buffer timestamped camera frames and stable before/after changes.
  The standalone app can retain these as unlabeled recordings.
- Until a score integration exists, use compatible independently labeled
  real-throw data already available to the project. Do not treat the
  current model’s own detections as verified scoring labels.
- When a future client supplies confirmed individual scores, match them
  to captured changes by game, turn, and throw order. Support entries
  made between throws, after all three throws, or a mixture. Apply undo
  and corrections. Skip ambiguous matches rather than shifting subsequent
  labels. A visit total alone cannot identify individual darts.
- A confirmed segment is different from an exact tip coordinate.
  For automatic tip labels, require agreement between the visual change,
  the candidate tip, and the confirmed segment. Never move a tip into
  the entered segment to make it fit.
- Initially export first-dart positives only. Export later full-board
  frames only when every required visible dart is labeled. Later throws
  can still be used for scoring validation if their expected scores
  can be matched reliably.

There is no manual image review queue. Skip unusable samples automatically
and surface aggregate skip reasons on the training page. Persist sample
provenance, collection session, camera and reference revision, model
version, and label source. Assign entire recording sessions to training or
held-out evaluation before use to avoid leaking nearly identical frames.

4. Retrain a candidate model in the background

Add an “Automatic retraining” toggle. Default the configurable trigger
to 20 new, distinct, eligible training samples. Empty-board negatives
count toward the trigger. Treat the threshold as a reason to try an
update, not as the size of the full training dataset.

Fine-tune a copy of the active model’s compatible trainable checkpoint.
Mix the new examples with existing labeled positives and older negatives,
including suitable local positives when available. If essential training
assets are missing, report exactly what is missing on the training page.

Use one training job at a time in a separate worker process or the app’s
existing job runner. Pin the dataset snapshot, base checkpoint, and
training settings for each run. Keep inference and capture responsive.
Queue work for idle time if training interferes with camera performance.
Continue collecting samples for the next batch during training.

Persist job state, progress, metrics, and errors. Recover cleanly from
restarts. Failed, interrupted, and rejected runs must leave the active
model usable. Do not repeatedly retrain on an unchanged failed batch.

5. Evaluate improvements and manage model activation

Compare the active and candidate models on the same held-out recordings,
using identical preprocessing, thresholds, frame selection, and scoring
logic. Store the evaluation set version, counts, and denominators.

Report:

- Raw empty-board false positives before OpenCV filtering. Show empty
  frames with at least one phantom detection divided by empty frames
  evaluated.
- Phantom hits accepted by the complete pipeline on empty recordings.
- Correct segment scores, missed darts, wrong segments, and extra hits
  on independently labeled real throws.

An approved candidate must meet the configured minimum reduction in
raw empty-board false positives, produce no accepted phantom hits on
the held-out empty recordings, and avoid increasing misses, wrong
segments, or extra hits on held-out real throws. Verify the exported
candidate in the app’s inference runtime before approval. Training loss
alone cannot authorize promotion.

If real-throw validation data is unavailable, still show the measured
empty-board comparison and mark the candidate “Awaiting real-throw
validation”. Keep the active model while that criterion is unverified.
Do not present results from synthetic frames as measured scoring gains.

In standalone mode, stage approved candidates and provide an “Activate
approved model” action. An empty board alone does not establish that a
game is finished. Apply the requested switch when frame processing is
idle, reset transient dart tracking, and preserve the previous model
for rollback. When a future client supplies reliable game boundaries,
allow automatic activation between games. Record every model decision
and its reason.

6. Add a “Training & Model Performance” webpage

Add a dedicated page to the standalone app’s own navigation. Use
persisted server-side state and the app’s existing live-update mechanism,
or light polling if needed. Closing the page must not interrupt training.

Show four areas:

A. Collection and readiness
   Show the camera and reference status, collection and retraining
   toggles, unique samples since the last batch, and progress toward
   the next trigger. Show eligible negatives, eligible positives, and
   held-out validation coverage. Summarize skipped samples and why.
   Show whether the toolchain is ready and identify missing assets.

B. Current training run
   Show the phase, elapsed time, last update, training device, dataset
   size, and base model. Use actual progress such as “Epoch 4 of 12”
   when available. Use an indeterminate indicator for phases without a
   measurable total. Show reported training curves when available.
   Explain queued, blocked, failed, and interrupted states and provide
   an expandable diagnostic log.

C. Active vs. candidate improvement
   Make this the main result after evaluation. Show counts, rates when
   meaningful, and the absolute change for each outcome. Clearly label
   raw false detections separately from accepted phantom hits. Show
   whether the candidate passed, failed, or needs more data and identify
   the exact criterion. Show the recording set behind the comparison.

D. Models and run history
   Show the active model, previous model, and staged candidate. Add
   activation and rollback controls using the app’s existing permissions.
   Show run dates, dataset sizes, evaluation results, and decisions.
   If a history chart connects comparable runs, mark changes to the
   evaluation set so those comparisons are clear.

Make the page usable on desktop and tablet. Keep status understandable
without color alone. No player needs to open this page or take any
action during a game.

7. Provide a versioned API for future DartScorator integration

Use the app’s existing API conventions, or JSON endpoints under
`/api/v1` if none exist. Document endpoints, payloads, and representative
success and error responses. Follow the app’s access controls for remote
use. Do not add a DartScorator client or keypad adapter in this task.

Provide three capabilities:

A. Read vision observations
   Expose a cursor-based event feed with board state changes and accepted
   dart observations. Include a stable event ID, capture timestamp,
   camera ID, and model version. For darts include the projected segment,
   tip coordinates and their coordinate system, and confidence when
   available. A client should be able to resume reading after disconnect.
   These events are observations. They do not write scores into
   DartScorator or any other scoring system.

B. Submit game context and confirmed scores
   Accept optional game and turn lifecycle events, ordered individual
   scores, and corrections or undo. Use game and turn IDs, throw order,
   and stable client event IDs. Validate segment values and represent
   misses and bounce-outs if the scoring rules distinguish them.
   Persist valid input before acknowledging it and make retries
   idempotent. Reject conflicting reuse of the same event ID.

   Use capture order and game/turn context for matching, not the
   timestamps of keypad entry alone. Apply later corrections to affected
   labels and evaluations. Keep running dataset snapshots immutable.
   If a correction changes data used for a candidate, invalidate the
   affected evidence and require reevaluation or retraining as applicable
   before promotion.

C. Read service status
   Expose camera and calibration readiness, empty-reference status,
   whether vision observations are available, and the active model
   version. Status requests must not depend on the training worker or
   interrupt vision processing.

8. Deliver the training toolchain for the standalone app’s host

Determine which framework actually trained the current model, its
compatible checkpoint and training configuration, and the format the
app uses for inference. If the repo has only an inference artifact,
identify the exact training checkpoint and configuration needed.

Provide an install script or worker container configuration, pinned
dependencies, and exact installation and readiness-check commands for
the deployment machine. Support Linux Mint if that is the host. Include:

- A compatible Python version and isolated training environment. If the
  app is already deployed in Docker, use a separate training worker
  container consistent with its existing deployment.
- The project’s actual training framework and architecture package.
  Use matching PyTorch and Ultralytics versions only if that is how
  the current model is trained.
- Required image processing, dataset, and annotation validation tools.
- The exporter for the app’s inference format and the runtime needed
  to verify the export.
- The correct CPU or supported GPU packages and OS dependencies. Run
  a framework device check to confirm real GPU availability. On a
  CPU-only host, measure a small trial before enabling training during
  play, and defer runs to idle time if capture performance suffers.

Keep dependency installation outside the scoring server’s startup and
request paths. Report which training device, checkpoint, datasets,
output location, and export runtime pass readiness checks. Run a small
smoke test from checkpoint through training and export to a successful
inference with the candidate. Confirm the application stays usable
while that test runs.

9. Verify end to end

- Run without a DartScorator connection. Capture the empty reference.
  Show a raw phantom in the AI panel and no accepted hit. Confirm the
  exact frame becomes one correctly labeled hard negative and duplicate
  frames are suppressed.
- Test first and later darts, untouched darts left in the board,
  removal, a passing hand, and a temporary lighting change.
- Verify that collection continues with the webpages closed. Verify
  persistence after a service restart and recapture after incompatible
  camera changes.
- Exercise the API with a small client or recorded events. Verify
  immediate, delayed, and mixed score entries, plus duplicates, undo,
  corrections, missing throws, and observation-feed reconnection.
- Verify visible job progress, candidate evaluation, insufficient
  validation, rejected candidates, interrupted jobs, staged activation,
  and rollback. Verify automatic activation at a game boundary only
  when a client supplies that lifecycle context.
- Report which checks used a physical camera, recorded footage, or
  synthetic fixtures. State which host and device ran training and what,
  if anything, remains unverified on the deployment machine.

Deliver the working implementation, the deployment toolchain, and
the API documentation in the standalone scoring app.
