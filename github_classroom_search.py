"""GitHub public teaching-idea / resource discovery (no token required).

Why this module exists
----------------------
Domestic search engines (Baidu / 360 / Sogou / Bing) are heavily rate-limited
or captcha-walled for automated classroom reference lookups, leaving most
creativeIdeas caches empty. GitHub's public surfaces are reachable, stable and
need no credential, so they are used as an additional, honest discovery source:

  - https://api.github.com/search/repositories   (10 req/min unauth, 30 with token)
  - https://github.com/search?type=repositories  (HTML fallback, no API quota)
  - https://raw.githubusercontent.com/...        (README excerpt extraction)

Safety / contract
-----------------
* All returned rows are UNVERIFIED discovery hints (kind='github_repo' or
  'github_readme'), never presented as a read lesson plan for a specific piece.
* Only github.com / raw.githubusercontent.com URLs are ever emitted; every URL
  passes a strict host + scheme whitelist (no SSRF, no arbitrary redirects).
* Tokens are read from the environment only as an Authorization header and are
  never logged, cached or written to disk.
* Fully best-effort with per-host cooldown and caching: any failure returns an
  empty result so classroom generation never blocks.
"""
import hashlib
import json
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / '.sites-runtime' / 'classroom-github'
CACHE_VERSION = 'v1-github-search'
HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
    'Accept': 'application/vnd.github+json',
    'Accept-Language': 'zh-CN,zh;q=0.9',
}
API = 'https://api.github.com'
WEB = 'https://github.com/search'
RAW = 'https://raw.githubusercontent.com'

# Activity / pedagogy signals that a description or README line is worth borrowing.
ACTIVITY_WORDS = re.compile(
    '聆听|听辨|哼唱|模唱|视唱|律动|体态|声势|拍手|跺脚|手势|图谱|图形谱|绘画|创编|编创|'
    '即兴|演奏|竖笛|口风琴|打击乐|乐器|角色|故事|评述|讨论|小组|展示|排序|连线|'
    '音乐游戏|情境|线条|色彩|情绪|探索|发现|对比|合作|表演|教学法|柯达伊|达尔克罗兹|'
    '奥尔夫|教案|教学设计|课件|公开课|课堂|欣赏课|备课|说课|'
    'lesson|activit|interactive|creative|game|rhythm|sing|teaching|pedagog|'
    'kodaly|dalcroze|Orff|musical|piano|music education|curriculum|workshop',
    re.I,
)
# Must be a music / piano / teaching resource, not an unrelated code repo.
TOPIC_WORDS = re.compile(
    '音乐|钢琴|教学|课堂|教案|课件|教学法|律动|奥尔夫|柯达伊|达尔克罗兹|'
    'music|piano|lesson|teach|educat|pedagog|classroom|curriculum|song|rhythm',
    re.I,
)
SKIP_TOPICS = ('awesome', 'tutorial', 'leetcode', 'interview', 'benchmark', 'kernel', 'driver')
SEARCH_HOSTS = {'api.github.com', 'github.com', 'raw.githubusercontent.com'}

_LOCK = threading.Lock()
_LAST_API = [0.0]
_COOLDOWN = {}          # host -> {'until': ts, 'diagnostic': dict}
_QUERY_CACHE = {}       # query -> {'rows': [...], 'savedAt': ts, 'status': str}
MIN_API_INTERVAL = 6.5  # stay safely under unauthenticated 10 req/min

# Signals a genuinely pedagogy-focused resource (vs. a pure software tool).
PEDAGOGY_WORDS = re.compile(
    '教学设计|教案|教学法|律动|声势|创编|图谱|柯达伊|奥尔夫|达尔克罗兹|'
    '公开课|欣赏课|说课|课程标准|课堂实录|'
    'lesson plan|pedagog|kodaly|dalcroze|orff|curriculum|classroom activit',
    re.I,
)
# General, piece-independent queries (rotated by title hash so different songs
# get different hints, while the disk cache keeps API usage bounded).
GENERAL_QUERIES = [
    '音乐 教学设计',
    '音乐教案',
    'music education lesson plan',
    'music lesson plan',
    'music lesson activities interactive',
    '奥尔夫 律动 音乐教学',
    '柯达伊 歌唱 教学',
    'music game classroom activity',
    'piano pedagogy beginner teaching',
    '钢琴 教学',
]


def _token():
    return os.environ.get('GITHUB_TOKEN') or os.environ.get('GH_TOKEN') or ''


def _headers():
    h = dict(HEADERS)
    tok = _token()
    if tok:
        h['Authorization'] = 'Bearer ' + tok
    return h


def _allowed(url):
    """Strict whitelist: only public HTTPS github.com / raw.githubusercontent.com."""
    try:
        p = urlparse(url)
        host = (p.hostname or '').lower()
        return (p.scheme == 'https' and not p.username and not p.password
                and p.port in (None, 443) and host in SEARCH_HOSTS)
    except ValueError:
        return False


def _throttle_api():
    """Serialize GitHub API calls to respect the unauthenticated rate limit."""
    with _LOCK:
        wait = MIN_API_INTERVAL - (time.time() - _LAST_API[0])
        if wait > 0:
            time.sleep(min(wait, 30))
        _LAST_API[0] = time.time()


def _diagnostic(host, status, detail='', **extra):
    return {'engine': 'GitHub', 'status': status, 'detail': detail, **extra}


def _cooldown_active(host):
    with _LOCK:
        cd = _COOLDOWN.get(host)
        if cd and cd['until'] > time.time():
            return cd['diagnostic']
        return None


def _set_cooldown(host, diagnostic, seconds=60):
    with _LOCK:
        _COOLDOWN[host] = {'until': time.time() + seconds, 'diagnostic': diagnostic}


def _clear_cooldown(host):
    with _LOCK:
        _COOLDOWN.pop(host, None)


def _api_search(q, per_page=6):
    """GitHub repository search API; returns (items, diagnostic)."""
    cd = _cooldown_active('api.github.com')
    if cd:
        return [], {**cd, 'retryAfter': 60}
    _throttle_api()
    try:
        r = requests.get(API + '/search/repositories',
                         headers=_headers(),
                         params={'q': q, 'per_page': per_page, 'sort': 'stars'},
                         timeout=(3, 8))
        if r.status_code in (403, 429):
            diag = _diagnostic('api.github.com', 'unavailable',
                               'API 限流，改用网页搜索兜底', status_code=r.status_code)
            _set_cooldown('api.github.com', diag, 60)
            return [], diag
        r.raise_for_status()
        data = r.json()
        items = data.get('items') or []
        _clear_cooldown('api.github.com')
        return items, _diagnostic('api.github.com', 'results' if items else 'empty',
                                  q=q[:80], count=len(items))
    except requests.RequestException as e:
        diag = _diagnostic('api.github.com', 'unavailable', type(e).__name__)
        return [], diag
    except (ValueError, KeyError) as e:
        return [], _diagnostic('api.github.com', 'unavailable', 'parse:' + type(e).__name__)


def _web_search(q):
    """GitHub repository HTML search fallback (does not consume API quota)."""
    cd = _cooldown_active('github.com')
    if cd:
        return [], cd
    try:
        r = requests.get(WEB, headers=_headers(), params={'q': q, 'type': 'repositories'},
                         timeout=(3, 8))
        if r.status_code in (403, 429):
            diag = _diagnostic('github.com', 'unavailable', '网页搜索限流', status_code=r.status_code)
            _set_cooldown('github.com', diag, 60)
            return [], diag
        r.raise_for_status()
        soup = BeautifulSoup(r.text, 'html.parser')
        seen, items = set(), []
        for a in soup.select('a[href^="/"]'):
            href = a.get('href', '')
            parts = [p for p in href.split('/') if p]
            if len(parts) != 2:
                continue
            owner, repo = parts
            if owner in ('search', 'topics', 'marketplace', 'sponsors', 'login', 'join',
                         'features', 'pricing', 'explore', 'settings', 'notifications',
                         'pulls', 'issues', 'codespaces', 'orgs', 'collections', 'trending',
                         'about', 'security', 'enterprise', 'team', 'contact', 'site'):
                continue
            full = owner + '/' + repo
            if full in seen:
                continue
            seen.add(full)
            title = a.get_text(' ', strip=True)
            items.append({'full_name': full, 'description': title, 'html_url': 'https://github.com/' + full})
        _clear_cooldown('github.com')
        return items, _diagnostic('github.com', 'results' if items else 'empty',
                                  q=q[:80], count=len(items))
    except requests.RequestException as e:
        return [], _diagnostic('github.com', 'unavailable', type(e).__name__)


def _readme_excerpt(full_name):
    """Fetch README from raw.githubusercontent.com and pull activity-bearing lines."""
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', full_name or ''):
        return ''
    for branch in ('HEAD', 'main'):
        for name in ('README.md', 'readme.md', 'README.MD'):
            url = '%s/%s/%s/%s' % (RAW, full_name, branch, name)
            if not _allowed(url):
                continue
            try:
                r = requests.get(url, headers=HEADERS, timeout=(2, 5))
                if r.status_code != 200 or len(r.content) < 100 or len(r.content) > 400000:
                    continue
                r.encoding = r.apparent_encoding or 'utf-8'
                lines = [re.sub(r'\s+', ' ', ln).strip() for ln in r.text.splitlines()]
                good = [ln for ln in lines
                        if 16 < len(ln) < 360 and ACTIVITY_WORDS.search(ln)
                        and not ln.startswith(('#', '|', '!', '<', 'http', '- [', '```'))]
                if good:
                    return good[0][:360]
                return ''
            except requests.RequestException:
                continue
    return ''


def _row_from_repo(item, with_readme=True):
    """Turn a GitHub repo item into an honest, unverified discovery hint."""
    full = item.get('full_name') or ''
    url = item.get('html_url') or ('https://github.com/' + full)
    if not _allowed(url) or not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', full):
        return None
    desc = re.sub(r'\s+', ' ', item.get('description') or '').strip()
    topics = item.get('topics') or []
    blob = ' '.join(x for x in (desc, ' '.join(topics)) if isinstance(x, str))
    if any(t in blob.lower() for t in SKIP_TOPICS):
        return None
    if not TOPIC_WORDS.search(blob):
        return None
    excerpt = desc
    kind = 'github_repo'
    if with_readme:
        readme_line = _readme_excerpt(full)
        if readme_line:
            excerpt = (desc + ' · ' + readme_line).strip(' ·') if desc else readme_line
            kind = 'github_readme'
    if not excerpt or not ACTIVITY_WORDS.search(excerpt):
        return None
    return {
        'title': 'GitHub · ' + full,
        'excerpt': excerpt[:420],
        'url': url,
        'kind': kind,
        'verified': False,
    }


def _cache_path(q):
    return CACHE / (hashlib.sha256(('q' + CACHE_VERSION + q).encode()).hexdigest() + '.json')


def _cached_query(q, ttl_ok=86400, ttl_empty=600):
    entry = _QUERY_CACHE.get(q)
    if entry is None:
        try:
            entry = json.loads(_cache_path(q).read_text(encoding='utf-8'))
            _QUERY_CACHE[q] = entry
        except (OSError, ValueError, KeyError):
            return None
    if not entry:
        return None
    ttl = ttl_ok if entry['rows'] else ttl_empty
    if time.time() - entry['savedAt'] < ttl:
        return entry['rows']
    return None


def _save_query(q, rows):
    entry = {'rows': rows, 'savedAt': time.time()}
    _QUERY_CACHE[q] = entry
    try:
        CACHE.mkdir(parents=True, exist_ok=True)
        _cache_path(q).write_text(json.dumps(entry, ensure_ascii=False), encoding='utf-8')
    except OSError:
        pass


def _run_query(q, with_readme=True):
    cached = _cached_query(q)
    if cached is not None:
        return cached, _diagnostic('api.github.com', 'cached', q=q[:60], count=len(cached))
    items, diag = _api_search(q)
    if not items:
        # Fall back to GitHub web repository search when the API is empty or limited.
        witems, wdiag = _web_search(q)
        if witems:
            items, diag = witems, wdiag
        else:
            diag = {**diag, 'web': wdiag}
    rows = []
    readme_budget = 2 if with_readme else 0
    for item in items[:6]:
        row = _row_from_repo(item, with_readme=(readme_budget > 0))
        if readme_budget > 0:
            readme_budget -= 1
        if row and not any(x['url'] == row['url'] for x in rows):
            rows.append(row)
        if len(rows) >= 4:
            break
    _save_query(q, rows)
    return rows, diag


def search_ideas(core, stage=''):
    """Return (rows, diagnostics) of GitHub-based creative/teaching hints.

    Always tries general music-education queries (shared cache, so 600+ songs
    consume only a handful of API calls) plus one piece-specific query when the
    title looks usable. Every row is unverified and safely domain-checked.
    """
    core = re.sub(r'\s+', ' ', (core or '')).strip()
    diagnostics = []
    rows = []

    # 1) General pedagogy / activity repositories, rotated by title hash so
    #    different songs surface different hints. Disk cache keeps API usage low.
    seed = int(hashlib.sha256(core.encode('utf-8')).hexdigest()[:8], 16) if core else 0
    order = GENERAL_QUERIES[seed % len(GENERAL_QUERIES):] + GENERAL_QUERIES[:seed % len(GENERAL_QUERIES)]
    general = order[:2] + ([order[2]] if re.search(r'[A-Za-z]{3}', core) else [])
    for q in general:
        r, diag = _run_query(q, with_readme=True)
        rows.extend(r)
        diagnostics.append(diag)

    # 2) Piece-specific repository search (only when a meaningful title exists).
    if core and len(core) >= 2:
        has_cjk = bool(re.search(r'[\u4e00-\u9fff]', core))
        q = (core + ' 音乐 教学') if has_cjk else (core + ' music lesson')
        r, diag = _run_query(q, with_readme=False)
        rows.extend(r)
        diagnostics.append({**diag, 'scope': 'piece'})

    seen, unique = set(), []
    for row in rows:
        if row['url'] in seen:
            continue
        seen.add(row['url'])
        unique.append(row)
    # Pedagogy / lesson-design resources rank above pure software tools.
    unique.sort(key=lambda r: 0 if PEDAGOGY_WORDS.search(r.get('excerpt', '')) else 1)
    return unique[:8], diagnostics


def self_test():
    """Quick CLI check: python github_classroom_search.py [曲名]"""
    import sys
    title = sys.argv[1] if len(sys.argv) > 1 else '小星星'
    rows, diags = search_ideas(title)
    print('TITLE', title, 'rows=', len(rows))
    for d in diags:
        print('  DIAG', d)
    for r in rows:
        print('  ROW', r['kind'], r['url'], '|', r['excerpt'][:100])


if __name__ == '__main__':
    self_test()
