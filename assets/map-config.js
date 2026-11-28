/* 올팍 세이프패스 — 지도 설정 (이 파일 한 곳만 고치면 됩니다)
   ────────────────────────────────────────────────────────────────
   배경지도 제공처는 세 가지이고, 서로 다른 기관·서비스입니다. 키도 서로 바꿔 쓸 수 없습니다.

   ① 브이월드(VWorld) — 국토교통부 공간정보 오픈플랫폼, www.vworld.kr / api.vworld.kr
      · 넣는 칸: vworldApiKey
      · 넣으면 브이월드 기본지도(Base)로 바뀌고 '기본지도 / 위성지도' 버튼이 나타납니다.
      · 지금 비어 있는 이유 (2026-11-28 기록)
        브이월드 홈페이지가 2026-11-25(수) 10:50부터 긴급점검 중이라 신규 인증키 발급과
        회원가입이 중단됐습니다. 종료 시각은 미정이고, 2026-11-28 오전 확인 시점에도 점검 중이었습니다.
        · [긴급] 서비스 점검 안내(11/25 10:50~): https://www.vworld.kr/v4po_brdnotice_s002.do?brdIde=35377
        · 서비스 점검 안내(11/27 18~24시 전체 중단): https://www.vworld.kr/v4po_brdnotice_s002.do?brdIde=35399
      · 발급: www.vworld.kr → 오픈API → 인증키 발급(WMTS/TMS), 서비스 도메인 jc2-lee.github.io

   ② 국토정보플랫폼 바로e맵 — 국토지리정보원, map.ngii.go.kr (브이월드와 다른 서비스)
      · 넣는 칸: ngiiApiKey
      · 넣으면 바로e맵 배경지도(korean_map, 좌표계 EPSG:5179)로 바뀝니다. 위성지도 버튼은 없습니다.
      · 발급: map.ngii.go.kr → 마이페이지 → API인증키관리, 활용URL https://jc2-lee.github.io
        (활용URL이 아닌 곳, 예: 내 PC 미리보기에서는 타일이 거부되어 ③으로 바뀝니다.)

   ③ OpenStreetMap(OSM) — 키 없음. 위 두 칸이 비었거나, 타일이 한 장도 안 뜨면(승인 대기·도메인 불일치·점검)
      자동으로 여기로 바뀝니다. 그래도 안 되면 안전지도는 개략도(SVG)로 보입니다.

   · provider: 'auto'(브이월드 → 국토정보플랫폼 → OSM 순) · 'vworld' · 'ngii' · 'osm'
   · 키는 이 파일에만 있고 app.js(화면 코드)에는 넣지 않습니다. 저장 → 커밋·푸시 → GitHub Pages 배포 후 적용.
*/
window.OLPARK_MAP_CONFIG = {
  vworldApiKey: '',   // ① 브이월드 키 (점검으로 발급 중단, 비워 둠)
  ngiiApiKey: '196FA3E96E30CE528B7DCED3D3D1DCEAEA2D45CF89',   // ② 국토지리정보원 국토정보플랫폼 키(활용URL https://jc2-lee.github.io 전용, 운영자 승인 2026-11-28)
  provider: 'auto'
};
