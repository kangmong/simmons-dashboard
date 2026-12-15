# -*- coding: utf-8 -*-
"""경강선(스프링용 강선) 시황 참고 지표 → public/data/steel-wire.json

경강선만의 공개 시세는 없다(제조사 단가는 비공개). 그래서 가까운 두 가지를 함께 보여 준다.
  A) 미국 생산자물가지수 PPI(BLS 공개 API v1, 키 불필요) — 강선·탄소강선·와이어 스프링 3종
  B) 한국 관세 분류 HS 7217(철·비합금강 선) 수출·수입 단가 — UN Comtrade 공개 미리보기 API(키 불필요)
     단가 = 금액 ÷ 순중량(US$/톤). 값을 만들지 않고 받은 합계에서 계산만 한다.

방어 규칙: 둘 다 못 받으면 기존 파일을 건드리지 않고 exit 1. 한쪽만 실패하면 그쪽은
기존 값을 그대로 둔다. Comtrade 는 증분 수집(저장된 달은 다시 받지 않고 최근 3개월만 재확인).
"""
import datetime
import io
import json
import os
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
CT_URL = "https://comtradeapi.un.org/public/v1/preview/C/M/HS"
CT_START = (2024, 1)        # 첫 수집 시작 달
CT_FLOWS = [("X", "수출 단가"), ("M", "수입 단가")]
HS = "7217"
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


def _ct_month(flow, ym):
    """한 달 합계 → {'month','usd','kg','price'} | None(미발표). 한도(429)면 쉬었다 재시도."""
    p = {"reporterCode": 410, "period": ym.replace("-", ""), "partnerCode": 0, "cmdCode": HS,
         "flowCode": flow, "partner2Code": 0, "customsCode": "C00", "motCode": 0}
    for _ in range(6):
        r = requests.get(CT_URL, params=p, headers=UA, timeout=40)
        if r.status_code == 429:
            time.sleep(4)
            continue
        r.raise_for_status()
        data = r.json().get("data") or []
        if not data:
            return None
        d = data[0]
        usd, kg = d.get("primaryValue"), d.get("netWgt") or d.get("qty")
        if not usd:
            return None
        if not kg:      # 금액만 보고되고 중량이 비어 있는 달 → 단가는 계산 불가(값을 만들지 않는다)
            return {"month": ym, "usd": round(usd), "kg": None, "price": None}
        return {"month": ym, "usd": round(usd), "kg": round(kg), "price": round(usd / kg * 1000, 1)}
    raise RuntimeError("Comtrade 한도 초과(429) 반복")


def fetch_kr(prev_flows):
    today = datetime.date.today()
    last_ok = (today.year, today.month - 1) if today.month > 1 else (today.year - 1, 12)
    out = []
    for flow, name in CT_FLOWS:
        rows = {r["month"]: r for r in (prev_flows.get(flow) or [])}
        stored = sorted(rows)
        y, m = CT_START
        n = 0
        # 한국 월별 자료는 공개가 거의 1년 늦다 → 저장된 마지막 달 뒤로는 3개월만 살핀다
        # (헛호출을 줄여 무료 미리보기 API 의 일일 한도(Quota)를 아낀다)
        end = last_ok
        if stored:
            ey, em = int(stored[-1][:4]), int(stored[-1][5:]) + 3
            if em > 12:
                ey, em = ey + 1, em - 12
            end = min(last_ok, (ey, em))
        while (y, m) <= end:
            ym = _ym(y, m)
            # 이미 받은 달은 건너뛴다(마지막 3개월만 개정 반영차 다시 확인)
            if ym in rows and rows[ym].get("kg") is not None and ym < (stored[-3] if len(stored) >= 3 else ""):
                pass
            else:
                tries = 1
                row = None
                for k in range(tries):
                    try:
                        row = _ct_month(flow, ym)
                    except Exception as e:  # noqa: BLE001
                        print("[steel_wire] %s %s 실패: %s" % (flow, ym, str(e)[:80]))
                    if row:
                        break
                    time.sleep(4)
                if row:
                    rows[ym] = row
                    n += 1
                time.sleep(3.2)           # 미리보기 API 속도 제한
            m += 1
            if m > 12:
                y, m = y + 1, 1
        print("[steel_wire] 한국 %s: 새로 받은 %d개월 · 보관 %d개월" % (flow, n, len(rows)))
        out.append({"flow": flow, "name": name, "rows": [rows[k] for k in sorted(rows)]})
    return out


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
        pf = {f["flow"]: f["rows"] for f in (prev.get("kr") or [])}
        kr = fetch_kr(pf)
        if not any(f["rows"] for f in kr):
            raise RuntimeError("관측치 없음")
    except Exception as e:  # noqa: BLE001
        errs.append("Comtrade: %s" % str(e)[:100])
        kr = prev.get("kr")
    if errs:
        print("[steel_wire] 일부 실패: " + " / ".join(errs))
    if not bls and not kr:
        print("[steel_wire] 둘 다 실패 — 기존 파일 유지")
        return 1
    payload = {"status": "ok", "updatedAt": datetime.date.today().isoformat(),
               "bls": bls, "kr": kr, "errors": errs}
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
