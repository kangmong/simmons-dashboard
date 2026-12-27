# -*- coding: utf-8 -*-
"""
SIMMONS 대시보드 — Vercel 서버리스 함수 (/api/update).

요청(GET/POST)이 오면 아래 무료·무키 소스에서 데이터를 모아 JSON으로 반환한다:
  - materials   : World Bank 핑크시트(월간 원자재 가격, xlsx)
  - market      : World Bank Open Data (수요 잠재력 지표)
  - news        : Google News RSS + 제목 한국어 번역
  - competitors : SEC EDGAR (SNBR·TPX 재무/매출추이)
  - fx          : Frankfurter(ECB) USD/KRW 환율

응답 형식은 로컬용 dashboard_server.py 의 /api/update 와 동일하다:
  { "updated_at": "...", "sections": { "materials": {...}, ... } }

※ 이 파일은 dashboard_server.py 의 수집 로직을 그대로 옮긴 "배포용" 사본이다.
  로직을 고칠 때는 두 파일을 함께 맞춰야 한다(로컬 테스트는 dashboard_server.py 사용).
"""
import re
import os
import html as _htmlmod
import sys
import io
import json
import time
import threading
import datetime
import urllib.parse
import concurrent.futures
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler

import requests

# 순수 추가: 다음 달 주원료 예측 모듈(프로젝트 루트). 로드 실패해도 나머지는 정상.
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    from icis_forecast import compute_icis_forecast
except Exception:  # noqa: BLE001
    compute_icis_forecast = None

try:  # 국제유가(원유) — PETRONET 일일국제원유가격. 키 불필요.
    from oil_crude import update_oil_crude
except Exception:  # noqa: BLE001
    update_oil_crude = None

try:  # 국제유가(석유제품) — PETRONET 일일국제제품가격. 키 불필요.
    from oil_product import update_oil_product
except Exception:  # noqa: BLE001
    update_oil_product = None

try:  # 미국 매트리스 제조업 PPI — BLS 공개 API(키 불필요).
    from us_ppi import update_us_ppi
except Exception:  # noqa: BLE001
    update_us_ppi = None

try:
    from sr_forecast import compute_sr_forecast
except Exception:  # noqa: BLE001
    compute_sr_forecast = None
try:  # 순수 추가: KOIMA 월간 부문별 지수
    from koima_index import update_koima_index
except Exception:  # noqa: BLE001
    update_koima_index = None
try:  # 순수 추가: 해상 정시성 최신 GLP 자동 탐색(실패 시 기존 고정 URL 로 폴백)
    from sea_intelligence import update_schedule_reliability_auto
except Exception:  # noqa: BLE001
    update_schedule_reliability_auto = None


# ── 시몬스 코리아 소식 — Google News RSS (API 키 불필요) ─────────────────
# 정밀 쿼리(따옴표+OR)로 관련성 높은 기사만. 결과 부족 시 '시몬스' 광의 검색으로 폴백.
# 8월 기사 8건 중 정확 구문("시몬스 침대")은 1건만 잡았다. 제목이 "시몬스,"로 시작하는
# 기사(N32 모션베드·더마테스트 등급·펫침대 체험기 등)를 놓치기 때문.
# "시몬스코리아"는 최근 3개월 0건이라 제거. 범위가 넓어진 만큼 관련성·나열형 필터가 막는다.
# ★ when:90d — 2026-10-27 부터 구글 뉴스가 이 검색을 날짜가 아닌 관련도 순으로 주면서
#   54건 중 최근 90일 기사가 5건뿐이었다(2019~2025년 기사가 자리를 차지). 그래서 카드가
#   6 → 3 → 2건으로 줄었다. 기간을 검색어에 걸어 최근 기사만 받는다(표시 창도 최대 90일).
SIMMONS_NARROW_QUERY = '"시몬스" AND 침대 when:90d'
SIMMONS_FALLBACK_QUERY = "시몬스 when:90d"
# 제목에 이 브랜드가 함께 있으면 '타 브랜드가 주어'일 수 있어 애매 → 통과시키되 로그로 표시
SIMMONS_OTHER_BRANDS = ["세라젬", "쿤달", "코웨이", "바디프랜드", "에이스침대", "에이스 침대",
                        "씰리", "한샘", "이케아", "템퍼", "슬립앤슬립", "라클라우드",
                        "알레르망", "이브자리", "지누스", "웰스"]
_GNEWS_UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                           "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
# ── HTTP 커넥션 재사용 ────────────────────────────────────────────────────
# requests.get/post 를 매번 호출하면 요청마다 TLS 핸드셰이크가 새로 일어난다.
# 브랜드 뉴스 이미지 추출은 기사당 3요청(디코드 GET+POST, 메타 GET)이라
# 같은 호스트(news.google.com)에 수십 번 붙는다 → keep-alive 로 재사용한다.
# ★ requests.Session 은 스레드 안전이 보장되지 않으므로 스레드별로 하나씩 둔다.
_HTTP_TLS = threading.local()


def _http():
    s = getattr(_HTTP_TLS, "sess", None)
    if s is None:
        s = requests.Session()
        ad = requests.adapters.HTTPAdapter(pool_connections=16, pool_maxsize=16,
                                           max_retries=0)
        s.mount("https://", ad)
        s.mount("http://", ad)
        # requests 는 기본으로 Accept-Encoding: gzip, deflate 를 보낸다(압축 수신 OK).
        _HTTP_TLS.sess = s
    return s


# 기사 페이지에서 대표 이미지 후보 (og:image → twitter:image → link[image_src])
# [*] 속성 사이 구분자는 [^>]* 여야 한다(+ 아님).
#    스포츠경향(khan) 기사는 <meta property="og:image"content="..." /> 처럼
#    따옴표와 다음 속성이 붙어 있다. +는 사이에 최소 한 글자를 요구해서
#    이런 태그를 통째로 놓쳤고, 247KB 짜리 기사 페이지인데도
#    '메타 태그 없음'으로 떨어졌다(이케아 기사).
_IMG_METAS = [
    re.compile(r'<meta[^>]*property=["\']og:image(?::secure_url)?["\'][^>]*content=["\']([^"\']+)', re.I),
    re.compile(r'<meta[^>]*content=["\']([^"\']+)["\'][^>]*property=["\']og:image["\']', re.I),
    re.compile(r'<meta[^>]+name=["\']twitter:image(?::src)?["\'][^>]*content=["\']([^"\']+)', re.I),
    re.compile(r'<link[^>]+rel=["\']image_src["\'][^>]*href=["\']([^"\']+)', re.I),
]


# 디코드 결과 캐시 — 한 번 실행에서 같은 기사를 여러 단계가 다시 부른다
# (주제 판정 → 썸네일 → 보충). GIL 아래 dict 읽기/쓰기는 원자적이라 잠금은 없다.
_GNEWS_DEC_CACHE = {}


def _decode_gnews_url(link, timeout=15, _retry=1):
    """Google News RSS 리다이렉트 링크 → 실제 기사 URL(batchexecute). 실패 시 원 링크.

    ★ 타임아웃이 8초였다. 이 GET 이 받아 오는 Google News 페이지는 약 590KB 라,
      썸네일 단계가 16갈래로 동시에 부르면 8초 안에 다 못 받고 예외가 났다.
      그러면 원 링크(news.google.com)를 돌려주고, 뒤이어 _page_image 가 그
      구글 페이지에서 기사 사진을 찾다 실패한다 — 카드에 워드마크만 남았다.
      실측: 동시 16 → 17회 중 1회 성공 / 순차 → 5회 중 5회 성공.
    ★ 한 번 더 시도한다. 일시적인 끊김이면 두 번째에 대개 붙는다.
    ★ 성공한 결과는 캐시에 둔다(실패는 담지 않는다 — 다음에 다시 시도).
    """
    hit = _GNEWS_DEC_CACHE.get(link)
    if hit:
        return hit
    try:
        from bs4 import BeautifulSoup
        m = re.search(r'/articles/([^?/]+)', link)
        if not m:
            return link
        gid = m.group(1)
        r = _http().get("https://news.google.com/rss/articles/" + gid, headers=_GNEWS_UA, timeout=timeout)
        r.raise_for_status()
        div = BeautifulSoup(r.text, "html.parser").select_one("c-wiz > div")
        if div is None:
            return link
        sig, ts = div.get("data-n-a-sg"), div.get("data-n-a-ts")
        if not sig or not ts:
            return link
        inner = json.dumps(["garturlreq",
                            [["X", "X", ["X", "X"], None, None, 1, 1, "US:en", None, 1,
                              None, None, None, None, None, 0, 1],
                             "X", "X", 1, [1, 1, 1], 1, 1, None, 0, 0, None, 0],
                            gid, int(ts), sig])
        freq = json.dumps([[["Fbv4je", inner, None, "generic"]]])
        resp = _http().post("https://news.google.com/_/DotsSplashUi/data/batchexecute",
                             headers={"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                                      **_GNEWS_UA},
                             data={"f.req": freq}, timeout=timeout)
        # 응답은 이중 이스케이프된 JSON 문자열 — \\ 축소 후 \\uXXXX(=,& 등) 디코드
        m2 = re.search(r'garturlres\\",\\"(.*?)\\"', resp.text)
        if m2:
            u = m2.group(1).replace("\\\\", "\\")
            u = re.sub(r"\\u([0-9a-fA-F]{4})", lambda mm: chr(int(mm.group(1), 16)), u)
            u = u.replace("\\/", "/").replace("\\", "")  # 남은 escape 백슬래시 제거
            if u.startswith("http"):
                _GNEWS_DEC_CACHE[link] = u
                return u
    except Exception:  # noqa: BLE001
        pass
    if _retry > 0:
        time.sleep(0.6)
        return _decode_gnews_url(link, timeout=timeout, _retry=_retry - 1)
    return link


_CANONICAL_RE = re.compile(
    r'<link[^>]+rel=["\']canonical["\'][^>]+href=["\']([^"\']+)', re.I)

# ★ <meta http-equiv="refresh" content="0;url=..."> 로 한 번 더 넘기는 중간 페이지.
#   requests 는 HTTP 3xx 는 따라가지만 meta refresh 는 따라가지 않는다. 경북신문
#   (kbsm.net)이 그랬다 — 구글이 준 주소를 열면 본문이 89바이트짜리 이 태그 한 줄
#   뿐이라 og:image 도 canonical 도 없어 사진을 못 찾고 카드가 워드마크로 남았다.
#   진짜 주소(/news/view.php?idx=…)에는 og:image 가 멀쩡히 있다.
_META_REFRESH_RE = re.compile(
    r'<meta[^>]+http-equiv=["\']?refresh["\']?[^>]*content=["\'][^"\']*?url\s*=\s*([^"\'\s>]+)',
    re.I)


def _https_img(url):
    """이미지 주소를 https 로 올린다.

    ★ 배포본은 https 로 서비스되는데 언론사 썸네일이 http 로 오는 경우가 있다.
      그대로 두면 브라우저가 mixed content 로 막아 버려 이미지가 통째로 안 뜬다
      (로컬 http 개발 화면에서는 멀쩡해서 놓치기 쉽다).
      실제로 wsobi·biztribune 썸네일이 http 였고, 같은 주소가 https 로도 200 을
      돌려준다(바이트 수 동일). 그래서 스킴만 올려 준다.
    """
    if isinstance(url, str) and url.startswith("http://"):
        return "https://" + url[7:]
    return url


def _unesc_url(raw, base_url):
    """HTML 안에서 뽑은 주소를 실제 요청에 쓸 수 있는 형태로 되돌린다.

    ★★ HTML 속성값은 &amp; 로 이스케이프돼 있다. 이걸 풀지 않으면
      '?auth=…&amp;width=640' 이 그대로 요청돼 쿼리 이름이 'amp;width' 가 되고,
      서명(auth)이 붙은 주소는 통째로 깨진다. 실제로 조선일보·The National·
      arc-cdn(모두 Arc Publishing 의 resizer/v2) 썸네일이 403 text/html 을
      돌려줬고, 브라우저는 그걸 이미지가 아니라고 보고 ORB 로 막아
      (net::ERR_BLOCKED_BY_ORB) 카드에 브랜드 첫 글자만 남았다.
      &amp; 를 풀면 같은 주소가 200 image/jpeg 를 준다.
      (scripts/fill_exhibition_images.py 가 CES 주소에서 같은 일을 겪고
       이미 html.unescape 를 쓰고 있다 — 수집기 쪽에만 빠져 있었다.)
    """
    u = urllib.parse.urljoin(base_url, _htmlmod.unescape((raw or "").strip()))
    if not u.startswith("http") or "googleusercontent" in u:
        return None
    return u


def _img_from_html(html, base_url):
    """HTML 한 장에서 대표 이미지 뽑기. 못 찾으면 None."""
    for rx in _IMG_METAS:
        m = rx.search(html)
        if m:
            img = _unesc_url(m.group(1), base_url)
            if img:
                return img
    for m in re.finditer(r'<img[^>]+(?:data-src|src)=["\']([^"\']+\.(?:jpe?g|png|webp)[^"\']*)', html, re.I):
        img = _unesc_url(m.group(1), base_url)
        if img:
            return img
    return None


def _page_image(page_url, timeout=8, _depth=0):
    """기사 페이지 대표 이미지: og:image → twitter:image → link[image_src] → 본문 첫 큰 이미지.

    ★ 못 찾으면 두 가지를 한 번씩만 따라가 본다(둘 다 _depth 로 한 번만 막는다).
      · meta refresh — 본문 없이 주소만 넘기는 중간 페이지(경북신문 kbsm.net).
      · rel="canonical" — Google News 가 주는 주소가 AMP 판(articleViewAmp.html)
        인 경우. AMP 판에는 og:image 가 없고 정규 주소에는 있다(인사이트코리아:
        AMP 11KB·이미지 없음 / 정규 197KB·og:image 있음).
    """
    if not page_url or not page_url.startswith("http"):
        return None
    try:
        r = _http().get(page_url, headers=_GNEWS_UA, timeout=timeout)
        r.raise_for_status()
        html = r.text
    except Exception:  # noqa: BLE001
        return None

    img = _img_from_html(html, page_url)
    if img:
        return _https_img(img)

    if _depth == 0:                       # 다음 주소로 딱 한 번만 더 가 본다
        # meta refresh 를 먼저 본다 — 이게 있으면 이 페이지는 본문이 아니다.
        for rx in (_META_REFRESH_RE, _CANONICAL_RE):
            m = rx.search(html)
            if not m:
                continue
            nxt = urllib.parse.urljoin(page_url, m.group(1).strip().strip("'\""))
            if nxt.startswith("http") and nxt != page_url:
                got = _page_image(nxt, timeout=timeout, _depth=1)
                if got:
                    return got
        # 모바일 주소(m.)에는 og:image 가 없고 PC 판(www.)에는 있는 매체가 있다(약업신문 m.yakup.com)
        p = urllib.parse.urlparse(page_url)
        if p.netloc.startswith("m."):
            got = _page_image(urllib.parse.urlunparse(p._replace(netloc="www." + p.netloc[2:])), timeout=timeout, _depth=1)
            if got:
                return got
    return None


# 썸네일 동시 실행 수. ★ 16이었다 — 디코드가 590KB 짜리 페이지를 받아 오므로
# 갈래가 많으면 서로 대역폭을 빼앗아 다 같이 시간 초과로 죽었다. 4갈래면
# 17건에 9초쯤 걸리고(예전 11초) 대신 거의 다 성공한다.
SIMMONS_IMG_WORKERS = 4


def _simmons_thumb(link):
    """Google News 링크 → 실제 기사 URL 디코드 → 대표 이미지. 실패 시 None."""
    # ★ 한 번 실패해도 잠깐 쉬었다가 더 긴 제한 시간으로 한 번 더 — 클라우드(GitHub·Vercel)에서는 일시 지연·차단으로
    #   같은 기사가 한 번 놓치고 다음에 받아지는 일이 있었다(뉴스1).
    for attempt in (0, 1):
        try:
            real = _decode_gnews_url(link)
            # ★ 디코드가 실패하면 원 링크(news.google.com)가 그대로 돌아온다. 그
            #   페이지에는 기사 사진이 없으니 읽어 봐야 헛일이고 요청만 한 번 더
            #   나간다 — 다른 기사 디코드의 시간만 잡아먹는다.
            if real and "news.google.com" not in real:
                img = _page_image(real, timeout=8 if attempt == 0 else 15)
                if img:
                    return img
        except Exception:  # noqa: BLE001
            pass
        if attempt == 0:
            time.sleep(1.5)
    return None


def _norm_title(title, source):
    """제목에서 ' - 언론사' 접미사 제거 → (표시용 제목, 중복판정 키: 공백·기호 제거 앞 18자)."""
    t = (title or "").strip()
    if source and t.endswith(" - " + source):
        t = t[:-(len(source) + 3)]
    else:
        t = re.sub(r"\s*-\s*[^-]+$", "", t).strip()
    key = re.sub(r"[\s\W]+", "", t)[:18]
    return t, key


def _gnews_candidates(query):
    """Google News RSS 검색 → 후보 리스트[{title,link,source,date}] (제목 중복 제거)."""
    url = ("https://news.google.com/rss/search?q=" + urllib.parse.quote(query, safe="")
           + "&hl=ko&gl=KR&ceid=KR:ko")  # 따옴표·공백·한글 모두 인코딩(encodeURIComponent 상당)
    out, seen = [], set()
    try:
        root = ET.fromstring(requests.get(url, timeout=20, headers=_GNEWS_UA).content)
    except Exception:  # noqa: BLE001
        return out
    for item in root.iter("item"):
        raw = (item.findtext("title") or "").strip()
        if not raw:
            continue
        src_el = item.find("source")
        source = (src_el.text.strip() if (src_el is not None and src_el.text) else "")
        disp, key = _norm_title(raw, source)
        if not key or key in seen:
            continue
        seen.add(key)
        desc = re.sub(r"<[^>]+>", " ", item.findtext("description") or "")  # RSS 스니펫(태그 제거)
        desc = re.sub(r"&[a-zA-Z#0-9]+;", " ", desc)
        desc = re.sub(r"\s+", " ", desc).strip()
        out.append({"title": disp, "link": (item.findtext("link") or "").strip(),
                    "source": source, "date": _fmt_pubdate(item.findtext("pubDate") or ""),
                    "desc": desc})
    return out


def _simmons_relevant(cands):
    """제목 기준 관련성 필터. 반환 (kept, excluded_titles, flagged_titles).
       - 제목에 '시몬스'/'simmons' 없으면 제외(요약에만 스친 기사 배제).
       - 타 브랜드가 함께 언급되면 애매 → 통과시키되 flagged로 기록(사람 확인용)."""
    kept, excluded, flagged = [], [], []
    for it in cands:
        t = it["title"]
        if ("시몬스" not in t) and ("simmons" not in t.lower()):
            excluded.append(t)
            continue
        others = [b for b in SIMMONS_OTHER_BRANDS if b in t]
        if others:
            flagged.append("%s  ← 타 브랜드 언급(%s)" % (t, ",".join(others)))
        kept.append(it)
    return kept, excluded, flagged


# 나열형(종합) 기사 판별용
SIMMONS_LISTICLE_PHRASES = ["새로나왔어요", "새로 나왔어요", "신제품 모음", "신상품 모음",
                            "이번 주 신제품", "이주의 신제품", "한눈에"]
SIMMONS_ROUNDUP_SECTIONS = ["유통", "신상", "신제품", "새상품", "리테일", "이주의", "쇼핑",
                            "픽", "pick", "브리핑", "하이라이트"]
# 시몬스와 무관한(다른 업종) 기업/브랜드 — 제목에 2개↑면 나열형 종합 기사로 판단
SIMMONS_OTHER_COMPANIES = [
    "서울우유", "남양유업", "매일유업", "빙그레", "오뚜기", "농심", "삼양", "팔도", "동원", "풀무원",
    "대상", "하이트진로", "롯데칠성", "롯데웰푸드", "코카콜라", "펩시", "맥도날드", "한국맥도날드",
    "버거킹", "롯데리아", "kfc", "맘스터치", "스타벅스", "투썸", "이디야", "메가커피", "컴포즈", "빽다방",
    "파리바게뜨", "뚜레쥬르", "배스킨라빈스", "던킨", "공차", "cu", "gs25", "세븐일레븐", "이마트24",
    "홈플러스", "올리브영", "다이소", "무신사", "컬리"]


def _simmons_topic_filter(cands, body_check=True):
    """시몬스가 '주제'인지 판정. 반환 (kept, log[(title, ok, reason)]).
       1) 나열형(종합) 기사 제외: 外/외, 신제품 모음 표현, 종합 코너 대괄호, 타 기업 2개↑ 나열
       2) 본문(RSS description) 기반: 제목 앞 15자에 시몬스 있으면 통과,
          뒤에만 있으면 요약의 '시몬스' 언급이 2회 미만이면 제외(요약 없으면 판정보류·통과)."""
    kept, log = [], []
    for it in cands:
        t = it["title"]
        tl = t.lower()
        reason = None
        mbr = re.match(r"^\s*\[([^\]]*)\]", t)  # 선두 대괄호 섹션명
        if ("外" in t) or re.search(r"외\s*\(", t) or re.search(r"외\s*\d+\s*건", t):
            reason = "나열형(外/외 나열)"
        elif any(p in t for p in SIMMONS_LISTICLE_PHRASES):
            reason = "나열형(신제품 모음 표현)"
        elif mbr and any(k in mbr.group(1).lower() for k in SIMMONS_ROUNDUP_SECTIONS):
            reason = "종합 코너 대괄호([%s])" % mbr.group(1).strip()
        else:
            others = sorted({c for c in SIMMONS_OTHER_COMPANIES if c in tl})
            if len(others) >= 2:
                reason = "타 기업 %d개 나열(%s)" % (len(others), ",".join(others))
        if reason:
            log.append((t, False, reason))
            continue

        if not body_check:  # 완화 모드: 나열형만 거르고 통과
            kept.append(it)
            log.append((t, True, "통과(본문판정 완화)"))
            continue

        pos = t.find("시몬스")
        if pos < 0:
            pos = tl.find("simmons")
        if 0 <= pos < 15:  # 제목 앞부분이 시몬스 → 주제 가능성 높음
            kept.append(it)
            log.append((t, True, "제목 앞부분 주제"))
            continue
        desc = it.get("desc") or ""
        if not desc:  # 요약 없음 → 판정 불가, 안전하게 통과
            kept.append(it)
            log.append((t, True, "판정보류(요약 없음)"))
            continue
        cnt = desc.count("시몬스") + desc.lower().count("simmons")
        if cnt < 2:
            log.append((t, False, "본문(요약) 시몬스 언급 %d회(<2)" % cnt))
            continue
        kept.append(it)
        log.append((t, True, "본문 시몬스 언급 %d회" % cnt))
    return kept, log


def _bigrams(s):
    if len(s) >= 2:
        return set(s[i:i + 2] for i in range(len(s) - 1))
    return {s} if s else set()


def _title_jaccard(a, b):
    """2-gram Jaccard 유사도(0~1)."""
    A, B = _bigrams(a), _bigrams(b)
    if not A and not B:
        return 1.0
    if not A or not B:
        return 0.0
    return len(A & B) / len(A | B)


def _set_jaccard(a, b):
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


# 표기 정규화 사전(영문↔한글 음차) · 동의어 통일 · 흔한 수식어 stopword
WC_NOTATION = [
    ("cool summer", "쿨썸머"), ("쿨 썸머", "쿨썸머"),
    ("life is comfort", "라이프이즈컴포트"), ("라이프 이즈 컴포트", "라이프이즈컴포트"),
    ("beautyrest black", "뷰티레스트블랙"), ("뷰티레스트 블랙", "뷰티레스트블랙"),
    ("refresh & rewards", "리프레시리워즈"), ("bigger & more", "비거앤모어"), ("비거 앤 모어", "비거앤모어"),
]
WC_SYNONYMS = [
    (["기획전", "프로모션", "행사", "이벤트", "페어", "세일"], "PROMO"),
    (["실시", "전개", "진행", "개최", "운영", "오픈", "선사", "제공"], "RUN"),
    (["출시", "선봬", "선보여", "선보인다", "선보였다", "선봤다", "공개", "론칭", "런칭"], "LAUNCH"),
]
WC_STOP = set(("여름 봄 가을 겨울 맞이 맞아 맞아서 맞은 위한 위해 관련 기념 신규 새 전국 국내 해외 "
               "오늘 이번 최대 첫 더 및 등 통해 통한 대한 앞두고 함께 침대 소식 시즌 잡는 겨냥 더위 "
               "방문객 시장").split())


def _wc_norm_text(t):
    """소문자화 → 표기 사전(영문 음차) → 동의어 태그 치환."""
    t = (t or "").lower()
    for a, b in WC_NOTATION:
        t = t.replace(a, b)
    for words, tag in WC_SYNONYMS:
        for w in words:
            t = t.replace(w, tag)
    return t


def _wc_strip_simmons(t):
    """모든 기사 공통인 시몬스 표기 제거(그로서리·뷰티레스트 등 실질 키워드는 보존)."""
    t = re.sub(r"시몬스\s*침대", " ", t)
    t = re.sub(r"시몬스\s*테라스", " ", t)
    t = t.replace("시몬스", " ")
    return re.sub(r"simmons", " ", t, flags=re.I)


def _wc_strip_lead_subtitle(t):
    """제목 맨 앞의 따옴표/대괄호로 묶인 부제·코너명 제거."""
    return re.sub(r"^\s*[\"'“”‘’\[(][^\"'“”‘’\)\]]{0,40}[\"'“”‘’\)\]]\s*", "", t or "")


def _wc_keywords(title):
    """제목 → 핵심 키워드 집합(시몬스·부제·조사/수식어 제거, 표기/동의어 정규화)."""
    t = _wc_norm_text(_wc_strip_simmons(_wc_strip_lead_subtitle(title)))
    out = set()
    for w in re.findall(r"[A-Za-z]+|[0-9]+|[가-힣]+", t):
        if w in ("PROMO", "RUN", "LAUNCH"):
            out.add(w)
        elif not w.isdigit() and len(w) >= 2 and w not in WC_STOP:
            out.add(w)
    return out


def _wc_strkey(title):
    """문자열 유사도용: 시몬스 제거 + 표기/동의어 정규화 + 공백·구두점 제거."""
    t = _wc_norm_text(_wc_strip_simmons(_wc_strip_lead_subtitle(title)))
    return re.sub(r"[^0-9a-z가-힣]", "", t)


def _img_norm(u):
    """이미지 URL 정규화: 쿼리·프래그먼트 제거."""
    if not u:
        return None
    return u.split("?")[0].split("#")[0].rstrip("/").lower()


# ── 이미지 지각 해시(dHash) ────────────────────────────────────────────────
# 같은 보도자료를 받아쓴 기사는 제목이 완전히 달라도 사진은 같다.
# 제목만으로는 못 잡는 쌍(실측: 공통 2-gram 이 '팝업' 하나, 문자열 유사도 0.074)을
# 잡기 위한 최우선 신호. 후보 94건·이미지 88건·3828쌍 실측 분포는
#   거리 0~2 : 53쌍   거리 3~13 : 0쌍   거리 14+ : 나머지
# 로 완전히 이분됐다. 비어 있는 구간 안쪽의 보수적인 값을 임계로 쓴다.
# ★ 같은 사진을 여러 보도자료에 재사용하는 경우가 있어(간격 26·45·118일 쌍이
#   거리 0으로 나왔다) DUP_MAX_GAP_DAYS 게이트는 해시 규칙보다 먼저 적용한다.
DUP_IMG_HAMMING = 5
IMG_HASH_TIMEOUT = 3           # 이미지 다운로드 타임아웃(초)
IMG_HASH_MAX_BYTES = 4 << 20   # 이보다 큰 이미지는 해시하지 않는다
IMG_HASH_WORKERS = 8
_IMG_HASH_FILE = "img-hash.json"
_IMG_HASH_MEM = {}             # 기사 URL → dHash(hex) | None
_IMG_HASH_LOADED = [False]
_IMG_HASH_LOCK = threading.Lock()


def _img_hash_path():
    """해시 캐시 경로(_cache_path 와 같은 규칙, 쓰기 불가면 임시 디렉터리)."""
    base = os.path.dirname(os.path.abspath(__file__))
    d = os.path.join(base, "tmp")
    try:
        if not os.path.isdir(d):
            os.makedirs(d)
        return os.path.join(d, _IMG_HASH_FILE)
    except OSError:
        import tempfile
        return os.path.join(tempfile.gettempdir(), _IMG_HASH_FILE)


def _img_hash_load():
    """디스크 캐시를 한 번만 읽는다. 실패해도 예외를 내지 않는다."""
    with _IMG_HASH_LOCK:
        if _IMG_HASH_LOADED[0]:
            return
        _IMG_HASH_LOADED[0] = True
        try:
            p = _img_hash_path()
            if os.path.isfile(p):
                got = json.load(io.open(p, encoding="utf-8"))
                if isinstance(got, dict):
                    _IMG_HASH_MEM.update({k: v for k, v in got.items() if v})
        except Exception:  # noqa: BLE001
            pass


def _img_hash_save():
    """성공한 해시만 남긴다(실패를 굳히면 다음 수집에서 영구히 재시도하지 않는다)."""
    try:
        with _IMG_HASH_LOCK:
            keep = {k: v for k, v in _IMG_HASH_MEM.items() if v}
        with io.open(_img_hash_path(), "w", encoding="utf-8") as f:
            f.write(json.dumps(keep, ensure_ascii=False))
    except Exception as e:  # noqa: BLE001
        print("[update] 이미지 해시 캐시 저장 생략: %s" % e)


def _dhash(raw, size=8):
    """그레이스케일 (size+1)×size 축소 후 가로 인접 픽셀 대소 비교 → size² 비트."""
    from PIL import Image
    im = Image.open(io.BytesIO(raw)).convert("L").resize((size + 1, size), Image.LANCZOS)
    px = im.tobytes()  # mode 'L' → 행 우선 1바이트/픽셀
    bits = 0
    for r in range(size):
        o = r * (size + 1)
        for c in range(size):
            bits = (bits << 1) | (1 if px[o + c] < px[o + c + 1] else 0)
    return "%016x" % bits


def _img_hash(link, img_url):
    """기사 URL 기준 캐싱. 실패는 조용히 None → 호출부는 텍스트 규칙으로 판정한다."""
    if not link or not img_url:
        return None
    _img_hash_load()
    with _IMG_HASH_LOCK:
        if link in _IMG_HASH_MEM:
            return _IMG_HASH_MEM[link]
    h = None
    try:
        # 앞부분만 받아서는 해시가 달라진다(실측 5/12 일치) → 전체를 받되 상한을 둔다.
        r = _http().get(img_url, timeout=IMG_HASH_TIMEOUT, stream=True)
        r.raise_for_status()
        raw = r.raw.read(IMG_HASH_MAX_BYTES + 1, decode_content=True)
        if raw and len(raw) <= IMG_HASH_MAX_BYTES:
            h = _dhash(raw)
    except Exception:  # noqa: BLE001  네트워크/디코드 실패는 무시(기사는 살린다)
        h = None
    with _IMG_HASH_LOCK:
        _IMG_HASH_MEM[link] = h
    return h


def _img_hash_dist(a, b):
    """해밍 거리. 둘 중 하나라도 없으면 None(= 비교 불가)."""
    if not a or not b:
        return None
    try:
        return bin(int(a, 16) ^ int(b, 16)).count("1")
    except (TypeError, ValueError):
        return None


def _img_hash_fill(items, workers=IMG_HASH_WORKERS):
    """items 의 image/link 로 _ih 를 병렬 계산. 이미지가 없는 항목은 건드리지 않는다."""
    todo = [it for it in items
            if it.get("image") and it.get("link") and "_ih" not in it]
    if not todo:
        return
    try:
        with concurrent.futures.ThreadPoolExecutor(
                max_workers=min(workers, len(todo))) as ex:
            for it, h in zip(todo, ex.map(
                    lambda x: _img_hash(x["link"], x["image"]), todo)):
                it["_ih"] = h
    except Exception:  # noqa: BLE001
        for it in todo:
            it.setdefault("_ih", None)
    _img_hash_save()


# 중복으로 볼 수 있는 최대 발행일 간격(일).
# 같은 보도자료 받아쓰기는 며칠 안에 몰린다. 몇 달 벌어진 기사는 다른 사건이다.
DUP_MAX_GAP_DAYS = 14

# 날짜가 가까울수록 중복 판정을 관대하게 한다(DUP_MAX_GAP_DAYS 의 반대 방향).
# 같은 보도자료는 거의 같은 날 배포되므로, 같은 날 기사끼리는 제목 표현이 많이 달라도
# 같은 건일 가능성이 높다. 실측(1일 이내 26쌍)에서 키워드 배율 0.5 적용 시
# 진짜 중복 4쌍이 새로 잡히고 오판은 0건이었다.
# ★ 문자열 유사도는 키워드보다 흔들리기 쉬워 배율을 더 보수적으로 둔다.
DUP_NEAR_TIERS = (
    # (간격 상한(일), 키워드 임계 배율, 문자열 임계 배율)
    (1, 0.50, 0.75),
    (3, 0.70, 0.85),
)


def _date_ord(s):
    """'YYYY-MM-DD' → 정렬용 정수(YYYYMMDD). 파싱 불가면 0."""
    try:
        y, m, d = (int(v) for v in str(s or "")[:10].split("-"))
        return y * 10000 + m * 100 + d
    except Exception:  # noqa: BLE001
        return 0


def _date_gap_days(a, b):
    """두 기사의 발행일 간격(일). 한쪽이라도 파싱 불가면 None."""
    import datetime as _dt
    try:
        pa = [int(v) for v in str(a.get("date") or "")[:10].split("-")]
        pb = [int(v) for v in str(b.get("date") or "")[:10].split("-")]
        return abs((_dt.date(*pa) - _dt.date(*pb)).days)
    except Exception:  # noqa: BLE001
        return None


def _rep_key(it):
    """그룹 대표 선정 우선순위: 이미지 있음 → 발행일 최신 → 제목 짧음.
       ★ 예전에는 '발행일 빠름'이었다. 같은 보도자료를 여러 매체가 동시에 받아쓴 경우
         원본에 가까운 것을 고르려는 규칙이었는데, 몇 달 간격의 다른 행사가 한 그룹에
         묶이면 가장 오래된 기사가 대표가 되어 최신 소식이 사라졌다.
       (sorted(...)[0] 로 최소값을 고르므로 날짜는 음수로 뒤집는다)"""
    return (0 if it.get("image") else 1, -_date_ord(it.get("date")), len(it["title"]))


def _dup_match(a, b, kw_thr, str_thr):
    """두 기사 중복 판정. 반환 (matched, rule, score). 우선순위: 이미지(동일 URL) > 키워드 > 문자열.
       ※ 파일명만 비교는 Google News 이미지 프록시 특성상 서로 다른 기사가 충돌(오결합)해 제외."""
    # ★ 날짜가 DUP_MAX_GAP_DAYS 를 넘어 벌어지면 유사도와 무관하게 다른 기사로 본다.
    #   (제목이 비슷해도 3개월 간격이면 같은 보도자료가 아니라 별개 행사다)
    gap = _date_gap_days(a, b)
    if gap is not None and gap > DUP_MAX_GAP_DAYS:
        return False, None, 0.0
    # 반대로 날짜가 가까우면 임계값을 낮춘다. 호출부가 넘긴 값에 배율을 곱하므로
    # '완화 재계산'(0.65/0.8) 경로에서도 같은 비율로 동작한다.
    near = ""
    if gap is not None:
        for lim, kf, sf in DUP_NEAR_TIERS:
            if gap <= lim:
                kw_thr, str_thr = kw_thr * kf, str_thr * sf
                near = "·%d일내" % lim
                break
    # 1) 이미지 지각 해시 — 토사 생산 상 가장 강한 신호. 텍스트 유사도와 무관하게 통과시킨다.
    dist = _img_hash_dist(a.get("_ih"), b.get("_ih"))
    if dist is not None and dist <= DUP_IMG_HAMMING:
        return True, "이미지(해시 %d)" % dist, 1.0
    # 2) 이미지 URL 동일
    if a.get("_imn") and b.get("_imn") and a["_imn"] == b["_imn"]:
        return True, "이미지(URL)", 1.0
    # 3) 기존 텍스트 귬칙(임계값 변경 없음)
    kj = _set_jaccard(a["_kw"], b["_kw"])
    if kj >= kw_thr:
        return True, "키워드" + near, round(kj, 2)
    sj = _title_jaccard(a["_sk"], b["_sk"])
    if sj >= str_thr:
        return True, "문자열" + near, round(sj, 2)
    return False, None, round(max(kj, sj), 2)


def _cluster_articles(items, kw_thr=0.5, str_thr=0.7, same_fn=None):
    """기사 리스트를 이미지/키워드/문자열 신호로 그리디 군집(공용 — 시몬스·브랜드 섹션 공통).
       same_fn(a, b)=False면 같은 그룹 후보에서 제외(예: 다른 브랜드끼리는 묶지 않음).
       각 item에 _kw/_sk/_imn 부여. 반환 groups=[{items, merges}]."""
    for it in items:
        it["_kw"] = _wc_keywords(it["title"])
        it["_sk"] = _wc_strkey(it["title"])
        it["_imn"] = _img_norm(it.get("image"))
    # 이미지가 이 시점에 이미 부여된 섬션(밑 버드 동향)에서만 해시를 계산한다.
    # 시몬스 섬션은 텍스트 귬칙을 이미지 없이 진행하므로 여기에서는 아무것도 하지 않고,
    # 이미지를 확보한 뒤 _simmons_dedup 의 2차 병합 단계에서 해시를 비교한다.
    _img_hash_fill(items)
    groups = []
    for it in items:
        placed = False
        for g in groups:
            head = g["items"][0]
            if same_fn and not same_fn(it, head):
                continue
            matched, rule, score = _dup_match(it, head, kw_thr, str_thr)
            if matched:
                g["items"].append(it)
                g["merges"].append((it["title"], rule, score))
                placed = True
                break
        if not placed:
            groups.append({"items": [it], "merges": []})
    return groups


def _simmons_dedup(cands, kw_thr=0.5, str_thr=0.7):
    """2단계 중복 제거.
       1) 텍스트(키워드/문자열)로 저비용 군집 — 풀을 넓게(다양한 최신 주제 확보).
       2) 상위 그룹만 이미지 확보 → 대표 선정(이미지>날짜>길이) + 동일 이미지 URL 그룹 2차 병합.
       → 매체 다양성(매체당 1건) → 6건. 반환 (chosen, groups[{items,merges,rep}])."""
    pool = cands[:40]
    groups = _cluster_articles(pool, kw_thr, str_thr)  # 텍스트 신호(이미지 아직 없음)
    groups.sort(key=lambda g: max((x["date"] or "") for x in g["items"]), reverse=True)  # 최신 그룹 먼저
    head = groups[:12]  # 표시 6 + 이미지병합/매체다양성 여유
    # 상위 그룹의 (이른 날짜·짧은 제목) 상위 2건만 이미지 확보(비용 제한)
    to_img, seen = [], set()
    for g in head:
        # 대표 기준이 '최신'으로 바뀌었으므로 이미지도 최신 기사부터 확보한다.
        # (이미지가 날짜보다 우선순위가 높아, 옛 기사만 이미지를 가지면 대표가 뒤집힌다)
        for m in sorted(g["items"], key=lambda x: (-_date_ord(x.get("date")), len(x["title"])))[:2]:
            if m["link"] and m["link"] not in seen:
                seen.add(m["link"])
                to_img.append(m)
    if to_img:
        try:
            with concurrent.futures.ThreadPoolExecutor(
                    max_workers=min(SIMMONS_IMG_WORKERS, len(to_img))) as ex:
                for m, img in zip(to_img, ex.map(lambda it: _simmons_thumb(it["link"]), to_img)):
                    m["image"] = img
        except Exception:  # noqa: BLE001
            pass
    for m in to_img:
        m["_imn"] = _img_norm(m.get("image"))
    _img_hash_fill(to_img)  # 대표 후보에만 한정(보통 20건 전후)
    for g in head:
        g["rep"] = sorted(g["items"], key=_rep_key)[0]  # 대표: 이미지>날짜>길이
    # 동일 이미지 URL 그룹 2차 병합(문자열론 못 잡는 같은 보도자료)
    merged = []
    for g in head:
        rep, done = g["rep"], False
        imn = rep.get("_imn")
        if imn or rep.get("_ih"):
            for mg in merged:
                # 2차 병합(_dup_match 를 거치지 않는 경로)에도 날짜 근접 조건을 건다
                g2 = _date_gap_days(mg["rep"], rep)
                if g2 is not None and g2 > DUP_MAX_GAP_DAYS:
                    continue
                # 해시 근접 > URL 동일 순서(_dup_match 와 같은 우선순위)
                dist = _img_hash_dist(mg["rep"].get("_ih"), rep.get("_ih"))
                if dist is not None and dist <= DUP_IMG_HAMMING:
                    rule = "이미지(해시 %d)" % dist
                elif imn and mg["rep"].get("_imn") == imn:
                    rule = "이미지(URL)"
                else:
                    continue
                mg["items"] += g["items"]
                mg["merges"].append((rep["title"], rule, 1.0))
                done = True
                break
        if not done:
            merged.append(g)
    chosen, used_src, seen_img = [], set(), set()
    for g in merged:  # 매체 다양성(매체당 1건) + 이미지 중복 회피
        rep = g["rep"]
        src = rep.get("source") or ""
        imn = rep.get("_imn")
        if src and src in used_src:
            continue
        if imn and imn in seen_img:
            continue
        if src:
            used_src.add(src)
        if imn:
            seen_img.add(imn)
        chosen.append(rep)
        if len(chosen) >= 6:
            break
    if len(chosen) < 6:  # 부족 시 매체 제약 완화(이미지 중복만 회피)
        picked = {id(x) for x in chosen}
        for g in merged:
            rep = g["rep"]
            if id(rep) in picked:
                continue
            imn = rep.get("_imn")
            if imn and imn in seen_img:
                continue
            if imn:
                seen_img.add(imn)
            chosen.append(rep)
            if len(chosen) >= 6:
                break
    _simmons_fill_missing(chosen, merged)   # 표시할 것 중 빈 사진만 한 번 더
    return chosen, merged


def _simmons_fill_missing(chosen, groups):
    """표시할 기사 중 사진이 빈 것만 한 번 더 채운다.

    ★ 위 단계는 '상위 12개 그룹의 최신 2건'에만 사진을 붙인다. 그 밖의 그룹이
      매체 다양성 규칙으로 뽑히면 사진을 아예 시도조차 못 하고, 시도한 2건이
      나란히 실패한 그룹도 대표가 빈손으로 남는다.
    ★ 같은 그룹의 다른 기사도 받아 본다 — 같은 보도자료를 받아쓴 기사라
      사진이 사실상 같다. 그래도 못 구하면 그대로 둔다(없는 사진을 지어내지
      않는다 — 프런트가 워드마크로 대신한다).
    ★ 대상이 최대 6건이라 비용이 거의 늘지 않는다."""
    need = [it for it in chosen if not it.get("image")]
    if not need:
        return
    by_rep = {id(g.get("rep")): g for g in (groups or []) if g.get("rep") is not None}

    def _links_for(it):
        out, seen = [], set()
        for u in [it.get("link")] + [m.get("link") for m in
                                     sorted(by_rep.get(id(it), {}).get("items", []),
                                            key=lambda x: -_date_ord(x.get("date")))]:
            if u and u not in seen:
                seen.add(u)
                out.append(u)
        return out[:3]                       # 한 기사당 최대 3번까지만

    def _first(links):
        for u in links:
            img = _simmons_thumb(u)
            if img:
                return img
        return None

    try:
        with concurrent.futures.ThreadPoolExecutor(
                max_workers=min(SIMMONS_IMG_WORKERS, len(need))) as ex:
            for it, img in zip(need, ex.map(lambda x: _first(_links_for(x)), need)):
                if img:
                    it["image"] = img
                    it["_imn"] = _img_norm(img)
    except Exception:  # noqa: BLE001
        pass
    left = [it["title"] for it in chosen if not it.get("image")]
    print("[simmons_news] 사진 보충: %d건 시도 → %d건 채움%s"
          % (len(need), len(need) - len(left),
             (" · 못 구함: " + " / ".join(left)) if left else ""))


def _simmons_plain_top(cands, n):
    """중복제거 생략 폴백 — 최신순 상위 n건(+이미지, 이미지 중복만 회피)."""
    top = cands[:max(n + 3, 9)]
    imgs = [None] * len(top)
    try:
        with concurrent.futures.ThreadPoolExecutor(
                max_workers=min(SIMMONS_IMG_WORKERS, len(top) or 1)) as ex:
            imgs = list(ex.map(lambda it: _simmons_thumb(it["link"]), top))
    except Exception:  # noqa: BLE001
        pass
    out, seen_img = [], set()
    for it, img in zip(top, imgs):
        if img and img in seen_img:
            continue
        if img:
            seen_img.add(img)
        it["image"] = img
        out.append(it)
        if len(out) >= n:
            break
    return out


# ── 최신 기사 위주 선별 (순수 추가) ──────────────────────────────────────
# ★ 수집 쿼리·관련성 필터·주제 필터·중복 제거·이미지 추출에는 전혀 손대지 않는다.
#   위 단계가 끝난 '표시 후보'에서 오래된 것을 걸러내고 최신순으로 세우기만 한다.
SIMMONS_RECENT_WINDOWS = (30, 60, 90)   # 30일 → 부족하면 60 → 90 순으로 완화
SIMMONS_SHOW = 6                        # 카드 표시 건수(기존과 동일)


def _days_ago(item, today):
    """발행일이 며칠 전인지. 파싱 불가면 None."""
    try:
        y, m, d = (int(v) for v in str(item.get("date", ""))[:10].split("-"))
        return (today - datetime.date(y, m, d)).days
    except Exception:  # noqa: BLE001
        return None


def _simmons_recent(chosen, need=SIMMONS_SHOW):
    """최근 N일 이내 기사만 남긴다. 자리(need)를 채우지 못하면 창을 넓히고,
       90일로도 못 채우면 90일 결과를, 그것도 비면 전체를 그대로 쓴다(카드 비지 않게)."""
    today = datetime.date.today()
    aged = [(it, _days_ago(it, today)) for it in chosen]
    unknown = [it for it, a in aged if a is None]
    if unknown:
        print("[simmons_news] 발행일 파싱 불가 %d건(최신 판정에서 제외)" % len(unknown))

    widest = []
    for w in SIMMONS_RECENT_WINDOWS:
        sel = [it for it, a in aged if a is not None and a <= w]
        widest = sel or widest
        if len(sel) >= need:
            print("[simmons_news] 최신 %d일 이내 %d건으로 %d칸 채움" % (w, len(sel), need))
            return sel
        print("[simmons_news] 최신 %d일 이내 %d건 — %d칸에 부족, 창 확대"
              % (w, len(sel), need))

    if widest:
        print("[simmons_news] 최대 %d일까지 완화해 %d건 표시(자리 다 못 채움)"
              % (SIMMONS_RECENT_WINDOWS[-1], len(widest)))
        return widest
    print("[simmons_news] WARN %d일 이내 기사 0건 → 기간 제한 없이 %d건 표시(카드 유지)"
          % (SIMMONS_RECENT_WINDOWS[-1], len(chosen)))
    return chosen


SIMMONS_POOL_MAX = 60      # 매일 돌려 보여줄 후보 풀 크기
SIMMONS_POOL_DAYS = 180    # 풀에 남겨 두는 기사 기간
SIMMONS_POOL_QUERY = '"시몬스" AND 침대 when:365d'


def _simmons_pool(topic_kept, chosen):
    """'매일 다른 6건'용 후보 풀 — 사진이 있는 기사만. 이전 실행의 풀과 합쳐 날마다 쌓는다.
       ★ Vercel(10초 제한)에서는 새로 받지 않고 저장된 풀만 쓴다. 사진을 못 구한 기사는 넣지 않는다."""
    prev = []
    try:
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "data", "dashboard.json")
        with open(p, encoding="utf-8") as f:
            prev = ((json.load(f).get("sections") or {}).get("simmons_news") or {}).get("pool") or []
    except Exception:  # noqa: BLE001
        pass
    new = []
    if not os.environ.get("VERCEL"):
        try:
            # 풀은 90일 창보다 넓게(365일) 모은다 — 매일 다른 기사를 보여주려면 후보가 많아야 한다
            wide = list(topic_kept)
            try:
                ext, _, _ = _simmons_relevant(_gnews_candidates(SIMMONS_POOL_QUERY))
                ext, _log = _simmons_topic_filter(ext, body_check=False)
                have = {x["link"] for x in wide}
                wide += [x for x in ext if x["link"] not in have]
            except Exception as e:  # noqa: BLE001
                print("[simmons_news] 풀 확대 검색 실패: %s" % e)
            wide.sort(key=lambda x: str(x.get("date") or ""), reverse=True)
            groups = _cluster_articles(wide[:60])
            new = [sorted(g["items"], key=lambda x: (-_date_ord(x.get("date")), len(x["title"])))[0]
                   for g in groups]
            need = [it for it in new if not it.get("image")]
            # 최대 120초만 기다린다(사진이 안 받아지는 기사가 많아도 수집 전체가 늘어지지 않게)
            ex = concurrent.futures.ThreadPoolExecutor(max_workers=8)
            futs = {ex.submit(_simmons_thumb, it["link"]): it for it in need}
            done, _ = concurrent.futures.wait(futs, timeout=120)
            ex.shutdown(wait=False, cancel_futures=True)
            for f in done:
                if not f.exception() and f.result():
                    futs[f]["image"] = f.result()
            print("[simmons_news] 풀 사진: %d건 시도 → 응답 %d건 → 사진 %d건"
                  % (len(need), len(done), sum(1 for f in done if not f.exception() and f.result())))
        except Exception as e:  # noqa: BLE001
            print("[simmons_news] 풀 사진 수집 실패(저장된 풀만 사용): %s" % e)
    today, out = datetime.date.today(), []
    seen_l, seen_k, seen_i = set(), set(), set()
    for it in list(chosen) + new + list(prev):
        img, link = it.get("image"), it.get("link")
        a = _days_ago(it, today)
        if not img or not link or a is None or a > SIMMONS_POOL_DAYS:
            continue
        k, im = _norm_title(it["title"], it.get("source"))[1], _img_norm(img)
        if link in seen_l or k in seen_k or im in seen_i:
            continue
        seen_l.add(link); seen_k.add(k); seen_i.add(im)
        out.append({"title": it["title"], "link": link, "source": it.get("source"),
                    "date": it.get("date"), "image": img})
    out.sort(key=lambda x: str(x.get("date") or ""), reverse=True)
    print("[simmons_news] 회전 풀 %d건(새로 %d + 저장분 %d 합침)" % (len(out[:SIMMONS_POOL_MAX]), len(new), len(prev)))
    return out[:SIMMONS_POOL_MAX]


def update_simmons_news():
    """정밀 쿼리 수집 → 관련성 필터 → 제목 유사도 중복 제거(매체 다양성) → 최신순 6건.
       필터/중복제거 후 부족하면 단계적 완화. 검증 로그는 서버 콘솔에 출력."""
    cands = _gnews_candidates(SIMMONS_NARROW_QUERY)
    pre = len(cands)
    kept, excluded, flagged = _simmons_relevant(cands)

    used_fallback = False
    if len(kept) < 3:  # 관련성 필터가 빡빡해 부족하면 광의 검색으로 보충
        used_fallback = True
        seen_keys = {_norm_title(x["title"], x["source"])[1] for x in kept}
        fb_kept, fb_ex, fb_fl = _simmons_relevant(_gnews_candidates(SIMMONS_FALLBACK_QUERY))
        for it in fb_kept:
            k = _norm_title(it["title"], it["source"])[1]
            if k not in seen_keys:
                seen_keys.add(k)
                kept.append(it)
        excluded += fb_ex
        flagged += fb_fl
        print("[simmons_news] WARN 관련성 필터 후 3건 미만 → '시몬스' 광의 검색 폴백")

    kept.sort(key=lambda x: x["date"], reverse=True)  # 최신순

    print("[simmons_news] 수집 원본 %d건 → 관련성 필터 후 %d건%s"
          % (pre, len(kept), " (폴백 포함)" if used_fallback else ""))
    if excluded:
        print("[simmons_news] 관련성 제외 %d건:\n  - %s" % (len(excluded), "\n  - ".join(excluded)))
    if flagged:
        print("[simmons_news] * 애매(사람 확인 필요) %d건:\n  - %s" % (len(flagged), "\n  - ".join(flagged)))
    if not kept:
        print("[simmons_news] 최종 0건 — 데이터 없음")
        return {"status": "최근 관련 기사가 없습니다", "items": []}

    # 주제 적합성 필터(나열형 제외 + 본문 기반). 3건 미만이면 본문 판정만 완화(나열형은 유지).
    topic_kept, topic_log = _simmons_topic_filter(kept, body_check=True)
    if len(topic_kept) < 3:
        print("[simmons_news] WARN 주제 필터 후 3건 미만 → 본문 판정 완화(나열형 규칙만 유지)")
        topic_kept, topic_log = _simmons_topic_filter(kept, body_check=False)
    print("[simmons_news] 주제 판정 (통과 %d / 검사 %d):" % (len(topic_kept), len(topic_log)))
    for title, ok, reason in topic_log:
        print("   [%s] %s — %s" % ("통과" if ok else "제외", title, reason))
    if not topic_kept:
        print("[simmons_news] 주제 적합 0건 — 표시할 기사 없음")
        return {"status": "최근 관련 기사가 없습니다", "items": []}

    # 중복 제거: 이미지 URL > 키워드집합 Jaccard(≥0.5) > 문자열 유사도(≥0.7).
    # 부족 시 임계값 완화(키워드 0.65/문자열 0.8), 그래도 부족하면 중복제거 생략.
    chosen, groups = _simmons_dedup(topic_kept)
    if len(chosen) < 3:
        print("[simmons_news] WARN 중복제거 후 3건 미만 → 임계값 완화(키워드 0.65/문자열 0.8) 재계산")
        chosen, groups = _simmons_dedup(topic_kept, kw_thr=0.65, str_thr=0.8)
    if len(chosen) < 3:
        print("[simmons_news] WARN 완화 후에도 부족 → 중복제거 생략, 최신순 상위 6건 표시")
        chosen, groups = _simmons_plain_top(topic_kept, 6), None

    # ── 중복 그룹 로그(2건 이상 + 묶인 규칙/유사도 + 대표) ──
    if groups is not None:
        multi = [g for g in groups if len(g["items"]) > 1]
        print("[simmons_news] 중복 그룹 %d개(2건+):" % len(multi))
        for gi, g in enumerate(multi, 1):
            items_g = g["items"]
            rep = sorted(items_g, key=_rep_key)[0]
            warn = " ⚠4건 초과(과결합 여부 확인)" if len(items_g) > 4 else ""
            print("  [그룹 %d] %d건%s — 대표: %s" % (gi, len(items_g), warn, rep["title"]))
            how = {t: (r, s) for (t, r, s) in g["merges"]}
            for m in items_g:
                rs = how.get(m["title"])
                via = ("  ← %s %.2f" % (rs[0], rs[1])) if rs else "  (기준)"
                print("     · %s%s%s" % (m["title"], via, "   ★대표" if m is rep else ""))

    # 순수 추가: 최신 기사 위주로 표시 대상을 좁히고 최신순으로 세운다.
    # (중복 제거 대표는 _rep_key 가 고른 그대로 — 판정 로직은 손대지 않았다)
    chosen = _simmons_recent(chosen)
    chosen = sorted(chosen, key=lambda x: str(x.get("date") or ""), reverse=True)

    items = [{"title": c["title"], "link": c["link"], "source": c["source"],
              "date": c["date"], "image": c.get("image")} for c in chosen[:SIMMONS_SHOW]]
    _today = datetime.date.today()
    print("[simmons_news] 최종 표시 %d건(최신순):" % len(items))
    for x in items:
        a = _days_ago(x, _today)
        print("  - %s (%s일 전) %s" % (x["date"], a if a is not None else "?", x["title"]))
    return {"status": "ok", "items": items, "pool": _simmons_pool(topic_kept, chosen)}


def _fmt_pubdate(s):
    """RFC822 pubDate → 'YYYY-MM-DD'."""
    s = (s or "").strip()
    for fmt in ("%a, %d %b %Y %H:%M:%S %Z", "%a, %d %b %Y %H:%M:%S %z"):
        try:
            return datetime.datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except Exception:  # noqa: BLE001
            pass
    return s[:16]


# ── 국내외 브랜드 신제품 — Google News RSS (무료·무키) ───────────────────
# 국내: 상단(대표 출시 상품)과 하단(기사 목록)이 서로 다른 브랜드를 본다.
# 수집은 두 목록의 합집합으로 '한 번만' 하고, 표시 단계에서 각각 필터링한다.
DOMESTIC_FEATURED_BRANDS = ["한샘", "에이스침대", "이케아"]                    # 상단 3칸
DOMESTIC_MATTRESS_BRANDS = ["씰리침대", "템퍼", "슬럼버랜드", "킹스다운", "지누스"]  # 매트리스
# 침구(베딩) — 실재·활동 확인한 국내 침구 브랜드만 넣는다(공식 사이트 확인).
#   이브자리 evezary.co.kr(1976 창업) · 알레르망 allerman.com(2000 설립)
#   세사리빙 sesaliving.com(웰크론)
DOMESTIC_BEDDING_BRANDS = ["이브자리", "알레르망", "세사리빙"]
# 슬립테크 — 대시보드 국내 슬립테크 카드에 실은 6개 기업과 같은 목록.
#   ★ 코웨이 비렉스는 기존 매트리스 목록에 없던 브랜드라 중복이 아니다(확인함).
DOMESTIC_SLEEPTECH_BRANDS = ["에이슬립", "코웨이 비렉스", "텐마인즈",
                             "삼분의일", "허니냅스", "웰트"]
DOMESTIC_ITEM_BRANDS = (DOMESTIC_MATTRESS_BRANDS + DOMESTIC_BEDDING_BRANDS
                        + DOMESTIC_SLEEPTECH_BRANDS)                         # 하단 목록
DOMESTIC_BRANDS = DOMESTIC_FEATURED_BRANDS + DOMESTIC_ITEM_BRANDS            # 수집 대상(합집합)

# 국내 브랜드 검색 쿼리 — 이름이 일반 단어·타 브랜드와 겹치면 '침대/매트리스'를 함께 요구한다.
# (실측 충돌: "템퍼" → 리더뮨 '템퍼픽션'(구강용해필름) 기사,
#             "슬럼버랜드" → 애니메이션 영화 Slumberland 기사)
# ★ 값이 있으면 그 문자열을 그대로 쓴다(신제품 절을 붙이지 않는다).
#   슬럼버랜드·킹스다운은 국내 기사 수 자체가 적어 신제품 절을 붙이면 0건이 되므로 뺐다.
#   대신 하류의 _news_grade 가 실적·M&A 기사를 걸러 준다.
DOMESTIC_BRAND_QUERY = {
    "씰리침대": '("씰리침대" OR "씰리 매트리스" OR "Sealy") (신제품 OR 출시 OR 론칭)',
    "템퍼": '("템퍼 매트리스" OR "템퍼코리아" OR "템퍼 침대" OR "템퍼 모션베드" OR "Tempur")'
            ' (신제품 OR 출시 OR 론칭)',
    "슬럼버랜드": '("슬럼버랜드 매트리스" OR "슬럼버랜드 침대" OR "슬럼버랜드 호텔")',
    "킹스다운": '("킹스다운 매트리스" OR "킹스다운 침대")',
    "지누스": '("지누스" OR "지누스 매트리스" OR "Zinus") (신제품 OR 출시 OR 론칭)',
    # 침구 — 신제품 절만 요구하면 기사 수가 너무 적어 침구·이불도 함께 허용한다.
    "이브자리": '("이브자리" OR "evezary") (신제품 OR 출시 OR 론칭 OR 침구 OR 이불)',
    "알레르망": '("알레르망" OR "ALLERMAN") (신제품 OR 출시 OR 론칭 OR 침구 OR 이불)',
    "세사리빙": '("세사리빙" OR "웰크론 세사리빙") (신제품 OR 출시 OR 론칭 OR 침구 OR 이불)',
    # 슬립테크 — 이름이 일반 낱말과 겹치는 곳은 문맥어를 반드시 붙인다.
    #   "웰트"    → 구두 웰트·독일어 Welt 기사와 충돌
    #   "삼분의일" → '삼분의 일'(분수)로 쓰인 일반 기사와 충돌
    #   "비렉스"  → 코웨이 매트리스 브랜드명. 단독으로는 약해 매트리스·수면을 함께 요구
    "에이슬립": '("에이슬립" OR "Asleep") (수면 OR 슬립테크 OR 출시 OR 투자)',
    "코웨이 비렉스": '("코웨이 비렉스" OR "비렉스" OR "BEREX")'
                  ' (매트리스 OR 침대 OR 수면 OR 출시)',
    "텐마인즈": '("텐마인즈" OR "10minds" OR "모션필로우" OR "모션 필로우")',
    "삼분의일": '"삼분의일" (매트리스 OR 수면 OR 슬립테크 OR 출시)',
    "허니냅스": '("허니냅스" OR "HoneyNaps")',
    "웰트": '("웰트" OR "WELT") (수면 OR 슬립테크 OR 불면증 OR 디지털치료 OR 슬립큐)',
}
# 국외(영어 검색). 매트리스 4곳 + 슬립테크 5곳.
#   슬립테크 5곳은 대시보드 '해외 슬립테크 주요 6개 기업' 카드와 같은 회사다
#   (Sleep Number 는 이미 매트리스 쪽에 있어 중복으로 넣지 않는다).
GLOBAL_MATTRESS_BRANDS = ["Sleep Number", "Tempur-Pedic", "Purple", "Serta"]
GLOBAL_SLEEPTECH_BRANDS = ["Eight Sleep", "Oura", "ResMed", "Whoop", "Withings"]
# 프레임(침대 틀·조절식 베이스) — 매트리스 브랜드 기사에는 프레임 기사가 거의 없어 '국외 > 매트리스 > 프레임'이 비어 있었다.
#   2026-11 실측: 아래 세 곳은 최근 3년 프레임·베이스 기사가 꾸준히 나온다.
GLOBAL_FRAME_BRANDS = ["Zinus", "Ergomotion", "Leggett & Platt"]
GLOBAL_BRANDS = GLOBAL_MATTRESS_BRANDS + GLOBAL_SLEEPTECH_BRANDS + GLOBAL_FRAME_BRANDS

# 이름이 일반 단어·타 고유명사와 충돌하는 브랜드는 정확 구문으로 좁힌다.
# (기본 쿼리 '"브랜드" (new OR launch OR release OR mattress)' 는 OR 때문에
#  'Purple' + 'new' 만으로도 걸려 록밴드 Deep Purple 기사가 섞였다)
# ★ Casper/Nectar/Saatva/Sealy 는 현재 GLOBAL_BRANDS 에 없지만, 나중에 추가해도
#   바로 안전하도록 미리 넣어 둔다(목록에 없으면 사용되지 않는다).
GLOBAL_BRAND_QUERY = {
    # 색상어 + 록밴드 Deep Purple + Purple Rain/Purple Heart 등과 충돌 → 정확 구문만
    "Purple": '"Purple mattress" OR "Purple Innovation" OR "Purple Mattress Company"',
    # 슬립테크 — 이름이 일반 낱말과 겹치는 곳은 문맥어를 반드시 붙인다.
    #   "Oura"  → 일반어 aura/oura 오탐 → 링·수면을 함께 요구
    #   "Whoop" → 감탄사 whoop 과 충돌 → 웨어러블·수면을 함께 요구
    "Oura": '"Oura Ring" OR "Oura Health" OR ("Oura" (sleep OR wearable OR ring))',
    "Whoop": '"Whoop" (wearable OR sleep OR strap OR recovery OR fitness)',
    "Eight Sleep": '"Eight Sleep" (pod OR sleep OR mattress OR launch)',
    "ResMed": '"ResMed" (sleep OR apnea OR cpap OR launch)',
    "Withings": '"Withings" (sleep OR health OR launch)',
    "Zinus": '"Zinus" ("bed frame" OR "platform bed" OR "bed base" OR "adjustable base" OR launch OR new)',
    "Ergomotion": '"Ergomotion" ("adjustable base" OR "adjustable bed" OR "bed base" OR launch OR new)',
    "Leggett & Platt": '"Leggett & Platt" ("adjustable base" OR "adjustable bed" OR "bed base" OR "bed frame" OR launch OR new)',
    # 유령 캐릭터 Casper 와 충돌
    "Casper": '"Casper mattress" OR "Casper Sleep" OR "Casper bed"',
    # 일반 명사(꿀·과즙)와 충돌
    "Nectar": '"Nectar mattress" OR "Nectar Sleep" OR "Nectar bed"',
    # 비교적 고유하지만 오탐 여지가 있어 매트리스 맥락을 함께 요구
    "Serta": '"Serta mattress" OR "Serta Simmons" OR "Serta iComfort" OR "Serta Perfect Sleeper"',
    "Saatva": '"Saatva mattress" OR "Saatva bed"',
    "Sealy": '"Sealy mattress" OR "Sealy Posturepedic"',
}

# ── 국외 기사 관련성 필터 ────────────────────────────────────────────────
# 매트리스 맥락 단어. 하나라도 있으면 통과시킨다(음악 아티스트 협업 마케팅 등도 살린다).
# ★ 슬립테크 낱말을 함께 둔다. Oura/Whoop 기사는 mattress·bed 가 없고
#   ring·wearable·recovery 만 있어, 이 목록이 없으면 전부 잘려 나간다.
_ON_TOPIC_WORDS = ("mattress", "mattresses", "bed", "beds", "bedding", "sleep", "sleeper",
                   "pillow", "pillows", "foam", "furniture",
                   "wearable", "wearables", "ring", "tracker", "smartwatch",
                   "apnea", "insomnia", "cpap", "snoring", "recovery")
# 명백히 무관한 분야(음악·연예) 매체
_OFF_TOPIC_SOURCES = ("loudwire", "rollingstone", "billboard", "pitchfork", "consequence",
                      "spin.com", "nme.com", "kerrang", "revolvermag", "ultimateclassicrock",
                      "brooklynvegan", "stereogum", "variety", "hollywoodreporter", "tmz")
# 밴드·앨범·공연 관련어
_OFF_TOPIC_WORDS = ("band", "album", "tour", "concert", "reunion", "rock", "guitarist",
                    "drummer", "bassist", "singer", "vocalist", "setlist", "gig",
                    "festival", "lineup", "song", "frontman", "discography", "tracklist")


def _strip_tags(html):
    """RSS description 의 HTML 태그 제거(관련성 판정용 평문)."""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html or "")).strip()


def _has_word(text, words):
    """단어 경계 기준 포함 검사 — 첫 매칭 단어 반환(없으면 None).
       'rocket' 이 'rock' 으로 잡히는 식의 오탐을 막는다."""
    for w in words:
        if re.search(r"\b%s\b" % re.escape(w), text):
            return w
    return None


# 브랜드가 '매트리스 회사'임을 확정해 주는 표기 — 모호하지 않은 형태만 넣는다.
# ★ 'Purple' 단독은 색상·록밴드와 겹치므로 절대 넣지 않는다.
# 이 표기가 있으면 제목에 mattress/bed 가 없어도 통과시킨다. 그렇게 하지 않으면
# "Serta Simmons names new CEO", "Purple Innovation reports Q2 earnings" 같은
# 정작 중요한 경쟁사 실적·인사·M&A 기사가 전부 걸러진다.
GLOBAL_BRAND_ALIASES = {
    "Purple": ("purple innovation", "purple mattress"),
    "Serta": ("serta",),
    "Sleep Number": ("sleep number",),
    "Tempur-Pedic": ("tempur",),
    "Casper": ("casper sleep",),
    "Nectar": ("nectar sleep",),
    "Saatva": ("saatva",),
    "Sealy": ("sealy",),
    # 슬립테크 — 회사 표기가 분명한 형태만(제목에 sleep/bed 가 없어도 통과)
    "Eight Sleep": ("eight sleep",),
    "Oura": ("oura ring", "oura health", "oura"),
    "ResMed": ("resmed",),
    "Whoop": ("whoop",),
    "Withings": ("withings",),
}


def _brand_relevant(title, source, brand=None, desc=None):
    """국외(영문) 기사 관련성 판정 → (통과여부, 제외사유).
       판정 대상은 제목 + RSS 스니펫(description).
       1) 매트리스 관련어가 있으면 통과 (음악 아티스트 협업 마케팅 기사도 여기서 살아난다)
       2) 브랜드의 '모호하지 않은 회사 표기'가 있으면 통과 (실적·인사·M&A 기사 보호)
       3) 음악·연예 매체이거나 밴드 관련어가 있으면 제외
       4) 아무 근거도 없으면 제외"""
    t = (title or "").lower()
    body = (t + " " + _strip_tags((desc or "")).lower()).strip()
    s = (source or "").lower()
    if _has_word(body, _ON_TOPIC_WORDS):
        return True, None
    for alias in GLOBAL_BRAND_ALIASES.get(brand or "", ()):
        if alias in body:
            return True, None
    bad_src = next((d for d in _OFF_TOPIC_SOURCES if d in s), None)
    if bad_src:
        return False, "무관 매체(%s)" % bad_src
    bad_w = _has_word(t, _OFF_TOPIC_WORDS)
    if bad_w:
        return False, "밴드·공연 키워드(%s)" % bad_w
    return False, "매트리스 관련어 없음"

# 브랜드 기사 이미지 추출 동시 요청 수. 차단되면 낮출 것(보수적으로 4에서 시작).
BRAND_IMG_WORKERS = 8

# 브랜드당 후보를 몇 개까지 모을지 / 최종적으로 몇 건까지 보여 줄지
# ★★ 예전에는 둘이 같은 3 이었다. 그래서 '먼저 걸린 3건'이 그대로 확정됐고,
#   그 안에 사진을 받을 수 없는 기사(Forbes 쿠폰 모음글처럼 403 을 주는 매체)가
#   섞여 있어도 그 자리를 그대로 차지했다. 뒤에 사진 있는 기사가 줄지어 있어도
#   쳐다보지도 않고 넘어갔다 — 구글 뉴스는 브랜드당 100건씩 준다.
#   이제 후보를 넉넉히 모아 두고, 사진을 받을 수 있는 것을 먼저 골라 쓴다.
BRAND_CAND_PER_BRAND = 8      # 모아 두는 후보 수
BRAND_SHOW_PER_BRAND = 5      # 화면에 내보내는 최대 건수(2026-10-26 사용자 요청으로 3 → 5)
# ★ 이 날짜보다 오래된 기사는 받지 않는다 — 구글 뉴스가 2012년 기사(템퍼 '침대 프레임
#   3종 출시')까지 섞어 줘 '신제품 동향'에 10년 넘은 소식이 떴다(사용자 요청: 2023년부터).
BRAND_MIN_DATE = "2023-01-01"

# ── 신제품 동향 판정 (국내·국외 공통) ───────────────────────────────────
# 제외: 실적·재무·M&A·인사 기사. 섹션 제목이 '신제품·브랜드 동향'인데 이런 기사가 섞였다.
# ★ 실적은 '국내외 경쟁사 분기 실적' 섹션이 따로 있어 중복이다.
# ★ 'names' 단독은 넣지 않는다 — "Names New Collection" 같은 신제품 제목까지 잡는다.
#   인사 기사는 'names new ceo'/'appoints' 로 좁혀서 잡는다.
_NEWS_EXCLUDE = (
    # 실적·재무
    "reports q1", "reports q2", "reports q3", "reports q4",
    "first quarter", "second quarter", "third quarter", "fourth quarter",
    "quarter results", "quarterly results", "earnings", "revenue", "net sales",
    "fiscal year", "financial results", "guidance", "stock", "shares", "investor",
    "실적", "매출", "영업이익", "순이익", "주가", "공시",
    # 실측 누락 보완: "이불 팔아 번 돈으로 삼전닉스 샀더니…투자 대박 난 회사"
    # 처럼 제품이 아니라 주식 투자 성과를 다룬 기사가 '이불' 때문에 신제품으로
    # 잡혔다. 재무 기사와 같은 성격이라 좁은 문구로만 막는다.
    # ("투자" 단독은 쓰지 않는다 — 슬립테크 기업의 투자 유치 기사가 통째로 사라진다)
    # 같은 사건이 언론사마다 다른 표현으로 나와 한 번에 다 못 막았다. 실측대로 보강.
    #   "…이불 팔아 1년 영업익 269억…"        → '영업이익' 아닌 '영업익' 표기
    #   "…'삼전닉스'로 대박 난 이불 회사"      → '투자 대박' 아닌 '대박 난'
    "투자 대박", "대박 난", "잭팟", "株", "영업익",
    # 인수합병·조직
    "acquire", "acquisition", "merger", "buyout", "stake", "ipo",
    "employee count", "headcount", "layoff", "layoffs",
    "acquired by", "to buy", "closure", "closes", "lays off", "closing",
    "ceo", "appoints", "names new ceo", "steps down",
    "인수", "합병", "지분", "상장", "인사", "임명", "구조조정",
    # 실측 누락 보완: "템퍼코리아, 박성희 신임 대표 선임" 이 '인사/임명' 에
    # 걸리지 않고 통과했다. 같은 성격이라 함께 막는다.
    "선임", "신임",
    # 소송·파산 — 명세 목록에는 없었으나 실제 수집에서 상위 카드에 올라왔다.
    # ("Serta Simmons: The Bill Comes Due. Court Awards $400 Million",
    #  "Rabbi Trust Funds as Property of the Estate: The Sleep Number...")
    # 실적·M&A 와 같은 성격(신제품 동향 아님)이라 함께 제외한다.
    "lawsuit", "court", "litigation", "verdict", "settlement", "bankruptcy",
    "chapter 11", "sues", "sued", "damages", "antitrust", "ruling", "trust funds",
    "소송", "판결", "법원", "파산", "과징금", "제재",
)
# 실적·주식·법률 전문 매체 — 제목만으로 놓칠 때를 위한 보조 신호
_NEWS_EXCLUDE_SOURCES = (
    "chapter11cases", "natlawreview", "law360", "lexology",
    "stocktitan", "tradingview", "quiverquant", "seekingalpha", "fool.com",
    "benzinga", "marketbeat", "simplywall", "investing.com", "zacks",
    "revelio", "yahoo finance",
)
# 우선: 신제품 발표로 보이는 신호
_NEWS_PRIORITY = (
    "launch", "launches", "unveil", "unveils", "introduce", "introduces",
    "debut", "debuts", "new collection", "new line", "releases", "announces new",
    "collaboration", "partnership",
    "출시", "론칭", "선봬", "선보", "공개", "신제품", "컬렉션", "협업",
)


def _find_kw(text, words):
    """제목에서 첫 매칭 키워드 반환(없으면 None).
       영문은 단어 경계, 한글은 부분 일치(조사가 붙기 때문)."""
    for w in words:
        if re.search(r"[a-z]", w):
            if re.search(r"\b%s\b" % re.escape(w), text):
                return w
        elif w in text:
            return w
    return None


def _news_grade(title, source=None):
    """신제품 관련성 등급 → ('exclude'|'priority'|'neutral', 걸린 키워드).
       1) 제외 키워드(또는 실적·법률 전문 매체) → 무조건 제외
       2) 우선 키워드 → 상위 노출
       3) 둘 다 없으면 중립 (리뷰·프로모션 기사가 여기 남는다)"""
    t = (title or "").lower()
    kw = _find_kw(t, _NEWS_EXCLUDE)
    if kw:
        return "exclude", kw
    s = (source or "").lower()
    bad_src = next((d for d in _NEWS_EXCLUDE_SOURCES if d in s), None)
    if bad_src:
        return "exclude", "매체:%s" % bad_src
    kw = _find_kw(t, _NEWS_PRIORITY)
    if kw:
        return "priority", kw
    return "neutral", None


# 브랜드 공식 도메인 → 무료 로고 서비스(Clearbit, 키 불필요)로 로고 URL 생성.
# 기사 사진이 없을 때 프런트에서 이 주소를 img src 로 바로 사용한다.
BRAND_DOMAINS = {
    "에이스침대": "acebed.com",
    "씰리": "sealy.co.kr",
    "한샘": "hanssem.com",
    "이케아": "ikea.com",
    "씰리침대": "sealy.co.kr",
    "슬럼버랜드": "slumberland.co.kr",
    "킹스다운": "kingsdown.co.kr",
    "지누스": "zinus.com",
    "Sleep Number": "sleepnumber.com",
    "Tempur-Pedic": "tempurpedic.com",
    "Purple": "purple.com",
    "Serta": "serta.com",
    # 침구(공식 사이트 확인)
    "이브자리": "evezary.co.kr",
    "알레르망": "allerman.com",
    "세사리빙": "sesaliving.com",
    # 슬립테크(공식 사이트 확인)
    "에이슬립": "asleep.ai",
    "코웨이 비렉스": "coway.com",
    "텐마인즈": "10minds.com",
    "삼분의일": "3boon1.com",
    "허니냅스": "honeynaps.com",
    "웰트": "weltcorp.com",
    # 국외 슬립테크(공식 사이트 확인)
    "Eight Sleep": "eightsleep.com",
    "Oura": "ouraring.com",
    "ResMed": "resmed.com",
    "Whoop": "whoop.com",
    "Withings": "withings.com",
}


# 브랜드명 정규화(별칭·표기 차이 흡수) → BRAND_DOMAINS 정규 키. 공백 제거+소문자로 매칭.
_BRAND_CANON = {
    "에이스침대": "에이스침대", "ace": "에이스침대", "acebed": "에이스침대", "ace침대": "에이스침대",
    "이케아": "이케아", "ikea": "이케아", "이케아코리아": "이케아", "ikeakorea": "이케아",
    "한샘": "한샘", "hanssem": "한샘",
    "씰리": "씰리", "sealy": "씰리", "씰리침대": "씰리침대", "씰리코리아": "씰리침대",
    "슬럼버랜드": "슬럼버랜드", "slumberland": "슬럼버랜드",
    "킹스다운": "킹스다운", "kingsdown": "킹스다운",
    "지누스": "지누스", "zinus": "지누스",
    "sleepnumber": "Sleep Number",
    "tempur-pedic": "Tempur-Pedic", "tempurpedic": "Tempur-Pedic", "tempur": "Tempur-Pedic", "템퍼": "Tempur-Pedic",
    "purple": "Purple", "퍼플": "Purple",
    "serta": "Serta", "썰타": "Serta", "서타": "Serta",
    "이브자리": "이브자리", "evezary": "이브자리",
    "알레르망": "알레르망", "allerman": "알레르망",
    "세사리빙": "세사리빙", "sesaliving": "세사리빙", "웰크론세사리빙": "세사리빙",
    "에이슬립": "에이슬립", "asleep": "에이슬립",
    "코웨이비렉스": "코웨이 비렉스", "비렉스": "코웨이 비렉스", "berex": "코웨이 비렉스",
    "코웨이": "코웨이 비렉스", "coway": "코웨이 비렉스",
    "텐마인즈": "텐마인즈", "10minds": "텐마인즈", "tenminds": "텐마인즈",
    "삼분의일": "삼분의일", "3boon1": "삼분의일",
    "허니냅스": "허니냅스", "honeynaps": "허니냅스",
    "웰트": "웰트", "welt": "웰트", "weltcorp": "웰트",
    "eightsleep": "Eight Sleep", "에이트슬립": "Eight Sleep",
    "oura": "Oura", "ouraring": "Oura", "오우라": "Oura",
    "resmed": "ResMed", "레스메드": "ResMed",
    "whoop": "Whoop", "훅": "Whoop",
    "withings": "Withings", "위딩스": "Withings",
}


def _brand_norm(name):
    """표기 차이 흡수: 공백 제거+소문자 후 별칭 사전 매칭 → 정규 브랜드명(미등록이면 원문)."""
    k = re.sub(r"\s+", "", (name or "")).lower()
    return _BRAND_CANON.get(k, name)


def _brand_logos(brand):
    """공용 로고 소스: (logo_url, favicon_fallback, matched). 상단·하단 카드가 함께 사용.

    ★ 예전에는 첫 칸이 logo.clearbit.com 이었는데 그 서비스가 없어졌다 —
      도메인 자체가 안 풀려(DNS 실패) 25개 브랜드 전부 실패했고, 카드마다 실패
      요청이 한 번씩 나가 콘솔이 404 로 덮였다. 지금은 구글 파비콘만 쓴다.
      더 나은 로고 소스가 생기면 첫 칸에 다시 넣으면 된다(화면은 그대로 동작한다).
    """
    dom = BRAND_DOMAINS.get(_brand_norm(brand))
    if not dom:
        return (None, None, False)
    return (None,
            "https://www.google.com/s2/favicons?sz=128&domain=" + dom, True)


# (구 _OG_IMAGE_RE 제거 — 브랜드 이미지는 _IMG_METAS(og:image/twitter:image/image_src)를 쓴다)

# Google News 링크는 자체 뷰어의 일반 로고(lh3.googleusercontent 등)만 노출하므로,
# 아래 도메인의 이미지는 "대표 이미지 아님"으로 보고 버린다(→ 프런트에서 브랜드 이니셜로 대체).
_GENERIC_IMG_HOSTS = ("googleusercontent.com", "gstatic.com", "google.com")


# 매체 로고·기본 썸네일로 흔히 쓰이는 파일명 조각 → 대표 이미지로 쓰지 않는다.
_BAD_IMG_WORDS = ("logo", "default", "noimage", "no-image", "no_image",
                  "placeholder", "blank", "sprite", "avatar")


def _img_usable(img, base=None):
    """상대경로면 절대경로로 보정하고, 일반 로고/기본 썸네일이면 버린다.
       쓸 만하면 URL, 아니면 None.

    ★★ 맨 먼저 HTML 엔티티를 푼다. 메타 태그의 content 값은 &amp; 로 이스케이프돼
      있는데, 풀지 않으면 '?auth=…&amp;width=640' 이 그대로 저장돼 쿼리 이름이
      'amp;width' 가 되고 서명(auth)이 붙은 주소는 통째로 깨진다.
      실제로 조선일보·The National·arc-cdn(모두 Arc Publishing resizer/v2)
      썸네일이 403 text/html 을 돌려줬고, 브라우저는 그것을 이미지가 아니라고 보고
      ORB 로 막아(net::ERR_BLOCKED_BY_ORB) 카드에 브랜드 첫 글자만 남았다
      — '템퍼 자리에 T 만 보인다'가 이 증상이었다. &amp; 를 풀면 같은 주소가
      200 image/jpeg 를 준다.
      ★ 이 함수는 메타 태그 경로(_meta_image)와 RSS 미디어 경로가 함께 지나가는
        길목이라, 여기서 한 번 풀면 두 경로가 모두 낫는다.
    """
    if not img:
        return None
    img = _htmlmod.unescape(img.strip())
    if base:
        img = urllib.parse.urljoin(base, img)
    if not img.startswith(("http://", "https://")):
        return None
    p = urllib.parse.urlparse(img)
    if any(h in p.netloc.lower() for h in _GENERIC_IMG_HOSTS):
        return None                       # 구글 뷰어 일반 로고
    name = (p.path.rsplit("/", 1)[-1] or "").lower()
    if any(w in name for w in _BAD_IMG_WORDS):
        return None                       # logo.png / default_thumb.jpg 등
    return img


def _meta_image(page_url, timeout=8, _depth=0):
    """기사 페이지의 '메타 태그만' 보고 대표 이미지를 뽑는다. (실패 사유와 함께 반환)
       ★ 본문 <img> 크롤링은 하지 않는다 — 매체마다 구조가 달라 광고가 잡힌다.
       ★ 기본 8초. 예전 5초에서는 느린 매체가 시간 안에 안 끝나 이미지가 있는 기사도
         '이미지 없음'으로 떨어졌다(에너지경제·서울경제 기사 6건이 그랬다 —
         나중에 같은 주소를 다시 열었더니 og:image 가 멀쩡히 있었다).
         이미지 추출은 기사별로 병렬 실행이라 3초 더 줘도 전체 시간은 거의 그대로다."""
    if not page_url or not page_url.startswith("http"):
        return None, "링크 없음"
    try:
        r = _http().get(page_url, headers=_GNEWS_UA, timeout=timeout, allow_redirects=True)
        r.raise_for_status()
        html = r.text
    except requests.exceptions.HTTPError as e:            # 403/404 등
        return None, "HTTP %s" % getattr(e.response, "status_code", "?")
    except requests.exceptions.Timeout:
        return None, "타임아웃(%ds)" % timeout
    except Exception as e:  # noqa: BLE001
        return None, "요청 실패(%s)" % type(e).__name__
    for rx in _IMG_METAS:                                  # og:image → twitter:image → image_src
        m = rx.search(html)
        if m:
            u = _img_usable(m.group(1), page_url)
            if u:
                return u, None

    # ★★ 못 찾으면 rel="canonical" 을 딱 한 번 따라간다.
    #   Google News 가 주는 주소가 AMP 판인 경우가 있는데, AMP 판에는 og:image 가
    #   아예 없고 정규 주소에는 있다. 매일일보 기사가 실제로 그랬다
    #   (AMP 8.5KB·이미지 없음 / 정규 185KB·og:image 있음) — '알레르망 자리에
    #   A 만 보인다'가 이 경우였다.
    #   _page_image 는 예전부터 이렇게 하고 있었는데, 브랜드 뉴스가 쓰는
    #   이 함수에만 빠져 있었다.
    if _depth == 0:
        m = _CANONICAL_RE.search(html)
        if m:
            canon = urllib.parse.urljoin(page_url, _htmlmod.unescape(m.group(1).strip()))
            if canon.startswith("http") and canon != page_url:
                u, why2 = _meta_image(canon, timeout=timeout, _depth=1)
                if u:
                    return u, None
                return None, "정규 주소에도 없음(%s)" % why2
        # 모바일 주소(m.)에는 og:image 가 없고 PC 판(www.)에는 있는 매체가 있다(약업신문)
        p = urllib.parse.urlparse(page_url)
        if p.netloc.startswith("m."):
            u, why3 = _meta_image(urllib.parse.urlunparse(p._replace(netloc="www." + p.netloc[2:])), timeout=timeout, _depth=1)
            if u:
                return u, None
    return None, "메타 태그 없음/부적합"


def _brand_image(link, rss_media):
    """브랜드 기사 대표 이미지. (url, 획득경로|실패사유) 반환.
       1) RSS 이미지(media:content/thumbnail/enclosure)
       2) 기사 원문 메타 태그 — ★Google News 링크는 실제 기사 URL로 디코드한 뒤 조회
          (디코드 없이 열면 구글 뷰어 페이지의 일반 로고만 나와 항상 실패했다)
       3) 실패 → None (프런트에서 브랜드 로고로 폴백)"""
    u = _img_usable(rss_media)
    if u:
        return u, "rss"
    real = _decode_gnews_url(link) or link
    u, why = _meta_image(real)
    if u:
        return u, "meta"
    return None, why or "이미지 없음"


# RSS <item> 안의 이미지 태그(media:content / media:thumbnail / enclosure)
_MRSS = "{http://search.yahoo.com/mrss/}"


def _rss_media(item):
    """RSS item 의 media:content/thumbnail 또는 이미지 enclosure URL. 없으면 None."""
    try:
        for tag in (_MRSS + "content", _MRSS + "thumbnail"):
            el = item.find(tag)
            if el is not None and el.get("url", "").startswith("http"):
                return el.get("url")
        enc = item.find("enclosure")
        if enc is not None and enc.get("url", "").startswith("http") \
                and "image" in (enc.get("type") or "image"):
            return enc.get("url")
    except Exception:  # noqa: BLE001
        pass
    return None


def _product_name(title, brand, source):
    """기사 제목에서 상품명 추출: 따옴표 안 텍스트 우선 → 없으면 '- 언론사' 제거 + 앞 '브랜드,' 제거."""
    t = (title or "").strip()
    # 1) 따옴표(' ' " " ‘ ’ “ ”) 안 텍스트
    m = re.search(r'[\'"‘’“”]([^\'"‘’“”]{2,})[\'"‘’“”]', t)
    if m:
        return m.group(1).strip()
    # 2) 뒤쪽 " - 언론사" 제거
    if source and t.endswith(" - " + source):
        t = t[:-(len(source) + 3)]
    else:
        t = re.sub(r'\s*[-–—]\s*[^-–—]+$', '', t)
    # 3) 앞쪽 "브랜드," 제거
    if brand:
        t = re.sub(r'^\s*' + re.escape(brand) + r'\s*[,·:\-]?\s*', '', t)
    return t.strip() or (title or "").strip()


def _brand_news(brands, query_fn, hl, gl, featured_brands=None, items_brands=None,
                items_max=6):
    """브랜드별 신제품 뉴스를 모아 {status, items(≤items_max), featured(브랜드당 1건·≤3)} 반환.
       한 브랜드 검색이 실패해도 나머지는 반환. 전부 실패면 status=error. (국내·국외 공용)

       items_max 는 하단 기사 목록의 상한이다(기본 6 — 국외는 종전 그대로).
       ★ 국내는 브랜드가 18곳으로 늘어 6건이면 대부분의 브랜드가 잘려 나간다.
         화면에서 분류별로 걸러 보기 때문에 풀을 넉넉히 남긴다.
       featured_brands / items_brands 를 주면 상단·하단이 서로 다른 브랜드를 본다.
       (수집은 brands 전체로 한 번만 하고 표시 단계에서 나눈다 — 중복 수집 없음)
       생략하면 종전처럼 양쪽 모두 전체 브랜드를 대상으로 한다."""
    lang = hl.split("-")[0]
    collected, media_by_link, brand_stat = [], {}, {}
    for brand in brands:
        try:
            url = ("https://news.google.com/rss/search?q=" + urllib.parse.quote(query_fn(brand))
                   + "&hl=%s&gl=%s&ceid=%s:%s" % (hl, gl, gl, lang))
            resp = requests.get(url, timeout=30, headers={"User-Agent": "Mozilla/5.0"})
            resp.raise_for_status()
            root = ET.fromstring(resp.content)
        except Exception:  # noqa: BLE001 — 한 브랜드 실패해도 계속
            continue
        cnt, seen, dropped = 0, 0, []
        for item in root.iter("item"):
            title = (item.findtext("title") or "").strip()
            if not title:
                continue
            seen += 1
            link = (item.findtext("link") or "").strip()
            pub = item.findtext("pubDate") or ""
            if _fmt_pubdate(pub) < BRAND_MIN_DATE:      # 오래된 기사는 자리를 차지하지 않게 먼저 거른다
                dropped.append((title, "", "오래된 기사(%s)" % (_fmt_pubdate(pub) or "날짜 없음")))
                continue
            src_el = item.find("source")
            source = (src_el.text.strip() if (src_el is not None and src_el.text) else "")
            # 국외(영문)만 관련성 필터. 검색어를 좁혀도 새어 나오는 무관 기사를 여기서 막는다.
            # ★ 필터는 append 전에 두어, 제외된 기사가 '브랜드당 3건' 슬롯을 먹지 않게 한다.
            if lang == "en":
                okrel, why = _brand_relevant(title, source, brand,
                                             item.findtext("description") or "")
                if not okrel:
                    dropped.append((title, source, why))
                    continue
            # 신제품 동향 판정(국내·국외 공통): 실적·M&A·인사 기사 제외
            grade, gkw = _news_grade(title, source)
            if grade == "exclude":
                dropped.append((title, source, "신제품 무관(%s)" % gkw))
                continue
            media = _rss_media(item)
            if link and media:
                media_by_link[link] = media
            collected.append({"brand": brand, "title": title, "source": source,
                              "date": _fmt_pubdate(pub), "link": link,
                              "grade": grade, "grade_kw": gkw, "rank": cnt,
                              "product_name": _product_name(title, brand, source)})
            cnt += 1
            if cnt >= BRAND_CAND_PER_BRAND:   # 브랜드별 후보 상한
                break
        brand_stat[brand] = cnt
        print("[brand_news][%s] 검색 %d건 → 통과 %d건 / 제외 %d건" % (brand, seen, cnt, len(dropped)))
        for t, s, why in dropped[:6]:
            print("    ✗ %s%s — %s" % (t[:64], (" (%s)" % s) if s else "", why))
        if cnt == 0:
            print("[brand_news][%s] ⚠ 필터 후 기사 0건 — 다른 브랜드 기사로 채웁니다" % brand)

    if not collected:
        return {"status": "error", "reason": "브랜드 뉴스를 받지 못했습니다"}

    collected.sort(key=lambda x: x["date"], reverse=True)  # 최신순

    # 이미지 확보(RSS media → 기사 메타 태그): 중복 판정(이미지 URL 신호)·대표 선정에 필요.
    # 요청 간 300ms 대기(기사 수만큼 요청이 나간다). 실패는 조용히 로고 폴백.
    # ★ 성능: 기사 1건당 요청 3회(Google News 디코드 GET+POST, 메타 GET)가 나가
    #   순차로 돌리면 국내 24건에 70초가 걸렸다(전체의 90%). 스레드 풀로 병렬화한다.
    #   기사마다 언론사가 달라 특정 호스트에 몰리지 않으므로 sleep 없이 동시 4개로 제한.
    img_cache, img_stat, img_fail = {}, {"rss": 0, "meta": 0}, []

    def _fetch_images(link_list, retry=False):
        """주어진 링크들의 대표 이미지를 병렬로 받아 img_cache 에 담는다.
           retry=True 면 이미 실패로 남아 있는 링크도 다시 받는다
           (망 오류로 한 번 놓친 것을 되살리기 위해서다)."""
        link_list = [l for l in link_list
                     if l and (l not in img_cache
                               or (retry and not img_cache[l][0]))]
        if not link_list:
            return
        with concurrent.futures.ThreadPoolExecutor(
                max_workers=min(BRAND_IMG_WORKERS, len(link_list))) as _ex:
            for lk, res in zip(link_list, _ex.map(
                    lambda l: _brand_image(l, media_by_link.get(l)), link_list)):
                img_cache[lk] = res

    # ★ 1차: 브랜드마다 앞의 BRAND_SHOW_PER_BRAND 건만 본다 — 예전과 같은 요청 수다.
    _fetch_images(list(dict.fromkeys(
        it["link"] for it in collected
        if it.get("link") and it.get("rank", 0) < BRAND_SHOW_PER_BRAND)))

    # ★ 2차: 사진을 확보한 기사가 정원에 못 미치는 브랜드만, 남겨 둔 후보를 더 본다.
    #   (모든 브랜드가 1차에서 다 채워지면 2차 요청은 아예 나가지 않는다 —
    #    평소에는 수집 시간이 예전 그대로고, 모자란 브랜드에서만 더 쓴다.)
    have = {}
    for it in collected:
        if it.get("rank", 0) < BRAND_SHOW_PER_BRAND and img_cache.get(it.get("link"), (None,))[0]:
            have[it["brand"]] = have.get(it["brand"], 0) + 1
    short = {it["brand"] for it in collected
             if have.get(it["brand"], 0) < BRAND_SHOW_PER_BRAND}
    if short:
        extra = list(dict.fromkeys(
            it["link"] for it in collected
            if it.get("link") and it.get("rank", 0) >= BRAND_SHOW_PER_BRAND
            and it["brand"] in short))
        if extra:
            print("[brand_news] 사진이 모자란 브랜드 %d곳 → 예비 후보 %d건을 더 확인"
                  % (len(short), len(extra)))
            _fetch_images(extra)

    links = list(dict.fromkeys(it["link"] for it in collected if it.get("link")))
    for it in collected:
        img, how = img_cache.get(it.get("link"), (None, "링크 없음"))
        it["image"] = img
        if img:
            img_stat[how] = img_stat.get(how, 0) + 1
        else:
            img_fail.append((it["brand"], it["title"][:40], it["link"], how))
    print("[brand_news] 이미지 확보 %d건(RSS %d · 메타 %d) / 로고 폴백 %d건"
          % (img_stat["rss"] + img_stat["meta"], img_stat["rss"], img_stat["meta"], len(img_fail)))
    for b, t, lk, why in img_fail:
        print("  · 폴백 [%s] %s — %s | %s" % (b, t, why, lk[:70]))

    # 로고: 상단·하단 공용 소스(_brand_logos)로 모든 기사에 부여 + 매칭 성공/실패 로그
    logo_ok, logo_fail = set(), set()
    for it in collected:
        lu, lf, matched = _brand_logos(it["brand"])
        it["logo_url"], it["logo_fallback"] = lu, lf
        (logo_ok if matched else logo_fail).add(it["brand"])
    print("[brand_news] 로고 매칭 성공: %s" % (", ".join(sorted(logo_ok)) or "-"))
    if logo_fail:
        print("[brand_news] 로고 매칭 실패(→첫글자 폴백): %s" % ", ".join(sorted(logo_fail)))

    # 중복 제거 — 시몬스 소식과 동일 공용 로직, 단 같은 브랜드 안에서만 묶는다(★타 브랜드 병합 금지)
    groups = _cluster_articles(collected, same_fn=lambda a, b: a["brand"] == b["brand"])
    multi = [g for g in groups if len(g["items"]) > 1]
    print("[brand_news] 중복 그룹 %d개(2건+):" % len(multi))
    for gi, g in enumerate(multi, 1):
        rep = sorted(g["items"], key=_rep_key)[0]
        print("  [그룹 %d][%s] %d건 — 대표: %s" % (gi, rep["brand"], len(g["items"]), rep["title"]))
        how = {t: (r, s) for (t, r, s) in g["merges"]}
        for m in g["items"]:
            rs = how.get(m["title"])
            via = ("  ← %s %.2f" % (rs[0], rs[1])) if rs else "  (기준)"
            print("     · %s%s%s" % (m["title"], via, "   ★대표" if m is rep else ""))

    reps = [sorted(g["items"], key=_rep_key)[0] for g in groups]  # 그룹 대표: 이미지>날짜>길이
    reps.sort(key=lambda x: x["date"], reverse=True)
    # 정렬 우선순위: ① 우선 등급 → ② 기사 사진 있는 것 → ③ 최신순
    # (파이썬 sort 는 안정 정렬이라, 위에서 맞춰 둔 날짜 순서가 동점 구간에 그대로 남는다)
    # ★ ②는 보조 신호일 뿐이다 — 로고 폴백이라고 제외하지는 않는다(og:image 추출 실패일 수도 있다).
    reps.sort(key=lambda x: (0 if x.get("grade") == "priority" else 1,
                             0 if x.get("image") else 1))

    def _out(it):
        return {"brand": it["brand"], "title": it["title"], "source": it["source"],
                "date": it["date"], "link": it["link"], "image": it.get("image"),
                "product_name": it.get("product_name"),
                "logo_url": it.get("logo_url"), "logo_fallback": it.get("logo_fallback")}

    # 상단·하단이 볼 기사 풀을 나눈다(목록을 주지 않으면 종전대로 전체).
    feat_pool = [r for r in reps if r["brand"] in featured_brands] if featured_brands else reps
    item_pool = [r for r in reps if r["brand"] in items_brands] if items_brands else reps
    if featured_brands or items_brands:
        print("[brand_news] 상단 대상 %s → %d건 / 하단 대상 %s → %d건"
              % (featured_brands or "전체", len(feat_pool), items_brands or "전체", len(item_pool)))

    # featured(대표 출시 상품): 브랜드당 1건 → 우선 등급·사진 순으로 3건
    best = {}
    for r in feat_pool:                  # reps 는 이미 (우선→중립, 사진, 최신) 순
        best.setdefault(r["brand"], r)
    featured = list(best.values())[:3]
    # 카드가 3칸이므로 항상 3개를 채운다 — 브랜드가 모자라면 중립 기사까지 끌어 쓴다.
    if len(featured) < 3:
        have = {id(f) for f in featured}
        for r in feat_pool:
            if len(featured) >= 3:
                break
            if id(r) not in have:
                featured.append(r)
                have.add(id(r))
        print("[brand_news] featured 부족 → 다른 기사로 보충해 %d건" % len(featured))

    # items: 브랜드별 최소 1건 보장 → 나머지(우선→중립 순)로 채워 6건.
    # ★ 상단에 쓴 기사는 하단에서 뺀다 — 같은 기사가 두 번 보이지 않게.
    #   (상·하단 브랜드가 겹치지 않으면 원래 안 겹치지만, 한 기사가 여러 브랜드
    #    쿼리에 동시에 걸릴 수 있어 링크 기준으로 한 번 더 막는다)
    used_links = {f.get("link") for f in featured if f.get("link")}
    pool = [r for r in item_pool if r.get("link") not in used_links]
    dropped_dup = len(item_pool) - len(pool)
    if dropped_dup:
        print("[brand_news] 상단과 중복된 기사 %d건을 하단에서 제외" % dropped_dup)
    items, picked = [], set()
    per_brand = {}
    for r in pool:  # 브랜드별 대표 먼저(브랜드 누락 방지)
        if r["brand"] not in per_brand:
            items.append(r)
            picked.add(id(r))
            per_brand[r["brand"]] = 1
    # ★ 남은 슬롯은 (사진 있는 것 → 최신) 순으로 채우되 브랜드당 상한을 지킨다.
    #   후보를 6건까지 모으게 되면서, 상한이 없으면 기사가 많은 한 브랜드가
    #   하단 목록을 독차지할 수 있다.
    for r in pool:
        if id(r) in picked or len(items) >= items_max:
            continue
        if per_brand.get(r["brand"], 0) >= BRAND_SHOW_PER_BRAND:
            continue
        items.append(r)
        picked.add(id(r))
        per_brand[r["brand"]] = per_brand.get(r["brand"], 0) + 1
    items = sorted(items[:items_max], key=lambda x: x["date"], reverse=True)

    # ★ 마지막 확인 — 화면에 나갈 기사 중 사진이 빈 것만 다시 받는다.
    #   위의 1·2차는 '브랜드별 앞 BRAND_SHOW_PER_BRAND 건' 을 대상으로 한다.
    #   그런데 실제로 화면에 나가는 기사는 중복 제거·브랜드 배분을 거쳐 그 뒤
    #   순번에서 뽑히기도 해서, 사진을 시도조차 못 하고 '링크 없음' 으로 남았다
    #   (지누스 '모션베드 신제품 선봬' — 기사에 og:image 가 멀쩡히 있었다).
    #   망 오류로 놓친 것도 여기서 한 번 더 시도한다(retry=True).
    #   대상이 '빈 것' 뿐이라 평소에는 요청이 거의 늘지 않는다.
    show = [it for it in (featured + items) if it.get("link") and not it.get("image")]
    if show:
        print("[brand_news] 화면에 나갈 기사 중 사진 없는 %d건 → 마지막으로 다시 확인"
              % len(show))
        _fetch_images([it["link"] for it in show], retry=True)
        got = 0
        for it in show:
            img, how = img_cache.get(it["link"], (None, "링크 없음"))
            if img:
                it["image"] = img
                got += 1
                print("  · 보충 [%s] %s — %s" % (it["brand"], it["title"][:38], how))
            else:
                print("  · 못 구함 [%s] %s — %s" % (it["brand"], it["title"][:38], how))
        print("[brand_news] 마지막 확인: %d건 중 %d건 보충" % (len(show), got))

    # 그래도 모자라면 빈 칸 대신 안내 카드를 채운다.
    while len(featured) < 3:
        featured.append({"brand": "", "title": "최근 관련 기사 없음", "source": "",
                         "date": "", "link": "", "image": None, "grade": "empty",
                         "product_name": "최근 관련 기사 없음",
                         "logo_url": None, "logo_fallback": None})
        print("[brand_news] ⚠ 표시할 기사 부족 → '최근 관련 기사 없음' 카드 추가")

    empty = [b for b, c in brand_stat.items() if c == 0]
    if empty:
        print("[brand_news] ⚠ 필터 후 0건 브랜드: %s" % ", ".join(empty))
    print("[brand_news] 브랜드별 통과 건수: %s"
          % ", ".join("%s %d" % (b, c) for b, c in brand_stat.items()))
    print("[brand_news] 최종 선택 featured:")
    for f in featured:
        g = {"priority": "우선", "neutral": "중립", "empty": "빈칸"}.get(f.get("grade"), "중립")
        kw = (" ← %s" % f.get("grade_kw")) if f.get("grade_kw") else ""
        print("    ★ [%s] %s (%s · %s) [%s]%s"
              % (f["brand"], f["title"][:56], f["source"], f["date"], g, kw))
    print("[brand_news] 최종 표시 items %d / featured %d" % (len(items), len(featured)))
    return {"status": "ok", "items": [_out(x) for x in items],
            "featured": [_out(x) for x in featured]}


# ── 매일 다른 기사를 보여 주기 위한 후보 풀(2023년~최근) ─────────────────
# 구글 뉴스는 기간을 주지 않으면 관련도 순 상위만 줘서 최근 기사 위주로 쏠린다.
# 그래서 연도 구간(after:/before:)으로 나눠 받아 2023년부터 고르게 모은다.
# ★ 사진 있는 기사만 담고, 이전 실행의 풀과 합쳐 쌓는다. Vercel(10초 제한)에서는 새로 받지 않는다.
BRAND_POOL_PER_YEAR = 3       # 브랜드·연도당 새로 받는 최대 건수
BRAND_POOL_PER_BRAND = 40     # 브랜드당 보관 상한
BRAND_POOL_IMG_WAIT = 300     # 사진 받기 최대 대기(초)


def _prev_pool(section):
    try:
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "data", "dashboard.json")
        with open(p, encoding="utf-8") as f:
            return ((json.load(f).get("sections") or {}).get(section) or {}).get("pool") or []
    except Exception:  # noqa: BLE001
        return []


def _brand_pool(section, brands, query_fn, hl, gl):
    prev = _prev_pool(section)
    new = []
    if not os.environ.get("VERCEL"):
        lang = hl.split("-")[0]
        this_year = datetime.date.today().year
        collected, media = [], {}
        # 풀이 이미 충분히 쌓여 있으면 올해(와 연초엔 작년)만 새로 받는다 — 구글 뉴스 호출을 줄여 차단을 피한다.
        first = 2023 if len(prev) < 20 * len(brands) / 4 else (this_year - 1 if datetime.date.today().month <= 2 else this_year)
        for brand in brands:
            for yr in range(first, this_year + 1):
                q = "%s after:%d-01-01 before:%d-01-01" % (query_fn(brand), yr, yr + 1)
                try:
                    url = ("https://news.google.com/rss/search?q=" + urllib.parse.quote(q)
                           + "&hl=%s&gl=%s&ceid=%s:%s" % (hl, gl, gl, lang))
                    resp = requests.get(url, timeout=30, headers={"User-Agent": "Mozilla/5.0"})
                    resp.raise_for_status()
                    root = ET.fromstring(resp.content)
                except Exception:  # noqa: BLE001
                    continue
                got = 0
                for item in root.iter("item"):
                    title = (item.findtext("title") or "").strip()
                    link = (item.findtext("link") or "").strip()
                    date = _fmt_pubdate(item.findtext("pubDate") or "")
                    if not title or not link or date < BRAND_MIN_DATE or date[:4] != str(yr):
                        continue
                    src_el = item.find("source")
                    source = (src_el.text.strip() if (src_el is not None and src_el.text) else "")
                    if lang == "en" and not _brand_relevant(title, source, brand, item.findtext("description") or "")[0]:
                        continue
                    if _news_grade(title, source)[0] == "exclude":
                        continue
                    m = _rss_media(item)
                    if m:
                        media[link] = m
                    collected.append({"brand": brand, "title": title, "source": source, "date": date,
                                      "link": link, "product_name": _product_name(title, brand, source),
                                      "year": yr})
                    got += 1
                    if got >= 12:
                        break
        print("[brand_pool][%s] 연도 구간 수집 %d건" % (section, len(collected)))
        # 같은 브랜드 안 중복 제거 → 브랜드·연도당 최신순 N건
        groups = _cluster_articles(collected, same_fn=lambda a, b: a["brand"] == b["brand"])
        reps = [sorted(g["items"], key=lambda x: x["date"], reverse=True)[0] for g in groups]
        reps.sort(key=lambda x: x["date"], reverse=True)
        cnt, picked = {}, []
        for r in reps:
            k = (r["brand"], r["year"])
            if cnt.get(k, 0) >= BRAND_POOL_PER_YEAR:
                continue
            cnt[k] = cnt.get(k, 0) + 1
            picked.append(r)
        have = {x.get("link") for x in prev if x.get("image")}
        todo = [r for r in picked if r["link"] not in have]
        ex = concurrent.futures.ThreadPoolExecutor(max_workers=BRAND_IMG_WORKERS)
        futs = {ex.submit(_brand_image, r["link"], media.get(r["link"])): r for r in todo}
        done, _ = concurrent.futures.wait(futs, timeout=BRAND_POOL_IMG_WAIT)
        ex.shutdown(wait=False, cancel_futures=True)
        ok = 0
        for f in done:
            if f.exception():
                continue
            img = f.result()[0]
            if img:
                futs[f]["image"] = img
                ok += 1
        new = [r for r in picked if r.get("image")]
        print("[brand_pool][%s] 후보 %d건 중 사진 시도 %d → 응답 %d → 사진 %d건" % (section, len(picked), len(todo), len(done), ok))
    out, seen_l, seen_t, seen_i, per = [], set(), set(), set(), {}
    for it in sorted(list(new) + list(prev), key=lambda x: str(x.get("date") or ""), reverse=True):
        img, link = it.get("image"), it.get("link")
        if not img or not link or str(it.get("date") or "") < BRAND_MIN_DATE:
            continue
        k = (it.get("brand"), _norm_title(it["title"], it.get("source"))[1])
        im = _img_norm(img)
        if link in seen_l or k in seen_t or (it.get("brand"), im) in seen_i:
            continue
        if per.get(it.get("brand"), 0) >= BRAND_POOL_PER_BRAND:
            continue
        seen_l.add(link); seen_t.add(k); seen_i.add((it.get("brand"), im))
        per[it.get("brand")] = per.get(it.get("brand"), 0) + 1
        lu, lf, _m = _brand_logos(it["brand"])
        out.append({"brand": it["brand"], "title": it["title"], "source": it.get("source"),
                    "date": it.get("date"), "link": link, "image": img,
                    "product_name": it.get("product_name"), "logo_url": lu, "logo_fallback": lf})
    print("[brand_pool][%s] 풀 %d건 · 브랜드 %d곳 (2023~)" % (section, len(out), len(per)))
    return out


def _domestic_query(brand):
    """이름 충돌 브랜드는 DOMESTIC_BRAND_QUERY 의 정확 구문을, 나머지는 기본 쿼리를 쓴다.
       (검색어는 _brand_news 안에서 urllib.parse.quote 로 인코딩된다)"""
    q = DOMESTIC_BRAND_QUERY.get(brand)
    return q if q else '"%s" (신제품 OR 출시 OR 론칭)' % brand


DOMESTIC_ITEMS_MAX = 70     # 하단 목록 상한(브랜드 14곳 × 최대 5건). 예전 메모: 브랜드 14곳 × 최대 3건 = 42 후보를
                            # 거의 자르지 않는 값. 화면에서 분류별로 걸러 보므로
                            # 풀을 남겨 두는 편이 낫다(24 로 두면 9건이 잘렸다).


def update_domestic():
    """국내 브랜드 신제품 뉴스 (한국어).
       상단: 한샘·에이스침대·이케아
       하단: 매트리스 5곳 + 침구 3곳 + 슬립테크 6곳.
       ★ 상단(대표 출시 상품 3칸)의 대상 브랜드는 종전 그대로 둔다 — 늘린 것은
         하단 기사 목록뿐이다."""
    res = _brand_news(DOMESTIC_BRANDS, _domestic_query, "ko", "KR",
                      featured_brands=DOMESTIC_FEATURED_BRANDS,
                      items_brands=DOMESTIC_ITEM_BRANDS,
                      items_max=DOMESTIC_ITEMS_MAX)
    if res.get("status") == "ok":
        res["pool"] = _brand_pool("domestic", DOMESTIC_BRANDS, _domestic_query, "ko", "KR")
    return res


def _global_query(brand):
    """이름 충돌 브랜드는 GLOBAL_BRAND_QUERY 의 정확 구문을, 나머지는 기본 쿼리를 쓴다."""
    q = GLOBAL_BRAND_QUERY.get(brand)
    return q if q else '"%s" (new OR launch OR release OR mattress)' % brand


GLOBAL_ITEMS_MAX = 60       # 하단 목록 상한(브랜드 9곳 × 최대 5건). 국내와 같은 이유로 넉넉히


def update_global_brands():
    """국외 브랜드 신제품 뉴스 (영어).
       매트리스 4곳(Sleep Number·Tempur-Pedic·Purple·Serta)
       + 슬립테크 5곳(Eight Sleep·Oura·ResMed·Whoop·Withings)."""
    res = _brand_news(GLOBAL_BRANDS, _global_query, "en-US", "US",
                      items_max=GLOBAL_ITEMS_MAX)
    if res.get("status") == "ok":
        res["pool"] = _brand_pool("global_brands", GLOBAL_BRANDS, _global_query, "en-US", "US")
    return res


# ── 경쟁사 분석 — SEC EDGAR (무료·무키, 미국 상장사) ─────────────────────
# SEC 규칙: data.sec.gov / www.sec.gov 요청에는 반드시 User-Agent 헤더 필요(없으면 403)
SEC_HEADERS = {"User-Agent": "Simmons Dashboard contact@example.com"}
# 국외(Global) 경쟁사: (표시명, 티커, 폴백 CIK, 로고 도메인). CIK 매칭 실패 시 폴백 사용.
# 참고: SEC 파일상 Sleep Number 티커는 'SNBRQ', Tempur Sealy는 사명 변경(Somnigroup, CIK 1206264).
GLOBAL_COMPETITORS = [
    ("Sleep Number", "SNBR", 827187, "sleepnumber.com"),
    ("Tempur Sealy", "TPX", 1206264, "tempursealy.com"),
    ("Purple Innovation", "PRPL", 1643953, "purple.com"),
    ("Leggett & Platt", "LEG", 58492, "leggett.com"),
]
# 순수 추가: 추이 차트에 실을 분기 수(최심 기준)
COMP_TREND_QUARTERS = 10
QUARTER_FORMS = ("10-Q", "10-K")   # 분기 단일 실적이 들어 있는 양식
_FY_MONTH_Q = {3: "Q1", 6: "Q2", 9: "Q3", 12: "Q4"}   # 10-K 내 분기는 종료월로 구분
REVENUE_KEYS = [
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "Revenues",
    "SalesRevenueNet",
]
_cik_cache = None


def _sec_get(url):
    resp = requests.get(url, timeout=30, headers=SEC_HEADERS)
    resp.raise_for_status()
    return resp.json()


def _load_cik_map():
    """티커(대문자) → CIK(int). company_tickers.json 1회 로드 후 캐시."""
    global _cik_cache
    if _cik_cache is not None:
        return _cik_cache
    data = _sec_get("https://www.sec.gov/files/company_tickers.json")
    m = {}
    for v in data.values():
        try:
            m[str(v.get("ticker", "")).upper()] = int(v.get("cik_str"))
        except Exception:  # noqa: BLE001
            pass
    _cik_cache = m
    return m


def _resolve_cik(ticker, cikmap, fallback):
    """티커 → CIK. 정확 매칭 → 접두 매칭(SNBR→SNBRQ) → 폴백."""
    t = str(ticker).upper()
    if t in cikmap:
        return cikmap[t]
    for k, v in cikmap.items():
        if k.startswith(t):
            return v
    return fallback


def _quarterly_series(facts, keys, unit="USD"):
    """분기(약 3개월, 10-Q) 값. return {(fy:int, fp:str): {'val','end','label'}}.
       10-Q 이고 기간이 ~90일(단일 분기)인 항목만 사용해 YTD(누적) 값을 배제한다."""
    usgaap = facts.get("facts", {}).get("us-gaap", {})
    for k in keys:
        node = usgaap.get(k)
        if not node:
            continue
        arr = node.get("units", {}).get(unit)
        if not arr:
            continue
        out = {}
        for d in arr:
            val, fp, form = d.get("val"), d.get("fp"), d.get("form")
            start, end, fy = d.get("start"), d.get("end"), d.get("fy")
            if val is None or not start or not end or form not in QUARTER_FORMS:
                continue
            try:
                s = datetime.datetime.strptime(start, "%Y-%m-%d").date()
                e = datetime.datetime.strptime(end, "%Y-%m-%d").date()
            except Exception:  # noqa: BLE001
                continue
            if not (80 <= (e - s).days <= 100):  # 단일 분기만 → YTD·연간 배제
                continue
            if form == "10-Q":
                if fp not in ("Q1", "Q2", "Q3", "Q4"):
                    continue
                key = (int(fy) if fy is not None else e.year, fp)
                pri = 0
            else:
                # 10-K 는 4분기 단일 실적을 들고 있는 유일한 양식이다.
                # 단 fp 가 "FY" 로 오고 지난 분기 비교값도 섞여 있어,
                # fy(제출 연도)가 아니라 종료월로 분기를 정한다.
                q = _FY_MONTH_Q.get(e.month)
                if not q:
                    continue
                key = (e.year, q)
                pri = 1
            cur = out.get(key)
            # 10-Q 우선 — 기존 Q1~Q3 값이 10-K 로 바뀌지 않게 한다.
            if cur is None or pri < cur["pri"] or (pri == cur["pri"] and e > cur["end"]):
                out[key] = {"val": val, "end": e, "pri": pri,
                            "label": "%s %s" % (key[0], key[1])}
        if out:
            return out
    return {}


def _quarter_metric(facts, keys):
    """가장 최근 분기의 (값, 전년 동기 대비 %, 라벨). 없으면 (None, None, None)."""
    qs = _quarterly_series(facts, keys)
    if not qs:
        return (None, None, None)
    latest = max(qs, key=lambda kk: qs[kk]["end"])
    val = qs[latest]["val"]
    fy, fp = latest
    prev = qs.get((fy - 1, fp))  # 전년 동일 분기
    yoy = None
    if prev and prev["val"]:
        yoy = round((val - prev["val"]) / abs(prev["val"]) * 100.0, 1)
    return (val, yoy, qs[latest]["label"])


def _logo_candidates(domain):
    """로고 자동 소스 후보(앞에서부터 시도, 프런트에서 onerror 체인으로 대체):
       1) Clearbit  2) Google 파비콘(고해상)  3) 도메인 파비콘 직접."""
    return [
        "https://logo.clearbit.com/%s" % domain,
        "https://www.google.com/s2/favicons?domain=%s&sz=128" % domain,
        "https://%s/favicon.ico" % domain,
    ]


def _usd_krw_rate():
    """경쟁사 금액(USD) → 원화 환산용 USD/KRW 환율. 실패 시 None(원화 표시 생략)."""
    try:
        r = requests.get("https://api.frankfurter.app/latest?from=USD&to=KRW",
                         timeout=15, headers={"User-Agent": "Mozilla/5.0"})
        r.raise_for_status()
        return r.json()["rates"]["KRW"]
    except Exception:  # noqa: BLE001
        return None


# ── 국내 경쟁사 — 네이버 금융 크롤링 (무키) ──────────────────────────────
# 종목: 에이스침대 003800, 지누스 013890, 한샘 009240. (도메인은 로고용)
NAVER_COMPANIES = [
    ("에이스침대", "003800", "acebed.com"),
    ("지누스", "013890", "zinus.co.kr"),
    ("한샘", "009240", "hanssem.com"),
    ("현대리바트", "079430", "hyundailivart.co.kr"),
    ("코웨이", "021240", "coway.co.kr"),
    ("에넥스", "011090", "enex.co.kr"),
]


def _naver_financials(code):
    """네이버 금융 종목 페이지의 '기업실적분석' 표에서 최근 분기 매출/순이익(원화) + YoY.
       금액 단위는 억원 → 원(×1e8)으로 환산. 실패/구조 변경 시 None."""
    from bs4 import BeautifulSoup  # 지연 임포트 — 미설치여도 서버는 계속 동작

    url = "https://finance.naver.com/item/main.naver?code=%s" % code
    resp = requests.get(url, timeout=20,
                        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"})
    resp.raise_for_status()
    resp.encoding = resp.apparent_encoding or "utf-8"  # 네이버 금융은 현재 UTF-8
    soup = BeautifulSoup(resp.text, "html.parser")
    area = soup.select_one("div.cop_analysis")
    if not area:
        return None
    table = area.select_one("table")
    if not table:
        return None

    trs = table.select("thead tr")
    # 분기 컬럼 수 (상단 헤더 '분기' colspan) — 보통 연간4 + 분기6
    nq = 4
    if trs:
        for th in trs[0].find_all("th"):
            if "분기" in th.get_text():
                try:
                    nq = int(th.get("colspan") or 4)
                except Exception:  # noqa: BLE001
                    nq = 4
    period_ths = trs[1].find_all("th") if len(trs) > 1 else []
    periods = [th.get_text(strip=True) for th in period_ths
               if re.match(r"\d{4}\.\d{2}", th.get_text(strip=True))]

    def row_vals(metric, idx):
        """지표명(우선) 또는 tbody 행 위치(폴백)로 값 목록 반환."""
        rows = table.select("tbody tr")
        for tr in rows:
            th = tr.find("th")
            if th and metric in th.get_text():
                return [td.get_text(strip=True) for td in tr.find_all("td")]
        if idx < len(rows):
            return [td.get_text(strip=True) for td in rows[idx].find_all("td")]
        return None

    rev = row_vals("매출액", 0)
    ni = row_vals("당기순이익", 2)
    if not rev or not ni or not periods:
        return None

    q_periods = periods[-nq:]

    def _qslice(v):
        return v[-nq:] if len(v) >= nq else v

    rev_q, ni_q = _qslice(rev), _qslice(ni)

    def num(s):
        s = (s or "").replace(",", "").replace("+", "").strip()
        if s in ("", "-", "N/A"):
            return None
        try:
            return float(s)
        except Exception:  # noqa: BLE001
            return None

    def pmap(vals):
        mp = {}
        for p, val in zip(q_periods, vals):
            m = re.match(r"(\d{4})\.(\d{2})", p)
            if m:
                x = num(val)
                if x is not None:
                    mp[(m.group(1), m.group(2))] = x
        return mp

    rev_map, ni_map = pmap(rev_q), pmap(ni_q)

    # 최신 실제 분기(추정치 '(E)' 제외, 값 존재)
    latest = None
    for i in range(len(q_periods) - 1, -1, -1):
        if "(E)" in q_periods[i]:
            continue
        if i < len(rev_q) and num(rev_q[i]) is not None:
            latest = i
            break
    if latest is None:
        return None
    mm = re.match(r"(\d{4})\.(\d{2})", q_periods[latest])
    y, mo = mm.group(1), mm.group(2)

    def yoy(mp):  # 전년 동기 대비
        cur, prev = mp.get((y, mo)), mp.get((str(int(y) - 1), mo))
        if cur is not None and prev not in (None, 0):
            return round((cur - prev) / abs(prev) * 100.0, 1)
        return None

    rev_v = num(rev_q[latest])
    ni_v = num(ni_q[latest]) if latest < len(ni_q) else None
    qmap = {"03": "Q1", "06": "Q2", "09": "Q3", "12": "Q4"}
    return {
        "quarter": "%s %s" % (y, qmap.get(mo, mo)),
        "revenue_krw": (rev_v * 1e8) if rev_v is not None else None,      # 억원 → 원
        "revenue_yoy": yoy(rev_map),
        "net_income_krw": (ni_v * 1e8) if ni_v is not None else None,
        "net_income_yoy": yoy(ni_map),
    }


def update_domestic_financials():
    """네이버 금융 크롤링으로 국내 3사 최근 분기 매출·순이익(원화)+YoY.
       회사별 실패는 건너뛰고, 전부 실패면 {'status':'데이터 없음'}."""
    out = []
    for name, code, domain in NAVER_COMPANIES:
        try:
            fin = _naver_financials(code)
        except Exception:  # noqa: BLE001 — 절대 죽지 않게
            fin = None
        if not fin or (fin.get("revenue_krw") is None and fin.get("net_income_krw") is None):
            continue
        entry = {"name": name, "code": code, "logo_urls": _logo_candidates(domain)}
        entry.update(fin)
        out.append(entry)
    if not out:
        return {"status": "데이터 없음"}
    return out


def update_competitors():
    """경쟁사 분석 — 국외(Global) 4곳의 최근 분기(10-Q) 매출·순이익 + 전년 동기 대비(YoY).
       국내(Korea)는 네이버 금융 크롤링. 한 회사 실패해도 나머지 반환."""
    try:
        cikmap = _load_cik_map()
    except Exception:  # noqa: BLE001 — 티커 파일 실패해도 폴백 CIK로 진행
        cikmap = {}
    usd_krw = _usd_krw_rate()  # USD→KRW 환산 환율(없으면 None)

    glob, any_ok = [], False
    for name, ticker, fallback, domain in GLOBAL_COMPETITORS:
        entry = {"name": name, "ticker": ticker, "quarter": None,
                 "revenue": None, "revenue_yoy": None,
                 "net_income": None, "net_income_yoy": None,
                 "logo_urls": _logo_candidates(domain), "quarters": []}
        cik = _resolve_cik(ticker, cikmap, fallback)
        if cik is None:
            entry["error"] = "CIK 없음"
            glob.append(entry)
            continue
        try:
            facts = _sec_get("https://data.sec.gov/api/xbrl/companyfacts/CIK%s.json"
                             % str(cik).zfill(10))
            qrev, qrev_yoy, qlabel = _quarter_metric(facts, REVENUE_KEYS)
            qni, qni_yoy, qlabel2 = _quarter_metric(facts, ["NetIncomeLoss"])
            entry["quarter"] = qlabel or qlabel2
            entry["revenue"], entry["revenue_yoy"] = qrev, qrev_yoy
            entry["net_income"], entry["net_income_yoy"] = qni, qni_yoy
            # 순수 추가: 추이 차트욨 분기 매울 시계열(기존 _quarterly_series 그대로 사용).
            _qs = _quarterly_series(facts, REVENUE_KEYS)
            entry["quarters"] = [
                {"q": x["label"], "end": x["end"].isoformat(), "revenue": x["val"]}
                for x in sorted(_qs.values(), key=lambda z: z["end"])[-COMP_TREND_QUARTERS:]
            ]
            if qrev is not None or qni is not None:
                any_ok = True
        except Exception as e:  # noqa: BLE001
            entry["error"] = str(e)
        glob.append(entry)

    try:
        korea = update_domestic_financials()
    except Exception:  # noqa: BLE001
        korea = {"status": "데이터 없음"}
    extra = {"trend_quarters": COMP_TREND_QUARTERS}
    if not any_ok:
        return dict({"status": "error", "reason": "SEC 분기 데이터를 받지 못했습니다",
                     "global": glob, "korea": korea, "usd_krw_rate": usd_krw}, **extra)
    return dict({"status": "ok", "global": glob, "korea": korea,
                 "usd_krw_rate": usd_krw}, **extra)


# ── 환율 EUR/KRW — Frankfurter(ECB 기반, 무료·무키) ──────────────────────
def update_fx():
    """Frankfurter(ECB 기반, 무키·무료)로 USD/EUR/JPY 대비 원화(KRW) 환율.
       - 최근 12개월(+여유) 시계열을 통화별로 받아 현재값·전일대비(직전 영업일)·추이를 구성.
       - JPY는 100엔 단위(×100)로 환산해 표시한다.
       - rows: 상단 시세표(현재기준율/전일대비/전일기준율), series: 그래프용 시계열.
       실패 시 status=error, 서버는 죽지 않음."""
    base = "https://api.frankfurter.app"
    hdr = {"User-Agent": "Mozilla/5.0"}
    curs = ["USD", "EUR", "JPY"]
    try:
        today = datetime.date.today()
        start = (today - datetime.timedelta(days=400)).isoformat()  # 12개월 + 여유
        end = today.isoformat()
        raw = {}  # cur -> {date: KRW값}
        for c in curs:
            resp = requests.get("%s/%s..%s?from=%s&to=KRW" % (base, start, end, c),
                                timeout=25, headers=hdr)
            resp.raise_for_status()
            rr = resp.json().get("rates", {})
            raw[c] = {d: obj["KRW"] for d, obj in rr.items() if obj.get("KRW") is not None}
        # 세 통화가 공유하는 ECB 영업일 전체(정렬)
        dates = sorted(set().union(*[set(raw[c].keys()) for c in curs]))
        if not dates:
            return {"status": "error", "reason": "환율 시계열 없음"}
        cutoff = (today - datetime.timedelta(days=366)).isoformat()  # 최근 12개월만 유지
        dates = [d for d in dates if d >= cutoff]

        def scale(cur, v):  # JPY는 100엔 단위
            return round(v * 100.0, 2) if cur == "JPY" else round(v, 2)

        series = {"dates": dates}
        rows = []
        for c in curs:
            vals = [scale(c, raw[c][d]) if d in raw[c] else None for d in dates]
            series[c] = vals
            nn = [v for v in vals if v is not None]
            now = nn[-1] if nn else None
            prev = nn[-2] if len(nn) >= 2 else None
            change = round(now - prev, 2) if (now is not None and prev is not None) else None
            rows.append({"cur": c, "now": now, "prev": prev, "change": change})
        return {"status": "ok", "rows": rows, "series": series,
                "source": "Frankfurter (ECB 기반)"}
    except requests.exceptions.RequestException as e:  # noqa: BLE001
        return {"status": "error", "reason": "환율 조회 실패: %s" % e}
    except Exception as e:  # noqa: BLE001
        return {"status": "error", "reason": "환율 처리 실패: %s" % e}


# 섹션별 fetcher — 요청 한 번에 모두 실행. 추후 같은 패턴으로 확장 가능.
def update_usd_krw():
    """원자재(USD/톤) 원화 환산용 USD/KRW 환율. 실패 시 status=error."""
    r = _usd_krw_rate()
    if r is None:
        return {"status": "error", "rate": None}
    return {"status": "ok", "rate": r}


SR_XLSX_URL = ("https://www.sea-intelligence.com/images/press_docs/GLP-May2026/"
               "20260527_-_Sea-Intelligence_GLP_Press_Release_-_May_2026.xlsx")
SR_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
             "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def update_schedule_reliability():
    """★ 순수 추가: sea_intelligence 로 최신 GLP 편을 찾아 쓰고, 실패하면 아래 기존
       고정 URL 로직으로 폴백한다(하드코딩 URL 은 2026-04 에서 멈춰 있었다).

       Sea-Intelligence 글로벌 해상 정시성(Global Schedule Reliability) 월별 시계열.
       xlsx의 'Fig 1' 시트(행=연도 2021~2026, 열=Jan~Dec, 값=정시성 비율)를 파싱한다.
       접근 차단(403)·타임아웃·형식 오류 등은 서버가 죽지 않도록 status=error + reason 처리."""
    if update_schedule_reliability_auto is not None:
        res = update_schedule_reliability_auto(verbose=True)
        if res.get("status") == "ok":
            return res
        print("[sr] 자동 탐색 실패 → 기존 고정 URL 로 폴백: %s" % res.get("reason"))
    hdr = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                         "AppleWebKit/537.36 (KHTML, like Gecko) "
                         "Chrome/125.0.0.0 Safari/537.36"}
    try:
        import io
        import openpyxl
        r = requests.get(SR_XLSX_URL, headers=hdr, allow_redirects=True, timeout=15)
        r.raise_for_status()
        if r.content[:2] != b"PK":  # xlsx=zip. 아니면 차단 페이지 등
            return {"status": "error", "reason": "엑셀이 아닌 응답(사이트 접근 차단 가능)"}
        wb = openpyxl.load_workbook(io.BytesIO(r.content), data_only=True, read_only=True)
        if "Fig 1" not in wb.sheetnames:
            return {"status": "error", "reason": "'Fig 1' 시트를 찾을 수 없음"}
        ws = wb["Fig 1"]
        # 1행 = [None, Jan, Feb, ... Dec] : 월 헤더로 12개월 열 위치 확정
        header = [c.value for c in next(ws.iter_rows(min_row=1, max_row=1))]
        month_cols = [i for i, v in enumerate(header)
                      if isinstance(v, str) and v.strip()[:3] in SR_MONTHS]
        if len(month_cols) < 12:  # 헤더 파싱 실패 시 관례 위치(B~M)로 대체
            month_cols = list(range(1, 13))
        years = {}
        for row in ws.iter_rows(min_row=2):
            cells = [c.value for c in row]
            if not cells:
                continue
            try:
                yi = int(cells[0])
            except (TypeError, ValueError):
                continue
            if not (2000 <= yi <= 2100):  # 연도 행만 채택
                continue
            vals = []
            for ci in month_cols:
                v = cells[ci] if ci < len(cells) else None
                if isinstance(v, (int, float)):
                    pct = v * 100.0 if v <= 1.5 else float(v)  # 비율→% 환산
                    vals.append(round(pct, 1))
                else:
                    vals.append(None)
            years[str(yi)] = vals
        if not years:
            return {"status": "error", "reason": "연도별 데이터 없음"}
        return {"status": "ok", "months": SR_MONTHS, "years": years,
                "source": "Sea-Intelligence"}
    except requests.exceptions.RequestException as e:  # noqa: BLE001
        return {"status": "error", "reason": "다운로드 실패: %s" % e}
    except Exception as e:  # noqa: BLE001
        return {"status": "error", "reason": "파싱 실패: %s" % e}


FETCHERS = {
    "simmons_news": update_simmons_news,
    "usd_krw": update_usd_krw,
    "schedule_reliability": update_schedule_reliability,
    "domestic": update_domestic,
    "global_brands": update_global_brands,
    "competitors": update_competitors,
    "fx": update_fx,
}
if compute_icis_forecast is not None:  # 순수 추가: 예측 재계산을 업데이트 버튼에 덧붙임
    FETCHERS["icis_forecast"] = compute_icis_forecast
if update_oil_crude is not None:  # 국제유가(원유) — PETRONET
    FETCHERS["oil_crude"] = update_oil_crude
if update_oil_product is not None:  # 국제유가(석유제품) — PETRONET
    FETCHERS["oil_product"] = update_oil_product
if update_us_ppi is not None:  # 미국 매트리스 제조업 PPI(BLS)
    FETCHERS["us_ppi"] = update_us_ppi
if compute_sr_forecast is not None:  # 순수 추가: 해상 정시성 예측도 업데이트에 덧붙임
    FETCHERS["sr_forecast"] = compute_sr_forecast
if update_koima_index is not None:  # 순수 추가: KOIMA 부문별 지수도 업데이트에 덧붙임
    FETCHERS["koima_index"] = update_koima_index


# ── 수집 실행: 서버별 그룹 병렬 + 월간 데이터 당일 캐시 ────────────────────
# 같은 외부 서버를 치는 수집기는 한 그룹에 묶어 그룹 '안에서는 순차'로 돌린다.
# 서로 다른 그룹끼리만 동시에 실행한다.
FETCH_GROUPS = [
    ["simmons_news", "domestic", "global_brands"],   # news.google.com
    ["schedule_reliability", "sr_forecast"],         # sea-intelligence.com
    ["oil_crude", "oil_product"],                    # petronet.co.kr (같은 서버 → 순차)
    ["usd_krw", "fx"],                               # frankfurter.app
    ["koima_index"],                                 # koimaindex.com
    ["competitors"],                                 # SEC EDGAR
    ["us_ppi"],                                      # api.bls.gov
    ["icis_forecast"],                               # 네트워크 없음(고정 데이터)
]
# 수집기별 캐시 유효시간(초). 이 시간 안에 성공한 결과가 있으면 재수집을 건너뛴다.
# ★ 명세의 "월별 데이터는 마지막 데이터 월이 이번/지난달이면 생략"은 채택하지 않았다.
#   그 규칙이면 월중에 자료가 새로 올라와도 몇 주씩 못 받는다.
#   대신 '당일 캐시'로 두어 하루 한 번은 반드시 최신을 확인하게 했다.
CACHE_TTL = {
    # 뉴스 — 6시간
    "simmons_news": 6 * 3600, "domestic": 6 * 3600, "global_brands": 6 * 3600,
    # 일별 데이터 — 당일(24시간)
    "fx": 24 * 3600, "usd_krw": 24 * 3600, "oil_crude": 24 * 3600, "oil_product": 24 * 3600,
    "competitors": 24 * 3600,
    "us_ppi": 24 * 3600,
    # 월별 데이터 — 당일(24시간)
    "koima_index": 24 * 3600, "schedule_reliability": 24 * 3600,
    "sr_forecast": 24 * 3600, "icis_forecast": 24 * 3600,
}
_UPDATE_CACHE = "update-cache.json"


def _cache_path():
    """쓰기 가능한 위치를 고른다(배포 번들은 읽기 전용이라 임시 디렉터리로 폴백)."""
    base = os.path.dirname(os.path.abspath(__file__))
    d = os.path.join(base, "tmp")
    try:
        if not os.path.isdir(d):
            os.makedirs(d)
        return os.path.join(d, _UPDATE_CACHE)
    except OSError:
        import tempfile
        return os.path.join(tempfile.gettempdir(), _UPDATE_CACHE)


def _cache_load():
    """{name: {"date": "YYYY-MM-DD", "payload": {...}}}. 실패해도 예외를 내지 않는다."""
    try:
        p = _cache_path()
        if os.path.isfile(p):
            return json.load(io.open(p, encoding="utf-8"))
    except Exception:  # noqa: BLE001
        pass
    return {}


def _cache_save(cache):
    try:
        with io.open(_cache_path(), "w", encoding="utf-8") as f:
            f.write(json.dumps(cache, ensure_ascii=False))
    except Exception as e:  # noqa: BLE001
        print("[update] 캐시 저장 생략(쓰기 불가): %s" % e)


def run_fetchers(force=False):
    """FETCHERS 를 그룹 병렬로 실행해 sections dict 반환.
       force=True 면 월간 캐시를 무시하고 전부 새로 수집한다."""
    groups = [[n for n in g if n in FETCHERS] for g in FETCH_GROUPS]
    listed = {n for g in groups for n in g}
    groups += [[n] for n in FETCHERS if n not in listed]   # 목록에 없는 수집기는 단독 그룹
    groups = [g for g in groups if g]

    now = time.time()
    cache = {} if force else _cache_load()
    sections, used_cache = {}, []

    def run_group(names):
        out = {}
        for n in names:
            c = cache.get(n)
            ttl = CACHE_TTL.get(n, 0)
            age = now - float(c.get("ts", 0)) if isinstance(c, dict) else None
            if (not force) and ttl and isinstance(c, dict) and isinstance(c.get("payload"), dict)                     and age is not None and age < ttl:
                p = dict(c["payload"])
                p["cached"] = True                      # 건너뜀 표시(프런트·콘솔 공용)
                p["cached_at"] = c.get("at")
                out[n] = p
                used_cache.append(n)
                print("[update] %-22s %6s   건너뜀(캐시 %.1f시간 전, TTL %.0f시간)"
                      % (n, "-", age / 3600.0, ttl / 3600.0))
                continue
            t = time.time()
            try:
                out[n] = FETCHERS[n]()
            except Exception as e:  # noqa: BLE001
                out[n] = {"status": "error", "reason": str(e)}
            st = out[n].get("status", "?") if isinstance(out[n], dict) else "?"
            print("[update] %-22s %6.1f초  %s" % (n, time.time() - t, st))
        return out

    t0 = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, len(groups))) as ex:
        for res in ex.map(run_group, groups):
            sections.update(res)

    if used_cache:
        print("[update] 캐시 재사용(건너뜀): %s" % ", ".join(used_cache))
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    new_cache = dict(cache)
    for n, s in sections.items():
        if n in CACHE_TTL and isinstance(s, dict) and s.get("status") == "ok"                 and n not in used_cache:
            new_cache[n] = {"ts": now, "at": stamp, "payload": s}
    if new_cache != cache:
        _cache_save(new_cache)

    failed = [n for n, s in sections.items()
              if isinstance(s, dict) and s.get("status") not in ("ok", None)]
    print("[update] 총 %.1f초 · 그룹 %d개 병렬 · 실패 %s"
          % (time.time() - t0, len(groups), ", ".join(failed) if failed else "없음"))
    return sections


def build_payload(force=False):
    """모든 fetcher 실행 → dashboard_server.py 와 동일한 응답 dict."""
    sections = run_fetchers(force=force)
    updated_at = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    return {"updated_at": updated_at, "sections": sections}


# ── Vercel 서버리스 진입점 ────────────────────────────────────────────────
class handler(BaseHTTPRequestHandler):
    def _respond(self):
        try:
            payload = build_payload()
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
        except Exception as e:  # noqa: BLE001 — 최후 방어: 절대 500 raw 로 죽지 않게
            body = json.dumps({"error": str(e)}, ensure_ascii=False).encode("utf-8")
            self.send_response(500)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")  # 다른 출처에서 열어도 허용
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._respond()

    def do_POST(self):
        self._respond()
