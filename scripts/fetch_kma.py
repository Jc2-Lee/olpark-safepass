#!/usr/bin/env python3
"""기상청 단기예보(VilageFcstInfoService_2.0)를 받아 data/kma.json 으로 저장한다.

- 인증키는 코드·저장소에 넣지 않는다. 환경변수 PUBLIC_DATA_KEY 로만 받는다
  (GitHub Actions 에서는 저장소 Secrets 의 PUBLIC_DATA_KEY — 공공데이터포털 계정 키 하나를
  기상청·AED 등 활용신청한 API 모두에 쓴다).
- 키가 없으면 아무 것도 쓰지 않고 정상 종료한다. 그러면 웹앱은 Open-Meteo 로 동작한다.
- 표준 라이브러리만 쓴다.

격자: 올림픽공원(위도 37.5206, 경도 127.1213) → nx 62, ny 126
      (기상청 격자 변환식, Lambert 정각원추도법 · 5km 격자. 아래 latlon_to_grid 로 계산)
"""
import json
import math
import os
import sys
import urllib.parse
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
BASE = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0'
PARK = (37.5206, 127.1213)
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'kma.json')


def latlon_to_grid(lat, lon):
    """기상청 동네예보 격자 변환(위경도 → nx, ny)."""
    RE, GRID, SLAT1, SLAT2, OLON, OLAT, XO, YO = 6371.00877, 5.0, 30.0, 60.0, 126.0, 38.0, 43, 136
    D = math.pi / 180
    re = RE / GRID
    s1, s2, ol, oa = SLAT1 * D, SLAT2 * D, OLON * D, OLAT * D
    sn = math.log(math.cos(s1) / math.cos(s2)) / math.log(math.tan(math.pi / 4 + s2 / 2) / math.tan(math.pi / 4 + s1 / 2))
    sf = math.tan(math.pi / 4 + s1 / 2) ** sn * math.cos(s1) / sn
    ro = re * sf / math.tan(math.pi / 4 + oa / 2) ** sn
    ra = re * sf / math.tan(math.pi / 4 + lat * D / 2) ** sn
    th = lon * D - ol
    th = (th + math.pi) % (2 * math.pi) - math.pi
    th *= sn
    return int(ra * math.sin(th) + XO + 0.5), int(ro - ra * math.cos(th) + YO + 0.5)


def fcst_base(now):
    """단기예보 발표(02·05·08·11·14·17·20·23시) 중 API 제공(발표 + 10분)이 끝난 가장 최근 것."""
    t = now - timedelta(minutes=10)
    for h in (23, 20, 17, 14, 11, 8, 5, 2):
        if t.hour >= h:
            return t.replace(hour=h, minute=0, second=0, microsecond=0)
    return (t - timedelta(days=1)).replace(hour=23, minute=0, second=0, microsecond=0)


def ncst_base(now):
    """초단기실황(매시 정시, 약 40분 뒤 제공)."""
    t = now - timedelta(minutes=40)
    return t.replace(minute=0, second=0, microsecond=0)


def call(op, key, base, nx, ny, rows):
    # 포털이 주는 'Encoding' 키(%가 들어 있음)는 그대로, 'Decoding' 키는 인코딩해서 붙인다.
    k = key if '%' in key else urllib.parse.quote(key, safe='')
    q = urllib.parse.urlencode({
        'pageNo': 1, 'numOfRows': rows, 'dataType': 'JSON',
        'base_date': base.strftime('%Y%m%d'), 'base_time': base.strftime('%H%M'), 'nx': nx, 'ny': ny,
    })
    url = f'{BASE}/{op}?serviceKey={k}&{q}'
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            body = r.read().decode('utf-8')
    except (urllib.error.HTTPError, urllib.error.URLError) as e:
        raise RuntimeError(f'{op}: 호출 실패 — {e}')
    try:
        j = json.loads(body)
    except ValueError:
        raise RuntimeError(f'{op}: JSON 이 아닌 응답(키·트래픽 오류일 수 있음): {body[:200]}')
    head = j.get('response', {}).get('header', {})
    if head.get('resultCode') != '00':
        raise RuntimeError(f'{op}: {head.get("resultCode")} {head.get("resultMsg")}')
    body = j['response']['body']
    items = body['items']['item']
    if int(body.get('totalCount', len(items))) > len(items):
        raise RuntimeError(f'{op}: 결과 {body.get("totalCount")}건 중 {len(items)}건만 받음 — numOfRows 를 늘리세요')
    return items


def pcp_mm(v):
    """PCP(1시간 강수량) 문자열 → mm 숫자. 범주형 값은 아래 경계로 둔다."""
    s = str(v).strip()
    if s in ('강수없음', '', '-', '0'):
        return 0.0
    if '미만' in s:
        return 0.5
    s = s.replace('mm', '').replace('이상', '').strip()
    if '~' in s:
        s = s.split('~')[0]
    try:
        return float(s)
    except ValueError:
        return 0.0


def wmo_code(pty, sky):
    """기상청 PTY(강수형태)·SKY(하늘상태) → 웹앱이 쓰는 WMO 날씨 코드."""
    pty = int(pty or 0)
    if pty in (1, 4):
        return 61 if pty == 1 else 80   # 비 / 소나기
    if pty == 2:
        return 67                       # 비/눈
    if pty == 5:
        return 51                       # 빗방울
    if pty == 6:
        return 57                       # 빗방울눈날림
    if pty in (3, 7):
        return 71                       # 눈 / 눈날림
    return {1: 0, 3: 2, 4: 3}.get(int(sky or 1), 1)   # 맑음 / 구름많음 / 흐림


def iso(d, t):
    return f'{d[:4]}-{d[4:6]}-{d[6:8]}T{t[:2]}:{t[2:4]}'


def build(fc_items, nc_items, fbase, nbase, prev_lows):
    hourly, lows = {}, dict(prev_lows or {})
    for it in fc_items:
        cat, val = it['category'], it['fcstValue']
        t = iso(it['fcstDate'], it['fcstTime'])
        if cat == 'TMN':
            lows[t[:10]] = float(val)
            continue
        h = hourly.setdefault(t, {'t': t})
        if cat == 'TMP':
            h['tmp'] = float(val)
        elif cat == 'POP':
            h['pop'] = int(val)
        elif cat == 'PCP':
            h['pcp_mm'] = pcp_mm(val)
        elif cat == 'SKY':
            h['sky'] = int(val)
        elif cat == 'PTY':
            h['pty'] = int(val)
        elif cat == 'REH':
            h['reh'] = int(val)
        elif cat == 'WSD':
            h['wsd'] = float(val)
    hours = [hourly[k] for k in sorted(hourly)]
    for h in hours:
        h['code'] = wmo_code(h.get('pty'), h.get('sky'))

    nc = {it['category']: it['obsrValue'] for it in nc_items}
    if 'T1H' not in nc:
        raise RuntimeError('초단기실황에 기온(T1H)이 없어 저장하지 않음')
    ntime = nbase.strftime('%Y-%m-%dT%H:%M')
    near = next((h for h in hours if h['t'] >= ntime), hours[0] if hours else {})
    now = {
        'time': ntime,
        'temperature_2m': float(nc['T1H']),
        'relative_humidity_2m': int(float(nc.get('REH', 0))),
        'precipitation': float(nc.get('RN1', 0) or 0),
        'wind_speed_10m': round(float(nc.get('WSD', 0)) * 3.6, 1),   # m/s → km/h
        'pty': int(float(nc.get('PTY', 0))),
        'weather_code': wmo_code(nc.get('PTY', 0), near.get('sky')),
    }
    keep = sorted(lows)[-6:]
    return {
        'source': '기상청 단기예보 조회서비스(VilageFcstInfoService_2.0) · 공공누리 제1유형',
        'grid': dict(zip(('nx', 'ny'), latlon_to_grid(*PARK))),
        'fcst_base': fbase.strftime('%Y-%m-%dT%H:%M'),
        'ncst_base': ntime,
        'fetched_at': datetime.now(KST).strftime('%Y-%m-%dT%H:%M:%S+09:00'),
        'now': now,
        'hourly': hours,
        'lows': {k: lows[k] for k in keep},
    }


def main():
    key = os.environ.get('PUBLIC_DATA_KEY', '').strip()
    if not key:
        print('PUBLIC_DATA_KEY 가 없어 건너뜀 — 웹앱은 Open-Meteo 로 동작합니다.')
        return 0
    if os.environ.get('GITHUB_ACTIONS'):
        print(f'::add-mask::{key}')
    nx, ny = latlon_to_grid(*PARK)
    now = datetime.now(KST)
    fb, nb = fcst_base(now), ncst_base(now)
    fc = call('getVilageFcst', key, fb, nx, ny, 1500)
    nc = call('getUltraSrtNcst', key, nb, nx, ny, 20)
    prev = {}
    if os.path.exists(OUT):
        try:
            with open(OUT, encoding='utf-8') as f:
                prev = json.load(f).get('lows', {})
        except ValueError:
            prev = {}
    data = build(fc, nc, fb, nb, prev)
    json.dumps(data, allow_nan=False)   # NaN 등 브라우저가 못 읽는 값이 있으면 여기서 실패
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f'저장: {OUT} · 예보 {data["fcst_base"]} · 실황 {data["ncst_base"]} · {len(data["hourly"])}시간')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except RuntimeError as e:
        print(f'오류: {e}', file=sys.stderr)
        sys.exit(1)
