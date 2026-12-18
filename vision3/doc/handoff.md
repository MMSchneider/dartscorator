# Vision 3 progress and pending work

Snapshot of `feature/vision3` through `e3787b5` on 18 December 2026.

**Resume with an independently labelled single-camera trial.** We can collect throws and train candidates. We still need to measure how often the proposed tip is accurate enough to trust, especially near wires and behind other darts. Keep unattended detector updates off during this trial.

## What works today

- **Camera and calibration.** The optional native worker serves the webcam tester through DartScorator. Camera setup, Live throw, Camera debug and X01 learning share a host stream and saved framing. A matching empty-board reference supplies missing board geometry. Recapture it after moving the camera. See [camera setup](gameplay-learning.md#set-up-the-board).
- **X01 score learning.** Capture receipts show which visits were saved. The local model learns unordered scores from eligible visits and empty boards, with whole games reserved for validation. Estimates leave match scores and detector weights unchanged. Captures can be reviewed, corrected, excluded, backed up or reset. See [gameplay learning](gameplay-learning.md).
- **Experimental tip capture.** A complete sequence contains an empty board and one frame after each dart. Detector endpoints or silhouette changes suggest tips. The gallery supports inspection and manual correction. Only eligible first-dart images with confirmed or corroborated points can enter detector training by opt-in. A matching score alone is insufficient. Incomplete sequences can still yield a normal visit photo. See [individual throws](gameplay-learning.md#individual-throw-capture).
- **Experimental remote training.** A paired trainer can resume uploads and train from bundled D2. Sending first-dart photos requires separate consent. The trainer checks ONNX export against Keras and evaluates held-out D2 sessions, empty boards and independent real throws. Without real recordings the candidate stays inactive. The scorer rechecks files and labels before staging. Game-boundary activation is optional and rollback is manual. See [trainer setup and data transfer](../README.md#pair-a-remote-trainer).
- **Also merged with this work.** History and player statistics separate X01 averages and checkout figures by single-out and double-out rules.

## Pending activities in suggested order

### 1. Measure capture and tip quality

- [ ] On the deployment host, record camera settings, capture rate with and without training, missed transitions and complete sequences per visit. Check camera movement, removal, hands, lighting changes and overlapping darts.
- [ ] Reserve whole games outside training. Independently mark entry points and record individual scores, misses and bounce-outs. Use a second view to establish hidden contacts where possible. Keep uncertain examples separate. Follow the [recording format](vision-api.md#independent-real-throw-validation-recordings).
- [ ] Compare the detector alone with the current proposals on the same games. Report board error in millimetres, automatic coverage, wrong accepted scores, false positives per empty frame and DartMac CPU latency. Break out hidden tips and wire-adjacent throws. Agree on acceptance limits before widening eligibility.

### 2. Verify deployment and recovery

- [ ] Run a real job with held-out recordings mounted at `/state/real-validation`. Verify rejection of a worse model, staging of a passing model, activation between games and restoration of the previous detector. Earlier activation tests used synthetic approval state.
- [ ] Interrupt upload, restart the trainer mid-run and correct a submitted label. Verify missing files resume, frozen inputs are reused and stale evidence blocks activation. Check remote cleanup after deletion while offline.
- [ ] Support incremental remote training from an activated model. Today a different active version pauses remote jobs. Define regression criteria and test automatic rollback before enabling unattended updates.

### 3. Investigate remaining misses

- [ ] If occlusion remains a major source of errors, evaluate the [paired-frame experiment](vision-upgrade.md#next-experiment-for-hidden-tips) against the same baseline. Retain prior darts and abstain on ambiguous contacts.
- [ ] Evaluate synchronized, separately calibrated cameras for fully hidden contacts. Comparing camera angles separately does not provide simultaneous capture.

## How to read the earlier documents

[Empty board](empty-board.md) records the original standalone requirements. The [API verification notes](vision-api.md#verification-coverage) describe earlier worker tests, including a rejected candidate. The [upgrade proposal](vision-upgrade.md) mixes delivered features with future design. Use the linked setup guides above for current controls and this checklist for follow-up work.
