# DartScorator – Caller Audio Generator

Generates individual WAV announcements using the ElevenLabs `dart` voice, including scores 1–180, no score, possible checkouts, X01, Cricket and match announcements.

## 1. Setup

Install Python 3 and open a terminal in the folder containing `generate_dart_scores.py`.

```bash
python -m pip install requests num2words
```

Create an [ElevenLabs API key](https://elevenlabs.io/app/developers/api-keys) with text-to-speech access. The script prompts for the key when needed. Your existing `dart` voice ID is already configured.

## 2. Generate audio

Choose a unique name for the new pack. Preview the output without spending credits.

```bash
python generate_dart_scores.py --name "Club Caller" --dry-run
```

Generate the full pack.

```bash
python generate_dart_scores.py --name "Club Caller"
```

To try sample recordings first, add `--test`. Remove it and use `--resume` to fill in the rest of the same pack.

```bash
python generate_dart_scores.py --name "Club Caller" --test
python generate_dart_scores.py --name "Club Caller" --resume
```

## 3. Optional commands

| Command arguments | Purpose |
|---|---|
| `--category scores` | Scores only |
| `--category after_name` | Score phrases intended to follow a player's name |
| `--category checkout` | Checkout announcements only |
| `--category cricket` | Cricket announcements only |
| `--category x01` | X01 announcements only |
| `--category match` | Match announcements only |
| `--category general` | General announcements only |
| `--only x01/bust.wav` | Add the bust clip and any missing required scores |
| `--resume` | Fill missing recordings in an existing generated pack |
| `--voice-id VOICE_ID` | Use a different voice for new recordings in this run |
| `--prompt-api-key` | Enter a fresh key in a hidden prompt, even if `ELEVENLABS_API_KEY` is set |
| `--help` | Show all options |

To resume with a different API key and voice, run the command from `audio/scripts` and replace `NEW_VOICE_ID`.

```powershell
py .\generate_dart_scores.py --name "Club Caller" --resume --voice-id NEW_VOICE_ID --prompt-api-key
```

The new voice applies to missing clips generated during that run. Repeat `--voice-id` on later runs to keep using it. Resume uses the original voice and tuning from the pack when no override is supplied.

## 4. Output

A pack named **Club Caller** is saved to `audio/packs/club-caller/` regardless of where you run the script. Scores are saved as `scores/0.wav` through `scores/180.wav`. Event recordings go in `events/<event-id>/` and extra phrases go in `extras/`, including the after-name variants in `extras/after_name/`. WAVs are 24 kHz, 16-bit mono. `catalogue.json` lists the available announcements and `pack.json` defines the caller's display name and default clip for each event.

Reload **Settings → Sounds** to select the new caller. The generator includes scores 0 and 180 even for a partial run so the pack can appear in Settings. Missing scores use Classic recordings. An event without a default is silent until the user chooses a clip. If your installation serves files from a Docker image, rebuild it with the new pack.

The **Announce player names** checkbox appears for packs with recordings in `extras/after_name/`. The app plays the locally generated name before the matching follow-up clip.

**Settings → Sounds** also offers game and solo starts, X01 checkouts and zero-point visits, and Cricket bull, bullseye and no-score calls. The default checkout uses `extras/checkout/you_require_<score>.wav` when present. The event dropdown can upload a WAV to the shared library and assign it in one step. The generated `throw_for_the_bull.wav` is reserved for a bull-off flow.

## 5. Credits and troubleshooting

- Generation consumes ElevenLabs credits; dry runs do not.
- A new pack requires an unused name. Use `--resume` to fill in missing recordings. To generate a complete pack in a different voice, choose a new name.
- If an API error occurs, check your key, permissions, remaining credits and access to the voice.
- On Windows, you can use `py` in place of `python`. On macOS and Linux, use `python3` if needed.
