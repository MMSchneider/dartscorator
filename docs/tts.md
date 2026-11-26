Implement local player-name announcements in DartScorator using Piper TTS. Inspect the existing user creation, Add Player, game settings, audio playback, database migrations, and Docker setup first. Reuse the existing UI patterns and audio player.

## Voices

Offer these two options in a language dropdown:
- English (US) — en_US-ryan-high
- German — de_DE-thorsten-high

Run Piper on the server. Configure the model directory for the existing Docker deployment and document how to install both models and their matching config files. Synthesis must work offline once the models are installed. Accept only the two supported voice selections on the backend.

## New user

- Add a “Name pronunciation” section to the existing Add User form, with a language dropdown and a “Preview name” button.
- Generate the preview from the current name field and selected voice, before the user is saved. Play the preview through an explicit user action. If the name or language changes, invalidate the previous preview.
- When the user is added successfully, automatically generate and save the name WAV. Reuse a completed preview if it was generated for exactly the same name and voice.
- Save the user even if Piper is unavailable or generation fails. Show that the user was created and that name audio can be retried from Add Player.

## Existing users in Add Player

- Show the current language and whether a name WAV exists for the selected user. Existing users without audio should appear as “Not generated.”
- Provide a language dropdown, “Preview name,” and a “Generate name audio” button. For a user who already has audio, label the save action “Update name audio” so they can switch languages or regenerate the WAV.
- Keep the current WAV and its saved language available until the replacement has been generated and validated successfully. Previewing a different voice must not overwrite the saved clip.
- Keep the normal Add Player flow usable while audio is missing or generation is running. Apply the existing permissions for managing user data to the audio update action.

## Progress and errors

- Show an accessible progress bar while previewing, generating, or replacing name audio. Use an indeterminate bar during synthesis unless Piper provides real measurable progress. Use short status messages such as “Generating preview…” and “Saving name audio…”.
- Prevent duplicate clicks while a request is running. Show a retryable error if a model is missing or generation fails. A failed preview must leave the form usable.
- Prevent stale preview responses or overlapping updates from overwriting the latest saved name or language.

## Storage and playback

- Store the selected language and generated WAV reference against the stable user ID. Store the audio on a persistent volume, use server-generated filenames, and validate the WAV before publishing it. Use the existing authorization model when serving name audio. Never interpolate player names into shell commands.
- Regenerate the clip if the name used for announcements changes. Reuse the cached WAV during gameplay.
- Wire this into the score announcement flow using an “Announce player names” setting. Reuse the setting if it exists. Otherwise add it to the existing game audio settings with a default of off.
- With the setting on and both clips available, play the name WAV, then `after_name/<score>.wav` from the existing ElevenLabs score pack. For example, play “Mike Schneider” followed by “scores one hundred and eighty!” Use the existing audio queue so clips play in order without overlap.
- With the setting off, or if either clip is missing, play the existing standalone `<score>.wav`. Check availability before starting the name clip. If name playback fails, fall back to the standalone score.
- Apply this wherever the app already announces numeric scores using the standalone score pack. Preserve the current handling of checkout, cricket, bust, and win announcements.

## Verify

Cover new-user preview and save in both languages, existing-user generation, language replacement, and failure during replacement. Verify that an existing user without a WAV can still be added to a game, that the WAV survives a container restart, and that scores play correctly with the setting on, off, and with missing audio. Include the model setup and volume configuration in the project documentation. Report which checks ran with real Piper models and which used mocks.

## Installation and storage

Choose **Local TTS engine** in **Settings → Sounds**. Piper offers Ryan for US English and Thorsten for German. Kokoro offers Heart and Michael for US English and Emma and George for UK English. Open **Add / Edit Players** to choose a voice, preview the pronunciation and generate a new recording. Switching engines keeps existing recordings available until you replace them.

Under **Score announcements**, choose **AI voice** and select a score voice from the active engine. Use **Benchmark AI voice** to generate and play a dart announcement. The result measures generation on the app server, including loading the model and trimming the WAV. You can run it while score announcements are set to Recorded or Off. If synthesis fails during play, numeric score announcements use the recorded caller.

The Docker, Linux, macOS and Windows installers run the `tts-init` Compose service. It downloads Piper and its two models (about 235 MB), plus the Kokoro ONNX runtime, quantized model and voice pack (about 142 MB for the model and voice pack). The web service mounts the `tts` Docker volume read-only at `/opt/dartscorator/tts`. Both engines generate mono WAV files locally without an internet connection after installation. The app trims silence at both ends and leaves a short margin to protect the pronunciation.

To install the models again after a download failure, run this in the installed Compose directory:

```sh
docker compose run --rm tts-init
```

For a manually configured host, the web service accepts `PIPER_BIN` and `PIPER_MODEL_DIR`. Download both models and config files into the model directory, or copy them from an online installation. For Kokoro, use `KOKORO_TTS_DIR` to point to the directory containing `runtime/bin/python` with `kokoro-onnx` installed, `kokoro-v1.0.int8.onnx`, and `voices-v1.0.bin`. Install SoX to enable trimming. [Piper command-line setup](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/CLI.md) · [Kokoro ONNX model files](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1)

Generated name WAVs and their voice IDs are stored against the player ID in MariaDB on the persistent `dbdata` volume. Database dumps include them. ZIP backups also preserve the selected engine, score voices and per-pack name announcement setting. The engines and models stay on the `tts` volume. A fresh target can restore existing name audio from backup and install the models separately for new synthesis.
