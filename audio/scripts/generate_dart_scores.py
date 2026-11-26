#!/usr/bin/env python3
"""Generate individual DartScorator WAV announcements with ElevenLabs."""
import argparse
import getpass
import json
import os
import re
import time
import unicodedata
import wave
from array import array
from collections import deque
from pathlib import Path
from sys import byteorder
from tempfile import NamedTemporaryFile

import requests
from num2words import num2words

VOICE_ID = 'F10p6Qo7ukvEZJ2gqMLu'
VOICE_SETTINGS = {'stability': .40, 'similarity': .85, 'style': .65, 'speed': 1.0}
MODEL = 'eleven_multilingual_v2'
RATE = 24000
PACKS_DIR = Path(__file__).resolve().parents[1] / 'packs'
REQUIRED_SCORES = ('scores/0.wav', 'scores/180.wav')
EVENT_ROUTES = {
    'x01/bust.wav': 'bust',
    'match/leg_won.wav': 'leg_win',
    'match/game_shot_and_the_leg.wav': 'leg_win',
    'match/set_won.wav': 'set_win',
    'match/game_shot_and_the_set.wav': 'set_win',
    'match/match_won.wav': 'game_win',
    'match/game_shot_and_the_match.wav': 'game_win',
    'general/maximum_score.wav': 'score_180',
    'cricket/open.wav': 'cricket_open',
    'cricket/is_open.wav': 'cricket_open',
    'cricket/closed.wav': 'cricket_closed',
    'cricket/is_closed.wav': 'cricket_closed',
    'general/next_player.wav': 'cricket_turn_end',
}
EVENT_DEFAULTS = {
    'bust': 'bust.wav',
    'leg_win': 'game_shot_and_the_leg.wav',
    'set_win': 'game_shot_and_the_set.wav',
    'game_win': 'game_shot_and_the_match.wav',
    'score_180': 'maximum_score.wav',
    'cricket_open': 'is_open.wav',
    'cricket_closed': 'is_closed.wav',
    'cricket_turn_end': 'next_player.wav',
}


def pack_path(filename):
    if '/' not in filename:
        return f'scores/{filename}'
    if filename in EVENT_ROUTES:
        return f'events/{EVENT_ROUTES[filename]}/{Path(filename).name}'
    return f'extras/{filename}'


def words(n):
    return num2words(n, lang='en_GB').replace('-', ' ')


def score(n):
    text = words(n)
    if n >= 140:
        return text.upper() + ('!!!' if n == 180 else '!')
    return text + ('!' if n >= 60 else '.')


def checkouts():
    hits = {0, 25, 50} | {n*m for n in range(1, 21) for m in (1, 2, 3)}
    doubles = {2*n for n in range(1, 21)} | {50}
    return sorted({a+b+c for a in hits for b in hits for c in doubles if a+b+c <= 170})


def library():
    items = {f'{n}.wav': ('scores', score(n)) for n in range(1, 181)}
    items['0.wav'] = ('scores', 'No score!')
    items.update({
        f'after_name/{n}.wav': ('after_name', f'scores {score(n)}')
        for n in range(1, 181)
    })
    items['after_name/0.wav'] = ('after_name', 'scores nothing!')
    items.update({f'checkout/you_require_{n}.wav': ('checkout', f'You require {words(n)}.') for n in checkouts()})
    phrases = {
        'x01': {'bust': 'Bust!', 'game_shot': 'Game shot!', 'game_on': 'Game on!', 'you_require': 'You require', 'no_score': 'No score!'},
        'match': {'leg_won': 'Leg won!', 'set_won': 'Set won!', 'match_won': 'Match won!', 'game_shot_and_the_leg': 'Game shot, and the leg!', 'game_shot_and_the_set': 'Game shot, and the set!', 'game_shot_and_the_match': 'Game shot, and the match!'},
        'cricket': {'open': 'Open!', 'closed': 'Closed!', 'is_open': 'Is open!', 'is_closed': 'Is closed!', 'no_score': 'No score!', 'bull': 'Bull!', 'bullseye': 'Bullseye!'},
        'general': {'next_player': 'Next player!', 'throw_for_the_bull': 'Throw for the bull!', 'practice': 'Practice.', 'maximum_score': 'Maximum score!', 'well_played': 'Well played!', 'start': 'Let the game begin!', 'game_over': 'Game over!'}
    }
    for category, entries in phrases.items():
        for name, text in entries.items():
            items[f'{category}/{name}.wav'] = (category, text)
    return {pack_path(name): details for name, details in items.items()}


def valid_wav(path):
    try:
        with wave.open(str(path), 'rb') as f:
            return f.getnchannels() == 1 and f.getsampwidth() == 2 and f.getframerate() == RATE and f.getnframes() > 0 and len(f.readframes(f.getnframes())) == f.getnframes()*2
    except (OSError, EOFError, wave.Error):
        return False


def read_manifest(path):
    try:
        manifest = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}
    return manifest if isinstance(manifest, dict) else {}


def trim_leading_silence(pcm):
    samples = array('h', pcm)
    if byteorder != 'little':
        samples.byteswap()
    window_size = RATE // 100  # 10 ms
    recent = deque(maxlen=5)
    for offset in range(0, len(samples) - window_size + 1, window_size):
        window = samples[offset:offset + window_size]
        recent.append(sum(sample * sample for sample in window) >= 8**2 * window_size)
        if sum(recent) >= 3:
            first_window = offset // window_size - len(recent) + 1 + recent.index(True)
            # Keep 80 ms before the voice and leave ordinary short pauses intact.
            if first_window >= 25:
                return pcm[(first_window - 8) * window_size * 2:]
            break
    return pcm


def save_new_clip(path, pcm):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix='.recording-', delete=False) as handle:
        temp = Path(handle.name)
    try:
        with wave.open(str(temp), 'wb') as clip:
            clip.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
            clip.writeframes(trim_leading_silence(pcm))
        if not valid_wav(temp):
            raise RuntimeError('Invalid WAV')
        temp.chmod(0o644)
        # Publish the completed recording only if the destination is still free.
        try:
            os.link(temp, path)
        except FileExistsError:
            if not valid_wav(path):
                raise
    finally:
        temp.unlink(missing_ok=True)


def generate(session, args, text):
    payload = {'text': text, 'model_id': MODEL, 'voice_settings': {
        'stability': args.stability, 'similarity_boost': args.similarity,
        'style': args.style, 'use_speaker_boost': True, 'speed': args.speed}}
    url = f'https://api.elevenlabs.io/v1/text-to-speech/{args.voice_id}'
    for attempt in range(4):
        # Do not retry connection failures/timeouts automatically: the service
        # might already have generated (and billed for) the audio.
        r = session.post(url, params={'output_format': 'pcm_24000'}, json=payload, timeout=(15, 120))
        if r.status_code == 429 and attempt < 3:
            try:
                delay = max(1, float(r.headers.get('Retry-After', 2**(attempt+1))))
            except ValueError:
                delay = 2**(attempt+1)
            time.sleep(min(delay, 60))
            continue
        if not r.ok:
            raise RuntimeError(f'HTTP {r.status_code}: {r.text[:800]}')
        if not r.content or len(r.content)%2 or 'json' in r.headers.get('Content-Type', ''):
            raise RuntimeError('Unexpected PCM response')
        return r.content
    raise RuntimeError('Rate limit retries exhausted')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--name', required=True, help='Unique caller pack name shown in Settings')
    p.add_argument('--resume', action='store_true', help='Fill missing recordings in a pack created by this generator')
    p.add_argument('--voice-id', help='Use this ElevenLabs voice for recordings generated in this run')
    p.add_argument('--prompt-api-key', action='store_true', help='Prompt for a key instead of using ELEVENLABS_API_KEY')
    p.add_argument('--category', choices=['all','scores','after_name','checkout','x01','match','cricket','general'], default='all')
    p.add_argument('--test', action='store_true', help='Generate sample scores in both styles and example phrases')
    p.add_argument('--only', nargs='+', help='Exact relative WAV paths to generate')
    p.add_argument('--dry-run', action='store_true', help='Preview without API calls')
    for setting in VOICE_SETTINGS:
        p.add_argument(f'--{setting}', type=float)
    args = p.parse_args()
    name = ' '.join(args.name.split())
    ascii_name = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode('ascii')
    pack_id = re.sub(r'[^a-z0-9]+', '-', ascii_name.lower()).strip('-')
    if not 1 <= len(pack_id) <= 40 or re.fullmatch(r'con|prn|aux|nul|(?:com|lpt)[1-9]', pack_id):
        p.error('Choose a pack name that produces a usable folder name of 1 to 40 characters.')
    output = PACKS_DIR / pack_id
    saved_generation = {}
    if args.resume:
        existing = read_manifest(output / 'pack.json') if not output.is_symlink() else {}
        saved_generation = existing.get('generation')
        if (existing.get('name') != name or not isinstance(saved_generation, dict)
                or saved_generation.get('model') != MODEL
                or not isinstance(saved_generation.get('voice_id'), str)
                or any(type(saved_generation.get(key)) not in (int, float) for key in VOICE_SETTINGS)):
            p.error('To resume, use the name of an existing pack created by this generator.')
    else:
        if output.exists() or output.is_symlink():
            p.error(f'Pack folder {pack_id!r} already exists. Choose a new --name.')
        for manifest in PACKS_DIR.glob('*/pack.json'):
            existing_name = read_manifest(manifest).get('name')
            if isinstance(existing_name, str) and ' '.join(existing_name.split()).casefold() == name.casefold():
                p.error(f'Pack {name!r} already exists. Choose a new --name.')

    args.voice_id = (args.voice_id if args.voice_id is not None else saved_generation.get('voice_id', VOICE_ID)).strip()
    if not args.voice_id:
        p.error('Voice ID must not be empty.')
    for setting, default in VOICE_SETTINGS.items():
        value = getattr(args, setting)
        if value is None:
            setattr(args, setting, saved_generation.get(setting, default))
        elif args.resume and value != saved_generation[setting]:
            p.error(f'Use the saved --{setting} value when resuming.')
    if any(not 0 <= v <= 1 for v in (args.stability, args.similarity, args.style)) or not .7 <= args.speed <= 1.2:
        p.error('Voice settings must be in 0..1; speed in 0.7..1.2')

    items = library()
    sample_scores = (0, 26, 60, 100, 140, 180)
    test = {pack_path(f'{n}.wav') for n in sample_scores}
    test.update(pack_path(f'after_name/{n}.wav') for n in sample_scores)
    test.update(pack_path(name) for name in (
        'x01/game_shot.wav', 'checkout/you_require_170.wav', 'cricket/open.wav',
    ))
    if args.only:
        args.only = [name if name in items else pack_path(name) for name in args.only]
    if args.only and set(args.only)-items.keys():
        p.error('Unknown WAV path(s): '+', '.join(sorted(set(args.only)-items.keys())))
    selected = {k:v for k,v in items.items() if (args.category=='all' or v[0]==args.category) and (not args.test or k in test) and (not args.only or k in args.only)}
    if not selected:
        p.error('No recordings match those options.')
    selected = {**{path: items[path] for path in REQUIRED_SCORES}, **selected}
    pending = {}
    for path, details in selected.items():
        clip = output / path
        if clip.exists() or clip.is_symlink():
            if not valid_wav(clip):
                p.error(f'Existing recording {clip} is invalid. Choose a new --name.')
        else:
            pending[path] = details
    print(f'Output directory: {output}')
    print(f'Voice ID for new recordings: {args.voice_id}')
    print(f'{len(selected)} selected; {len(pending)} to generate; {sum(len(v[1]) for v in pending.values())} input characters (not a credit quote).')
    if args.dry_run:
        for k,(_,text) in pending.items(): print(f'{k}: {text}')
        return 0
    if not pending: return 0
    key = '' if args.prompt_api_key else os.getenv('ELEVENLABS_API_KEY', '').strip()
    if not key:
        key = getpass.getpass('ElevenLabs API key: ').strip()
    if not key: p.error('API key required')
    if not args.resume:
        try:
            output.mkdir()
        except FileExistsError:
            p.error(f'Pack folder {pack_id!r} already exists. Choose a new --name.')
        generation = {setting: getattr(args, setting) for setting in VOICE_SETTINGS}
        generation.update(voice_id=args.voice_id, model=MODEL)
        (output/'pack.json').write_text(json.dumps(
            {'name': name, 'events': EVENT_DEFAULTS, 'generation': generation},
            indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
        # Catalogue includes recordings that can be added on a later run.
        (output/'catalogue.json').write_text(json.dumps({k:{'category':c,'text':t} for k,(c,t) in items.items()}, indent=2), encoding='utf-8')
    with requests.Session() as session:
        session.headers.update({'xi-api-key':key,'Accept':'application/octet-stream'})
        for i,(path,(_,text)) in enumerate(pending.items(),1):
            print(f'[{i}/{len(pending)}] {path}: {text}', flush=True)
            try:
                save_new_clip(output / path, generate(session, args, text))
            except (Exception, KeyboardInterrupt) as e:
                print(f'Stopped: {e}. Rerun with --resume to fill missing recordings.')
                return 1
            time.sleep(.5)
    print(f'Complete: {output}. Choose {name} in Settings → Sounds.')
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
