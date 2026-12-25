"""Incrementally refresh creative-idea caches onto the current VERSION.

Existing caches from older versions (or empty results) are re-queried with
find_creative_ideas(force=True) so the new GitHub provider is picked up.
Safe to run repeatedly: skips caches already on the current version with ideas.

Usage:
  python refresh_creative_cache.py --limit 30           # refresh 30 stale caches
  python refresh_creative_cache.py --only-recent 20     # 20 most recently touched
  python refresh_creative_cache.py --all                # every stale/empty cache
"""
import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

from classroom_creative import CACHE, VERSION, find_creative_ideas


def collect(targets, limit, only_recent):
    items = []
    for f in CACHE.glob('*.json'):
        try:
            d = json.loads(f.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        title = d.get('queryTitle')
        if not title:
            continue
        # Already current and has ideas -> skip
        if d.get('version') == VERSION and d.get('count', 0) > 0:
            continue
        items.append((f.stat().st_mtime, title, d.get('stage', '')))
    items.sort(reverse=True)
    if only_recent:
        items = items[:only_recent]
    if limit:
        items = items[:limit]
    return items


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--limit', type=int, default=0)
    g.add_argument('--only-recent', type=int, default=0)
    g.add_argument('--all', action='store_true')
    ap.add_argument('--workers', type=int, default=3)
    args = ap.parse_args()
    if not (args.limit or args.only_recent or args.all):
        args.limit = 20  # sensible default

    items = collect(args, args.limit, args.only_recent)
    total = len(items)
    print('TARGETS', total, 'VERSION', VERSION, flush=True)
    ok = 0
    with_ideas = 0
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(find_creative_ideas, title, stage, True): title
                for _, title, stage in items}
        for n, fut in enumerate(as_completed(futs), 1):
            title = futs[fut]
            try:
                d = fut.result()
                ok += 1
                if d.get('count', 0) > 0:
                    with_ideas += 1
            except Exception as e:
                print('  ERR', title[:40], type(e).__name__, flush=True)
            if n % 10 == 0 or n == total:
                print('PROGRESS %d/%d ok=%d with_ideas=%d dt=%ds'
                      % (n, total, ok, with_ideas, round(time.time() - t0)), flush=True)
    print('DONE ok=%d with_ideas=%d dt=%ds' % (ok, with_ideas, round(time.time() - t0)), flush=True)


if __name__ == '__main__':
    main()
