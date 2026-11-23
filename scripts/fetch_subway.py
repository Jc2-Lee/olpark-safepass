#!/usr/bin/env python3
"""올림픽공원역(5·9호선) 엘리베이터와 '엘리베이터 가까운 하차칸' 정보를 받아 data/subway.json 으로 저장한다.

- 출처: 서울교통공사_빠른하차정보(공공데이터포털 15143840, B553766/inout/getFstExit)
        서울교통공사_편의시설위치정보(공공데이터포털 15143841, B553766/facility/getFcElvtr)
- 인증키는 코드·저장소에 넣지 않는다. 환경변수 PUBLIC_DATA_KEY(공공데이터포털 공용 키)로만 받는다.
- 키가 없거나 호출이 실패하거나 올림픽공원역 행을 하나도 못 읽으면 아무 것도 쓰지 않는다 — 이전 파일이 남는다.
- 응답 필드 이름은 포털 명세(2026-11-23 확인) 기준. 표준 라이브러리만 쓴다.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
BASE = 'https://apis.data.go.kr/B553766'
STATION = '올림픽공원'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'subway.json')

EXIT_KEYS = ('lineNm', 'stnNm', 'upbdnbSe', 'drtnInfo', 'qckgffVhclDoorNo', 'plfmCmgFac',
             'facPstnNm', 'elvtrNo', 'fwkPstnNm', 'crtrYmd')
ELV_KEYS = ('lineNm', 'stnNm', 'elvtrSn', 'vcntEntrcNo', 'dtlPstn', 'bgngFlrGrndUdgdSe', 'bgngFlr',
            'endFlrGrndUdgdSe', 'endFlr', 'pscpNope', 'oprtngSitu', 'crtrYmd')


def call(key, path, page):
    # 포털 'Encoding' 키(%가 들어 있음)는 그대로, 'Decoding' 키는 인코딩해서 붙인다.
    k = key if '%' in key else urllib.parse.quote(key, safe='')
    q = urllib.parse.urlencode({'dataType': 'JSON', 'pageNo': page, 'numOfRows': 100, 'stnNm': STATION})
    req = urllib.request.Request(f'{BASE}/{path}?serviceKey={k}&{q}', headers={'User-Agent': 'olpark-safepass-bot'})
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            body = r.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'{path} 호출 실패 — HTTP {e.code}')
    except urllib.error.URLError as e:
        raise RuntimeError(f'{path} 호출 실패 — {e.reason}')
    try:
        j = json.loads(body)
    except ValueError:
        hint = 'SERVICE_KEY' if 'SERVICE_KEY' in body else body[:60].replace(key, '***').replace('\n', ' ')
        raise RuntimeError(f'{path} JSON 이 아닌 응답 — {hint}')
    root = j.get('response', j) if isinstance(j, dict) else {}
    head = root.get('header') or {}
    code = str(head.get('resultCode', '')).strip()
    if code and code not in ('0', '00', '0000'):
        raise RuntimeError(f'{path} 결과코드 {code} {head.get("resultMsg", "")}')
    body_ = root.get('body') or {}
    items = body_.get('items') or []
    if isinstance(items, dict):
        items = items.get('item') or []
    if isinstance(items, dict):
        items = [items]
    total = int(body_.get('totalCount') or 0)
    return total, [i for i in items if isinstance(i, dict)]


def fetch_all(key, path):
    total, items = call(key, path, 1)
    page = 1
    while len(items) < total:
        page += 1
        if page > 10:
            raise RuntimeError(f'{path} 결과가 너무 많음(totalCount {total}) — 역명 검색이 안 먹은 것 같아 저장하지 않음')
        _, more = call(key, path, page)
        if not more:
            break
        items += more
    # stnNm 은 '포함' 검색이라 다른 역이 섞일 수 있다 → '올림픽공원'으로 시작하는 역만
    # (역명이 '올림픽공원(한국체대)'처럼 괄호가 붙어 올 수 있다).
    names = sorted({str(i.get('stnNm', '')).strip() for i in items})
    print(f'{path} 응답 역명: {", ".join(names) or "-"}')
    items = [i for i in items if str(i.get('stnNm', '')).strip().startswith(STATION)]
    return total, items


def slim(it, keys):
    return {k: str(it.get(k, '') if it.get(k) is not None else '').strip() for k in keys}


def main():
    key = os.environ.get('PUBLIC_DATA_KEY', '').strip()
    if not key:
        print('PUBLIC_DATA_KEY 가 없어 건너뜀')
        return 0
    if os.environ.get('GITHUB_ACTIONS'):
        print(f'::add-mask::{key}')
    t1, exits = fetch_all(key, 'inout/getFstExit')
    t2, elvs = fetch_all(key, 'facility/getFcElvtr')
    print(f'빠른하차 totalCount {t1} → 올림픽공원역 {len(exits)}건 · 필드: {", ".join(sorted(exits[0].keys())) if exits else "-"}')
    print(f'엘리베이터 totalCount {t2} → 올림픽공원역 {len(elvs)}건 · 필드: {", ".join(sorted(elvs[0].keys())) if elvs else "-"}')
    # 한쪽이라도 비면(일시 오류 등) 이전 파일을 지킨다.
    if not exits or not elvs:
        raise RuntimeError(f'올림픽공원역 행이 비어 있음(빠른하차 {len(exits)}건·엘리베이터 {len(elvs)}건) — 저장하지 않음')
    exits = sorted((slim(i, EXIT_KEYS) for i in exits),
                   key=lambda x: (x['lineNm'], x['upbdnbSe'], x['drtnInfo'], x['qckgffVhclDoorNo'], x['plfmCmgFac']))
    elvs = sorted((slim(i, ELV_KEYS) for i in elvs), key=lambda x: (x['lineNm'], x['elvtrSn'], x['vcntEntrcNo']))
    for x in exits:
        print(f" - 하차 {x['lineNm']} {x['upbdnbSe']} {x['drtnInfo']}방면 {x['qckgffVhclDoorNo']} · {x['plfmCmgFac']} · {x['facPstnNm']}")
    for x in elvs:
        print(f" - 승강기 {x['lineNm']} #{x['elvtrSn']} 출구 {x['vcntEntrcNo']} · {x['dtlPstn']} · "
              f"{x['bgngFlrGrndUdgdSe']}{x['bgngFlr']}→{x['endFlrGrndUdgdSe']}{x['endFlr']} · {x['oprtngSitu']}")
    try:
        with open(OUT, encoding='utf-8') as f:
            old = json.load(f)
        if old.get('exits') == exits and old.get('elevators') == elvs:
            print('변경 없음')
            return 0
    except (OSError, ValueError):
        pass
    data = {
        'source': '서울교통공사 빠른하차정보(15143840)·편의시설위치정보 엘리베이터(15143841)',
        'fetched_at': datetime.now(KST).strftime('%Y-%m-%dT%H:%M:%S+09:00'),
        'station': STATION,
        'exits': exits,
        'elevators': elvs,
    }
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f'저장: 빠른하차 {len(exits)}건 · 엘리베이터 {len(elvs)}건')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except RuntimeError as e:
        print(f'오류: {e}', file=sys.stderr)
        sys.exit(1)
