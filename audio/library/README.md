# Factory sound library

Put factory WAV files directly in this folder and commit them with the app. Use a lowercase `.wav` extension, a filename that starts with a letter or number, and a file size of at most 10 MB. Filenames can contain ASCII letters, numbers, spaces, dots, underscores, hyphens, and parentheses, with up to 80 characters before the extension.

Production Docker images install these sounds on first startup and add new factory filenames on the first startup after an update. They appear in **Settings → Sounds → Sound library** and can be assigned to any event.

Each factory filename is offered once per sound volume. An existing file with the same name takes precedence. Once a filename has been processed, users can replace or delete their installed copy, and restarts and updates respect that choice. Give a revised factory recording a new filename if existing installations should receive it.

The X01 automatic scoring effects are original synthesized mono PCM recordings at 44.1 kHz. `dart_impact.wav` combines a short noise transient with damped board resonances. `board_clear.wav` is a two-tone confirmation cue. Both are optional. The existing `dart_hit.wav` remains the Connect Four sound.
