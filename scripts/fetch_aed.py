#!/usr/bin/env python3
"""올림픽공원 주변 자동심장충격기(AED) 위치를 받아 data/aed.json 으로 저장한다.

- 출처: 국립중앙의료원_전국 자동심장충격기(AED) 정보 조회 서비스(공공데이터포털 15000652)
  https://apis.data.go.kr/B552657/AEDInfoInqireService  · 시도(Q0)·시군구(Q1)별 관리정보 조회
- 인증키는 코드·저장소에 넣지 않는다. 환경변수 PUBLIC_DATA_KEY(공공데이터포털 공용 키)로만 받는다
  (계정 키 하나로 활용신청한 API 를 모두 쓴다. 단, 이 API '활용신청'은 따로 해 둬야 한다).
- 키가 없거나 호출이 실패하면 아무 것도 쓰지 않는다 — 이전 data/aed.json 이 그대로 남는다.
- 송파구·강동구 전체를 받아(반경이 공원 북·동쪽 강동구에 걸친다) 공원 중심에서 RADIUS_M 안의 것만 남긴다. 응답 필드 이름이 바뀌어도 버티도록
  위도·경도·기관명 등은 이름 후보 여러 개로 찾는다. 표준 라이브러리만 쓴다.
"""
import json
import math
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
BASE = 'https://apis.data.go.kr/B552657/AEDInfoInqireService/getEgytAedManageInfoInqire'
PARK = (37.5206, 127.1213)      # 올림픽공원 중심(대략)
RADIUS_M = 1500                 # 공원 경계(약 1.4km × 1.2km)를 덮는 반경
ROWS = 1000
GU = ('송파구', '강동구')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'aed.json')

F_LAT = ('wgs84lat', 'lat', 'latitude')
F_LON = ('wgs84lon', 'lon', 'lng', 'longitude')
F_ORG = ('org', 'orgnm', 'buildname')
F_PLACE = ('buildplace', 'place')
F_ADDR = ('buildaddress', 'address', 'addr')
F_TEL = ('clerktel', 'managertel', 'tel')


def pick(item, names):
    low = {k.lower(): v for k, v in item.items()}
    for n in names:
        v = low.get(n)
        if v not in (None, ''):
            return v.strip()
    return ''


def dist_m(a, b):
    R = 6371000
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def fetch(key, gu, page):
    # 포털 'Encoding' 키(%가 들어 있음)는 그대로, 'Decoding' 키는 인코딩해서 붙인다.
    k = key if '%' in key else urllib.parse.quote(key, safe='')
    q = urllib.parse.urlencode({'Q0': '서울특별시', 'Q1': gu, 'pageNo': page, 'numOfRows': ROWS})
    req = urllib.request.Request(f'{BASE}?serviceKey={k}&{q}', headers={'User-Agent': 'olpark-safepass-bot'})
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return r.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'호출 실패 — HTTP {e.code}')
    except urllib.error.URLError as e:
        raise RuntimeError(f'호출 실패 — {e.reason}')


def parse(body):
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        # 키 미등록 등은 XML 이 아닌 문자열로 오기도 한다. 본문은 찍지 않고 앞부분 단서만 남긴다.
        hint = 'SERVICE_KEY' if 'SERVICE_KEY' in body else body[:60].replace('\n', ' ')
        raise RuntimeError(f'XML 이 아닌 응답 — {hint}')
    code = (root.findtext('.//resultCode') or '').strip()
    msg = (root.findtext('.//resultMsg') or root.findtext('.//returnAuthMsg') or '').strip()
    if code and code not in ('00', '0000'):
        raise RuntimeError(f'결과코드 {code} {msg}')
    if not code and msg:
        raise RuntimeError(f'오류 응답 — {msg}')
    total = int((root.findtext('.//totalCount') or '0').strip() or 0)
    items = [{c.tag: (c.text or '') for c in it} for it in root.iter('item')]
    return total, items


def main():
    key = os.environ.get('PUBLIC_DATA_KEY', '').strip()
    if not key:
        print('PUBLIC_DATA_KEY 가 없어 건너뜀')
        return 0
    if os.environ.get('GITHUB_ACTIONS'):
        print(f'::add-mask::{key}')
    items = []
    for gu in GU:
        total, got = parse(fetch(key, gu, 1))
        page = 1
        while len(got) < total and page < 10:
            page += 1
            _, more = parse(fetch(key, gu, page))
            if not more:
                break
            got += more
        if not got:
            raise RuntimeError(f'{gu} AED 가 0건(totalCount {total}) — 저장하지 않음')
        print(f'{gu} 응답 {len(got)}건 / totalCount {total} · 필드: {", ".join(sorted(got[0].keys()))}')
        items += got

    out = []
    for it in items:
        try:
            lat, lon = float(pick(it, F_LAT)), float(pick(it, F_LON))
        except ValueError:
            continue
        d = dist_m(PARK, (lat, lon))
        if d > RADIUS_M:
            continue
        out.append({
            'org': pick(it, F_ORG),
            'place': pick(it, F_PLACE),
            'address': pick(it, F_ADDR),
            'tel': pick(it, F_TEL),
            'lat': round(lat, 6),
            'lon': round(lon, 6),
            'dist_m': round(d),
        })
    out.sort(key=lambda x: (x['dist_m'], x['org'], x['place']))
    # 필드 이름이 바뀌어 좌표·기관명을 못 읽으면 빈 목록으로 덮어쓰지 않는다(이전 파일 유지).
    if not out:
        raise RuntimeError('공원 반경 안 AED 를 하나도 읽지 못함(좌표 필드 확인) — 저장하지 않음')
    if not any('한국체육산업개발' in x['org'] for x in out):
        raise RuntimeError('공원 운영기관(한국체육산업개발) AED 가 없음(기관명 필드 확인) — 저장하지 않음')
    try:
        with open(OUT, encoding='utf-8') as f:
            if json.load(f).get('items') == out:
                print(f'변경 없음: 공원 반경 {RADIUS_M}m 안 {len(out)}건')
                return 0
    except (OSError, ValueError):
        pass
    data = {
        'source': '국립중앙의료원 전국 자동심장충격기(AED) 정보 조회 서비스(공공데이터포털 15000652)',
        'districts': list(GU),
        'fetched_at': datetime.now(KST).strftime('%Y-%m-%dT%H:%M:%S+09:00'),
        'center': {'lat': PARK[0], 'lon': PARK[1]},
        'radius_m': RADIUS_M,
        'items': out,
    }
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f'저장: 공원 반경 {RADIUS_M}m 안 {len(out)}건')
    for x in out[:15]:
        print(f" - {x['dist_m']}m · {x['org']} · {x['place']}")
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except RuntimeError as e:
        print(f'오류: {e}', file=sys.stderr)
        sys.exit(1)
