# -*- coding: utf-8 -*-
"""지누스 '국내 매출'을 DART 사업보고서에서 읽어 국내 실적 화면 파일(simmons-market.json)의 지누스 막대를 맞춘다.

사업보고서 주석의 '매출의 지역별 구분' 표에서 '국 내' 줄(당기·전기, 천원)을 읽는다.
  · 같은 표가 연결·별도에 모두 있지만 국내 값은 같다 → 처음 나오는 표를 쓴다.
★ 화면보다 새 회계연도일 때만 바꾼다. 읽지 못하면 파일을 건드리지 않고 종료코드 1(워크플로가 알아채게).
★ 키는 환경변수 DART_API_KEY 에서만 읽는다(로컬은 .env).
"""
import datetime
import io
import json
import os
import re
import sys
import zipfile

import requests

API = "https://opendart.fss.or.kr/api"
CORP = "00150633"           # 지누스
MKT = "public/data/simmons-market.json"
KST = datetime.timezone(datetime.timedelta(hours=9))
ROW = re.compile(r"매출의\s*지역별\s*구분.{0,80}?국\s*내\s+([\d,]+)\s+([\d,]+)")


def key():
    k = (os.environ.get("DART_API_KEY") or "").strip()
    if not k and os.path.isfile(".env"):
        for l in io.open(".env", encoding="utf-8"):
            if l.startswith("DART_API_KEY"):
                k = l.split("=", 1)[1].strip().strip("'\"")
    return k


def latest_annual(k):
    """(회계연도, 접수번호) — 가장 최근 회계연도의 사업보고서(정정본이면 가장 늦게 접수된 것)."""
    year = datetime.datetime.now(KST).year
    r = requests.get(API + "/list.json", params={"crtfc_key": k, "corp_code": CORP, "bgn_de": "%d0101" % (year - 3),
                     "pblntf_ty": "A", "page_count": 100}, timeout=30).json()
    best = None
    for x in r.get("list") or []:
        m = re.search(r"사업보고서\s*\((\d{4})\.12\)", x["report_nm"])
        if m:
            c = (int(m.group(1)), x["rcept_dt"], x["rcept_no"])
            best = max(best, c) if best else c
    return (best[0], best[2]) if best else (None, None)


def domestic(k, rcept):
    """사업보고서 원문에서 지역별 매출의 '국내' 당기·전기(천원)."""
    z = zipfile.ZipFile(io.BytesIO(requests.get(API + "/document.xml", params={"crtfc_key": k, "rcept_no": rcept}, timeout=60).content))
    for n in z.namelist():
        t = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", z.read(n).decode("utf-8", "ignore")))
        m = ROW.search(t)
        if m:
            return int(m.group(1).replace(",", "")), int(m.group(2).replace(",", ""))
    return None


def main():
    k = key()
    if not k:
        print("[zinus] DART_API_KEY 가 없음 → 그대로 둠")
        return 1
    fy, rc = latest_annual(k)
    if not fy:
        print("[zinus] 사업보고서를 찾지 못함 → 그대로 둠")
        return 1
    got = domestic(k, rc)
    if not got:
        print("[zinus] %s년 보고서에서 '국내' 매출 줄을 읽지 못함(표 모양이 바뀌었나?) → 그대로 둠" % fy)
        return 1
    cur, prev = got
    mkt = json.load(io.open(MKT, encoding="utf-8"))
    row = next((c for c in mkt["competitorRevenueLastYear"]["companies"] if c["name"].startswith("지누스")), None)
    if not row:
        print("[zinus] 화면 파일에 지누스 줄이 없음")
        return 1
    if fy < (row.get("year") or 0):
        print("[zinus] 화면(%s년)이 더 새것 → 그대로 둠" % row.get("year"))
        return 0
    new = dict(row, revenue=round(cur / 1e5, 1), yoyChangePct=round((cur / prev - 1) * 100, 1), year=fy,
               memo="국내 매출 기준 (DART 사업보고서 '매출의 지역별 구분')")
    if new == row:
        print("[zinus] 바뀐 값 없음")
        return 0
    row.update(new)
    mkt["lastUpdated"] = datetime.datetime.now(KST).date().isoformat()
    io.open(MKT, "w", encoding="utf-8", newline="\n").write(json.dumps(mkt, ensure_ascii=False, indent=2) + "\n")
    print("[zinus] %s년 국내 매출 %s억 (전년 대비 %s%%)" % (fy, new["revenue"], new["yoyChangePct"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
