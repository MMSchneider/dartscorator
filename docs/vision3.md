DartScorator – Vision3 Continuous Learning and Automatic Training System
Project objective

Extend the existing DartScorator Vision3 recognition system with an automatic, continuous machine-learning improvement mechanism.

DartScorator already has a pretrained Vision3 model that is used for dartboard recognition.

The existing pretrained Vision3 model and its functionality must be extended, not replaced.

The goal is to use normal gameplay with manual keypad score entry to continuously collect labeled webcam images and improve the existing recognition capabilities over time.

The system must work entirely locally, automatically and in the background.

The user must not have to annotate images, identify individual darts, start training manually or perform additional actions.

Real-time scoring and webcam recognition must always have priority over background training.

1. Mandatory initial architecture analysis

Before changing any code, thoroughly inspect the existing DartScorator repository.

Identify:

The existing Vision3 model architecture.
The pretrained model files and their storage locations.
The machine-learning framework and version.
The existing inference pipeline.
The existing dart detection and localization implementation.
The existing score recognition implementation.
The existing empty-board recognition functionality.
The webcam capture and image preprocessing pipeline.
The keypad input and manual score entry workflow.
The player-turn and game-state management.
The model loading, caching and lifecycle management.
The application's threading and background processing architecture.

Determine exactly how Vision3 currently processes an image and produces its recognition results.

Determine whether Vision3 uses:

Object detection.
Image classification.
Segmentation.
Keypoint detection.
Multiple model heads.
A combination of these approaches.

Do not assume the architecture.

Determine which parts of Vision3 can already be fine-tuned and which parts require additional output heads, loss functions or training infrastructure.

Reuse existing components wherever possible.

Do not create a second independent recognition system.

Do not replace the pretrained Vision3 model with an entirely new model.

Before implementation, provide a concise architecture analysis and implementation plan.

2. Core concept: Learn from normal gameplay

The existing keypad input is the source of ground-truth score labels.

Whenever a player completes a normal turn and enters the three dart scores manually, DartScorator should automatically associate the corresponding webcam image with the entered scores.

Example:

Webcam image:

One complete dartboard image.
Three visible darts.

Manual keypad input:

18, 5, 6.

Training record:

Image: complete dartboard.
Ground-truth scores: 18, 5, 6.

Other examples:

T4, T6, D7.
T20, 5, D10.
20, 20, 1.
D20, T19, S5.

Use the actual score notation supported by DartScorator.

The system must not require individual dart annotations.

The entire board image and the associated three-dart score combination are sufficient for the initial learning task.

IMPORTANT:

The manually entered scores are ground-truth labels for the score combination, not automatically ground-truth labels for the individual pixel positions of the darts.

Keep these two types of information strictly separate.

3. Automatic webcam image collection

Extend the existing webcam functionality.

When a player completes a turn and confirms the three scores through the keypad:

Identify the correct board image for that turn.
Capture or retrieve the corresponding webcam frame.
Associate the frame with the confirmed score combination.
Create a training dataset record.
Save it asynchronously.
Continue normal gameplay without waiting for image processing or disk operations.

Prefer using an existing buffered webcam frame if the application already maintains suitable frames.

Otherwise, request a frame from the existing webcam capture service.

Do not introduce a second camera capture pipeline.

The image must represent the board state containing the darts from the completed turn.

Handle:

Multiple consecutive player turns.
Multiple games.
Cancelled turns.
Corrected score entries.
Incomplete turns.
Retakes and busts.
Camera disconnection.
Duplicate captures.
Delayed keypad input.

If a score is corrected, update the corresponding dataset metadata instead of creating conflicting labels.

If the application cannot reliably establish the correct image/turn association, mark the sample as uncertain and exclude it from automatic training.

Never silently create an incorrect training label.

4. Distinguish combined-score learning from individual dart localization

This distinction is essential.

Implement two logically separate learning tasks.

A. Combined-score recognition

This is the initial mandatory training task.

Input:

Complete dartboard image.

Ground-truth output:

Three-dart score combination.

Examples:

[18, 5, 6]
[T4, T6, D7]
[T20, 5, D10]

The system learns to associate complete board images with the manually entered score combination.

Investigate whether the existing Vision3 architecture can support this task using:

Existing classification outputs.
Additional prediction heads.
Multi-label or multi-output classification.
Suitable loss functions for the three score positions.

Choose the smallest appropriate extension compatible with the existing architecture.

Preserve the existing score notation and scoring logic.

If dart order is not reliably known, do not introduce an artificial ordering assumption. Represent the three scores as an unordered combination or use the existing reliable order information if available.

B. Dart localization and position recognition

This is a separate task.

The existing Vision3 system may already detect individual darts and estimate their positions.

Preserve and improve this functionality.

However, do not pretend that the combined score labels automatically provide exact individual dart bounding boxes, coordinates or pixel-level positions.

Use the following distinction:

Combined-score labels: available automatically from keypad input.
Individual dart-position labels: only available from a trustworthy existing Vision3 detection or another reliable annotation source.

Where appropriate, use existing Vision3 predictions as pseudo-labels for additional learning.

However:

Never treat low-confidence predictions as ground truth.
Do not reinforce incorrect predictions indefinitely.
Use confidence thresholds and validation.
Keep pseudo-labeled samples separate from manually labeled samples.
Do not let pseudo-labels degrade the pretrained model.

The initial implementation must work without manual dart-position annotations.

5. Extend the existing pretrained Vision3 model

The pretrained Vision3 model must remain the foundation.

Investigate the best way to extend its existing architecture.

Possible approaches, depending on the existing implementation:

Fine-tune selected existing layers.
Add a dedicated combined-score prediction head.
Add or improve an empty-board classification head.
Reuse existing visual feature extraction.
Preserve existing dart detection and localization heads.
Use a multi-task training architecture if appropriate.

Do not unnecessarily duplicate feature extraction.

Preserve the existing pretrained knowledge.

Use conservative fine-tuning settings.

Implement mechanisms to prevent catastrophic forgetting, including:

Validation against representative historical data.
Retention of pretrained weights.
Conservative learning rates.
Training/validation separation.
Representative replay samples from the original dataset.
Comparison against the currently active model.

If necessary, freeze selected pretrained layers initially and gradually enable fine-tuning after sufficient new training data has accumulated.

The implementation must be compatible with the actual Vision3 architecture discovered during repository analysis.

6. Persistent local training dataset

Implement a robust local dataset manager.

Every collected sample should include:

Unique sample ID.
Original webcam image.
Image dimensions.
Timestamp.
Game ID.
Player ID where appropriate.
Turn ID.
Three original score labels.
Normalized score labels.
Board-state information.
Camera calibration reference.
Model version used for inference.
Model confidence if available.
Capture source.
Sample validation status.
Training status.
Whether the labels are manually confirmed or pseudo-labeled.

Use the existing storage architecture where possible.

Keep the original images permanently by default.

Provide configurable retention and storage limits, but never silently delete images that have already been used for training.

When a storage limit is reached:

Notify the user.
Provide configurable retention policies.
Prefer archiving or compressing old samples.
Never silently destroy the historical dataset.

Support dataset backups and recovery where compatible with the existing application.

Avoid duplicate image storage.

7. Empty-board recognition and learning

Improve the existing Vision3 empty-board recognition functionality.

The system should automatically collect suitable empty-board images.

Potential sources:

Initial empty board before a game.
Empty board after all darts have been removed.
Empty board before a new player's turn.
Confirmed empty-board states detected by the existing application.

Store these samples with a dedicated EMPTY_BOARD label.

Do not assume that a board is empty simply because the current model cannot detect darts.

Use reliable game-state transitions and existing board-state mechanisms to establish trustworthy empty-board labels.

For example:

If the application knows that all darts have been removed and the board is ready for the next turn, this is a strong source of an empty-board training sample.

Collect examples under different normal conditions:

Slight lighting variations.
Different ambient brightness.
Normal camera noise.
Small exposure variations.
Different board wear conditions.

Because the camera is fixed, preserve the existing camera calibration and board geometry.

Do not unnecessarily retrain geometric calibration from scratch.

Keep empty-board classification separate from the combined-score task, while allowing both tasks to share the Vision3 feature extractor where technically appropriate.

8. Background training engine

Implement a dedicated background training worker inside DartScorator.

The training worker must run independently of:

The UI thread.
The webcam capture thread.
Real-time inference.
The scoring and game-state logic.

Use the most appropriate background execution model supported by the existing application framework.

Requirements:

Low CPU priority where supported.
Small training batches.
Configurable training interval.
Configurable batch size.
Configurable minimum number of new samples.
Configurable resource limits where supported.
Thread-safe communication.
Graceful shutdown.
Crash recovery.
Training checkpoint support.
Automatic resume after application restart.

Training must yield immediately when real-time scoring requires resources.

Pause or reduce training when:

A new scoring operation is underway.
Webcam processing latency increases.
CPU usage exceeds the configured threshold.
GPU resources are needed for latency-sensitive inference.
The application is shutting down.

Resume training automatically when resources become available.

Do not block the main application while training is running.

Do not allow training operations to monopolize the GPU.

If GPU training is unavailable, use CPU training with conservative resource limits.

If the application is closed during training, save the latest safe checkpoint and resume later.

9. Training data quality and dataset balancing

Implement strict quality checks.

Reject or quarantine:

Corrupted images.
Missing score labels.
Incomplete turns.
Unconfirmed score corrections.
Incorrect image/turn associations.
Images with severe motion blur.
Images with major camera movement.
Images where the board is significantly obscured.
Duplicate samples.

Detect near-duplicate images to prevent overrepresentation of almost identical board states.

Maintain a balanced training dataset.

Avoid a situation where frequent scores dominate the training process.

Balance samples across:

Different score combinations.
Different board regions.
Single, double and triple segments.
Bull and outer bull.
Empty-board examples.
Different lighting conditions.

Do not discard rare but valuable samples merely because they occur infrequently.

Preserve the original manually entered labels even if the current Vision3 model predicts something different.

Manual confirmed labels always have priority over model predictions.

10. Prevent model degradation and catastrophic forgetting

This is a critical requirement.

The system must never automatically replace a working pretrained model simply because a training run has completed.

Use a separate candidate model.

Workflow:

Load the currently active Vision3 model.
Load a training checkpoint.
Train a candidate model using validated samples.
Evaluate the candidate on a fixed validation dataset.
Compare it with the currently active model.
Check for regressions in existing functionality.
Activate the candidate only if it passes the acceptance criteria.
Preserve the previous working model.
Automatically roll back if subsequent monitoring detects a significant regression.

Evaluation should cover:

Combined-score recognition.
Existing dart detection.
Dart localization where supported.
Empty-board recognition.
Confidence calibration.
Recognition latency.
Memory usage.

Do not accept an improvement in combined-score recognition if it causes unacceptable deterioration in existing dart detection or empty-board recognition.

Use configurable acceptance thresholds.

Keep a history of all model versions and their evaluation results.

11. Training data history and future improvements

The historical dataset is a long-term asset.

Do not delete training images after a successful training run.

Maintain a persistent historical dataset that can be used for future model improvements.

Track which samples have already been used in which model versions.

Support:

Reusing historical samples.
Retraining with larger datasets.
Dataset versioning.
Training experiment tracking.
Model rollback.
Dataset export and backup.
Future model architecture upgrades.

The dataset should remain independent of a particular Vision3 model version.

This ensures that future Vision3 improvements can benefit from all accumulated gameplay data.

12. Background training status and settings

Integrate a compact training section into the existing DartScorator interface.

Do not create a separate application.

Display:

Automatic image collection enabled/disabled.
Automatic training enabled/disabled.
Total historical samples.
Manually labeled samples.
Empty-board samples.
Samples waiting for training.
Samples used for training.
Quarantined samples.
Current Vision3 model version.
Latest candidate model version.
Last training timestamp.
Last validation result.
Current worker status.
Current training resource usage.
Last training error, if any.

Settings:

Enable/disable automatic image collection.
Enable/disable automatic background training.
Minimum number of new samples before training.
Training batch size.
Training interval.
Maximum CPU usage where supported.
GPU training enable/disable.
Maximum dataset storage.
Historical dataset retention policy.
Candidate model acceptance thresholds.

Automatic collection and automatic training must be independently configurable.

Disabling training must not disable normal Vision3 recognition.

Disabling collection must not remove historical training data.

13. Logging and diagnostics

Implement structured logging.

Record:

Webcam image captured.
Image associated with game and turn.
Score labels assigned.
Label corrected.
Sample accepted or quarantined.
Sample used for training.
Training started.
Training paused.
Training resumed.
Training completed.
Candidate model evaluated.
Model activated.
Model rejected.
Model rolled back.
Resource limit reached.
Worker failure.

Provide sufficient diagnostic information to investigate incorrect image/label associations.

Avoid logging unnecessary image content.

14. Performance requirements

The application must remain fully usable during background training.

Priority order:

Real-time dart recognition.
Real-time scoring.
Webcam capture and processing.
User interface responsiveness.
Dataset image storage.
Background training.

Define and measure:

Scoring latency.
Webcam processing latency.
CPU utilization.
GPU utilization where available.
Memory consumption.
Background training throughput.

Background training must adapt to available resources.

Never sacrifice real-time scoring performance for model training.

15. Automated tests

Add tests for:

Dataset and labels
Image correctly associated with the completed turn.
Three scores correctly stored.
Different score notation formats.
Corrected keypad entries.
Multiple consecutive player turns.
Multiple games.
Cancelled turns.
Incomplete turns.
Duplicate image prevention.
Dataset persistence after restart.
Vision3 training
Pretrained model remains available.
Candidate model is trained separately.
Combined-score training works.
Existing recognition functionality remains available.
Empty-board training works.
Validation correctly rejects degraded models.
Model rollback works.
Historical samples can be reused.
Background processing
Worker starts and stops correctly.
Training pauses during scoring.
Training resumes after scoring.
CPU resource restrictions work where supported.
Worker failure does not interrupt gameplay.
Application shutdown preserves training checkpoints.
Performance
No UI blocking.
No webcam thread blocking.
No unacceptable scoring latency increase.
No excessive memory consumption.
16. Implementation phases

Implement the feature incrementally.

Phase 1 – Architecture analysis

Inspect Vision3, pretrained weights, camera pipeline and game workflow.

Document the recommended integration architecture.

Phase 2 – Automatic image collection

Implement webcam image capture and reliable association with manually entered score combinations.

Phase 3 – Persistent dataset

Implement local storage, metadata, dataset management and sample validation.

Phase 4 – Empty-board learning

Integrate reliable empty-board sample collection and labeling.

Phase 5 – Vision3 training integration

Extend the existing pretrained Vision3 architecture for combined-score learning and empty-board improvement.

Preserve existing dart detection and localization functionality.

Phase 6 – Background training

Implement low-priority training, checkpoints, resource management and automatic pausing.

Phase 7 – Model validation and lifecycle

Implement candidate models, evaluation, acceptance thresholds, versioning and rollback.

Phase 8 – UI and diagnostics

Integrate training statistics, settings and logging.

Phase 9 – Testing and optimization

Run automated tests and validate normal gameplay performance.

17. Mandatory implementation rules
Extend Vision3 instead of replacing it.
Reuse the existing webcam capture pipeline.
Reuse the existing score input and game-state logic.
Do not require manual image annotation.
Do not require individual dart identification for the initial training workflow.
Do not confuse combined-score labels with individual dart-position labels.
Preserve historical training images.
Preserve pretrained knowledge.
Do not train the active production model in place.
Do not activate unvalidated models.
Never let background training interfere with normal scoring.
Keep everything local.
Do not introduce unnecessary external services or cloud dependencies.
Maintain compatibility with the existing DartScorator functionality.
Follow existing project conventions and coding standards.

If an architectural limitation prevents a requirement from being implemented as described, document the limitation and propose the smallest suitable extension before making major changes.

Do not silently remove or simplify existing functionality.

18. Expected final result

After implementation, DartScorator should:

Continue using the existing pretrained Vision3 model.
Automatically capture webcam images during normal keypad-based games.
Associate complete board images with the three manually entered dart scores.
Build a permanent local historical training dataset.
Automatically collect reliable empty-board images.
Continuously improve Vision3 through background training.
Preserve existing dart detection and localization functionality.
Validate every candidate model before activation.
Automatically roll back models that degrade recognition quality.
Run all training locally with low resource consumption.
Pause training whenever normal gameplay needs resources.
Require no additional user interaction during normal games.

First analyze the existing repository and Vision3 implementation. Present the integration plan and identify any architectural limitations. Then implement the feature incrementally without disrupting existing DartScorator functionality.