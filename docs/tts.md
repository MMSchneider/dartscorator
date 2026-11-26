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