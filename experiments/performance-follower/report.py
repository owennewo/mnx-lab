"""Run every test on every piece and listener, and print the tables. Usage: python3 report.py [jobs]"""
import collections, concurrent.futures as cf, json, os, pathlib, statistics as st, subprocess, sys
HERE = pathlib.Path(__file__).parent; OUT = pathlib.Path.home() / '.cache/mnx-lab-runs/follower'
PIECES = ['jansch', 'little-drummer-boy', 'imagine', 'with-or-without-you', 'blackwaterside', 'wmggw']; TUNED = PIECES[:2] + PIECES[3:4]
def run(job): return [json.loads(l) for l in subprocess.run(['node', HERE / 'evaluate.ts', *job], capture_output=True, text=True, check=True).stdout.splitlines()]
jobs = sorted(((p, l) for p in PIECES for l in ('jit-mpe', 'muscriptor')), key=lambda j: j[0] not in ('imagine', 'with-or-without-you', 'blackwaterside'))
with cf.ThreadPoolExecutor(int(sys.argv[1]) if len(sys.argv) > 1 else 6) as pool: rows = [r for rs in pool.map(run, jobs) for r in rs]
(OUT / 'results.json').write_text(json.dumps(rows))
def table(rows, key):
    groups = collections.defaultdict(list)
    for r in rows: groups[r[key]].append(r)
    print(f"{key:26} honest width  wrong rightbar inview badscroll | events seen  width@2s ranon recovered lost")
    for k, g in groups.items():
        n = sum(r['samples'] for r in g); mean = lambda f: sum((r[f] or 0) * r['samples'] for r in g) / n if n else float('nan')
        flat = lambda f: [x if x is not None else 99 for r in g for x in r[f]]; med = lambda a: f'{st.median(a):.1f}' if a else '-'
        width = [r['width'] for r in g if r['width'] is not None]
        print(f"{k:26} {100*mean('honest'):5.1f} {st.mean(width) if width else float('nan'):5.2f} {100*mean('wrong'):5.1f} {100*mean('rightBar'):7.1f} {100*mean('inView'):7.1f} {sum(r['badScrolls'] for r in g):7} | {sum(r['events'] for r in g):5} {med(flat('stopSeen')):>5} {med(flat('stopWidth')):>7} {sum(r['ranOn'] for r in g):5} {med(flat('recovered')):>8} {sum(r['lost'] for r in g):5}")
for l in ('jit-mpe', 'muscriptor'):
    mine = [r for r in rows if r['listener'] == l]; known = [r for r in mine if r['test'] != 'the wrong piece']
    print(f'\n== {l}'); table(mine, 'test'); print(); table(known, 'piece')
    print(); table([{**r, 'set': 'settings chosen on' if r['piece'] in TUNED else 'held out'} for r in known], 'set')
    print('wrong piece: share of time with a narrow zone', f"{100*st.mean(r['narrow'] for r in mine if r['test'] == 'the wrong piece'):.0f}%")
print(f"\ncost: {st.mean(r['cost'] for r in rows):.0f} ms per second of audio, worst {max(r['cost'] for r in rows):.0f}")
