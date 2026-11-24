# Local AI for Vision

Phase 3 adds optional, local AI inference to the existing camera calibration and dart review flow. OpenCV remains the default. Model files live in the persistent Vision data directory, outside Git.

## Model evaluation

| Candidate | Available artifact and schema | License and deployment finding |
| --- | --- | --- |
| [DeepDarts](https://github.com/wmcnally/deep-darts) | Original repository has training code and annotation data; no model weights in its Git tree. Its four board landmarks and dart output need a separate adapter. | No repository license was declared in the GitHub API. Not installed. |
| [Dart-Vision fork](https://github.com/iambhabha/Dart-Vision) | Contains D1/D2 TFLite files and Keras material. A TFLite adapter and keypoint-order validation are still required. | No repository license was declared. We do not redistribute its weights. |
| [ThrowVision](https://github.com/kashiwagiren/ThrowVision) | Includes OpenVINO YOLO11 calibration detection and YOLO11 pose tip models. Calibration classes: `20`, `3`, `bull`, `cal` (outer double), `cal1` (inner double), `cal2` (outer triple), `cal3` (inner triple). Tip has one keypoint called `0`. | Repository states MIT; [model metadata](https://github.com/kashiwagiren/ThrowVision/tree/main/models) states AGPL-3.0. Model files are downloaded separately into local storage. |
| [DartsMaschine](https://universe.roboflow.com/mytestworkspace/dartsmaschine) | Hosted object detector with `cal1`–`cal4`, `center`, `tip`. Its exact point geometry and local export path were not established. | Page states CC BY 4.0. Hosted API is not used. |
| [Universal Dart Tip Detection V3](https://universe.roboflow.com/nicholas-tonderys/universal-dart-tip-detection-v3) | Hosted YOLO pose model and keypoint dataset. Local export and the contact-point meaning of its keypoint were not verified. | Page states CC BY 4.0. Hosted API is not used. |
| [Autodarts dataset](https://universe.roboflow.com/autodarts/autodarts) | `arrow` keypoint dataset; no pretrained model listed. | Page states CC BY 4.0. Dataset not installed. |

No OV9732 scoring accuracy can be claimed yet. On one empty-board image from each of the three Pi cameras, the ThrowVision calibration model produced 79–81 detections. The current AI plus OpenCV proposal passed the full wire check on two images; the third still failed the outer triple-ring check. OpenCV won the quality comparison on all three, so the AI result was **not** substituted. On one empty-board image, the tip model produced zero detections. CPU inference on a 1280 × 720 image took approximately 1.2 seconds for calibration and 0.18 seconds for tip on Windows. A separate Pi 5 test took 1.9 seconds for calibration and 0.39 seconds for tip, after model loading. These are single-image latency measurements, not dart-tip accuracy tests.

## Install the optional runtime and model data

For a fresh Pi installation, opt in when running the installer:

```bash
bash scripts/pi/install-pi.sh --with-ai-models
```

When using the bootstrap script, pass the option through after `--`:

```bash
bash bootstrap-pi.sh -- --with-ai-models
```

This builds the local AI runtime and downloads both pinned models into persistent Vision storage. The installer verifies their size and Git blob hash. AI detection remains off until enabled in Settings. The opt-in requires a normal image build; it cannot be combined with `--no-build`.

For an existing Pi or Linux installation, run this on the host from the Dart Scorator checkout:

```bash
bash scripts/pi/install-vision-ai.sh
```

The command builds only Vision with OpenVINO, verifies and stores the pinned XML/BIN files in the configured persistent Vision storage, and recreates only the Vision service. It uses the existing Compose configuration, including any installer-selected overrides. Camera calibration and other Vision settings stay in the data mount. The script persists `VISION_AI_RUNTIME=true` for future builds. Review the ThrowVision model license before installing.

On an older checkout that does not yet contain this script, use the normal app update to get it. To add AI without updating the old checkout, set `VISION_AI_RUNTIME=true` in the existing `.env`, then run the following for the standard production mount:

```bash
sudo python3 vision/tools/install_throwvision_models.py both --root /var/lib/dartscorator/vision/models
docker compose build vision
docker compose up -d --no-build --no-deps vision
```

Open **Settings → Vision → AI Settings**. The model status should say **ready**. Select `throwvision-calibration` and `throwvision-tip`, check **Enable local AI**, choose **Hybrid**, and save. Installed models can still produce “No active local calibration model” when local AI is disabled, no calibration model is selected, or the current mode does not run AI. Test calibration first on a clear board. The **AI Auto Calibrate** button captures a frozen image and compares an AI seeded proposal against the existing OpenCV fit. Review the point overlays and confirm the sector numbering before saving. AI never replaces a saved calibration automatically.

For all three cameras, use **Settings → Vision → Calibration → Start camera setup**. Clear the board and run **Check camera placement** first. Each frozen view reports image clarity, lighting, board framing, viewing angle and whether the selected calibration AI model can see the bull and outer scoring ring. Warnings allow a first fit; failures call for repositioning, lighting changes or guided points. **Fit cameras using these images** then uses AI when the calibration model passes its check, otherwise OpenCV. Choose a visible numbered field for each camera, click inside that field, check alignment and save. The saved calibration is the same one shown in Advanced calibration and used by Tune with darts. Guided points reuse the checked image and draft when opened from this setup.

The single-camera guided wizard also shows the placement check before fitting. It lets you retake the view or continue to manual reference points if the automatic outline cannot be found.

Tip inference runs only after a throw has settled. It uses the changed image region to reject detections on existing darts. Hybrid mode keeps the OpenCV tip if it disagrees with AI and records the difference for review. **Compare OpenCV and AI** records both guesses while keeping OpenCV in charge. Detection remains a proposal that the user can accept, correct or reject.

**Tune with darts** uses the currently saved calibration and the current detection mode. Start with an empty board, throw in several areas, and compare each camera's numbered marker and score with the physical dart. The optional **Actual score** field highlights score disagreements in that session; it does not alter scoring or label the exact tip pixel. Each camera also shows whether OpenCV, AI or both supplied its tip, and their pixel separation when available. Mark each camera Correct, Wrong or Skip. A correction needs several throws where another camera was marked Correct. Its replay adjusts the camera's board geometry using frozen tip positions; it does not retrain the AI model or fix a tip detector that chose the wrong pixel. Recheck new throws after saving a correction.

The model input is derived from the already corrected camera image. Lens correction uses saved lens parameters; perspective rectification is a separate later step. Without lens parameters, the rectified board has not been lens-undistorted.

## Diagnostics and data

AI Settings shows model version, status, load time, inference time and errors. The Live Hit Map shows the model method and AI/OpenCV pixel difference for a reviewed throw. The existing Diagnostics tab still provides before/after frames, mask, annotated tip, camera guesses, CPU, capture FPS and processing FPS.

Enable **Record datasets** in Diagnostics before collecting examples. After saving an AI-assisted calibration, the frozen image, predicted points, OpenCV points, final points, camera identity and lens settings are stored in `/data/datasets/calibration`. Reviewed throw evidence stays under `/data/datasets/<event-id>`.

Export local evidence for annotation and later training:

```bash
python3 vision/tools/export_ai_dataset.py /var/lib/dartscorator/vision/datasets ./vision-training.zip
```

The exporter creates deterministic train/validation/test splits. A confirmed score supplies a board-coordinate label; it does **not** verify the AI or OpenCV tip pixel. The exported `tip_contact_pixel` stays empty until a person labels that contact point. Training dependencies and training data are separate from the production service.

## Model contract

Additional local model directories under `/data/models/<id>` need `manifest.json`, `model.xml` and `model.bin`. The manifest declares `task` (`calibration` or `tip`), `format` (`openvino_yolo`), `classes`, `keypoints`, `input_size`, version and license. The decoder refuses output tensors that do not match the declared schema. Calibration currently accepts the ThrowVision outer double-ring and bull classes; tip currently accepts a `tip` or `dart` class with a `tip` or `0` contact keypoint. Unknown keypoint order is not silently remapped.
