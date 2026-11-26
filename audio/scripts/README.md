# DartScorator – Caller Audio Generator

Generates individual WAV announcements using the ElevenLabs `dart` voice, including scores 1–180, no score, possible checkouts, X01, Cricket and match announcements.

## 1. Setup

Install Python 3 and open a terminal in the folder containing `generate_dart_scores.py`.

```bash
python -m pip install requests num2words
```

Create an [ElevenLabs API key](https://elevenlabs.io/app/developers/api-keys) with text-to-speech access. The script prompts for the key when needed. Your existing `dart` voice ID is already configured.

## 2. Generate audio

Preview the library without spending credits:

```bash
python generate_dart_scores.py --dry-run
```

Generate nine test announcements and listen to them:

```bash
python generate_dart_scores.py --test
```

Generate the full library:

```bash
python generate_dart_scores.py
```

## 3. Optional commands

| Command arguments | Purpose |
|---|---|
| `--category scores` | Scores only |
| `--category checkout` | Checkout announcements only |
| `--category cricket` | Cricket announcements only |
| `--category x01` | X01 announcements only |
| `--category match` | Match announcements only |
| `--category general` | General announcements only |
| `--only 180.wav --force` | Regenerate score 180 |
| `--name "Club Caller"` | Set the display name in Sounds settings |
| `--output ../packs/club` | Write a separate caller pack |
| `--help` | Show all options |

Example: regenerate a more dramatic 180:

```bash
python generate_dart_scores.py --only 180.wav --force --style 0.9 --stability 0.25 --speed 0.9
```

## 4. Output

The default output is `audio/packs/dart/`. Scores are saved as `scores/0.wav` through `scores/180.wav`. Event recordings go in `events/<event-id>/` and extra phrases go in `extras/`. WAVs are 24 kHz, 16-bit mono. `catalogue.json` lists the available announcements and `pack.json` defines the caller's display name and default clip for each event.

Add a caller by choosing a new lowercase directory under `audio/packs/`, such as `club`. A pack with a manifest and recordings for scores 0 and 180 appears in **Settings → Sounds**. Missing scores use Classic recordings. An event without a default is silent until the user chooses a clip. The recordings play locally.

## 5. Credits and troubleshooting

- Generation consumes ElevenLabs credits; dry runs do not.
- Existing valid WAV files are skipped automatically. Rerun the same command to resume an interrupted generation.
- Use `--force` to overwrite existing recordings; this consumes credits again.
- If an API error occurs, check your key, permissions, remaining credits and access to the voice.
- On macOS/Linux, use `python3` instead of `python` if necessary.
