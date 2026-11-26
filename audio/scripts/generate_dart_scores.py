#!/usr/bin/env python3
"""Generate individual DartScorator WAV announcements with ElevenLabs."""
import argparse
import getpass
import json
import os
import time
import wave
from pathlib import Path

import requests
from num2words import num2words

VOICE_ID = 'O73CTiyOe8Ln8frcRNwd'
MODEL = 'eleven_multilingual_v2'
RATE = 24000
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / 'packs' / 'dart'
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
    p.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    p.add_argument('--name', default='Dart Caller', help='Caller name shown in Settings')
    p.add_argument('--voice-id', default=VOICE_ID)
    p.add_argument('--category', choices=['all','scores','checkout','x01','match','cricket','general'], default='all')
    p.add_argument('--test', action='store_true', help='Generate five scores and four example phrases')
    p.add_argument('--only', nargs='+', help='Exact relative WAV paths to generate')
    p.add_argument('--dry-run', action='store_true', help='Preview without API calls')
    p.add_argument('--force', action='store_true', help='Regenerate selected files (uses credits)')
    p.add_argument('--stability', type=float, default=.40)
    p.add_argument('--similarity', type=float, default=.85)
    p.add_argument('--style', type=float, default=.65)
    p.add_argument('--speed', type=float, default=1.0)
    args = p.parse_args()
    if any(not 0 <= v <= 1 for v in (args.stability,args.similarity,args.style)) or not .7 <= args.speed <= 1.2:
        p.error('Voice settings must be in 0..1; speed in 0.7..1.2')
    items = library()
    test = {pack_path(name) for name in (
        '26.wav', '60.wav', '100.wav', '140.wav', '180.wav', '0.wav',
        'x01/game_shot.wav', 'checkout/you_require_170.wav', 'cricket/open.wav',
    )}
    if args.only:
        args.only = [name if name in items else pack_path(name) for name in args.only]
    if args.only and set(args.only)-items.keys():
        p.error('Unknown WAV path(s): '+', '.join(sorted(set(args.only)-items.keys())))
    selected = {k:v for k,v in items.items() if (args.category=='all' or v[0]==args.category) and (not args.test or k in test) and (not args.only or k in args.only)}
    pending = {k:v for k,v in selected.items() if args.force or not valid_wav(args.output/k)}
    print(f'{len(selected)} selected; {len(pending)} to generate; {sum(len(v[1]) for v in pending.values())} input characters (not a credit quote).')
    if args.dry_run:
        for k,(_,text) in pending.items(): print(f'{k}: {text}')
        return 0
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output/'pack.json').write_text(
        json.dumps({'name': args.name, 'events': EVENT_DEFAULTS}, indent=2) + '\n', encoding='utf-8')
    if not pending: return 0
    key = os.getenv('ELEVENLABS_API_KEY') or getpass.getpass('ElevenLabs API key: ')
    if not key.strip(): p.error('API key required')
    # Full catalogue for integration, not an assertion that all audio exists.
    (args.output/'catalogue.json').write_text(json.dumps({k:{'category':c,'text':t} for k,(c,t) in items.items()}, indent=2), encoding='utf-8')
    with requests.Session() as session:
        session.headers.update({'xi-api-key':key.strip(),'Accept':'application/octet-stream'})
        for i,(name,(_,text)) in enumerate(pending.items(),1):
            dest = args.output/name
            temp = dest.with_suffix('.wav.tmp')
            print(f'[{i}/{len(pending)}] {name}: {text}', flush=True)
            try:
                pcm = generate(session,args,text)
                dest.parent.mkdir(parents=True,exist_ok=True)
                with wave.open(str(temp),'wb') as f:
                    f.setnchannels(1); f.setsampwidth(2); f.setframerate(RATE); f.writeframes(pcm)
                if not valid_wav(temp): raise RuntimeError('Invalid WAV')
                temp.replace(dest)
            except (Exception, KeyboardInterrupt) as e:
                temp.unlink(missing_ok=True)
                print(f'Stopped: {e}. Re-run to resume; existing valid files are skipped.')
                return 1
            time.sleep(.5)
    print(f'Complete: {args.output.resolve()}')
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
