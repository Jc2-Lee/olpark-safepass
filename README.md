# 올팍 세이프패스 (OlPark SafePass)

올림픽공원의 **공연·주차·기상·교통약자 데이터를 결합한 인파 안전·배리어프리 동선 가이드**입니다.
2026년도 공공데이터 활용 경진대회(한국체육산업개발(주)) 출품 웹프로토타입입니다.

공개 주소: <https://jc2-lee.github.io/olpark-safepass/>

## 무엇을 하는 서비스인가

메인 메뉴는 **오늘 · 안전지도 · 자주 묻는 질문 · 긴급연락** 4개입니다. 데이터 출처와 한계, 이용안내 및 면책, 개인정보처리방침, 문의하기는 화면 맨 아래 푸터에 있습니다.

- **오늘** — 날짜를 고르면 그 날의 혼잡 신호와 예상 주차 점유율, 오늘 날씨(맑음·비 등, 출처 표시)를 맨 위 카드에서 바로 보여 줍니다. ‘누구와 가세요?’(일반·휠체어·유모차·고령자)를 고르면 바로 옆 ‘이렇게 오세요’ 카드가 그 사람에게 맞는 진입로·주차·혜택 안내로 바뀝니다. 아래에 오늘 날씨와 동선, 공원 전체 타임라인, 시간대별 점유율 차트가 이어집니다.
- **안전지도** — OpenStreetMap 좌표로 그린 올림픽공원 약도(방위 표시). 주차장·공연장·출입문·지하철역을 보여 주고, 공식 좌표를 확인하지 못한 위치는 점선과 *로 표시합니다. 폰에서는 ‘공연장 주변’ 확대 보기로 시작합니다.
- **자주 묻는 질문** — 공식 FAQ 61건을 6개 주제로 묶어 접어 두고, 검색·주제 필터를 제공합니다.
- **긴급연락** — 112·119와 올림픽공원 공식 연락처. 상단 바(PC)와 하단 탭(모바일)에서 어디서든 바로 갑니다.

인파 위험도는 공연장 수용 규모·동시 개최 여부·실시간 주차 점유율·기상 조건을 근거로 4단계(안전·주의·혼잡·위험)로 산출하며, 근거 지표와 행동 권고를 함께 표시합니다. 접근성 설정(글자 크게 `가+`, 고대비)은 상단 오른쪽에 있습니다.

## 데이터 출처

| 데이터 | 출처 |
| --- | --- |
| 올림픽공원 차량입출차·공연·날씨 연계 데이터 | 공공데이터포털 15164822 (문화공공데이터광장 연계 276130) |
| 올림픽공원 실시간 주차현황 | 한국체육산업개발(주) 공공데이터 개방목록 |
| 공연·행사 정보, 공연장 수용 규모, 주차 안내 | 한국체육산업개발(주) 홈페이지 공개 정보 |
| 자주 묻는 질문 | 공공데이터포털 15089962 (61건) |
| 기상(1순위) | [기상청 단기예보 조회서비스](https://www.data.go.kr/data/15084084/openapi.do) — 인증키 등록 시 GitHub Actions가 3시간마다 받아 `data/kma.json`으로 저장, 공공누리 제1유형 |
| 기상(대체) | [Open-Meteo Forecast API](https://open-meteo.com/) — 기상청 파일이 없을 때 브라우저가 직접 호출, CC BY 4.0 |
| 대기질 | 에어코리아(한국환경공단) 수집 시점 관측값 |
| 지도 좌표 | OpenStreetMap (© OpenStreetMap contributors, ODbL) |

수집 시점과 산식, 한계는 푸터의 「데이터 출처와 한계」 페이지에 밝혀 두었습니다.

## 구조

```
index.html            화면 골격
assets/app.css        스타일(반응형·고대비·글자 확대)
assets/app.js         렌더링·위험도 모델·상호작용
data/appdata.json     수집·가공한 정적 데이터 스냅샷
data/kma.json         기상청 단기예보(Actions가 생성, 인증키 등록 전에는 없음)
scripts/fetch_kma.py  기상청 단기예보 받기(표준 라이브러리만 사용)
scripts/fetch_parking.py  실시간 주차현황 받기
.github/workflows/kma-forecast.yml  3시간마다 위 스크립트 실행
```

서버·백엔드 없이 도는 순수 정적 사이트입니다(외부 요청은 Pretendard 웹폰트 CDN과, 기상청 파일이 없을 때의 Open-Meteo 기상 API뿐이며, 실패하면 시스템 폰트와 예보 스냅샷으로 자동 대체됩니다). 별도 빌드 단계가 없습니다.

## 기상 연동

날씨는 아래 순서로 씁니다. 화면에는 지금 쓰는 출처가 항상 함께 표시됩니다.

1. **기상청 단기예보** — `data/kma.json`이 있고 6시간 안에 갱신됐으면 사용합니다. 이 파일은 GitHub Actions(`kma-forecast.yml`)가 저장소 Secret `PUBLIC_DATA_KEY`로 단기예보(`getVilageFcst`)와 초단기실황(`getUltraSrtNcst`)을 받아 만듭니다. 올림픽공원 격자는 nx 62, ny 126입니다(`scripts/fetch_kma.py`의 격자 변환식으로 계산). 인증키는 화면 코드에 들어가지 않습니다.
2. **Open-Meteo** — 기상청 파일이 없으면 `https://api.open-meteo.com/v1/forecast?latitude=37.5206&longitude=127.1213…`을 `fetch()`로 호출합니다(키 불필요).
3. **예보 스냅샷** — 둘 다 안 되면 `data/appdata.json`의 예보로 그대로 동작합니다.

시연할 때는 `?wx=rain`(또는 `heat`·`cold`·`clear`)을 주소에 붙이면 기상 조건을 바꿔 볼 수 있습니다.

### 기상청 단기예보 켜는 법 (운영자)

1. [공공데이터포털](https://www.data.go.kr/data/15084084/openapi.do)에 로그인해 ‘기상청_단기예보 조회서비스’ 활용신청을 합니다.
2. 마이페이지에서 일반 인증키(Decoding)를 복사합니다.
3. GitHub 저장소 Settings → Secrets and variables → Actions → New repository secret: 이름 `PUBLIC_DATA_KEY`, 값에 키를 붙여 넣습니다. 공공데이터포털 키는 계정에 하나라, 이 Secret 하나로 활용신청한 API(기상청·AED)를 모두 호출합니다.
4. `.github/workflows/kma-forecast.yml`이 단기예보 발표 20분 뒤(하루 8번) 자동 실행됩니다.
5. Actions 탭 → ‘기상청 단기예보 갱신’ → Run workflow로 한 번 실행해 `data/kma.json`이 생기는지 확인합니다.

- 현재 강수(`precipitation > 0`)·우설 코드(WMO) 또는 오늘 남은 시간의 강수확률 60% 이상이면 **우천**, 현재 기온 33℃ 이상이면 **폭염**, 기상청 한파주의보 기준(10~4월, 아침 최저기온이 전날보다 10℃ 이상 내려 3℃ 이하 또는 -12℃ 이하가 2일 이상 지속, [기상특보 발표기준](https://www.weather.go.kr/w/forecast/guide/standard.do))을 충족하면 **한파**로 판정해 위험도를 1단계 올리고(우천은 모든 이용자, 폭염·한파는 교통약자 모드), 동선·대기 안내를 바꿉니다.
- 10분마다 다시 호출해 열어 둔 화면도 최신 상태를 유지합니다.

## 실시간 주차 연동

- 출처: 한국체육산업개발(주) 공공데이터 ‘올림픽공원 실시간 주차현황’([개방목록](https://www.ksponco.or.kr/pubData/64?mid=a10106020000), 동2문·남2문·북2문 구역). 출력값은 `parking_sum`(주차대수) 하나이고, 결과코드 0000 정상 · 9999 서비스 점검중입니다.
- `scripts/fetch_parking.py`가 Secret `PARKING_API_KEY`로 호출해 `data/parking_live.json`을 만들고, `.github/workflows/parking-live.yml`이 30분마다(매시 7분·37분) 실행합니다. 응답 예: `[{"parking_sum": 1991}]`.
- 화면은 파일이 2시간 안에 갱신됐으면 ‘실시간’으로, 아니면 `appdata.json`의 수집 시점 값을 ‘실측’으로 보여 줍니다. 혼잡 등급 계산에는 쓰지 않습니다.
- 키: 개방목록 페이지의 호출 URL에 적힌 `apiKey` 값을 저장소 Settings → Secrets and variables → Actions 에 `PARKING_API_KEY`로 등록합니다. 키는 코드·설정 파일·커밋에 넣지 않습니다. Secret이 없으면 작업은 아무 것도 하지 않고 끝납니다.
- 확인: Actions → ‘실시간 주차현황 갱신’ → Run workflow로 한 번 실행하고 `data/parking_live.json`이 생겼는지 봅니다.

## 자동심장충격기(AED) 위치

- 출처: 국립중앙의료원 ‘전국 자동심장충격기(AED) 정보 조회 서비스’([공공데이터포털 15000652](https://www.data.go.kr/data/15000652/openapi.do)).
- `scripts/fetch_aed.py`가 Secret `PUBLIC_DATA_KEY`로 송파구·강동구 전체를 받아 공원 중심 1.5km 안만 `data/aed.json`에 저장하고, `.github/workflows/aed.yml`이 매주 월요일 03:10(KST)에 실행합니다. 호출이 실패하거나 좌표·기관명을 못 읽으면 파일을 건드리지 않아 이전 목록이 남고, 목록이 그대로면 커밋하지 않습니다.
- 화면: 긴급연락 탭의 ‘가까운 자동심장충격기’ 카드. 공연장을 고르면 설치 장소 이름에 그 공연장이 들어간 AED를 먼저, 공원 광장 경비초소의 AED를 다음에 보여 줍니다. 좌표는 등록 주소 기준이라 여러 대가 한 점에 겹치는 경우가 있어 거리순 정렬에는 쓰지 않습니다.
- 확인: Actions → ‘AED 위치 갱신’ → Run workflow.

## 지하철 엘리베이터(올림픽공원역)

- 출처: 서울교통공사 ‘빠른하차정보’([15143840](https://www.data.go.kr/data/15143840/openapi.do), `getFstExit`) · ‘편의시설위치정보’([15143841](https://www.data.go.kr/data/15143841/openapi.do), `getFcElvtr`).
- `scripts/fetch_subway.py`가 Secret `PUBLIC_DATA_KEY`로 올림픽공원역만 받아 `data/subway.json`에 저장하고, `.github/workflows/subway.yml`이 매주 월요일 03:20(KST)에 실행합니다. 실패하거나 올림픽공원역 행이 없으면 이전 파일을 남깁니다.
- 화면: 안전지도 아래 ‘휠체어·유모차로 지하철 탈 때’ 카드(방면별 엘리베이터 앞 하차 문, 승강장→대합실→출입구 엘리베이터 경로)와 오늘 탭 휠체어·유모차 안내의 ‘지하철’ 줄.
- 2026-11-23 확인: 두 API 모두 5호선만 있고 9호선 올림픽공원역 행은 없습니다.

## 로컬에서 보기

```bash
python3 -m http.server 8000
# 브라우저에서 http://127.0.0.1:8000/ 열기
```

## 갱신 방법

`data/appdata.json`의 값(실시간 주차 점유, 공연 일정, 예보 스냅샷)을 최신 수집 결과로 바꾸고 다시 올리면 됩니다. 기상은 기상청 파일(Actions 자동 갱신) 또는 Open-Meteo에서 받아오므로 따로 손대지 않아도 됩니다.
