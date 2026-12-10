"""The recording-align bench: the searches on real, synced pieces, judged as the player would.

    PY="$HOME/.venvs/muscriptor/bin/python -I"
    $PY tools/recording-align/bench.py [names…] [--against <git ref>] [--mode free|fixed|both]
                                       [--no-fetch] [--record] [--origin URL --secrets FILE]

Each piece in bench.json keeps its run's transcription in ~/.cache/mnx-lab-runs/bench/<name>/
(never in the repo). The bench fetches the piece's current score and stored sync from the library
(read only: `align.ts fetch` and `score`), runs `align.py structure`, and judges the bar lines two
ways: written notes heard as the player would play them (`align.ts sync`, a dry run — nothing is
written) against chance, and how far each bar line sits from the stored sync. With --against, the
same search as it is at that git ref runs beside it (`git show <ref>:tools/recording-align/align.py`).

A piece hearing more than a point fewer notes than bench.json's `expect`, or no longer following the
score's order where it did, is a REGRESSION: the bench exits 1. --record writes this checkout's
numbers into bench.json as the new `expect` — after a change has been judged an improvement.

Adding a piece: run /sync-recording's steps 1–3 on it (fetch, score, audio, transcribe) in
~/.cache/mnx-lab-runs/bench/<name>/, add it to bench.json with its piece and recording ids, then
run the bench with --record. (RUNS.md run 19 is how the bench began.)
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
MANIFEST = os.path.join(HERE, 'bench.json')
CACHE = os.path.expanduser('~/.cache/mnx-lab-runs/bench')
TS = ['npx', 'vite-node', '--config', 'vitest.config.ts', 'tools/recording-align/align.ts', '--']
VERIFY = re.compile(r'^verify: (OK|FAILED) — as the player would play it, (\d+)% of (\d+) written notes heard against (\d+)%', re.M)


def ts(args, library):
    done = subprocess.run(TS + args + library, cwd=ROOT, capture_output=True, text=True)
    return done.returncode, done.stdout + done.stderr


def judge(out, mode, library):
    """This run's structure.json, as the player would play it and against the stored sync."""
    data = json.load(open(os.path.join(out, 'structure.json')))
    summary, rows = data['summary'], data['rows']
    stored = json.load(open(os.path.join(out, 'score.json'))).get('existingSync') or []
    moved = sorted(abs(r['start'] - stored[k]) * 1000 for k, r in enumerate(rows) if k < len(stored) and stored[k] is not None)
    _, said = ts(['sync', '--out', out, '--replace'], library)
    v = VERIFY.search(said)
    return {
        'follows': bool(summary['followsScoreOrder']), 'bars': len(rows), 'of': summary['performedOrdinals'],
        'verify': v.group(1) if v else '?', 'heard': int(v.group(2)) if v else None, 'chance': int(v.group(4)) if v else None,
        'median': moved[len(moved) // 2] if moved else None, 'p90': moved[int(0.9 * len(moved))] if moved else None,
        'max': moved[-1] if moved else None, 'over100': sum(m > 100 for m in moved),
    }


def line(name, code, mode, secs, r):
    if r is None:
        return f'{name:20} {code:8} {mode:5}  structure failed'
    order = 'follows' if r['follows'] else 'DEPARTS'
    far = f"median {r['median']:4.0f}  90% {r['p90']:5.0f}  max {r['max']:5.0f}  >100 ms {r['over100']:3}" if r['max'] is not None else 'no stored sync'
    return (f"{name:20} {code:8} {mode:5} {secs:4.0f}s  {order} {r['bars']:3}/{r['of']:3}  "
            f"heard {r['heard'] if r['heard'] is not None else '?':>3}% vs {r['chance'] if r['chance'] is not None else '?':>2}% {r['verify']:6}  vs stored: {far}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('names', nargs='*')
    ap.add_argument('--against')
    ap.add_argument('--mode', choices=['free', 'fixed', 'both'], default='both')
    ap.add_argument('--no-fetch', action='store_true')
    ap.add_argument('--record', action='store_true')
    ap.add_argument('--origin')
    ap.add_argument('--secrets')
    a = ap.parse_args()
    library = (['--origin', a.origin] if a.origin else []) + (['--secrets', a.secrets] if a.secrets else [])
    manifest = json.load(open(MANIFEST))
    pieces = [p for p in manifest['pieces'] if not a.names or p['name'] in a.names]
    if a.names and len(pieces) < len(a.names):
        sys.exit(f"bench: unknown piece(s): {sorted(set(a.names) - {p['name'] for p in pieces})}")
    codes = [('here', os.path.join(HERE, 'align.py'))]
    tmp = tempfile.mkdtemp()
    if a.against:
        old = subprocess.run(['git', 'show', f'{a.against}:tools/recording-align/align.py'], cwd=ROOT, capture_output=True, text=True)
        if old.returncode:
            sys.exit(f'bench: {old.stderr.strip()}')
        path = os.path.join(tmp, 'align.py')
        open(path, 'w').write(old.stdout)
        codes.append((a.against[:8], path))
    modes = ['free', 'fixed'] if a.mode == 'both' else [a.mode]
    failures = []
    for p in pieces:
        out = os.path.join(CACHE, p['name'])
        if not os.path.exists(os.path.join(out, 'notes.json')):
            print(f"{p['name']:20} MISSING its transcription in {out}: see bench.py's docstring, 'Adding a piece'")
            failures.append(p['name'])
            continue
        if not a.no_fetch:
            for step in (['fetch', '--piece', p['piece'], '--recording', p['recording'], '--out', out], ['score', '--out', out]):
                code, said = ts(step, library)
                if code:
                    sys.exit(f"bench: {p['name']}: align.ts {step[0]} failed:\n{said[-2000:]}")
        for label, script in codes:
            for mode in modes:
                t0 = time.time()
                done = subprocess.run([sys.executable, '-I', script, 'structure', '--out', out] + (['--fixed-order'] if mode == 'fixed' else []),
                                      capture_output=True, text=True)
                r = judge(out, mode, library) if done.returncode == 0 else None
                print(line(p['name'], label, mode, time.time() - t0, r), flush=True)
                if label != 'here':
                    continue
                want = p.get('expect', {}).get(mode)
                if r is None:
                    failures.append(f"{p['name']} {mode}: structure failed: {done.stderr.strip().splitlines()[-1:]}")
                elif want and ((want['follows'] and not r['follows']) or (r['heard'] or 0) < want['heard'] - 1):
                    failures.append(f"{p['name']} {mode}: REGRESSION — heard {r['heard']}% (was {want['heard']}%), "
                                    f"{'follows' if r['follows'] else 'DEPARTS'} (was {'follows' if want['follows'] else 'DEPARTS'})")
                if a.record and r is not None:
                    p.setdefault('expect', {})[mode] = {'follows': r['follows'], 'heard': r['heard'], 'chance': r['chance'], 'verify': r['verify'],
                                                        'over100': r['over100']}
    if a.record:
        with open(MANIFEST, 'w') as f:
            json.dump(manifest, f, indent=2, ensure_ascii=False)
            f.write('\n')
        print(f'recorded: {MANIFEST}')
    if failures:
        print('\n' + '\n'.join(failures))
        sys.exit(1)


if __name__ == '__main__':
    main()
