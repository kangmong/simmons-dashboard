# -*- coding: utf-8 -*-
"""경강선(스프링용 강선) 시황 참고 지표 → public/data/steel-wire.json

경강선만의 공개 시세는 없다(제조사 단가는 비공개). 그래서 가까운 두 가지를 함께 보여 준다.
  A) 미국 생산자물가지수 PPI(BLS 공개 API v1, 키 불필요) — 강선·탄소강선·와이어 스프링 3종
  B) 한국 HS 7217(철·비합금강 선) 수출·수입 단가 — 한국무역협회 K-stat(관세청 통관 기준, 키 불필요)
     단가 = 금액 ÷ 중량(US$/톤). 값을 만들지 않고 받은 합계에서 계산만 한다.
     (UN Comtrade 는 한국 월별 자료가 1년 가까이 늦게 올라와 쓰지 않는다.)

방어 규칙: 둘 다 못 받으면 기존 파일을 건드리지 않고 exit 1. 한쪽만 실패하면 그쪽은
기존 값을 그대로 둔다. K-stat 은 증분 수집(저장된 달은 다시 받지 않고 최근 3개월만 재확인).
"""
import datetime
import io
import json
import os
import re
import sys
import time

import requests

OUT = os.path.join("public", "data", "steel-wire.json")
BLS_URL = "https://api.bls.gov/publicAPI/v1/timeseries/data/"
BLS_SERIES = [
    ("WPU101705", "강선(Steel Wire) PPI"),
    ("PCU3312223312225", "탄소강선(Carbon Steel Wire) PPI"),
    ("WPU108904", "와이어 스프링(Wire Springs) PPI"),
]
BLS_START = 2019
KSTAT_PAGE = "https://stat.kita.net/stat/kts/pum/ItemImpExpList.screen"
KSTAT_URL = "https://stat.kita.net/stat/kts/pum/ItemImpExpListWorker.screen"
CT_START = (2024, 1)        # 첫 수집 시작 달
HS = "7217"
FLOWS = [("X", "수출 단가", 4), ("M", "수입 단가", 6)]   # K-stat 결과 열 번호
UA = {"User-Agent": "Mozilla/5.0"}


def _ym(y, m):
    return "%04d-%02d" % (y, m)


def fetch_bls(prev):
    now = datetime.date.today().year
    r = requests.post(BLS_URL, json={"seriesid": [s for s, _ in BLS_SERIES],
                                     "startyear": str(BLS_START), "endyear": str(now)},
                      headers=UA, timeout=60)
    r.raise_for_status()
    j = r.json()
    if j.get("status") != "REQUEST_SUCCEEDED":
        raise RuntimeError("BLS: %s" % (j.get("message") or j.get("status")))
    names = dict(BLS_SERIES)
    out = []
    for s in j["Results"]["series"]:
        ms = []
        for d in s["data"]:
            if not d["period"].startswith("M") or d["period"] == "M13" or d["value"] in ("-", ""):
                continue
            ms.append({"month": _ym(int(d["year"]), int(d["period"][1:])),
                       "value": float(d["value"]),
                       "prelim": any(f.get("code") == "P" for f in d.get("footnotes", []))})
        ms.sort(key=lambda x: x["month"])
        if len(ms) >= 12:
            out.append({"id": s["seriesID"], "name": names.get(s["seriesID"], s["seriesID"]), "months": ms})
    if not out:
        raise RuntimeError("BLS 관측치 없음")
    return out


_KS = {}


def _ks_session():
    if "s" not in _KS:
        ses = requests.Session()
        ses.headers["User-Agent"] = UA["User-Agent"]
        ses.get(KSTAT_PAGE, timeout=30)
        _KS["s"] = ses
    return _KS["s"]


def _ks_row(field, y, m):
    """K-stat 품목 수출입 조회(HS 4단위 7217) → 결과 행의 열 목록 | None"""
    d = {"event_udap": "Search", "searchType": "SHEET", "pageNum": "1", "viewType": "SHEET",
         "s_cond_gb": "HS", "s_cond_unit": "4", "s_cond_unit_num": HS, "p_cond_unit": "4",
         "s_trade_gb": "s_trade", "s_year": str(y), "s_month": "%02d" % m, "s_field": field,
         "s_monthsum_gb": "1", "s_measure": "1", "s_sort": "THIS_EXP_AMT", "s_sort_val": "DESC",
         "s_language": "kor_name", "listCount": "50", "HS_YN": "Y", "ITEM_YN": "Y", "MTI_YN": "Y",
         "SITC_YN": "Y", "stat_yn": "Y", "CTR_GB": "KTS", "menu_gb": "0",
         "s_url": "/stat/kts/pum/ItemImpExpList"}
    r = _ks_session().post(KSTAT_URL, data=d, timeout=40,
                           headers={"Referer": KSTAT_PAGE, "X-Requested-With": "XMLHttpRequest"})
    r.raise_for_status()
    for tr in re.findall(r"<TR>(.*?)</TR>", r.text, re.S):
        tds = re.findall(r"<TD>(?:<!\[CDATA\[(.*?)\]\]>)?</TD>", tr)
        if len(tds) > 6 and tds[1] == HS:
            return tds
    return None


def _ks_month(ym):
    """한 달 → {flow: {'month','usd','kg','price'}} | None(아직 미공표: 금액 0)"""
    y, m = int(ym[:4]), int(ym[5:])
    a, w = _ks_row("AMT", y, m), _ks_row("WGT", y, m)
    if not a or not w:
        return None
    out = {}
    for flow, _, col in FLOWS:
        usd, kg = float(a[col] or 0), float(w[col] or 0)
        if usd <= 0:
            continue
        out[flow] = {"month": ym, "usd": round(usd), "kg": round(kg) if kg > 0 else None,
                     "price": round(usd / kg * 1000, 1) if kg > 0 else None}
    return out or None


def fetch_kr(prev_flows):
    today = datetime.date.today()
    last_ok = (today.year, today.month - 1) if today.month > 1 else (today.year - 1, 12)
    rows = {f: {r["month"]: r for r in (prev_flows.get(f) or [])} for f, _, _ in FLOWS}
    stored = sorted(set().union(*[set(v) for v in rows.values()]))
    y, m = CT_START
    n = 0
    while (y, m) <= last_ok:
        ym = _ym(y, m)
        keep = ym in stored and ym < (stored[-3] if len(stored) >= 3 else "")
        if not keep:
            try:
                got = _ks_month(ym)
            except Exception as e:  # noqa: BLE001
                print("[steel_wire] K-stat %s 실패: %s" % (ym, str(e)[:80]))
                got = None
            if got:
                for f, r in got.items():
                    rows[f][ym] = r
                n += 1
            time.sleep(1.0)
        m += 1
        if m > 12:
            y, m = y + 1, 1
    print("[steel_wire] 한국(K-stat): 새로 받은 %d개월 · 보관 %d개월" % (n, len(rows["X"])))
    return [{"flow": f, "name": nm, "rows": [rows[f][k] for k in sorted(rows[f])]} for f, nm, _ in FLOWS]


def main():
    prev = {}
    if os.path.isfile(OUT):
        try:
            prev = json.load(io.open(OUT, encoding="utf-8"))
        except Exception:  # noqa: BLE001
            prev = {}
    bls, kr, errs = prev.get("bls"), prev.get("kr"), []
    try:
        bls = fetch_bls(prev.get("bls"))
        print("[steel_wire] BLS %d개 시리즈 · 최신 %s" % (len(bls), bls[0]["months"][-1]["month"]))
    except Exception as e:  # noqa: BLE001
        errs.append("BLS: %s" % str(e)[:100])
    try:
        # 예전(Comtrade) 값은 출처가 달라 이어 쓰지 않는다
        pf = {f["flow"]: f["rows"] for f in (prev.get("kr") or [])} if prev.get("krSource") == "K-stat" else {}
        kr = fetch_kr(pf)
        if not any(f["rows"] for f in kr):
            raise RuntimeError("관측치 없음")
    except Exception as e:  # noqa: BLE001
        errs.append("K-stat: %s" % str(e)[:100])
        kr = prev.get("kr") if prev.get("krSource") == "K-stat" else None
    if errs:
        print("[steel_wire] 일부 실패: " + " / ".join(errs))
    if not bls and not kr:
        print("[steel_wire] 둘 다 실패 — 기존 파일 유지")
        return 1
    payload = {"status": "ok", "updatedAt": datetime.date.today().isoformat(),
               "bls": bls, "kr": kr, "krSource": "K-stat", "errors": errs}
    tmp = OUT + ".tmp"
    with io.open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    os.replace(tmp, OUT)
    return 0


if __name__ == "__main__":
    try:
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    sys.exit(main())
