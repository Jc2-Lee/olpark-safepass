#!/usr/bin/env python3
"""올림픽공원 실시간 주차현황(한국체육산업개발 공공데이터)을 받아 data/parking_live.json 으로 저장한다.

- 출처: 한국체육산업개발(주) 공공데이터 개방목록 '올림픽공원 실시간 주차현황'
  (https://www.ksponco.or.kr/pubData/64?mid=a10106020000) — 동2문·남2문·북2문 주차구역
  호출 주소 https://www.ksponco.or.kr/online/main/parkingorsApi.do?apiKey=<키>
  출력값 parking_sum(주차대수), 결과코드 0000 정상 · 9999 서비스 점검중
- 키는 코드·저장소에 넣지 않는다. 환경변수 PARKING_API_KEY(GitHub Secrets)로만 받는다.
- 키가 없으면 아무 것도 쓰지 않고 정상 종료한다. 웹앱은 appdata.json 의 수집 시점 값을 쓴다.
- 실제 응답(2026-11-23 확인): [{"parking_sum":1991}] 형태의 JSON(Content-Type 은 text/html).
  형식이 바뀌어도 버티도록 JSON·XML·텍스트 모두에서 parking_sum 을 찾는다.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
URL = 'https://www.ksponco.or.kr/online/main/parkingorsApi.do'
CAPACITY = 2200   # 동2·남2·북2문 실시간 집계 범위의 정원(appdata.json parking.inventory_realtime_scope)
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'parking_live.json')


def parse_parking_sum(text):
    """응답 본문에서 (결과코드, 주차대수)를 꺼낸다. 못 찾으면 RuntimeError."""
    code = None
    m = re.search(r'(?:resultCode|result_code|code)\W{0,4}(\d{4})', text, re.I)
    if m:
        code = m.group(1)
    if code == '9999':
        raise RuntimeError('서비스 점검중(9999) — 이번 회차는 건너뜀')
    try:
        j = json.loads(text)
        stack = [j]
        while stack:
            cur = stack.pop()
            if isinstance(cur, dict):
                for k, v in cur.items():
                    if k.lower() == 'parking_sum':
                        try:
                            return code, int(float(str(v).replace(',', '')))
                        except (TypeError, ValueError):
                            raise RuntimeError('parking_sum 값이 숫자가 아님 — 저장하지 않음')
                    stack.append(v)
            elif isinstance(cur, list):
                stack.extend(cur)
    except ValueError:
        pass
    m = re.search(r'parking_sum\W{0,4}(\d[\d,]*)', text, re.I)   # XML <parking_sum>123</parking_sum> 또는 "parking_sum : 123"
    if m:
        return code, int(m.group(1).replace(',', ''))
    raise RuntimeError(f'응답에서 parking_sum 을 찾지 못함(본문 {len(text)}자)')


def normalize_key(raw):
    """Secret 에 키만 넣었든, 개방목록 페이지의 호출 URL 전체(…?apiKey=…)나 'apiKey=…' 를 넣었든 키만 꺼낸다."""
    raw = (raw or '').strip().strip('"\'').strip()
    if '=' in raw or '?' in raw:
        q = urllib.parse.urlsplit(raw).query if '?' in raw else raw.split('#', 1)[0]
        for k, v in urllib.parse.parse_qsl(q, keep_blank_values=True):
            if k.lower() == 'apikey':
                return v.strip()
        return ''   # 형식이 맞지 않음 → main 에서 오류로 처리
    return urllib.parse.unquote(raw) if '%' in raw else raw


def main():
    raw = os.environ.get('PARKING_API_KEY', '')
    if not raw.strip():
        print('PARKING_API_KEY 가 없어 건너뜀 — 웹앱은 수집 시점 주차 값을 씁니다.')
        return 0
    key = normalize_key(raw)
    if not key:
        raise RuntimeError('Secret PARKING_API_KEY 에서 키를 찾지 못함 — 값 형식을 확인하세요')
    if os.environ.get('GITHUB_ACTIONS'):
        print(f'::add-mask::{key}')   # URL 에서 꺼낸 키도 로그에서 가려지게
    url = f'{URL}?{urllib.parse.urlencode({"apiKey": key})}'
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'olpark-safepass-bot'})
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as e:
        hint = ' — Secret PARKING_API_KEY 값(키)을 다시 확인하세요' if e.code in (401, 403) else ''
        raise RuntimeError(f'호출 실패 — HTTP {e.code}{hint}')
    except urllib.error.URLError as e:
        raise RuntimeError(f'호출 실패 — {e.reason}')
    code, parked = parse_parking_sum(body.replace(key, '***'))
    if parked < 0 or parked > CAPACITY * 2:
        raise RuntimeError(f'주차대수 값이 이상함({parked}) — 저장하지 않음')
    now = datetime.now(KST)
    data = {
        'source': '한국체육산업개발(주) 올림픽공원 실시간 주차현황(동2문·남2문·북2문)',
        'fetched_at': now.strftime('%Y-%m-%dT%H:%M:%S+09:00'),
        'result_code': code,
        'parked': parked,
        'capacity': CAPACITY,
    }
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f'저장: {OUT} · {parked}대 / {CAPACITY}면')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except RuntimeError as e:
        print(f'오류: {e}', file=sys.stderr)
        sys.exit(1)
