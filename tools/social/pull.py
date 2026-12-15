#!/usr/bin/env python3
"""ดึงโพสต์ที่พูดถึงอวดเมืองโคราช / K-BATTLE จาก Apify แล้วรวมเข้า listen-8q2w/data.json

ใช้ใน GitHub Actions (ปุ่ม Run workflow) — ต้องมี secret APIFY_TOKEN
  python tools/social/pull.py --days 7 --platforms all
  python tools/social/pull.py --import file.json --platform facebook   (รวมไฟล์ Apify ที่ดึงไว้แล้ว)
  python tools/social/pull.py --sentiment-only                         (ให้คะแนนบวก/ลบ เฉพาะรายการที่ยังไม่มี)
"""
import argparse, datetime as dt, email.utils, hashlib, json, os, re, sys, time
import urllib.parse, urllib.request, xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, 'listen-8q2w', 'data.json')
API = 'https://api.apify.com/v2'

# คำค้นที่ใช้ดึง (แก้เพิ่มได้ที่นี่)
QUERIES = ['อวดเมืองโคราช', 'อวดเมือง2569', 'K-BATTLE 2026', 'KBattle2026', 'ทีเส็บ โคราช']
HASHTAGS = ['อวดเมืองโคราช', 'อวดเมือง2569', 'kbattle2026', 'kbattle']

# เพจ FB ที่โพสต์เรื่องงานบ่อย (ค้นคำใน FB แบบไม่ล็อกอินได้ผลน้อย จึงเก็บจากเพจเหล่านี้ด้วย) — เพิ่มเพจได้ที่นี่
FB_PAGES = ['CityExpoTH', 'tcebdmice', 'kbattlethailand', 'FTI.Korat', 'SounderKoratMusicFest', 'KoratNextStep',
            'BASketballkorat', 'KoratPress', 'KORATCIVILIZECITY', 'WhatIskorat', 'PRmunicipalitykorat', 'Seealso.korat',
            'koratgo.together', 'miceinthailand', 'mit.doubletap', 'koratway', 'Koratreporterok', 'Koratreporter',
            'korat.top', 'KoratForumSkyscrapercity', 'koratprosperous', 'KONKORATOFFICIAL', 'Decibel.435', 'doodeeinth',
            'momainaikorat', 'CentralKoratFanpage', 'velakorat', 'KoratPaoOfficial', 'khonburi.korat.muengtonnammoon']

# กลุ่มคำ (ชิปบนหน้าแดชบอร์ด) — ต้องตรงกับ data.json "keywords"
KW = [
    ('อวดเมืองโคราช', r'อวดเมือง\s*โคราช'),
    ('อวดเมือง', r'อวดเมือง'),
    ('K-BATTLE', r'k[\s\-_]?battle|เค\s*แบทเทิล'),
    ('TCEB/ทีเส็บ', r'tceb|ทีเส็บ|สสปน'),
    ('#น่าลงทุน', r'#น่าลงทุน'),
    ('#น่าเที่ยว', r'#น่าเที่ยว'),
    ('#น่าอยู่', r'#น่าอยู่'),
]
CAMP = {'อวดเมืองโคราช', 'อวดเมือง', 'K-BATTLE', 'TCEB/ทีเส็บ'}


def log(*a):
    print(*a, flush=True)


def tag(text):
    t = (text or '').lower()
    kw = [k for k, rx in KW if re.search(rx, t, re.I)]
    return kw, bool(CAMP & set(kw))


def iso(v):
    if v in (None, ''):
        return None
    if isinstance(v, (int, float)):
        return dt.datetime.fromtimestamp(v, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    s = str(v)
    try:
        return dt.datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    except ValueError:
        pass
    try:
        return email.utils.parsedate_to_datetime(s).astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    except (TypeError, ValueError):
        pass
    try:  # X: "Fri Dec 11 02:48:16 +0000 2026"
        return dt.datetime.strptime(s, '%a %b %d %H:%M:%S %z %Y').astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    except ValueError:
        return None


def g(d, path):
    for p in path.split('.'):
        if not isinstance(d, dict):
            return None
        d = d.get(p)
    return d


def num(v):
    try:
        return int(v) if v is not None else None
    except (TypeError, ValueError):
        return None


# ---------- แปลงผลจากแต่ละแพลตฟอร์มให้อยู่รูปแบบเดียวกัน ----------
def n_facebook(r):
    # รองรับทั้ง topapi/facebook-search-posts-scraper และ apify/facebook-posts-scraper
    pid = r.get('post_id') or r.get('postId')
    url = r.get('url') or r.get('topLevelUrl')
    if not (pid or url):
        return None
    cm = []
    for c in (r.get('top_comments') or r.get('topComments') or []):
        t = c.get('text') or c.get('message') if isinstance(c, dict) else c
        if t:
            cm.append(str(t))
    return dict(id='fb' + str(pid or hashlib.md5(url.encode()).hexdigest()[:16]), url=url,
                text=r.get('message') or r.get('text') or '', date=iso(r.get('published_at') or r.get('time')),
                author=r.get('author_name') or r.get('pageName') or g(r, 'user.name'),
                likes=num(r.get('reactions_count', r.get('likes'))), comments=num(r.get('comments_count', r.get('comments'))),
                shares=num(r.get('reshare_count', r.get('shares'))), views=num(r.get('video_view_count') or r.get('viewsCount')),
                group=r.get('group_name'), cmts=cm[:10] or None, platform='facebook')


def n_tiktok(r):
    if not r.get('id') or not r.get('webVideoUrl'):
        return None
    return dict(id='tt' + str(r['id']), url=r['webVideoUrl'], text=r.get('text') or '',
                date=iso(r.get('createTimeISO') or r.get('createTime')),
                author=g(r, 'authorMeta.nickName') or g(r, 'authorMeta.name'), handle=g(r, 'authorMeta.name'),
                likes=num(r.get('diggCount')), comments=num(r.get('commentCount')), shares=num(r.get('shareCount')),
                views=num(r.get('playCount')), platform='tiktok')


def n_instagram(r):
    if not r.get('id') or not r.get('url'):
        return None
    return dict(id='ig' + str(r['id']), url=r['url'], text=r.get('caption') or '', date=iso(r.get('timestamp')),
                author=r.get('ownerFullName') or r.get('ownerUsername'), handle=r.get('ownerUsername'),
                likes=num(r.get('likesCount')), comments=num(r.get('commentsCount')),
                views=num(r.get('videoPlayCount') or r.get('igPlayCount')), platform='instagram')


def n_youtube(r):
    if not r.get('id') or not r.get('url'):
        return None
    return dict(id='yt' + str(r['id']), url=r['url'], text=((r.get('title') or '') + '\n' + (r.get('text') or '')).strip(),
                date=iso(r.get('date')), author=r.get('channelName'), handle=r.get('channelUsername'),
                likes=num(r.get('likes')), comments=num(r.get('commentsCount')), views=num(r.get('viewCount')),
                platform='youtube')


def n_x(r):
    if r.get('type') not in (None, 'tweet') or not r.get('id'):
        return None
    return dict(id='x' + str(r['id']), url=r.get('url') or r.get('twitterUrl'), text=r.get('fullText') or r.get('text') or '',
                date=iso(r.get('createdAt')), author=g(r, 'author.name'), handle=g(r, 'author.userName'),
                likes=num(r.get('likeCount')), comments=num(r.get('replyCount')), shares=num(r.get('retweetCount')),
                views=num(r.get('viewCount')), platform='x')


def n_pantip(r):
    if r.get('rowType') not in (None, 'topic') or not r.get('topicId'):
        return None
    text = '\n'.join(x for x in [r.get('title'), r.get('postText') or r.get('excerpt')] if x)
    return dict(id='pt' + str(r['topicId']), url=r.get('topicUrl'), text=text, date=iso(r.get('createdAt')),
                author='Pantip', comments=num(r.get('commentCount')), likes=num(r.get('likeCount')),
                views=num(r.get('viewCount')), platform='pantip')


NORM = dict(facebook=n_facebook, tiktok=n_tiktok, instagram=n_instagram, youtube=n_youtube, x=n_x, pantip=n_pantip)


# ---------- เรียก Apify ----------
def http(method, url, body=None, timeout=120):
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def run_actor(actor, inp, token, max_usd=1.0, max_wait=900):
    a = actor.replace('/', '~')
    q = urllib.parse.urlencode({'token': token, 'maxTotalChargeUsd': max_usd})
    run = http('POST', f'{API}/acts/{a}/runs?{q}', inp)['data']
    rid, t0 = run['id'], time.time()
    while run['status'] in ('READY', 'RUNNING') and time.time() - t0 < max_wait:
        run = http('GET', f'{API}/actor-runs/{rid}?token={token}&waitForFinish=60', timeout=90)['data']
    if run['status'] in ('READY', 'RUNNING'):
        http('POST', f'{API}/actor-runs/{rid}/abort?token={token}')
        log(f'  ! {actor} ช้าเกิน หยุดไว้ ใช้ผลที่ได้')
    items, off = [], 0
    while True:
        page = http('GET', f"{API}/datasets/{run['defaultDatasetId']}/items?token={token}&clean=1&limit=1000&offset={off}", timeout=120)
        items += page
        if len(page) < 1000:
            break
        off += 1000
    usd = run.get('usageTotalUsd') or 0
    log(f'  {actor}: {run["status"]} · {len(items)} แถว · ${usd:.2f}')
    return items, usd


def jobs(days):
    since = (dt.datetime.utcnow() - dt.timedelta(days=days)).strftime('%Y-%m-%d')
    return {
        'facebook': ('topapi/facebook-search-posts-scraper', dict(
            searchQueries=QUERIES, sortBy='recent', startDate=f'{days} days', mustContainQuery=False,
            keywordFilter='อวดเมือง, battle, ทีเส็บ, tceb', maxPostsPerQuery=60, maxItems=300,
            includePostDetails=True, compact=True), 1.0),
        'facebook_pages': ('apify/facebook-posts-scraper', dict(
            startUrls=[{'url': f'https://www.facebook.com/{p}/'} for p in FB_PAGES], resultsLimit=20,
            onlyPostsNewerThan=f'{days} days'), 1.5),
        'tiktok': ('clockworks/tiktok-scraper', dict(
            searchQueries=QUERIES, hashtags=HASHTAGS, resultsPerPage=30,
            shouldDownloadVideos=False, shouldDownloadCovers=False, shouldDownloadSubtitles=False,
            shouldDownloadSlideshowImages=False), 1.5),
        'instagram': ('apify/instagram-hashtag-scraper', dict(hashtags=HASHTAGS, resultsLimit=40), 1.0),
        'youtube': ('streamers/youtube-scraper', dict(
            searchQueries=['อวดเมืองโคราช', 'K-BATTLE 2026 โคราช'], maxResults=25, maxResultsShorts=10,
            maxResultStreams=0, sortingOrder='date'), 0.8),
        'x': ('apidojo/tweet-scraper', dict(
            searchTerms=[f'{q} since:{since}' for q in QUERIES], sort='Latest', maxItems=300), 0.5),
        'pantip': ('neverempty/pantip-forum-scraper', dict(
            searchTerms=['อวดเมืองโคราช', 'อวดเมือง โคราช', 'K-BATTLE โคราช', 'KBattle', 'ทีเส็บ โคราช'],
            maxTopics=30, includePostText=True), 0.8),
    }


def google_news(days):
    """ข่าว/เว็บ จาก Google News RSS (ฟรี ไม่ใช้ Apify)"""
    out = []
    for q in ['"อวดเมืองโคราช"', '"อวดเมือง" โคราช', '"K-BATTLE" โคราช', 'ทีเส็บ โคราช อวดเมือง']:
        u = 'https://news.google.com/rss/search?' + urllib.parse.urlencode(
            {'q': f'{q} when:{days}d', 'hl': 'th', 'gl': 'TH', 'ceid': 'TH:th'})
        try:
            req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'})
            root = ET.fromstring(urllib.request.urlopen(req, timeout=60).read())
        except Exception as e:  # noqa: BLE001
            log('  ! Google News', q, e)
            continue
        for it in root.iter('item'):
            link, title = it.findtext('link'), it.findtext('title') or ''
            src = it.findtext('source') or ''
            if src and title.endswith(' - ' + src):
                title = title[: -len(src) - 3]
            out.append(dict(id='nw' + hashlib.md5(link.encode()).hexdigest()[:16], url=link, text=title,
                            date=iso(it.findtext('pubDate')), author=src or 'ข่าว', platform='news'))
    log(f'  Google News: {len(out)} แถว · ฟรี')
    return out


# ---------- รวมข้อมูล ----------
def merge(D, new, keep_general=False):
    by_id = {i['id']: i for i in D['items']}
    by_url = {i.get('url'): i for i in D['items'] if i.get('url')}
    added = updated = 0
    stat = {}
    for n in new:
        if not n or not n.get('url'):
            continue
        n['kw'], n['camp'] = tag(n.get('text', '') + ' ' + ' '.join(n.get('cmts') or []))
        if not n['kw']:
            if not keep_general:
                continue
            n['kw'] = ['โคราชทั่วไป']
        n = {k: v for k, v in n.items() if v not in (None, '', [])}
        old = by_id.get(n['id']) or by_url.get(n['url'])
        if old:
            for k in ('likes', 'comments', 'shares', 'views'):
                if n.get(k) is not None and n[k] >= (old.get(k) or 0):
                    old[k] = n[k]
            if n.get('cmts') and not old.get('cmts'):
                old['cmts'] = n['cmts']
                old.pop('cs', None)
            updated += 1
        else:
            D['items'].append(n)
            by_id[n['id']] = n
            by_url[n['url']] = n
            added += 1
            stat[n['platform']] = stat.get(n['platform'], 0) + 1
    return added, updated, stat


# ---------- บวก/ลบ ----------
NEG = r'ไม่ดี|แย่|ห่วย|ผิดหวัง|เสียดาย|ไม่ประทับใจ|น่าเบื่อ|เปลือง|สิ้นเปลือง|ผลาญ|โกง|ทุจริต|ด่าน|ไม่บอก|ไม่รู้ว่าจัด|รถติด|ไม่คุ้ม|อวดอะไร|ไม่เห็นมี|เงียบเหงา|เมืองร้าง|ขยะ|เน่า|ไม่สนุก|ไม่โอเค|แย่มาก|ดราม่า|พ่นทับ|ไม่ให้เกียรติ|ห่วยแตก'
POS = r'สวย|ดีมาก|ปัง|สนุก|ชอบ|ประทับใจ|เยี่ยม|เจ๋ง|ภูมิใจ|น่ารัก|อยากไป|ต้องไป|คึกคัก|สุดยอด|เริ่ด|ว้าว|ปลื้ม|ขอบคุณ|ยินดี|เก่ง|ดีใจ|สนับสนุน|เชียร์|❤|😍|🥰|👍'


STRONG = r'พ่นทับ|ไม่ให้เกียรติ|ร้องเรียน|ดราม่า|ทุจริต|โกง'


def lex(t):
    n, p = len(re.findall(NEG, t)), len(re.findall(POS, t))
    return 'n' if n > p else 'p' if p > n else 'u'


def sentiment(D):
    todo = [i for i in D['items'] if 's' not in i]
    ctodo = [i for i in D['items'] if i.get('cmts') and len(i.get('cs') or []) != len(i['cmts'])]
    if not todo and not ctodo:
        log('บวก/ลบ: ไม่มีรายการใหม่')
        return 'none'
    clf, how = None, 'lexicon'
    try:
        from transformers import pipeline  # noqa
        clf = pipeline('text-classification', model='poom-sci/WangchanBERTa-finetuned-sentiment', truncation=True, max_length=256)
        how = 'model'
    except Exception as e:  # noqa: BLE001
        log('  โหลดโมเดลไม่ได้ ใช้คำบวก/ลบแทน:', e)

    def score(texts):
        if clf is None:
            return [lex(t) for t in texts]
        out = []
        for k in range(0, len(texts), 32):
            for t, r in zip(texts[k:k + 32], clf([t[:600] or '-' for t in texts[k:k + 32]])):
                lab = str(r['label']).lower()
                s = 'p' if lab.startswith('pos') else 'n' if lab.startswith('neg') else 'u'
                # โมเดลมักให้ "กลาง" กับโพสต์ประชาสัมพันธ์ ถ้ามีคำบ่นชัด ๆ ให้ตรวจซ้ำด้วยคำ
                # ข้อความยาว (ข่าว/โพสต์ PR) ใช้เฉพาะคำแรง ๆ ไม่งั้นคำบ่นในเนื้อข่าวจะดึงเป็นลบผิด ๆ
                if s != 'n' and lex(t) == 'n' and (len(t) <= 280 or re.search(STRONG, t)):
                    s = 'n'
                out.append(s)
        return out

    for i, s in zip(todo, score([i.get('text', '') for i in todo])):
        i['s'] = s
    for i in ctodo:
        i['cs'] = score(i['cmts'])
    log(f'บวก/ลบ ({how}): โพสต์ {len(todo)} · โพสต์ที่มีคอมเมนต์ {len(ctodo)}')
    return how


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=int, default=7)
    ap.add_argument('--platforms', default='all')
    ap.add_argument('--import', dest='imp')
    ap.add_argument('--platform')
    ap.add_argument('--sentiment-only', action='store_true')
    ap.add_argument('--no-sentiment', action='store_true')
    a = ap.parse_args()

    D = json.load(open(DATA, encoding='utf-8'))
    D.setdefault('runs', [])
    run = dict(at=dt.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ'), days=a.days, added={}, usd=0.0)

    if a.imp:
        rows = json.load(open(a.imp, encoding='utf-8'))
        new = [NORM[a.platform](r) for r in rows]
        ad, up, st = merge(D, new)
        run.update(added=st, updated=up, source='import:' + os.path.basename(a.imp))
        log(f'นำเข้า {a.imp}: ใหม่ {ad} · อัปเดตยอด {up}')
    elif not a.sentiment_only:
        token = os.environ.get('APIFY_TOKEN')
        if not token:
            sys.exit('ไม่พบ APIFY_TOKEN — ใส่ใน Settings > Secrets and variables > Actions ของ repo ก่อน')
        want = list(jobs(a.days)) + ['news'] if a.platforms == 'all' else [p.strip() for p in a.platforms.split(',')]
        if 'facebook' in want and 'facebook_pages' not in want:
            want.insert(want.index('facebook') + 1, 'facebook_pages')
        cut = (dt.datetime.utcnow() - dt.timedelta(days=a.days + 1)).strftime('%Y-%m-%d')
        J, new, usd, errs = jobs(a.days), [], 0.0, []
        for p in want:
            log('ดึง', p)
            try:
                if p == 'news':
                    rows = google_news(a.days)
                else:
                    actor, inp, cap = J[p]
                    raw, u = run_actor(actor, inp, token, cap)
                    usd += u
                    rows = [NORM[p.split('_')[0]](r) for r in raw]
                new += [r for r in rows if r and (r.get('date') or '9') >= cut]
            except Exception as e:  # noqa: BLE001 — แพลตฟอร์มหนึ่งพัง ไม่ให้ทั้งรอบพัง
                log('  ! ดึงไม่สำเร็จ', p, e)
                errs.append(p)
        ad, up, st = merge(D, new)
        run.update(added=st, updated=up, usd=round(usd, 2), failed=errs)
        log(f'รวม: ใหม่ {ad} · อัปเดตยอด {up} · ค่าใช้จ่าย ${usd:.2f}')
        D['updated'] = run['at']

    if not a.no_sentiment:
        run['sentiment'] = sentiment(D)
    if not a.sentiment_only:
        D['runs'] = (D['runs'] + [run])[-30:]
    D['items'].sort(key=lambda i: i.get('date') or '', reverse=True)
    with open(DATA, 'w', encoding='utf-8') as f:
        json.dump(D, f, ensure_ascii=False, separators=(',', ':'))
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as f:
            f.write(f"### ดึงข้อมูลโซเชียล\n\nใหม่: {json.dumps(run.get('added'), ensure_ascii=False)} · อัปเดตยอด {run.get('updated', 0)} · ค่า Apify ${run.get('usd', 0)}\n")


if __name__ == '__main__':
    main()
