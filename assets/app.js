/* 올팍 세이프패스 — app.js
   정적 웹앱: data/appdata.json(공단 스냅샷)을 기본 데이터로 읽고,
   실시간 기상은 Open-Meteo Forecast API(키 불필요)를 fetch()로 직접 호출한다.
   화면은 4개 탭(오늘 · 안전지도 · 맞춤·기상 · 자주 묻는 질문)으로 나뉜다. */
(() => {
  'use strict';

  /* '오늘'은 접속 시각(KST) 기준. 스냅샷 데이터는 appdata.json 이 갖는다. */
  const TODAY = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  // 메인 메뉴: 오늘·안전지도·질문·긴급연락 / 푸터: 출처·이용안내·개인정보·문의
  const TABS = ['today', 'detail', 'map', 'faq', 'emergency', 'sources', 'terms', 'privacy', 'contact'];

  const state = {
    data: null,
    tab: 'today',
    dateKey: TODAY,
    wxSel: 'auto',          // 'auto' = 실시간 자동, 그 외 = 시뮬레이션 모드
    wxLive: { status: 'loading', cur: null, hours: [], mode: null, at: null },
    persona: 'general',
    mapSel: { kind: 'venue', id: 'dome' },
    mapMode: 'real',        // 'real' = 실지도(Leaflet), 'sketch' = 개략도(SVG). 실지도를 못 불러오면 sketch 로 바뀐다.
    mapLayers: { gate: true, lot: true, venue: true, today: true, station: true, aed: false },
    tile: 'base',           // 브이월드 인증키가 있을 때만 쓰는 배경지도 종류(base · sat)
    dragLocked: true,       // 폰: 지도를 움직이지 않고 페이지가 먼저 스크롤되게 잠가 둔다
    faqQuery: '',
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const pad = n => String(n).padStart(2, '0');
  const wd = s => WD[new Date(s + 'T00:00:00Z').getUTCDay()];   // 브라우저 시간대와 무관하게 요일 계산
  const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const fmtMin = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
  const nfmt = n => (n == null ? '—' : Number(n).toLocaleString('ko-KR'));
  // PC·모바일 전용 빌드는 화면 폭과 무관하게 레이아웃을 고정한다(window.__LAYOUT__).
  const vw = () => (window.__LAYOUT__ === 'mobile' ? 390 : window.__LAYOUT__ === 'pc' ? 1280 : window.innerWidth);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const COND = {
    'Clear': '맑음', 'Mostly Clear': '대체로 맑음', 'Partly Cloudy': '구름 조금',
    'Mostly Cloudy': '대체로 흐림', 'Cloudy': '흐림', 'Rain': '비', 'Drizzle': '이슬비',
    'Snow': '눈', 'Showers': '소나기', 'Thunderstorm': '천둥번개', 'Fog': '안개',
  };
  const cond = c => COND[c] || c;
  const COND_SHORT = {
    'Clear': '맑음', 'Mostly Clear': '맑음', 'Partly Cloudy': '구름', 'Mostly Cloudy': '흐림',
    'Cloudy': '흐림', 'Rain': '비', 'Drizzle': '이슬비', 'Snow': '눈', 'Showers': '소나기',
  };
  const condShort = c => COND_SHORT[c] || cond(c);

  /* ── 실시간 기상(Open-Meteo) — API 키 없이 좌표만으로 호출한다 ── */
  const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'
    + '?latitude=37.5206&longitude=127.1213'
    + '&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m'
    + '&hourly=temperature_2m,precipitation_probability,precipitation,weather_code'
    + '&daily=temperature_2m_min'
    + '&timezone=Asia%2FSeoul&past_days=1&forecast_days=2';

  /* WMO 날씨 코드 → 기존 화면의 기상 상태 이름 */
  const WMO = {
    0: 'Clear', 1: 'Mostly Clear', 2: 'Partly Cloudy', 3: 'Cloudy', 45: 'Fog', 48: 'Fog',
    51: 'Drizzle', 53: 'Drizzle', 55: 'Drizzle', 56: 'Drizzle', 57: 'Drizzle',
    61: 'Rain', 63: 'Rain', 65: 'Rain', 66: 'Rain', 67: 'Rain',
    71: 'Snow', 73: 'Snow', 75: 'Snow', 77: 'Snow',
    80: 'Showers', 81: 'Showers', 82: 'Showers', 85: 'Snow', 86: 'Snow',
    95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm',
  };
  const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
  const wmoCond = c => WMO[c] || 'Cloudy';
  const hmOf = iso => (iso && iso.length >= 16
    ? `${+iso.slice(5, 7)}/${+iso.slice(8, 10)} ${iso.slice(11, 16)}` : '—');
  // 주차 값을 마지막으로 받아 온 시각: '오늘 14:47 (5분 전)' — 받은 날짜와 지난 시간을 같이 보여 갱신이 됐는지 바로 알게
  const updOf = iso => {
    if (!iso || iso.length < 16) return '—';
    const day = iso.slice(0, 10);
    const yest = new Date(Date.parse(`${TODAY}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    const dayTxt = day === TODAY ? '오늘' : day === yest ? '어제' : `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
    const min = Math.max(0, Math.round((Date.now() - Date.parse(`${iso.slice(0, 16)}:00+09:00`)) / 60000));
    const ago = min < 1 ? '방금' : min < 60 ? `${min}분 전` : `${Math.floor(min / 60)}시간 전`;
    return `${dayTxt} ${iso.slice(11, 16)} (${ago})`;
  };
  const hourOf = iso => `${+iso.slice(11, 13)}시`;

  const MODE_LABEL = { clear: '맑음', rain: '우천', heat: '폭염', cold: '한파' };

  const liveNow = () => (state.wxLive.status === 'live' ? state.wxLive.cur : null);

  /* ─────────────────────────────── 모델 */
  const gradeOf = pct => state.data.model.grade_thresholds.find(g => pct >= g.min && pct < g.max)
    || state.data.model.grade_thresholds[state.data.model.grade_thresholds.length - 1];

  const GRADE_TEXT = { safe: '여유', caution: '주의', busy: '혼잡', danger: '매우 혼잡' };
  const GRADE_X = { safe: 45, caution: 60, busy: 90, danger: 120 }; // 권장 도착(공연 몇 분 전)

  function showsOn(dateKey) {
    const out = [];
    state.data.events.forEach(ev => {
      (ev.dates[dateKey] || []).forEach(t => {
        out.push({ ev, start: t, dur: ev.duration_min || 120, seats: ev.seats || 0 });
      });
    });
    return out.sort((a, b) => toMin(a.start) - toMin(b.start));
  }

  function mainShow(dateKey) {
    const list = showsOn(dateKey);
    if (!list.length) return null;
    return list.slice().sort((a, b) => (b.seats - a.seats) || (toMin(a.start) - toMin(b.start)))[0];
  }

  function officialFor(dateKey) {
    const l = state.data.live;
    // 실시간 주차를 받아 오면 l.date 는 '오늘'로 바뀐다. 공식 예보는 발표된 날짜(official_date)에만 적용한다.
    const od = l.official_date || l.date;
    if (od !== dateKey) return null;
    return l.official_forecast && l.official_forecast.length ? l.official_forecast : null;
  }

  /* 동시공연 가중 — 서로 다른 공연장의 공연끼리 시작·종료 시각이 60분 안에 있으면 1건 겹침.
     겹침 1건 +6%p, 2건 이상 +12%p (model.anchors 설명과 동일) */
  const OVERLAP_WINDOW_MIN = 60;
  function overlapPairs(shows) {
    const pairs = [];
    for (let i = 0; i < shows.length; i++) {
      for (let j = i + 1; j < shows.length; j++) {
        const a = shows[i], b = shows[j];
        if (a.ev.venue_key === b.ev.venue_key) continue;
        const ta = [toMin(a.start), toMin(a.start) + a.dur];
        const tb = [toMin(b.start), toMin(b.start) + b.dur];
        if (ta.some(x => tb.some(y => Math.abs(x - y) <= OVERLAP_WINDOW_MIN))) pairs.push([a, b]);
      }
    }
    return pairs;
  }
  const overlapBonus = n => (n >= 2 ? 12 : n === 1 ? 6 : 0);

  function occupancyFor(dateKey) {
    const shows = showsOn(dateKey);
    const totalSeats = shows.reduce((s, x) => s + x.seats, 0);
    const overlaps = overlapPairs(shows).length;
    const bonus = overlapBonus(overlaps);
    const lv = state.data.live;
    if (dateKey === lv.date && lv.src === 'live' && Number.isFinite(lv.realtime_parked) && lv.capacity) {
      const pct = Math.min(100, Math.round((lv.realtime_parked / lv.capacity) * 100));
      return { pct, kind: 'live', totalSeats, shows, overlaps, bonus: 0 };
    }
    const off = officialFor(dateKey);
    if (off) return { pct: Math.max(...off.map(o => o.pct)), kind: 'official', totalSeats, shows, overlaps, bonus: 0 };
    const base = totalSeats ? Math.round(12 + 74 * (totalSeats / 15000)) : 12;
    const pct = Math.min(95, base + bonus);
    // 표시용: 상한(95%)에 막혀 실제로 더해진 가중만 보고한다
    const applied = pct - Math.min(95, base);
    return { pct, kind: 'model', totalSeats, shows, overlaps, bonus: applied };
  }

  /* 기상청 한파주의보 발표기준 (10월~4월)
     https://www.weather.go.kr/w/forecast/guide/standard.do
     ① 아침 최저기온이 전날보다 10℃ 이상 하강하여 3℃ 이하이면서 평년값보다 3℃ 이상 낮을 때
     ② 아침 최저기온 -12℃ 이하가 2일 이상 지속될 때
     평년값 자료가 없어 ①의 평년 대비 조건은 적용하지 못한다(전날 대비 하강·3℃ 이하만 판정).
     예보(일 최저)와 실시간(Open-Meteo 일 최저) 모두 이 함수 하나로 판정한다. */
  const COLD_RULE = { drop: 10, dropMax: 3, low: -12 };
  function coldWaveOf(dateKey, prevLow, low, nextLow) {
    const mon = +dateKey.slice(5, 7);
    if (low == null || !(mon >= 10 || mon <= 4)) return null;
    if (prevLow != null && prevLow - low >= COLD_RULE.drop && low <= COLD_RULE.dropMax) return 'drop';
    if (low <= COLD_RULE.low
      && ((prevLow != null && prevLow <= COLD_RULE.low) || (nextLow != null && nextLow <= COLD_RULE.low))) return 'persist';
    return null;
  }
  const shiftDay = (dateKey, n) => {
    const d = new Date(dateKey + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  function forecastLow(dateKey) {
    const d = state.data.weather.days.find(x => x.date === dateKey);
    return d ? d.low_c : null;
  }

  function wxModeFor(dateKey) {
    if (state.wxSel !== 'auto') return state.wxSel;   // 시뮬레이션 버튼은 위험도 계산에도 반영
    // 오늘 날짜는 실시간 관측(강수·한파)을 먼저 반영한다.
    if (dateKey === TODAY && state.wxSel === 'auto' && state.wxLive.mode) return state.wxLive.mode;
    const d = state.data.weather.days.find(x => x.date === dateKey);
    if (!d) return 'clear';
    if (d.precipitation_chance >= 60) return 'rain';
    if (d.high_c >= 33) return 'heat';
    if (coldWaveOf(dateKey, forecastLow(shiftDay(dateKey, -1)), d.low_c, forecastLow(shiftDay(dateKey, 1)))) return 'cold';
    return 'clear';
  }

  /* 한파 정보 — 오늘은 실시간(기상청 → Open-Meteo) 일 최저기온, 다른 날은 예보 일 최저기온을
     같은 기준(coldWaveOf)으로 판정해 첫 화면·상세 화면 경보 문구에 쓴다. */
  const n1 = x => String(+Number(x).toFixed(1));
  function coldInfo(dk) {
    if (state.wxSel !== 'auto') return state.wxSel === 'cold' ? { src: 'sim', det: '시연 조건' } : null;
    let lows, src;
    const l = state.wxLive;
    if (dk === TODAY && l.status === 'live' && l.mode) {
      if (l.mode !== 'cold') return null;
      lows = l.lows || {}; src = 'live';
    } else {
      if (wxModeFor(dk) !== 'cold') return null;
      lows = { prev: forecastLow(shiftDay(dk, -1)), today: forecastLow(dk), next: forecastLow(shiftDay(dk, 1)) };
      src = 'forecast';
    }
    const kind = coldWaveOf(dk, lows.prev, lows.today, lows.next);
    if (!kind) return null;
    const why = kind === 'drop' ? `전날보다 ${n1(lows.prev - lows.today)}℃ 내려감` : '-12℃ 이하 이틀 이상';
    return { src, low: lows.today, det: `최저 ${n1(lows.today)}℃ · ${why}` };
  }

  function riskFor(dateKey) {
    const occ = occupancyFor(dateKey);
    const mode = wxModeFor(dateKey);
    const g = gradeOf(occ.pct);
    // 우천은 모든 이용자, 폭염·한파는 교통약자(휠체어·유모차·고령자) 모드에서 1단계 상향
    const weak = state.persona !== 'general';
    const adj = (mode === 'rain' || ((mode === 'heat' || mode === 'cold') && weak)) ? 1 : 0;
    const order = ['safe', 'caution', 'busy', 'danger'];
    const gAdj = adj ? state.data.model.grade_thresholds.find(t => t.key === order[Math.min(3, order.indexOf(g.key) + adj)]) : g;
    return { occ, mode, grade: g, gradeAdj: gAdj, adj };
  }

  /* 30분 단위 혼잡 곡선 (모델) */
  function timeline(dateKey) {
    const shows = showsOn(dateKey);
    const slots = [];
    for (let m = 8 * 60; m <= 23 * 60 + 30; m += 30) slots.push(m);
    const vals = slots.map(m => {
      let demand = 1500;
      shows.forEach(s => {
        const st = toMin(s.start), en = st + s.dur;
        let w = 0;
        if (m >= st - 150 && m < st - 120) w = 0.4;
        else if (m >= st - 120 && m <= st - 20) w = 1.0;
        else if (m > st - 20 && m < st) w = 0.85;
        else if (m >= st && m <= en - 20) w = 0.45;
        else if (m > en - 20 && m <= en + 15) w = 0.95;
        else if (m > en + 15 && m <= en + 60) w = 0.8;
        else if (m > en + 60 && m <= en + 90) w = 0.2;
        demand += s.seats * w;
      });
      return Math.round(12 + 74 * (demand / 15000));
    });
    // 동시공연 가중 — 대표 점유율과 같은 값(겹침 1건 +6%p, 2건 이상 +12%p)을
    // 실제로 입·퇴장이 맞물리는 충돌 구간(conflictBands)에 해당하는 30분 칸에만 더한다.
    // 공식 예상값이 있는 날은 대표 점유율에도 가중을 넣지 않으므로 차트에서도 뺀다.
    const bonus = officialFor(dateKey) ? 0 : overlapBonus(overlapPairs(shows).length);
    const bands = bonus ? conflictBands(shows) : [];
    const boosted = slots.map(m => bands.some(([s0, e0]) => m < e0 && m + 30 > s0));
    const base = vals.map(v => Math.max(8, Math.min(98, v)));
    const out = vals.map((v, i) => Math.max(8, Math.min(98, v + (boosted[i] ? bonus : 0))));
    const raised = out.some((v, i) => v > base[i]);
    const anyBoost = boosted.some(Boolean);
    return { slots, vals: out, shows, bonus, bands: anyBoost ? bands : [], boosted, raised };
  }

  /* ─────────────────────────────── 공통 */
  function upcomingDates() {
    const set = new Set();
    state.data.events.forEach(ev => Object.keys(ev.dates).forEach(d => { if (d >= TODAY) set.add(d); }));
    return [...set].sort();
  }

  function venueOf(ev) {
    return state.data.venues.find(v => v.key === (ev && ev.venue_key)) || state.data.venues[0];
  }

  function venueForDate(dateKey) {
    const m = mainShow(dateKey);
    return m ? venueOf(m.ev) : state.data.venues[0];
  }

  // 좌석 몇 석당 주차 1면꼴이면 '가까운 주차장이 금방 찬다'고 볼지(서비스 기준값, 공식 수치 아님).
  const LOT_CROWD_RATIO = 20;

  function lotIdOf(text) {
    const m = String(text || '').match(/P\d+[A-B]?/);
    return m ? m[0] : null;
  }

  /* ─────────────────────────────── 탭 */
  function setTab(tab, opts = {}) {
    if (!TABS.includes(tab)) tab = 'today';
    closeSheet(false);
    state.tab = tab;
    TABS.forEach(k => {
      const v = document.getElementById('view-' + k);
      if (v) v.hidden = k !== tab;
    });
    $$('[data-tab-link]').forEach(b => {
      if (b.dataset.tabLink === tab || (tab === 'detail' && b.classList.contains('tab-btn') && b.dataset.tabLink === 'today')) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    if (tab === 'map') {
      // 실지도는 '안전지도' 탭을 처음 열 때 내려받는다(첫 화면이 느려지지 않게).
      const fresh = !LM;
      if (state.mapMode === 'real' && !LM_FAIL) {
        ensureRealMap().then(ok => {
          if (!ok) { state.mapMode = 'sketch'; syncMapMode(); return; }
          syncMapMode();
          if (fresh) fitMapView();
          renderRealMap();
        });
      } else {
        syncMapMode();
      }
    }
    if (!opts.silent) {
      // 처음 열 때만 replace, 이후 이동은 push 해서 뒤로가기가 앞 화면으로 돌아가게 한다.
      if (opts.push && location.hash !== '#' + tab) history.pushState(null, '', '#' + tab);
      else history.replaceState(null, '', '#' + tab);
      window.scrollTo({ top: 0 });
    }
    if (opts.focus) {
      const h1 = document.querySelector(`#view-${tab} h1`);
      if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
    }
  }

  function wireTabs() {
    $$('[data-tab-link]').forEach(b => {
      b.addEventListener('click', e => {
        e.preventDefault();
        if (b.dataset.mapsel) { // 오늘 화면 '주차장 위치 지도로 보기' → 지도에서 해당 주차장을 바로 골라 둔다
          const [kind, id] = b.dataset.mapsel.split(':');
          state.mapSel = { kind, id };
          renderMap(); renderDetail();
        }
        setTab(b.dataset.tabLink, { push: true, focus: true });
        const tgt = b.dataset.scroll && document.getElementById(b.dataset.scroll);
        if (tgt && !tgt.hidden) {
          if (tgt.tagName === 'DETAILS') tgt.open = true;
          setTimeout(() => tgt.scrollIntoView({ block: 'start' }), 0);
        }
      });
    });
    // 뒤로·앞으로 가기, 동적으로 그린 링크(#sources 등). 화면 이름이 아닌 해시(#main 건너뛰기 등)는 그대로 둔다.
    const onHash = () => {
      const h = (location.hash || '#today').slice(1);
      if (!TABS.includes(h)) {
        if (h === 'main') $('#main').focus();
        return;
      }
      if (h === state.tab) return;
      setTab(h, { silent: true, focus: true });
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
  }

  /* ─────────────────────────────── 오늘 */
  const PERSONA_LABEL = { general: '일반', wheel: '휠체어', stroller: '유모차', senior: '고령자' };
  const ICON = {
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    route: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="6" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.4 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    park: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 16.5v-9h3a2.6 2.6 0 0 1 0 5.2h-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bag: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="8" width="15" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    wheel: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="4.6" r="1.8" fill="currentColor"/><path d="M11 8v5.5h5.2l2.3 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.2 11.2a5 5 0 1 0 6.9 6.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    stroller: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h2.2l1.6 8.5h10.4a6 6 0 0 0-6-6H9.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.2 7.5V3.6a6 6 0 0 1 6 6v3.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="9" cy="18.5" r="1.9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="16.5" cy="18.5" r="1.9" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    senior: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="4.6" r="1.9" fill="currentColor"/><path d="M10 8.2 8.6 14l-2.4 6.2M9.4 11.5l3.2 2 1.6-1.6M10.2 14.5l2.4 5.7M16.6 12.6V20.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16.6 12.6a1.6 1.6 0 0 0-3.2 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    exit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l4-4-4-4M14 12H4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  /* 버튼 묶음을 다시 그린 뒤 키보드 포커스를 방금 누른 버튼으로 되돌린다. */
  const refocus = sel => { const el = $(sel); if (el) el.focus({ preventScroll: true }); };
  const gradeVars = key => `--gc:var(--${key});--gb:var(--${key}-b)`;
  const setGradeVars = (el, key) => {
    el.style.setProperty('--gc', `var(--${key})`);
    el.style.setProperty('--gb', `var(--${key}-b)`);
  };

  /* 동시 개최 충돌 구간 — 점유율 가중과 같은 규칙(overlapPairs)으로 겹친다고 판정된 공연 쌍에서
     실제 이동 시간대(입차: 시작 120분 전~시작, 퇴장: 종료~종료 45분 후)가 서로 겹치는 구간만 뽑는다. */
  const IN_MIN = 120, OUT_MIN = 45;
  const moveWindows = sh => {
    const st = toMin(sh.start), en = st + sh.dur;
    return [[st - IN_MIN, st], [en, en + OUT_MIN]];
  };
  function conflictBands(shows) {
    const bands = [];
    overlapPairs(shows).forEach(([a, b]) => {
      moveWindows(a).forEach(wa => moveWindows(b).forEach(wb => {
        const s0 = Math.max(wa[0], wb[0]), e0 = Math.min(wa[1], wb[1]);
        if (e0 > s0) bands.push([s0, e0]);
      }));
    });
    bands.sort((p, q) => p[0] - q[0]);
    const merged = [];
    bands.forEach(x => {
      const last = merged[merged.length - 1];
      if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
      else merged.push(x.slice());
    });
    return merged;
  }
  const bandTxt = x => `${fmtMin(x[0])}~${fmtMin(x[1])}`;

  function nextBusyDay(fromKey) {
    const dates = upcomingDates().filter(d => d > fromKey);
    for (const dk of dates) {
      const r = riskFor(dk);
      if (['busy', 'danger'].includes(r.gradeAdj.key)) return { dk, r };
    }
    return null;
  }

  function selectDate(dk) {
    state.dateKey = dk;
    renderToday();
    renderMap();
    renderDetail();
    renderCare();
    renderAed();
  }

  function renderCalendar() {
    const cells = [];
    for (let i = 0; i < 14; i++) cells.push(shiftDay(TODAY, i));
    $('#cal').innerHTML = cells.map(dk => {
      const r = riskFor(dk);
      const shows = r.occ.shows;
      const n = new Set(shows.map(s => s.ev.id)).size;
      const key = r.gradeAdj.key;
      const w = wd(dk);
      const cls = ['cal-day', n ? '' : 'is-none', dk === TODAY ? 'is-today' : '', (w === '토' || w === '일') ? 'is-wkend' : ''].join(' ');
      const pctTxt = n ? `${r.occ.pct}%` : '—';
      const label = `${md(dk)} ${w}요일${dk === TODAY ? ' 오늘' : ''}, ${n ? `공연 ${n}건, 예상 점유 ${r.occ.pct}%, ${GRADE_TEXT[key]}` : '공연 없음'}${n >= 2 ? ', 동시 개최' : ''}`;
      return `<button type="button" class="${cls}" data-dk="${dk}" style="${gradeVars(key)}" aria-pressed="${dk === state.dateKey}" aria-label="${esc(label)}">
        <span class="cal-wd">${w}</span><span class="cal-d">${md(dk)}</span>
        <span class="cal-n">${n ? `공연 ${n}` : '공연 없음'}</span>
        <span class="cal-pct">${pctTxt}</span>
        ${n >= 2 ? '<span class="cal-ov" aria-hidden="true">동시</span>' : ''}
      </button>`;
    }).join('');
    $$('#cal .cal-day').forEach(b => b.addEventListener('click', () => {
      selectDate(b.dataset.dk);
      refocus(`#cal [data-dk="${b.dataset.dk}"]`);
    }));
    const on = $('#cal [aria-pressed="true"]');
    if (on && on.scrollIntoView && !state.calScrolled) {
      const cal = $('#cal');
      cal.scrollLeft = Math.max(0, on.offsetLeft - cal.offsetLeft - 16);
      state.calScrolled = true;
    }
  }

  function renderWho() {
    const WHO_IC = { wheel: 'wheel', stroller: 'stroller', senior: 'senior' };
    $('#whoSeg').innerHTML = PERSONAS.map(x =>
      `<button type="button" data-p="${x.k}" aria-pressed="${state.persona === x.k}">${WHO_IC[x.k] ? ICON[WHO_IC[x.k]] : ''}${x.label}</button>`).join('');
    $$('#whoSeg button').forEach(b => b.onclick = () => {
      state.persona = b.dataset.p;
      renderToday();
      renderCare();
      refocus(`#whoSeg [data-p="${b.dataset.p}"]`);
      // 모바일: 동행 칩과 맞춤 안내가 한 화면에 들어오도록 칩 위치로 맞춘다.
      if (vw() <= 760) {
        const who = $('#whoSeg');
        const bar = $('.app-bar');
        const top = who.getBoundingClientRect().top + window.scrollY - (bar ? bar.offsetHeight : 56) - 8;
        window.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    });
  }

  function renderToday() {
    const d = state.data;
    const dateKey = state.dateKey;
    const risk = riskFor(dateKey);
    const shows = risk.occ.shows;
    const main = mainShow(dateKey);
    const wxDay = d.weather.days.find(x => x.date === dateKey);
    const g = risk.gradeAdj;
    const eventCount = new Set(shows.map(s => s.ev.id)).size;

    renderCalendar();

    // 전체 공연일 선택(2주 밖 날짜용)
    const sel = $('#daySelect');
    const dates = upcomingDates();
    if (!dates.includes(dateKey)) dates.unshift(dateKey);
    sel.innerHTML = dates.map(dt => {
      const n = new Set(showsOn(dt).map(s => s.ev.id)).size;
      const tail = dt === TODAY ? '오늘' : `공연 ${n}건`;
      return `<option value="${dt}"${dt === dateKey ? ' selected' : ''}>${md(dt)} (${wd(dt)}) · ${tail}</option>`;
    }).join('');

    // 경보 (동시 개최 + 실시간 기상 위험)
    const alerts = [];
    if (eventCount >= 2) {
      const first = shows[0];
      const lastEnd = Math.max(...shows.map(x => toMin(x.start) + x.dur));
      const seats = shows.reduce((s, x) => s + x.seats, 0);
      alerts.push(`${md(dateKey)}(${wd(dateKey)}) 공연 ${eventCount}건 동시 개최 · ${first.start}~${fmtMin(lastEnd)} 동안 총 ${nfmt(seats)}석 — 대중교통을 권장해요`);
    }
    const haz = liveHazard();
    if (haz) alerts.push(haz.headline);
    else {
      const ci = coldInfo(dateKey);
      if (ci && ci.src === 'forecast') alerts.push(`${md(dateKey)}(${wd(dateKey)}) 한파 예보(${ci.det}) — 기상청 한파주의보 기준 충족, 교통약자는 위험도 1단계 상향`);
    }
    const alertRow = $('#alertRow');
    alertRow.hidden = !alerts.length;
    alertRow.innerHTML = alerts.length ? `<ul>${alerts.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '';

    // 신호 카드
    const signal = $('#signal');
    setGradeVars(signal, g.key);
    setGradeVars($('#plan'), g.key);
    setGradeVars($('.why-card'), g.key);
    $('#lamp').dataset.g = g.key;
    $('#todayDate').textContent = `${+dateKey.slice(5, 7)}월 ${+dateKey.slice(8, 10)}일 ${wd(dateKey)}요일` + (dateKey === TODAY ? ' · 오늘' : '');
    $('#todayLive').innerHTML = liveBadgeHTML();
    $('#heroGrade').textContent = GRADE_TEXT[g.key] || g.label;
    $('#signalStatus').textContent = `${md(dateKey)} ${GRADE_TEXT[g.key] || g.label}, ${risk.occ.kind === 'live' ? '지금 주차 점유' : '예상 주차 점유'} ${risk.occ.pct}%`;
    $('#heroPct').innerHTML = `${risk.occ.kind === 'live' ? '지금 주차 점유' : '예상 주차 점유'} <b>${risk.occ.pct}%</b>`;
    const kind = $('#heroKind');
    kind.textContent = risk.occ.kind === 'official' ? '공식' : risk.occ.kind === 'live' ? '실측' : '추정';
    kind.className = 'tag' + (risk.occ.kind === 'official' ? ' t-official' : risk.occ.kind === 'live' ? ' t-live' : '');

    const evEl = $('#heroEvent');
    if (!main) {
      const nb = nextBusyDay(dateKey);
      evEl.innerHTML = (risk.adj
        ? `공연은 없지만 ${MODE_LABEL[risk.mode]} 영향으로 한 단계 높여 안내해요.`
        : g.key !== 'safe' && risk.occ.kind === 'live'
          ? `공연은 없지만 지금 주차장이 ${risk.occ.pct}% 찼어요.`
          : g.key !== 'safe'
            ? `공연은 없지만 예상 주차 점유가 ${risk.occ.pct}%예요.`
            : '예정된 공연이 없어 주차장이 여유로운 날이에요.')
        + (nb ? `<small>다음 혼잡일: <button type="button" class="link-btn" data-dk="${nb.dk}">${md(nb.dk)}(${wd(nb.dk)}) ${nb.r.occ.pct}% ${esc(GRADE_TEXT[nb.r.gradeAdj.key])} 보기 →</button></small>` : '');
      const lb = evEl.querySelector('.link-btn');
      if (lb) lb.onclick = () => selectDate(lb.dataset.dk);
    } else {
      const others = eventCount > 1 ? '' : `<small>${esc(venueOf(main.ev).name)} ${nfmt(main.seats)}석</small>`;
      evEl.innerHTML = `<span class="when">${main.start}</span>${esc(main.ev.title)}${others}`;
    }

    renderWho();

    // 이 등급이 나온 이유
    const why = [];
    const occ = risk.occ;
    if (occ.kind === 'live') {
      why.push(['지금 주차 점유 <span class="tag t-live">실측</span>', `<b>${occ.pct}%</b>`]);
      why.push(['동시공연 가중 (실측값이 있을 때 미적용)', '<b class="flat">—</b>']);
    } else if (occ.kind === 'official') {
      why.push(['KSPO 공식 예상 이용률 <span class="tag t-official">공식</span>', `<b>${occ.pct}%</b>`]);
      why.push(['동시공연 가중 (공식값이 있는 날은 미적용)', '<b class="flat">—</b>']);
    } else {
      const rawBase = occ.totalSeats ? Math.round(12 + 74 * (occ.totalSeats / 15000)) : 12;
      const capped = rawBase >= 95;
      why.push([shows.length ? `공연 ${eventCount}건 · 총 ${nfmt(occ.totalSeats)}석 규모` : '공연 없음 · 평상시 수요',
        capped ? '<b>95%</b>' : `<b>${rawBase}%</b>`]);
      const nominal = overlapBonus(occ.overlaps);
      why.push([occ.overlaps ? `동시 개최 겹침 ${occ.overlaps}건 (시작·종료 60분 이내)` : '동시 개최 겹침 없음',
        occ.bonus ? `<b class="up">+${occ.bonus}%p</b>`
          : (nominal ? `<b class="flat">+${nominal}%p · 상한 95%</b>` : '<b class="flat">+0</b>')]);
    }
    // '맑음'은 하늘 상태가 아니라 '특이 기상 없음' 조건이라, 날씨 카드(흐림 등)와 헷갈리지 않게 따로 적는다.
    const mLabel = risk.mode === 'clear' || !MODE_LABEL[risk.mode] ? '특이 기상 없음' : `날씨 ${MODE_LABEL[risk.mode]}`;
    const wxSrc = state.wxSel !== 'auto' ? '시뮬레이션' : (dateKey === TODAY && state.wxLive.mode ? '실시간' : (wxDay ? '예보' : '예보 없음'));
    const weak = state.persona !== 'general';
    let wxEff;
    if (risk.mode === 'rain') wxEff = '<b class="up">+1단계</b>';
    else if (risk.mode === 'heat' || risk.mode === 'cold') wxEff = weak ? '<b class="up">+1단계</b>' : '<b class="flat">교통약자만 +1</b>';
    else wxEff = weak ? '<b class="flat">영향 없음 · 폭염·한파 때 +1</b>' : '<b class="flat">영향 없음</b>';
    if (risk.adj && risk.grade.key === 'danger') wxEff = '<b class="flat">최고 단계 유지</b>';
    why.push([`${mLabel} (${wxSrc}) · 동행 ${PERSONA_LABEL[state.persona]}`, wxEff]);
    $('#whyList').innerHTML = why.map(([k, v]) => `<li><span>${k}</span>${v}</li>`).join('')
      + `<li class="why-sum"><span>최종 신호</span><b>${esc(GRADE_TEXT[g.key])}</b></li>`;

    renderPlan(risk, main, shows);

    // 지금 확인한 수치
    const live = d.live;
    const realPct = Math.min(100, Math.round((live.realtime_parked / live.capacity) * 1000) / 10);   // 집계가 정원을 넘으면 100%(만차)로 표시
    const capTxt = live.realtime_parked > live.capacity ? `${nfmt(live.capacity)}면 넘게 집계(만차)` : `${nfmt(live.capacity)}면 중 ${realPct}%`;
    // 실측 주차 대수는 '오늘'을 볼 때, 최근(48시간 안)에 받은 값일 때만 보여 준다.
    // 다른 날짜에 오늘 대수를 붙이거나, 며칠 지난 스냅샷을 지금 값처럼 보이지 않게.
    const facts = dateKey === TODAY && (live.src === 'live' || live.src === 'recent')
      ? [{ k: `주차 현황 <span class="tag ${live.src === 'live' ? 't-live">실시간' : 't-real">실측'}</span>`, v: `${nfmt(live.realtime_parked)}<small>대</small>`, s: `${capTxt} · 최종 업데이트 ${updOf(live.at)}` }]
      : [];
    $('#facts').hidden = !facts.length;
    $('#facts').innerHTML = facts.map(f => `<div class="fact"><span class="fact-k">${f.k}</span><span class="fact-v">${f.v}</span><span class="fact-s">${esc(f.s)}</span></div>`).join('');

    renderGantt(shows);
    renderChart(risk, main, shows);
    renderSums();
    renderBrief();
  }


  /* '오늘' 첫 화면: 신호·날씨·주차·AED·지하철을 한 줄씩 요약. 값은 아래 상세 화면과 같은 계산을 그대로 쓴다. */
  /* 비 올 가능성이 큰 시간 중 '처음 이어지는 구간'만 돌려준다(떨어진 시간을 한 구간으로 합치지 않기 위해). */
  function rainRun(dk) {
    if (dk !== TODAY || state.wxLive.status !== 'live') return [];
    const wet = h => (h.mm || 0) > 0 || (h.p || 0) >= 60;
    const hs = state.wxLive.hours.filter(h => h.t.slice(0, 10) === dk);
    const i = hs.findIndex(wet);
    if (i < 0) return [];
    const run = [hs[i]];
    for (let k = i + 1; k < hs.length && wet(hs[k]) && +hs[k].t.slice(11, 13) === +hs[k - 1].t.slice(11, 13) + 1; k++) run.push(hs[k]);
    return run;
  }

  function renderBrief() {
    if (!$('#brief') || !state.data) return;
    if (!state.aed) { $('#bAedS').textContent = 'AED 위치는 긴급연락에서 확인'; $('#bAedV').textContent = ''; }
    const d = state.data, dk = state.dateKey;
    const risk = riskFor(dk), g = risk.gradeAdj, main = mainShow(dk);
    const wxDay = d.weather.days.find(x => x.date === dk);
    setGradeVars($('#brief'), g.key);
    $('#briefLamp').dataset.g = g.key;
    $('#briefDate').textContent = `${+dk.slice(5, 7)}월 ${+dk.slice(8, 10)}일 ${wd(dk)}요일` + (dk === TODAY ? ' · 오늘' : '');   // 시각은 각 카드의 '최종 업데이트'에만(시각이 두 군데면 헷갈림)
    $('#briefGrade').textContent = GRADE_TEXT[g.key] || g.label;
    $('#briefSub').textContent = main
      ? `${main.start} ${main.ev.title}`
      : (risk.adj ? `공연은 없지만 ${MODE_LABEL[risk.mode]} 영향으로 한 단계 높여 안내해요. 예상 주차 점유 ${risk.occ.pct}%`
        : (g.key === 'safe' ? '예정된 공연이 없어 주차장이 여유로운 날이에요.'
          : risk.occ.kind === 'live' ? `공연은 없지만 지금 주차장이 ${risk.occ.pct}% 찼어요.`
            : `예상 주차 점유 ${risk.occ.pct}%`));
    if (main) {
      const hm = fmtMin(((toMin(main.start) - GRADE_X[g.key]) % 1440 + 1440) % 1440);
      $('#briefGo').textContent = `추천: ${hm}까지 도착 (공연 ${GRADE_X[g.key]}분 전)`;
    }

    // 한파 경보 — 첫 화면에서도 바로 보이게 (실시간·예보·시연 모두)
    const ci = coldInfo(dk);
    // 추천 문구는 경고와 어긋나지 않게: 한파면 '언제 와도 여유' 대신 옷차림·낮 시간 안내
    if (!main) {
      $('#briefGo').textContent = ci ? '추천: 따뜻하게 입고, 기온이 오르는 낮 시간에 오세요'
        : g.key === 'safe' ? '추천: 언제 와도 여유로워요' : '추천: 이동 시간을 넉넉히 잡으세요';
    }
    const warn = $('#briefWarn');
    if (warn) {
      warn.hidden = !ci;
      warn.textContent = !ci ? ''
        : ci.src === 'sim' ? '한파 시연 중 — 휠체어·유모차·어르신은 혼잡 신호를 한 단계 높여 안내해요.'
          : `한파 주의 — ${dk === TODAY ? '오늘' : '이 날'} ${ci.det}. 휠체어·유모차·어르신은 혼잡 신호를 한 단계 높여 안내해요.`;
    }


    // 날씨
    const lc = dk === TODAY ? liveNow() : null;
    let wxS = '예보 없음', wxV = '—';
    const hrs = rainRun(dk);
    if (lc) {
      wxV = `${Math.round(lc.temperature_2m)}°`;
      wxS = condShort(wmoCond(lc.weather_code)) + (hrs.length ? ` · ${+hrs[0].t.slice(11, 13)}~${+hrs[hrs.length - 1].t.slice(11, 13) + 1}시 비 가능` : '');
    } else if (wxDay) {
      wxV = `${wxDay.high_c}°`;
      wxS = `${condShort(wxDay.condition)} · 비 올 확률 ${wxDay.precipitation_chance}%`;
    }
    if (ci) wxS += ' · 한파 주의';
    $('#bWxS').textContent = wxS; $('#bWxV').textContent = wxV;

    // 주차: 오늘은 실측값(동2문·남2문·북2문 합계), 다른 날짜는 예측값. 공연일엔 가장 붐비는 시간을 덧붙인다.
    let busyTxt = '';
    if (main) {
      const { slots, vals } = timeline(dk);
      const peak = Math.max(...vals);
      const si = vals.findIndex(v => v >= peak - 4);
      let ei = si;
      for (let i = si; i < vals.length; i++) if (vals[i] >= peak - 4) ei = i;
      busyTxt = ` · ${fmtMin(slots[si])}~${fmtMin(slots[ei] + 30)} 가장 붐빔`;
    }
    const pv = $('#bParkV');
    pv.className = 'bv num';
    const lv = d.live;
    const lvFresh = lv && lv.capacity && (lv.src === 'live' || lv.src === 'recent');
    // 다른 날짜, 또는 오늘이라도 실측이 오래된 스냅샷뿐이면 예측값을 보여 준다(며칠 전 대수를 '오늘'처럼 보이지 않게)
    if (dk !== TODAY || !lvFresh) {
      $('#bParkS').textContent = '예상 최대 점유' + (busyTxt || ' · 공연 없음');
      pv.textContent = `${risk.occ.pct}%`;
      pv.className += ' is-' + gradeOf(risk.occ.pct).key;
    } else if (lv && lv.capacity) {
      const pct = Math.min(100, Math.round((lv.realtime_parked / lv.capacity) * 100));   // 정원 초과 집계는 100%로
      const isLive = lv.src === 'live' || lv.src === 'recent';   // 최근 받은 값은 받은 시각과 함께
      const upd = isLive ? `최종 업데이트 ${updOf(lv.at)}${lv.src === 'recent' ? ' · 갱신 늦음' : ''}` : `${md(lv.date)} 수집`;
      $('#bParkS').innerHTML = esc((lv.realtime_parked > lv.capacity ? `만차(${nfmt(lv.realtime_parked)}대 집계)` : `${nfmt(lv.realtime_parked)} / ${nfmt(lv.capacity)}면`) + busyTxt)
        + `<span class="bupd${lv.src === 'recent' ? ' is-old' : ''}">${esc(upd)}</span>`;
      pv.textContent = `${pct}%`;
      pv.className += ' is-' + gradeOf(pct).key;  // 등급 색을 숫자에도(실시간·수집값 모두)
    } else {
      $('#bParkS').textContent = '주차 정보 없음' + busyTxt; pv.textContent = '—';
    }

    // 가까운 AED (공원 중심 기준 가장 가까운 등록분)
    const a = state.aed;
    const near = a && Array.isArray(a.items) ? a.items.filter(it => /한국체육산업개발/.test(it.org) && it.dist_m != null).sort((p, q) => p.dist_m - q.dist_m)[0] : null;
    $('#bAedS').textContent = near ? `공원 중심에서 가까운 곳 · ${near.place.replace(/\s+/g, ' ')}` : 'AED 위치는 긴급연락에서 확인';
    $('#bAedV').textContent = near ? `${nfmt(near.dist_m)}m` : '';

    renderTransit(main);
  }

  /* 오늘 화면 지하철·버스 줄 — appdata.access(공식 안내)와 data/subway.json(서울교통공사)만 쓴다.
     실시간 도착 시각은 연결된 데이터가 없어 보여 주지 않는다. */
  function renderTransit(main) {
    if (!$('#trSubS')) return;
    const tr = (state.data.access || {}).transit || {};
    const sub0 = (tr.subway || [])[0] || '';
    const m = sub0.match(/(\d+번 출구)/);
    const walk = ((state.data.access.routes || []).find(r => /지하철/.test(r.title)) || {}).steps || [];
    const walkTxt = (walk[1] || '').replace('공원 진입 후 도보', '걸어서');
    const exitNo = state.subway ? ((state.subway.elevators || []).find(e => e.vcntEntrcNo && e.vcntEntrcNo !== '내부') || {}).vcntEntrcNo : null;
    $('#trSubS').textContent = [m && m[1], walkTxt, exitNo && `엘리베이터 ${exitNo}번 출입구`].filter(Boolean).join(' · ');
    // 버스: 오늘 공연장 출입문과 같은 이름의 정류장을 먼저, 없으면 첫 번째(동2문)
    const buses = tr.bus || [];
    const vgates = main ? ((state.data.venues.find(v => v.key === main.ev.venue_key) || {}).gates || []) : [];
    const bus = buses.find(b => vgates.some(gn => b.gate.startsWith(gn))) || buses[0];
    if (bus) {
      $('#trBusV').textContent = `버스 ${bus.gate} 정류장`;
      $('#trBusS').textContent = bus.lines.replace('공항 ', '공항 ').split(' / ').join(' · ');
    }
  }

  /* 모바일 '오늘' 화면: 아래 보조 카드 4개를 한 줄 요약으로 보여주고, 누르면 아래에서 시트로 연다.
     PC(넓은 화면)에서는 요약 줄이 숨겨지고 카드가 그대로 보인다(CSS 미디어 쿼리). */
  function renderSums() {
    if (!$('#sumList')) return;
    const t = sel => ($(sel) ? $(sel).textContent.replace(/\s+/g, ' ').trim() : '');
    const nowEl = $('#wxNow');
    const sky = nowEl && nowEl.firstChild && nowEl.firstChild.nodeType === 3 ? nowEl.firstChild.textContent.trim() : '';
    const g1 = t('#wxGuide li');
    $('#sumWx').textContent = [sky, g1].filter(Boolean).join(' · ') || '날씨와 비·더위 대비 동선';
    const gs = t('#ganttSub');
    const hot = /^충돌/.test(gs);
    $('#sumGantt').textContent = hot ? gs.split(' · ')[0] : ($('#gantt .gantt-empty') ? '이 날은 공연이 없어요' : '입·출차가 겹치는 시간 없음');
    $('#sumGantt').closest('.sum-row').classList.toggle('hot', hot);
    $('#sumChart').textContent = t('#chartConcl').split('. ')[0].replace(/\.$/, '') || '이 날은 공연이 없어요';
    const fin = t('#whyList .why-sum b');
    const first = $('#whyList li span') ? $('#whyList li span').textContent.trim() : '';
    $('#sumWhy').textContent = [fin && `최종 ${fin}`, first].filter(Boolean).join(' · ');
  }

  let sheetEl = null, sheetFrom = null;
  function openSheet(id, from) {
    const el = document.getElementById(id);
    if (!el) return;
    closeSheet(false);
    sheetEl = el; sheetFrom = from || document.activeElement;
    let x = el.querySelector(':scope > .sheet-x');
    if (!x) {
      x = document.createElement('button');
      x.type = 'button'; x.className = 'sheet-x'; x.setAttribute('aria-label', '닫기'); x.textContent = '×';
      x.onclick = () => closeSheet();
      el.prepend(x);
    }
    el.classList.add('is-sheet');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.scrollTop = 0;
    $('#sheetBg').hidden = false;
    document.documentElement.classList.add('sheet-open');
    x.focus();
  }
  function closeSheet(restore = true) {
    if (!sheetEl) return;
    sheetEl.classList.remove('is-sheet');
    sheetEl.removeAttribute('role');
    sheetEl.removeAttribute('aria-modal');
    $('#sheetBg').hidden = true;
    document.documentElement.classList.remove('sheet-open');
    const from = sheetFrom;
    sheetEl = null; sheetFrom = null;
    if (restore && from && from.isConnected) from.focus();
  }
  const sumVisible = () => !!$('#sumList') && getComputedStyle($('#sumList')).display !== 'none';

  function renderPlan(risk, main, shows) {
    const g = risk.gradeAdj;
    const v = venueForDate(state.dateKey);
    const lotId = lotIdOf(v.nearest_parking) || 'P5';
    const cap = lotCapacity(lotId);
    const walk = (String(v.nearest_parking).match(/도보\s*[0-9~]+분/) || [])[0] || '도보 5분 내외';
    const gate = (v.gates || [])[0] || '남2문';
    const p = state.persona;
    const items = [];
    // 공연 규모 대비 가장 가까운 주차장 면수(공식 '주차 안내'의 시설별 가능 주차대수 기준).
    // 좌석 수가 면수의 LOT_CROWD_RATIO배 이상이면 '금방 찬다'고 안내한다.
    const seats = main && main.ev ? Number(main.ev.seats) || 0 : 0;
    const ratio = seats && cap ? seats / cap : 0;
    const lotTight = ratio >= LOT_CROWD_RATIO;
    const lotFact = ratio ? `${nfmt(seats)}석 공연에 ${lotId} ${nfmt(cap)}면 — 좌석 ${nfmt(Math.round(ratio))}석당 1면꼴` : '';

    // 1. 도착
    if (main) {
      const before = GRADE_X[g.key];
      const hm = fmtMin(((toMin(main.start) - before) % 1440 + 1440) % 1440);
      items.push({ ic: 'clock', k: '도착', v: `<em>${hm}</em>까지 도착하세요`, s: `공연 ${before}분 전 · ${main.start} 시작${risk.adj && risk.grade.key !== 'danger' ? ` · ${MODE_LABEL[risk.mode]} 반영` : ''}` });
    } else {
      items.push(risk.adj
        ? { ic: 'clock', k: '도착', v: `공연은 없지만 ${MODE_LABEL[risk.mode]} 주의`, s: '이동 시간을 넉넉히 잡고 실내 대기 장소를 확인하세요' }
        : { ic: 'clock', k: '도착', v: '언제 와도 여유로워요', s: '이 날은 예정된 공연이 없어요' });
    }

    // 2. 이동·주차 — 교통약자(휠체어·유모차·고령자)는 맞춤 안내 2줄로 바꾼다.
    //    시설·요금 문구는 맞춤·기상 탭(renderPersona)과 같은 공식 안내(FAQ·주차 안내) 기준, 대기 장소는 대피·쉼터 데이터 기준.
    const care = {
      wheel: {
        label: '휠체어 이용자', ic: 'wheel',
        items: [
          { ic: 'route', k: '진입로', v: '동2문 휠체어 진입로로 들어오세요', s: '만남의 광장 방면 · 동2문 → 그래피티의 벽 주차장 → 올림픽공원역 쪽 경사로' },
          { ic: 'park', k: '주차 · 혜택', v: '장애인 주차구역 · 주차요금 <em>50%</em>', s: '장애인 복지카드 제시 · 주차구역 위치는 각 주차장 안내문 확인' },
        ],
        note: '공원 안 엘리베이터 정보는 공식 안내에 없어요. 휠체어 지정석은 현장 안내원에게 요청하세요.',
      },
      stroller: {
        label: '유모차 동반', ic: 'stroller',
        items: [
          { ic: 'park', k: '주차', v: '지하 연결 주차장 <em>P2</em>(올림픽홀 지하)', s: '소마미술관 지하 · 서2문 지하주차장도 가능 — 비·추위에 유리' },
          { ic: 'bag', k: '보관', v: '물품보관소 공연 <em>1시간 전</em>부터', s: '메인로비·객석 1층 · 종료 30분 후까지 운영' },
        ],
        note: '유아 놀이방은 운영하지 않고, 수유실은 공식 안내가 없어요.',
      },
      senior: {
        label: '고령자 동반', ic: 'senior',
        items: [
          { ic: 'park', k: '주차', v: `<em>${esc(lotId)}</em> 주차 후 ${esc(walk)}`, s: lotTight ? `가장 가까운 주차장(${nfmt(cap)}면)이지만 ${nfmt(seats)}석 공연이라 금방 차요 — 일찍 오세요 · ${gate} 방면` : `공연장에서 가장 가까운 주차장${cap ? ` (${nfmt(cap)}면)` : ''} · ${gate} 방면` },
          { ic: 'bag', k: '혜택 · 도움', v: '해당 시 국가유공자·보훈대상자 주차 <em>50%</em>', s: '휠체어 대여 등 편의 제공 여부는 안내센터에 확인' },
        ],
        note: '오래 걷기 힘들면 공연장 로비·카페에서 대기하세요.',
      },
    }[p];
    if (care && (p === 'wheel' || p === 'stroller')) {
      const doors = subwayElevDoors();
      if (doors.length) {
        const txt = doors.map(d => `${(SUBWAY_DIR[d.dir] || {}).train || esc(d.dir) + ' 방면'} <em>${esc(d.door)}</em>`).join(' · ');
        const exitNo = ((state.subway.elevators || []).find(e => e.vcntEntrcNo && e.vcntEntrcNo !== '내부') || {}).vcntEntrcNo;
        care.items = care.items.concat({ ic: 'route', k: '지하철', v: `5호선 엘리베이터 앞 문: ${txt}`, s: `올림픽공원역 승강장 엘리베이터와 가장 가까운 하차 문${exitNo ? ` · 5호선 기준 지상 엘리베이터는 ${exitNo}번 출입구` : ''} · 안전지도 아래 안내 참고` });
        if (p === 'wheel') care.note = '휠체어 지정석은 현장 안내원에게 요청하세요. 9호선 승강장 엘리베이터 위치는 데이터에 없어요.';
      }
    }
    if (care) {
      const busyDay = main && (g.key === 'danger' || g.key === 'busy');
      care.items.forEach(it => {
        let sub = it.s;
        // 우천: 주차 항목에 지하주차장 안내를 덧붙인다(유모차는 이미 지하주차장을 권하므로 생략).
        if (it.ic === 'park' && risk.mode === 'rain' && p !== 'stroller') sub += ' · 비 오면 지하주차장(P2·소마미술관 지하)도 고려, 20분 일찍';
        // 혼잡·매우 혼잡일: 주차 항목에 만차 경고를 붙인다(일반 안내의 '만차 가능성 높음'과 같은 판단).
        if (it.ic === 'park' && busyDay && !(lotTight && p === 'senior')) sub += ' · 만차 가능성 높음 — 일찍 도착하세요';
        items.push({ ...it, s: sub, care: true });
      });
    } else if (risk.mode === 'rain') {
      items.push({ ic: 'route', k: '이동 · 우천', v: '지하주차장 먼저 (P2·소마미술관 지하)', s: '실내로 바로 이어져요 · 입차 지연 감안해 20분 일찍' });
    } else if (main && (g.key === 'danger' || g.key === 'busy')) {
      items.push({ ic: 'route', k: '이동', v: '지하철 5·9호선 올림픽공원역', s: `3번 출구 → ${v.name} 도보 10분 · ${lotTight ? `가까운 ${lotId} 주차장(${nfmt(cap)}면)은 ${nfmt(seats)}석 공연이라 만차 가능성 높음` : '주차장 만차 가능성 높음'}` });
    } else if (lotTight) {
      items.push({ ic: 'route', k: '주차 · 규모 주의', warn: true, v: `${lotId} 주차장은 금방 차요 — 대중교통을 권해요`, s: `${lotFact} · 차로 오면 일찍 도착 · ${v.name}까지 ${walk} · ${gate} 진입` });
    } else {
      items.push({ ic: 'route', k: '주차', v: `${lotId} 주차장${cap ? ` ${nfmt(cap)}면` : ''}`, s: `${v.name}까지 ${walk} · ${gate} 진입` });
    }

    // 3. 귀가
    const mainEnd = main ? toMin(main.start) + main.dur : null;
    const exitBand = main ? conflictBands(shows).find(x => x[0] < mainEnd + OUT_MIN && x[1] > mainEnd - 15) : null;
    if (exitBand) {
      items.push({ ic: 'exit', warn: true, k: '귀가 · 충돌 주의', v: `${bandTxt(exitBand)} 출구 혼잡`, s: `종료(${fmtMin(mainEnd)}) 시간이 다른 공연 입·퇴장과 겹쳐요 — 종료 직후 15분은 로비에서 대기 후 이동` });
    } else if (main) {
      items.push({ ic: 'exit', k: '귀가', v: `종료(${fmtMin(toMin(main.start) + main.dur)}) 후 15분 로비 대기`, s: '출구가 분산된 뒤 이동하면 안전해요' });
    } else {
      items.push({ ic: 'exit', k: '도움이 필요하면', v: '안내센터 02-2180-3564~5', s: '평화의 광장 · 유실물·시설 안내' });
    }

    // 교통약자 맞춤 강조: 배너 + 맞춤 항목 하이라이트 + 확인 안내
    const plan = $('#plan');
    plan.classList.toggle('is-persona', !!care);
    const banner = $('#personaBanner');
    banner.hidden = !care;
    const bannerHTML = care ? `<span class="pb-ic">${ICON[care.ic]}</span>
      <span class="pb-txt"><b>${care.label} 맞춤 동선 <span class="pb-grade">${esc(GRADE_TEXT[g.key])} ${risk.occ.pct}%</span></b>
      <small>${esc(care.note)}${risk.adj && risk.grade.key !== 'danger' ? ` ${{ rain: '비', heat: '폭염', cold: '한파' }[risk.mode] || '날씨'} 때문에 위험도를 한 단계 올렸어요.` : ''} 문의 <a href="tel:0221803564">안내센터 02-2180-3564~5</a></small></span>` : '';
    if (banner.innerHTML !== bannerHTML) banner.innerHTML = bannerHTML;
    $('#planTitle').textContent = care ? `${care.label}, 이렇게 오세요` : '이렇게 오세요';
    $('#planTitle').classList.toggle('sr-only', !!care);

    $('#planList').innerHTML = items.map(it => `<li class="${[it.warn ? 'is-warn' : '', it.care ? 'is-care' : ''].join(' ').trim()}">
      <span class="plan-ic">${ICON[it.ic]}</span>
      <div><p class="plan-k">${esc(it.k)}</p><p class="plan-v">${it.v}</p><p class="plan-s">${esc(it.s)}</p></div>
    </li>`).join('');
  }

  function renderGantt(shows) {
    const box = $('#gantt');
    if (!shows.length) {
      box.innerHTML = '<p class="gantt-empty">이 날은 공연이 없어요. 위 달력에서 <b>동시</b> 표시가 있는 날을 눌러 보세요.</p>';
      $('#ganttSub').textContent = '공연장별 입차·공연·퇴장이 겹치는 시간을 보여줘요';
      return;
    }
    const IN = IN_MIN, OUT = OUT_MIN;
    const t0 = Math.floor((Math.min(...shows.map(s => toMin(s.start))) - IN - 30) / 60) * 60;
    const t1 = Math.ceil((Math.max(...shows.map(s => toMin(s.start) + s.dur)) + OUT + 15) / 60) * 60;
    const span = t1 - t0;
    const pct = m => ((Math.max(t0, Math.min(t1, m)) - t0) / span * 100).toFixed(2);
    const wpct = (a, b) => (pct(b) - pct(a)).toFixed(2);
    const bands = conflictBands(shows);

    const rows = shows.map(s => {
      const st = toMin(s.start), en = st + s.dur;
      const name = venueOf(s.ev).name;
      return `<div class="g-row">
        <p class="g-name">${esc(name)}<small>${s.start} · ${nfmt(s.seats)}석</small></p>
        <div class="g-track" role="img" aria-label="${esc(name)} ${s.start} 시작, 입차 ${fmtMin(st - IN)}부터, 종료 ${fmtMin(en)}, 퇴장 ${fmtMin(en + OUT)}까지">
          <span class="g-seg in" style="left:${pct(st - IN)}%;width:${wpct(st - IN, st)}%"></span>
          <span class="g-seg show" style="left:${pct(st)}%;width:${wpct(st, en)}%">${esc(s.ev.title)}</span>
          <span class="g-seg out" style="left:${pct(en)}%;width:${wpct(en, en + OUT)}%"></span>
        </div>
      </div>`;
    }).join('');
    const hits = bands.map(b => `<span class="g-hit" style="left:${pct(b[0])}%;width:${wpct(b[0], b[1])}%"><span>충돌</span></span>`).join('');
    const narrow = box.clientWidth < 560;
    const step = narrow ? (span > 6 * 60 ? 180 : 120) : (span > 9 * 60 ? 120 : 60);
    let ax = '';
    for (let m = t0; m <= t1; m += step) {
      const edge = m === t0 ? 'transform:none' : (m + step > t1 ? 'transform:translateX(-100%)' : '');
      ax += `<span style="left:${pct(m)}%;${edge}">${pad(Math.floor(m / 60) % 24)}시</span>`;
    }

    box.style.setProperty('--cols', span / 60);
    box.innerHTML = `${bands.length ? '<div class="gantt-top"></div>' : ''}<div class="gantt-rows">${rows}<div class="g-hits" aria-hidden="true">${hits}</div></div>
      <div class="gantt-axis" aria-hidden="true"><span></span><div class="ax">${ax}</div></div>
      <p class="gantt-concl">${bands.length
        ? `<b>${bands.map(bandTxt).join(', ')}</b>에 한 공연의 입·퇴장과 다른 공연의 입·퇴장이 맞물려요. 기존 '주차장 예상 이용률' 화면은 공연 단위라 이 충돌이 보이지 않아요.`
        : (shows.length > 1 ? '같은 날 공연이 있지만 입·퇴장 시간은 60분 이상 떨어져 있어요.' : '이 날은 공연이 하나라 다른 공연과 동선이 겹치지 않아요.')}</p>`;
    $('#ganttSub').textContent = bands.length ? `충돌 시간대 ${bands.length}곳 (겹치는 공연 쌍 ${overlapPairs(shows).length}건) · 입차는 공연 2시간 전부터, 퇴장은 종료 후 45분` : '입차는 공연 2시간 전부터, 퇴장은 종료 후 45분으로 표시';
  }

  function renderChart(risk, main, shows) {
    const { slots, vals, bonus, bands, boosted, raised } = timeline(state.dateKey);
    const peak = Math.max(...vals);
    const off = officialFor(state.dateKey);

    if (!shows.length) {
      $('#chart').innerHTML = '<p class="chart-empty">공연이 없는 날이에요. 시간대별 예측은 공연 일정이 있는 날에 표시돼요.</p>';
      $('#chartConcl').innerHTML = '';
      return;
    }

    const bars = vals.map((v, i) => `<i class="g-${gradeOf(v).key}${v >= peak - 3 ? ' is-peak' : ''}${boosted[i] ? ' is-ov' : ''}" style="--v:${v}" title="${fmtMin(slots[i])} ${v}%${boosted[i] ? ` (동시공연 +${bonus}%p)` : ''}"></i>`).join('');
    const guides = [50, 70, 90].map(v => `<div class="chart-guide" style="bottom:${v}%"><span>${v}</span></div>`).join('');
    const axisLabels = { 9: '9시', 12: '12시', 15: '15시', 18: '18시', 21: '21시' };
    const axis = slots.map(m => `<span>${(m % 60 === 0 && axisLabels[m / 60]) || ''}</span>`).join('');
    const ref = off ? `<div class="chart-ref" style="--ref:${Math.max(...off.map(o => o.pct))}"><span>공식 예상 ${Math.max(...off.map(o => o.pct))}%</span></div>` : '';

    $('#chart').innerHTML = `<div class="chart-bars" role="img" aria-label="시간대별 예상 주차 점유율 막대 그래프, 최고 ${peak}%">
      ${guides}${bars}${ref}
    </div><div class="chart-axis" aria-hidden="true">${axis}</div>`;

    const startIdx = vals.findIndex(v => v >= peak - 4);
    let endIdx = startIdx;
    for (let i = startIdx; i < vals.length; i++) if (vals[i] >= peak - 4) endIdx = i;
    const t1 = fmtMin(slots[startIdx]), t2 = fmtMin(slots[endIdx] + 30);
    const minBefore = GRADE_X[risk.gradeAdj.key];
    const hm = fmtMin(((toMin(main.start) - minBefore) % 1440 + 1440) % 1440);
    const ovTxt = !bands.length ? ''
      : raised ? ` 공연끼리 입·퇴장이 겹치는 ${bands.map(bandTxt).join(', ')}에는 동시공연 가중 +${bonus}%p를 더했어요(빗금 막대, 최대 98%).`
        : ` 공연끼리 입·퇴장이 겹치는 ${bands.map(bandTxt).join(', ')}은 이미 최대치(98%)라 동시공연 가중을 더해도 그대로예요.`;
    const ovLegend = boosted.some(Boolean) ? '<p class="chart-legend"><i class="ov" aria-hidden="true"></i>빗금 막대 = 공연끼리 입·퇴장이 겹치는 시간</p>' : '';
    $('#chart').insertAdjacentHTML('beforeend', ovLegend);
    $('#chartConcl').innerHTML = `<b>${t1}~${t2}</b>에 가장 붐벼요. 공연 ${minBefore}분 전(${hm})까지 도착하세요.${ovTxt}`;
  }

  /* ─────────────────────────────── 안전지도
     공연장·역·호수 등은 OpenStreetMap(2026-11 조회) 좌표. 북2문·서1문·남2문은 공공자전거 대여소 좌표 기준 근사.
     est: true 는 공식 좌표를 확인하지 못한 추정 위치라 지도에는 그리지 않는다(데이터·안내 문구에는 남음).
     */
  const GEO = {
    venues: [
      { key: 'dome', id: 'KSPO DOME', lat: 37.51923, lon: 127.12747, lx: 92, ly: -6 },
      { key: 'arena', id: '라이브 아레나', lat: 37.51735, lon: 127.12640, lx: -112, ly: -14 },
      { key: 'woori', id: '우리금융아트홀', lat: 37.51673, lon: 127.12505, lx: -110, ly: 30 },
      { key: 'kart', id: 'K-아트홀', lat: 37.51649, lon: 127.12783, lx: 58, ly: -58 },
      { key: 'hall', id: '올림픽홀', lat: 37.51473, lon: 127.12759, lx: 82, ly: 8 },
      { key: 'muse', id: '뮤즈라이브', lat: 37.51473, lon: 127.12759, lx: 4, ly: 72, est: true, note: '올림픽홀 건물 안(추정)' },
    ],
    // 주차장 번호와 위치: P7만 OSM 번호와 공식 번호가 일치. 나머지는 공식 '인접 시설' 옆에 둔 추정 위치.
    lots: [
      { id: 'P5', lat: 37.5206, lon: 127.1270, est: true },
      { id: 'P4', lat: 37.5223, lon: 127.1284, est: true },
      { id: 'P6', lat: 37.5183, lon: 127.1255, est: true },
      { id: 'P7', lat: 37.51520, lon: 127.12557 },
      { id: 'P2', lat: 37.5139, lon: 127.1262, est: true },
      { id: 'P1', lat: 37.5156, lon: 127.1290, est: true },
      { id: 'P11', lat: 37.5133, lon: 127.1303, est: true },
    ],
    // 북2문·서1문·남2문: 서울시 공공자전거 대여소 이름·좌표 기준 근사. 나머지는 공식 안내문 기준 추정.
    gates: [
      { id: '북2문', lat: 37.5238, lon: 127.1278, ls: 'n' },
      { id: '서1문', lat: 37.52022, lon: 127.11457, ls: 'e' },
      { id: '남2문', lat: 37.51424, lon: 127.12307, ls: 's' },
      { id: '동2문', lat: 37.5168, lon: 127.1300, est: true, ls: 'e' },
      { id: '서2문', lat: 37.5226, lon: 127.1158, est: true, ls: 'e' },
      { id: '남3문', lat: 37.5146, lon: 127.1196, est: true, ls: 's' },
      { id: '남4문', lat: 37.5164, lon: 127.1170, est: true, ls: 'e' },
    ],
    stations: [
      { id: '올림픽공원역', line: '5·9', lat: 37.51615, lon: 127.13093, pos: 'br' },
      { id: '몽촌토성역', line: '8', lat: 37.51753, lon: 127.11267, pos: 'ar' },
      { id: '한성백제역', line: '9', lat: 37.51667, lon: 127.11621, pos: 'bl' },
    ],
    places: [
      { id: '88잔디마당', lat: 37.51897, lon: 127.12500, kind: 'lawn' },
      { id: '88호수', lat: 37.52225, lon: 127.12588, kind: 'lake' },
      { id: '몽촌호(몽촌해자)', lat: 37.52009, lon: 127.11804, kind: 'moat' },
      { id: '몽촌토성', lat: 37.52274, lon: 127.11871, kind: 'text' },
      { id: '평화의광장', lat: 37.51838, lon: 127.11571, kind: 'text', dy: -20 },
      { id: '소마미술관', lat: 37.51687, lon: 127.11805, kind: 'small', dy: -12 },
      { id: '한성백제박물관', lat: 37.51545, lon: 127.12072, kind: 'small' },
      { id: '장미광장', lat: 37.51291, lon: 127.12760, kind: 'small', dy: 30 },
    ],
    // 공원 경계: 출입문 위치를 이은 개략선(실측 경계 아님)
    outline: [[37.5229, 127.1146], [37.5243, 127.1200], [37.5243, 127.1272], [37.5233, 127.1300], [37.5174, 127.1307],
      [37.5129, 127.1292], [37.5126, 127.1250], [37.5139, 127.1226], [37.5143, 127.1196], [37.5162, 127.1164], [37.5195, 127.1143]],
  };
  // 위경도 → viewBox(900×700). 경도 1°와 위도 1°의 실제 거리 비(cos 37.52°)를 맞춰 왜곡 없이 투영.
  const PX = (lat, lon) => ({ x: Math.round(30 + (lon - 127.1120) * 38000), y: Math.round(40 + (37.5245 - lat) * 47920) });
  const withXY = o => ({ ...o, ...PX(o.lat, o.lon) });
  const MAP = {
    venues: GEO.venues.map(withXY),
    lots: GEO.lots.map(withXY),
    gates: GEO.gates.map(withXY),
  };

  /* ─────────────────────────────── 실지도(Leaflet) + 브이월드(VWorld) 전환
     · 키가 비어 있으면 OpenStreetMap(OSM) 타일, 키가 있으면 브이월드 기본지도(Base) /
       위성지도(Satellite+Hybrid) 타일로 바뀐다. 키는 assets/map-config.js 한 곳에만 둔다.
     · Leaflet 을 불러오지 못하면(오프라인·CDN 차단) 위 SVG 개략도를 그대로 쓴다.
     · 기기 위치(GPS)는 쓰지 않는다. 지도는 공원 고정 좌표에서 시작한다. */
  // 배경지도 제공처는 세 가지이고 서로 다른 서비스다. 키도 서로 바꿔 쓸 수 없다.
  //  · 'vworld' 브이월드(국토교통부 공간정보 오픈플랫폼, api.vworld.kr) — vworldApiKey
  //  · 'ngii'   국토지리정보원 국토정보플랫폼 바로e맵(map.ngii.go.kr, EPSG:5179) — ngiiApiKey
  //  · 'osm'    OpenStreetMap(키 없음, 최종 폴백)
  // provider 'auto' 는 브이월드 키 → 국토정보플랫폼 키 → OSM 순으로 고른다.
  const MAPCFG = (() => {
    const src = (typeof window !== 'undefined' && window.OLPARK_MAP_CONFIG) || {};
    const key = String(src.vworldApiKey || '').trim();
    const ngiiKey = String(src.ngiiApiKey || '').trim();
    const pref = String(src.provider || 'auto');
    let provider = 'osm';
    if (pref === 'vworld') provider = key ? 'vworld' : 'osm';
    else if (pref === 'ngii') provider = ngiiKey ? 'ngii' : 'osm';
    else if (pref !== 'osm') provider = key ? 'vworld' : (ngiiKey ? 'ngii' : 'osm');
    return { key, ngiiKey, pref, provider };
  })();
  const OSM_TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const VW_ROOT = 'https://api.vworld.kr/req/wmts/1.0.0/';
  const VW_PATH = {
    base: 'Base/{z}/{y}/{x}.png',
    sat: 'Satellite/{z}/{y}/{x}.jpeg',
    hyb: 'Hybrid/{z}/{y}/{x}.png',
  };
  // 국토정보플랫폼 바로e맵 WMTS(EPSG:5179, 타일 256px, 왼쪽 위 원점). 레벨 L05~L18 = Leaflet zoom 0~13.
  const NGII = {
    tile: 'https://map.ngii.go.kr/openapi/Gettile.do?apikey={key}&service=WMTS&request=GetTile&version=1.0.0'
      + '&layer=korean_map&style=korean&format=image/png&tilematrixset=korean&tilematrix=L{lv}&tilerow={y}&tilecol={x}',
    def: '+proj=tmerc +lat_0=38 +lon_0=127.5 +k=0.9996 +x_0=1000000 +y_0=2000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
    origin: [-200000.0, 4000000.0],
    resolutions: [2088.96, 1044.48, 522.24, 261.12, 130.56, 65.28, 32.64, 16.32, 8.16, 4.08, 2.04, 1.02, 0.51, 0.255],
    zoom: { min: 7, start: 9, max: 13 },   // 16.32m(공원 전체) · 4.08m(OSM 15 정도) · 0.255m
  };
  const PROJ_JS = [
    { src: 'https://cdn.jsdelivr.net/npm/proj4@2.9.2/dist/proj4.js', sri: 'sha384-ya9rOV6flD2e7foN1ut7/l/2s6X6qzHni8jM2di15mILoBTx+nT9/u/FGLOcNFQG' },
    { src: 'https://cdn.jsdelivr.net/npm/proj4leaflet@1.0.2/src/proj4leaflet.js', sri: 'sha384-aDnBHDK9AhLbrYhThBxEVMriFbix8Sz2059IlD3HbZhz7+WNmz+pSkOcI7MY72cE' },
  ];
  const TILE_ATTR = {
    ngii: '&copy; <a href="https://map.ngii.go.kr" target="_blank" rel="noopener">국토지리정보원 국토정보플랫폼</a>',
    osm: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 기여자',
    vw: '&copy; <a href="https://www.vworld.kr" target="_blank" rel="noopener">VWorld</a>',
    vwSat: '위성영상 &copy; VWorld · 국토교통부',
  };
  // '공원 전체'·'공연장 주변'이 보여 줄 범위(남서·북동). 개략도의 두 보기와 같은 구역이다.
  const MAP_BOUNDS = {
    all: [[37.5118, 127.1128], [37.5249, 127.1318]],
    zoom: [[37.5135, 127.1236], [37.5205, 127.1316]],   // 공연장 묶음 + 올림픽공원역(5·9호선)까지
  };
  const LEAF_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
  const LEAF_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
  const LEAF_SRI = {
    css: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
    js: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
  };
  const POPUP = { maxWidth: 260, minWidth: 180, autoPanPadding: [20, 20], className: 'ol-pop' };
  const isPhone = () => vw() <= 860;

  let LM = null;        // Leaflet 지도
  let LMG = null;       // 표시 항목별 레이어 그룹
  let LMT = [];         // 지금 붙어 있는 타일 레이어
  let LM_P = null;      // Leaflet 불러오기 약속
  let LM_FAIL = false;  // 불러오기 실패 → 개략도 유지
  let TILE_ERR = 0;     // 타일 오류 누적(브이월드 점검 등)
  let MAP_FALLBACK = '';  // 키 있는 배경지도에서 OSM 으로 바뀌었을 때 출처 줄에 덧붙이는 짧은 안내(오류처럼 보이지 않게)
  let VW_OK = false;    // 키가 필요한 배경지도(브이월드·국토정보플랫폼) 타일이 한 장이라도 떴는지
                        // (키 승인 대기·등록 도메인 불일치·점검이면 계속 false → OSM 으로 전환)

  // SVG 요소에는 hidden 속성이 없어(el.hidden = true 는 아무 일도 안 한다) 속성으로 바꾼다.
  const setHidden = (el, on) => {
    if (!el) return;
    if (on) el.setAttribute('hidden', '');
    else el.removeAttribute('hidden');
  };

  function mapMsg(text) {
    const el = $('#mapMsg');
    if (!el) return;
    el.textContent = text || '';
    setHidden(el, !text);
  }

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (LM_P) return LM_P;
    LM_P = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = LEAF_CSS;
      css.integrity = LEAF_SRI.css;
      css.crossOrigin = 'anonymous';
      document.head.appendChild(css);
      const js = document.createElement('script');
      js.src = LEAF_JS;
      js.integrity = LEAF_SRI.js;
      js.crossOrigin = 'anonymous';
      js.async = true;
      const timer = setTimeout(() => reject(new Error('timeout')), 8000);
      js.onload = () => { clearTimeout(timer); window.L ? resolve(window.L) : reject(new Error('missing')); };
      js.onerror = () => { clearTimeout(timer); reject(new Error('network')); };
      document.head.appendChild(js);
    });
    return LM_P;
  }

  // 국토정보플랫폼(EPSG:5179)은 Leaflet 기본 좌표계가 아니라 proj4 + Proj4Leaflet 이 더 필요하다.
  function loadScript(src, sri) {
    return new Promise((resolve, reject) => {
      const js = document.createElement('script');
      js.src = src;
      js.integrity = sri;
      js.crossOrigin = 'anonymous';
      js.async = false;
      const timer = setTimeout(() => reject(new Error('timeout')), 8000);
      js.onload = () => { clearTimeout(timer); resolve(); };
      js.onerror = () => { clearTimeout(timer); reject(new Error('network')); };
      document.head.appendChild(js);
    });
  }
  async function loadProj() {
    if (window.proj4 && window.L && window.L.Proj) return;
    for (const f of PROJ_JS) await loadScript(f.src, f.sri);
    if (!(window.proj4 && window.L.Proj)) throw new Error('missing');
  }

  async function ensureRealMap() {
    if (LM) return true;
    try {
      await loadLeaflet();
      if (MAPCFG.provider === 'ngii') {
        try { await loadProj(); }
        catch (e) {                               // 좌표 변환 도구를 못 받으면 OSM 으로
          MAPCFG.provider = 'osm';
          MAP_FALLBACK = '국토지리정보원 지도 연결 준비 중';
          if (window.console) console.warn('[olpark] proj4/Proj4Leaflet 불러오기 실패 → OpenStreetMap', e && e.message);
        }
      }
      buildRealMap();
      LM_FAIL = false;
      return !!LM;
    } catch (e) {
      LM_P = null;                 // 다음에 다시 누르면 새로 시도한다(연결이 돌아온 경우)
      LM_FAIL = true;
      mapMsg('실지도를 불러오지 못해 개략도로 보여드려요. 공연장·지하철역 위치는 개략도에서도 같아요.');
      return false;
    }
  }

  function buildRealMap() {
    const L = window.L;
    const box = $('#realMap');
    if (!L || !box || LM) return;
    setHidden(box, false);                // 크기를 재려면 잠깐 보여야 한다
    const ngii = MAPCFG.provider === 'ngii';
    if (window.console) console.info('[olpark] 지도 배경 제공처: ' + MAPCFG.provider);
    LM = L.map(box, {
      crs: ngii ? new L.Proj.CRS('EPSG:5179', NGII.def, { origin: NGII.origin, resolutions: NGII.resolutions }) : L.CRS.EPSG3857,
      center: [37.5184, 127.1223],
      zoom: ngii ? NGII.zoom.start : 15,
      minZoom: ngii ? NGII.zoom.min : 13,
      maxZoom: ngii ? NGII.zoom.max : 19,
      zoomControl: false,
      scrollWheelZoom: false,             // 휠로 페이지를 내리다 지도가 확대되지 않게
      dragging: !isPhone(),
      touchZoom: true,
      boxZoom: false,
      attributionControl: true,
      zoomSnap: 0.5,
    });
    L.control.zoom({ position: 'topleft' }).addTo(LM);
    if (LM.attributionControl) LM.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    LMG = {
      gate: L.layerGroup().addTo(LM),
      lot: L.layerGroup().addTo(LM),
      station: L.layerGroup().addTo(LM),
      venue: L.layerGroup().addTo(LM),
      aed: L.layerGroup().addTo(LM),
    };
    LM.on('moveend', queueLabelFix);
    applyTiles();
  }

  function applyTiles() {
    if (!LM) return;
    const L = window.L;
    LMT.forEach(t => LM.removeLayer(t));
    LMT = [];
    TILE_ERR = 0;
    if (MAPCFG.provider === 'vworld') {
      const root = VW_ROOT + encodeURIComponent(MAPCFG.key) + '/';
      const base = { minZoom: 13, maxNativeZoom: 18, maxZoom: 19 };
      if (state.tile === 'sat') {
        LMT.push(L.tileLayer(root + VW_PATH.sat, Object.assign({ attribution: TILE_ATTR.vwSat }, base)));
        LMT.push(L.tileLayer(root + VW_PATH.hyb, Object.assign({ attribution: '' }, base)));
      } else {
        LMT.push(L.tileLayer(root + VW_PATH.base, Object.assign({ attribution: TILE_ATTR.vw }, base)));
      }
    } else if (MAPCFG.provider === 'ngii') {
      LMT.push(L.tileLayer(NGII.tile, {
        key: encodeURIComponent(MAPCFG.ngiiKey),
        lv: d => String(d.z + 5).padStart(2, '0'),
        minZoom: NGII.zoom.min, maxZoom: NGII.zoom.max, maxNativeZoom: NGII.zoom.max,
        attribution: TILE_ATTR.ngii,
      }));
    } else {
      LMT.push(L.tileLayer(OSM_TILE, { maxNativeZoom: 19, maxZoom: 19, attribution: TILE_ATTR.osm }));
    }
    // 타일 오류는 레이어에서 올라온다(지도에는 전달되지 않음). 여러 장이 한꺼번에 실패하면 안내를 띄운다.
    LMT.forEach(t => {
      t.on('tileerror', ev => {
        if (!LMT.includes(t)) return;          // 이미 떼어 낸 레이어(지도를 새로 만들기 전)의 늦은 오류는 무시
        TILE_ERR += 1;
        if (TILE_ERR === 1 && window.console) console.warn('[olpark] 타일 오류(' + MAPCFG.provider + '): ' + (ev && ev.tile && ev.tile.src ? ev.tile.src.replace(/apikey=[^&]+/i, 'apikey=***').replace(/wmts\/1\.0\.0\/[^/]+/, 'wmts/1.0.0/***') : ''));
        if (TILE_ERR !== 4) return;
        // 키가 필요한 배경지도가 처음부터 한 장도 안 뜨면(키 승인 전·등록 도메인 불일치·점검) OSM 으로 자동 전환한다.
        if ((MAPCFG.provider === 'vworld' || MAPCFG.provider === 'ngii') && !VW_OK) {
          const was = MAPCFG.provider;
          MAPCFG.provider = 'osm';
          MAP_FALLBACK = (was === 'ngii' ? '국토지리정보원' : '브이월드') + ' 지도 연결 준비 중';
          if (window.console) console.warn('[olpark] ' + was + ' 타일 실패 → OpenStreetMap 으로 전환');
          const after = () => { syncTileUI(); syncMapCredit(); };
          // 국토정보플랫폼은 좌표계(EPSG:5179 → 3857)가 달라 지도를 새로 만든다(이벤트 처리가 끝난 뒤에).
          if (was === 'ngii') setTimeout(() => { rebuildRealMap(); after(); }, 0);
          else { applyTiles(); after(); }
          // 화면에는 오류 문구를 띄우지 않는다(지도는 OSM 으로 정상 표시). 이유는 출처 줄과 콘솔에만 남긴다.
          return;
        }
        mapMsg(MAPCFG.provider === 'vworld'
          ? '브이월드 지도를 불러오지 못했어요(점검 중일 수 있어요). 잠시 뒤 다시 열거나 ‘개략도’로 보세요.'
          : '지도 배경을 불러오지 못했어요. ‘개략도’로 보시면 위치를 그대로 볼 수 있어요.');
      });
      t.on('tileload', () => {
        if (!LMT.includes(t)) return;
        if (MAPCFG.provider === 'vworld' || MAPCFG.provider === 'ngii') VW_OK = true;
        if (TILE_ERR >= 4) { TILE_ERR = 0; mapMsg(''); }
      });
      t.addTo(LM);
    });
  }

  function rebuildRealMap() {
    if (!LM) return;
    LM.remove();
    LM = null;
    LMT = [];
    buildRealMap();
    fitMapView();
    renderRealMap();
  }

  const mkIcon = (cls, html) => window.L.divIcon({ className: 'mk ' + cls, html, iconSize: null, iconAnchor: null });

  // 이름표의 '원래 자리'(왼쪽/오른쪽)를 클래스로 기억해 두고, 그릴 때마다 그 자리에서 다시 계산한다.
  const tagSide = preferLeft => (preferLeft ? ' mk-l' : '');

  // 이름표가 지도 밖으로 잘리거나 서로 겹치면 반대쪽으로 뒤집는다(마커를 그린 뒤·지도를 옮긴 뒤).
  function fixLabelEdges() {
    if (!LM) return;
    const box = LM.getContainer().getBoundingClientRect();
    const rank = el => (el.classList.contains('mk-venue') ? 0 : el.classList.contains('mk-lot') ? 1 : el.classList.contains('mk-stn') ? 2 : 3);
    const els = $$('#realMap .mk').sort((a, b) => rank(a) - rank(b));   // 공연장 이름을 먼저 자리 잡게
    const placed = [];
    const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 6
      && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 5;
    const hits = r => placed.some(p => overlap(p, r));
    const inside = r => r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    const natural = el => el.classList.toggle('is-left', el.classList.contains('mk-l'));
    els.forEach(el => {
      const tag = el.querySelector('.mk-tag');
      if (!tag) return;
      const dot = el.getBoundingClientRect();            // 아이콘 자체는 0크기 → 실제 좌표의 화면 위치
      const outside = dot.left < box.left - 2 || dot.left > box.right + 2 || dot.top < box.top - 2 || dot.top > box.bottom + 2;
      tag.style.visibility = outside ? 'hidden' : '';
      if (outside) return;
      // 왼쪽/오른쪽 × 위/아래(0·-24·+24) 중 '지도 안에 들어오고 덜 겹치는' 자리를 고른다.
      const natLeft = el.classList.contains('mk-l');
      const base = Number(tag.dataset.dy || 0);
      const cands = [];
      [natLeft, !natLeft].forEach(left => [0, -24, 24].forEach(dy => {
        el.classList.toggle('is-left', left);
        tag.style.marginTop = (base + dy) + 'px';
        const r = tag.getBoundingClientRect();
        cands.push({ left, dy, r, s: (inside(r) ? 2 : 0) + (hits(r) ? 0 : 1) });
      }));
      let best = cands[0];
      cands.forEach(c => { if (c.s > best.s) best = c; });
      el.classList.toggle('is-left', best.left);
      tag.style.marginTop = (base + best.dy) + 'px';
      placed.push(best.r);
    });
  }
  const queueLabelFix = () => requestAnimationFrame(() => { fixLabelEdges(); });

  function selectable(m, kind, id) {
    m.on('add', () => { const el = m.getElement(); if (el) { el.dataset.kind = kind; el.dataset.id = id; } });
    m.on('click', () => {
      state.mapSel = { kind, id };
      renderDetail();
      syncMapSel();
    });
  }

  function venuePopup(v) {
    const info = state.data.venues.find(x => x.key === v.key) || {};
    const shows = showsOn(state.dateKey).filter(s => s.ev.venue_key === v.key);
    return `<b>${esc(info.name || v.id)}</b>`
      + `<p class="pp-sub">${esc(info.alias || '')}${info.seats ? ' · ' + nfmt(info.seats) + '석' : ''}</p>`
      + '<ul>'
      + `<li><em>주차</em><span>${esc(info.nearest_parking || '안내 없음')}</span></li>`
      + `<li><em>진입</em><span>${esc((info.gates || []).join(' · ') || '안내 없음')}</span></li>`
      + (shows.length ? `<li><em>공연</em><span>${esc(shows.map(s => s.start).join(' · '))}</span></li>` : '')
      + '</ul>';
  }

  function lotPopup(id) {
    const cap = lotCapacity(id);
    const venue = venueForLot(id);
    const vData = venue ? state.data.venues.find(x => x.key === venue.key) : null;
    const gate = gateForLot(id);
    return `<b>${esc(id)} 주차장</b>`
      + `<p class="pp-sub">${esc(vData ? vData.name + ' 인접' : (lotFacilities(id)[0] || '공원 내 주차장'))}</p>`
      + '<ul>'
      + `<li><em>정원</em><span>${cap ? nfmt(cap) + '면' : '규모 미공개'}</span></li>`
      + `<li><em>진입</em><span>${esc(gate ? gate.id : '남2문')} 방면</span></li>`
      + '</ul>';
  }

  function gatePopup(id) {
    const vs = state.data.venues.filter(v => (v.gates || []).includes(id)).map(v => v.name);
    return `<b>${esc(id)}</b>`
      + `<p class="pp-sub">${vs.length ? '이 문에서 가까운 공연장' : '공원 출입문'}</p>`
      + (vs.length ? `<ul><li><span>${esc(vs.join(' · '))}</span></li></ul>` : '');
  }

  function stationPopup(st) {
    const extra = st.id === '올림픽공원역' ? '3번 출구로 나와 공원까지 걸어서 약 10분' : '공원 인근 지하철역';
    return `<b>${esc(st.id)}역</b><p class="pp-sub">${esc(st.line)}호선 · ${esc(extra)}</p>`;
  }

  function drawAedMarkers() {
    const L = window.L;
    const groups = new Map();
    state.aed.items.filter(it => /한국체육산업개발/.test(it.org || '')).forEach(it => {
      const k = `${Number(it.lat).toFixed(5)},${Number(it.lon).toFixed(5)}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    });
    groups.forEach(list => {
      const it = list[0];
      const m = L.marker([it.lat, it.lon], {
        icon: mkIcon('mk-aed', '<span class="mk-aedb" aria-hidden="true">+</span>'),
        alt: '자동심장충격기(AED)',
        title: 'AED',
        zIndexOffset: -200,
      });
      const rows = list.slice(0, 4).map(x => `<li><span>${esc(String(x.place || '').replace(/\s+/g, ' '))}</span></li>`).join('');
      m.bindPopup(`<b>AED ${list.length > 1 ? list.length + '대' : ''}</b>`
        + `<p class="pp-sub">${esc(it.org || '')}</p>`
        + `<ul>${rows}</ul>`
        + (list.length > 4 ? `<p class="pp-sub">외 ${list.length - 4}대</p>` : '')
        + '<p class="pp-sub">쓰러진 사람을 보면 119 신고가 먼저예요.</p>', POPUP);
      m.addTo(LMG.aed);
    });
  }

  function drawMarkers() {
    if (!LM) return;
    const L = window.L;
    Object.values(LMG).forEach(g => g.clearLayers());
    const lay = state.mapLayers;

    if (lay.station) GEO.stations.forEach(st => {
      const m = L.marker([st.lat, st.lon], {
        icon: mkIcon('mk-stn' + tagSide(false), `<span class="mk-pt"></span><span class="mk-tag"><i class="mk-line">${esc(st.line)}</i>${esc(st.id)}</span>`),
        alt: `${st.id}역`, title: `${st.id}역`,
        zIndexOffset: -300,          // 공연장·주차장 이름표가 역 이름표 위에 오게
      });
      m.bindPopup(stationPopup(st), POPUP);
      m.addTo(LMG.station);
    });

    if (lay.gate) MAP.gates.filter(g => !g.est).forEach(g => {
      const m = L.marker([g.lat, g.lon], {
        icon: mkIcon('mk-gate' + tagSide(false), `<span class="mk-pt"></span><span class="mk-tag">${esc(g.id)}</span>`),
        alt: g.id, title: g.id,
        zIndexOffset: -350,
      });
      m.bindPopup(gatePopup(g.id), POPUP);
      m.addTo(LMG.gate);
    });

    if (lay.lot) MAP.lots.filter(l => !l.est).forEach(l => {
      const m = L.marker([l.lat, l.lon], {
        icon: mkIcon('mk-lot' + tagSide(false), `<span class="mk-pt"></span><span class="mk-tag">${esc(l.id)}</span>`),
        alt: `${l.id} 주차장`, title: `${l.id} 주차장`,
        zIndexOffset: -100,
      });
      m.bindPopup(lotPopup(l.id), POPUP);
      selectable(m, 'lot', l.id);
      m.addTo(LMG.lot);
    });

    if (lay.venue) MAP.venues.filter(v => !v.est).forEach(v => {
      const main = !!lay.today && isMainVenue(v.key);
      // 개략도에서 쓰던 이름표 오프셋(ly)을 살짝만 써서 붙어 있는 공연장 이름이 겹치지 않게 한다.
      const dy = Math.round((v.ly || 0) / 4);
      const m = L.marker([v.lat, v.lon], {
        icon: mkIcon('mk-venue' + (main ? ' is-main' : '') + tagSide(v.lx < 0),
          `<span class="mk-pt"></span><span class="mk-tag" data-dy="${dy}" style="margin-top:${dy}px">${esc(v.id)}</span>`),
        alt: `${v.id} 공연장`, title: `${v.id} 공연장`,
        zIndexOffset: main ? 400 : 0,
      });
      m.bindPopup(venuePopup(v), POPUP);
      selectable(m, 'venue', v.key);
      m.addTo(LMG.venue);
    });

    if (lay.aed && state.aed) drawAedMarkers();
    syncMapSel();
    queueLabelFix();
  }

  function syncMapSel() {
    if (!LM) return;
    const sel = state.mapSel || {};
    $$('#realMap [data-kind]').forEach(el => {
      el.classList.toggle('is-sel', el.dataset.kind === sel.kind && el.dataset.id === sel.id);
    });
  }

  function syncTileUI() {
    const vworld = MAPCFG.provider === 'vworld';
    const t = $('#mapTile');
    if (!t) return;
    setHidden(t, !vworld);
    $$('#mapTile button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tile === state.tile)));
  }

  function syncMapCredit() {
    const el = $('#mapCredit');
    if (!el) return;
    const real = state.mapMode === 'real' && !!LM;
    if (!real) { el.textContent = '개략도 — OpenStreetMap 좌표를 직접 그린 약도예요.'; return; }
    if (MAPCFG.provider === 'vworld') {
      el.textContent = state.tile === 'sat'
        ? '지도 배경 브이월드 위성지도(Satellite+Hybrid) · © VWorld, 국토교통부'
        : '지도 배경 브이월드 기본지도(Base) · © VWorld';
    } else if (MAPCFG.provider === 'ngii') {
      el.textContent = '지도 배경 국토지리정보원 국토정보플랫폼 바로e맵 · © 국토지리정보원';
    } else {
      el.textContent = '지도 배경 OpenStreetMap · © OpenStreetMap 기여자'
        + (MAP_FALLBACK ? ' · ' + MAP_FALLBACK : '');
    }
  }

  function applyDrag() {
    const b = $('#mapHandle');
    if (!LM) return;
    const locked = isPhone() ? !!state.dragLocked : false;
    if (locked) LM.dragging.disable(); else LM.dragging.enable();
    if (!b) return;
    // 실지도가 떠 있을 때만 '지도 움직이기' 손잡이를 보여 준다(개략도에서는 필요 없다).
    setHidden(b, !isPhone() || state.mapMode !== 'real');
    b.setAttribute('aria-pressed', String(isPhone() && !locked));
    b.textContent = locked ? '지도 움직이기' : '지도 고정';
  }

  function syncMapMode() {
    const real = state.mapMode === 'real' && !!LM;
    const box = $('#realMap');
    const svg = $('#parkMap');
    setHidden(box, !real);
    setHidden(svg, real);
    $$('#mapMode button').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.mode === state.mapMode));
      if (b.dataset.mode === 'real') b.setAttribute('aria-disabled', String(LM_FAIL));
    });
    syncTileUI();
    syncMapCredit();
    applyDrag();
    if (LM && real) LM.invalidateSize();
  }

  function fitMapView(animate) {
    if (!LM) return;
    const b = state.mapView === 'zoom' ? MAP_BOUNDS.zoom : MAP_BOUNDS.all;
    LM.fitBounds(b, { padding: [16, 16], maxZoom: 17, animate: !!animate });
    queueLabelFix();
  }

  function renderRealMap() {
    if (!LM) return;
    LM.invalidateSize();
    drawMarkers();
    syncMapMode();
  }

  const isMainVenue = key => venueForDate(state.dateKey).key === key;
  const textW = (t, fs) => [...t].reduce((w, c) => w + (/[가-힣]/.test(c) ? fs : c === ' ' ? fs * 0.3 : fs * 0.62), 0);

  function renderMap() {
    const d = state.data;
    const sel = state.mapSel;
    if (!state.mapView) state.mapView = vw() <= 760 ? 'zoom' : 'all';
    const zoom = state.mapView === 'zoom';
    const VB = zoom ? [290, 30, 610, 630] : [0, 0, 900, 650];
    $('#parkMap').setAttribute('viewBox', VB.join(' '));
    $$('#mapView button').forEach(bt => bt.setAttribute('aria-pressed', String(bt.dataset.view === state.mapView)));
    const big = !zoom && vw() <= 760;  // 폰에서 공원 전체를 볼 때는 글자를 키운다(지도가 화면 폭에 맞춰 줄어들기 때문)
    const phoneZoom = zoom && vw() <= 760;  // 폰 '공연장 주변': 지도가 약 0.57배로 줄어드니 글자를 키워 화면에서 13px 이상 되게
    const F = big ? { v: 25, l: 22, g: 21, p: 21, s: 18, st: 20 } : phoneZoom ? { v: 23, l: 24, g: 22, p: 21, s: 16, st: 21 } : { v: 19, l: 17, g: 16, p: 17, s: 14, st: 16 };
    let s = '';

    // 공원 바탕(개략 경계)
    const ol = GEO.outline.map(([a, b]) => PX(a, b));
    s += `<path class="park" d="M${ol.map(p => `${p.x},${p.y}`).join(' L')} Z"/>`;

    // 물·잔디·지명
    GEO.places.forEach(p => {
      const { x, y } = PX(p.lat, p.lon);
      const halfW = (p.kind === 'small' ? F.s : F.p) * p.id.length * 0.5;
      const clipped = x - halfW < VB[0] || x + halfW > VB[0] + VB[2];
      if (p.kind === 'moat') s += `<ellipse class="water" cx="${x}" cy="${y}" rx="62" ry="22" transform="rotate(-18 ${x} ${y})"/>`;
      if (p.kind === 'lake') s += `<ellipse class="water" cx="${x}" cy="${y}" rx="34" ry="17"/>`;
      if (p.kind === 'lawn') s += `<ellipse class="lawn" cx="${x}" cy="${y}" rx="54" ry="30"/>`;
      const fs = p.kind === 'small' ? F.s : F.p;
      const dy = p.dy != null ? p.dy : p.kind === 'moat' || p.kind === 'lake' ? 42 : 6;
      // 작은 회색 지명(미술관·박물관·광장)과 화면 끝에서 잘리는 지명은 그리지 않는다(어르신 가독성)
      if (p.kind !== 'small' && !clipped) s += `<text class="lbl" x="${x}" y="${y + dy}" text-anchor="middle" font-size="${fs}">${p.id}</text>`;
    });

    // 지하철역: 점은 실제 역 위치, 이름표는 pos(br 오른쪽 아래 · ar 오른쪽 위 · bl 왼쪽 아래)
    if (state.mapLayers.station) GEO.stations.forEach(st => {
      const { x, y } = PX(st.lat, st.lon);
      if (x < VB[0] || x > VB[0] + VB[2]) return;   // 확대 보기 밖의 역은 그리지 않는다
      const w = textW(st.id, F.st) + 44, h = 36;
      let bx = st.pos === 'bl' ? x - w + 16 : x - 16;
      // 이름표가 지도 가장자리에서 잘리지 않게 안쪽으로 당긴다
      bx = Math.max(VB[0] + 6, Math.min(bx, VB[0] + VB[2] - w - 6));
      const by = st.pos === 'ar' ? y - h - 14 : y + 14;
      const ly = st.pos === 'ar' ? by + h : by;
      s += `<g><line class="stn-leader" x1="${x}" y1="${y}" x2="${bx + 18}" y2="${ly}"/><rect class="stn" x="${bx}" y="${by}" width="${w}" height="${h}" rx="18"/>
        <circle class="stn-badge" cx="${bx + 18}" cy="${by + 18}" r="13"/>
        <text class="stn-badge-lbl" x="${bx + 18}" y="${by + 22}" text-anchor="middle" font-size="${st.line.length > 1 ? 10 : 12}">${st.line}</text>
        <text class="stn-lbl" x="${bx + 36}" y="${by + 18 + F.st * 0.36}" font-size="${F.st}">${st.id}</text>
        <circle class="stn-pt" cx="${x}" cy="${y}" r="6"/></g>`;
    });

    // 출입문 (위치가 확인된 것만 그린다)
    if (state.mapLayers.gate) MAP.gates.filter(g => !g.est).forEach(g => {
      s += `<circle class="gate-dot" cx="${g.x}" cy="${g.y}" r="7"/>`;
      const anchor = g.ls === 'e' ? 'start' : g.ls === 'w' ? 'end' : 'middle';
      const dx = g.ls === 'e' ? 12 : g.ls === 'w' ? -12 : 0;
      const dy = g.ls === 'n' ? -12 : g.ls === 's' ? F.g + 10 : F.g * 0.36;
      s += `<text class="gate-lbl" x="${g.x + dx}" y="${g.y + dy}" text-anchor="${anchor}" font-size="${F.g}">${g.id}</text>`;
    });

    // 주차장
    if (state.mapLayers.lot) MAP.lots.filter(l => !l.est).forEach(l => {
      const on = sel.kind === 'lot' && sel.id === l.id;
      const w = textW(l.id, F.l) + 20, h = F.l + 13;
      s += `<g class="pin${on ? ' is-sel' : ''}" data-kind="lot" data-id="${l.id}" tabindex="0" role="button" aria-label="${l.id} 주차장 정보">
        <rect class="hit" x="${l.x - w / 2 - 15}" y="${l.y - h / 2 - 15}" width="${w + 30}" height="${h + 30}"/>
        <rect class="lot" x="${l.x - w / 2}" y="${l.y - h / 2}" width="${w}" height="${h}" rx="9"/>
        <text class="lot-lbl" x="${l.x}" y="${l.y + F.l * 0.36}" text-anchor="middle" font-size="${F.l}">${l.id}</text>
      </g>`;
    });

    // 공연장: 실제 위치에 점, 이름표는 옆으로 빼고 선으로 잇는다
    if (state.mapLayers.venue) MAP.venues.filter(v => !v.est).forEach(v => {
      const on = sel.kind === 'venue' && sel.id === v.key;
      const main = !!state.mapLayers.today && isMainVenue(v.key);
      const label = v.id;
      const w = textW(label, F.v) + 24, h = F.v + 17;
      const k = big ? 1.12 : 1;
      const cx = v.x + v.lx * k, cy = v.y + v.ly * k;
      s += `<g class="pin${on ? ' is-sel' : ''}" data-kind="venue" data-id="${v.key}" tabindex="0" role="button" aria-label="${v.id} 정보">
        <line class="leader" x1="${v.x}" y1="${v.y}" x2="${cx}" y2="${cy}"/>
        ${v.key === 'muse' ? '' : `<circle class="venue-pt${main ? ' is-main' : ''}" cx="${v.x}" cy="${v.y}" r="8"/>`}
        <rect class="hit" x="${cx - w / 2 - 12}" y="${cy - h / 2 - 12}" width="${w + 24}" height="${h + 24}"/>
        <rect class="venue${main ? ' is-main' : ''}" x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="12"/>
        <text class="venue-lbl" x="${cx}" y="${cy + F.v * 0.36}" text-anchor="middle" font-size="${F.v}">${label}</text>
      </g>`;
    });

    // AED: 국립중앙의료원 등록 좌표 가운데 공원 안(한국체육산업개발 등록분). 같은 좌표는 한 점으로 묶는다.
    if (state.mapLayers.aed && state.aed) {
      const seen = new Set();
      state.aed.items.filter(it => /한국체육산업개발/.test(it.org || '')).forEach(it => {
        const k = `${Number(it.lat).toFixed(5)},${Number(it.lon).toFixed(5)}`;
        if (seen.has(k)) return;
        seen.add(k);
        const { x, y } = PX(it.lat, it.lon);
        if (x < VB[0] || x > VB[0] + VB[2] || y < VB[1] || y > VB[1] + VB[3]) return;
        s += `<g class="aed-dot" aria-hidden="true"><circle cx="${x}" cy="${y}" r="8"/><path d="M${x - 4} ${y}h8M${x} ${y - 4}v8"/></g>`;
      });
    }

    // 방위: 가장자리 동서남북
    const [vx, vy, vw2, vh] = VB;
    s += `<g class="dir" aria-hidden="true">
      <text x="${vx + vw2 * 0.3}" y="${vy + 24}" text-anchor="middle" font-size="${F.g}">북</text>
      <text x="${vx + vw2 / 2}" y="${vy + vh - 10}" text-anchor="middle" font-size="${F.g}">남</text>
      <text x="${vx + 12}" y="${vy + vh / 2}" text-anchor="start" font-size="${F.g}">서</text>
      <text x="${vx + vw2 - 12}" y="${vy + vh / 2}" text-anchor="end" font-size="${F.g}">동</text></g>`;

    $('#parkMap').innerHTML = s;
    $$('#parkMap .pin').forEach(pin => {
      const pick = () => {
        state.mapSel = { kind: pin.dataset.kind, id: pin.dataset.id };
        renderMap();
        renderDetail();
        refocus(`#parkMap [data-kind="${state.mapSel.kind}"][data-id="${state.mapSel.id}"]`);
      };
      pin.addEventListener('click', pick);
      pin.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
      });
    });

    $$('#mapView button').forEach(bt => { bt.onclick = () => { state.mapView = bt.dataset.view; renderMap(); fitMapView(); }; });
    const live = d.live;
    const full = live.realtime_parked > live.capacity ? ' (만차)' : '';
    // 며칠 지난 스냅샷은 '지금'처럼 보이지 않게 지도 머리에 띄우지 않는다
    $('#mapLive').innerHTML = live.src === 'live'
      ? `지금 <b>${nfmt(live.realtime_parked)}대</b> / ${nfmt(live.capacity)}대 주차 중${full} · 최종 업데이트 ${esc(updOf(live.at))}`
      : live.src === 'recent'
      ? `<b>${nfmt(live.realtime_parked)}대</b> / ${nfmt(live.capacity)}대 주차${full} · 최종 업데이트 ${esc(updOf(live.at))}`
      : '';

    renderRealMap();   // 실지도가 떠 있으면 표시(마커)도 같은 필터·같은 '오늘 공연장'으로 다시 그린다
  }

  function lotsData() { return state.data.parking.lots; }

  function lotCapacity(id) {
    const l = lotsData().find(x => x.zone === id);
    return l ? l.capacity : null;
  }

  function lotFacilities(id) {
    const l = lotsData().find(x => x.zone === id);
    return l ? l.facilities : [];
  }

  function venueForLot(id) {
    const v = state.data.venues.find(x => String(x.nearest_parking).includes(id));
    if (v) {
      const mv = MAP.venues.find(m => m.key === v.key);
      if (mv) return mv;
    }
    return null;
  }

  function gateForLot(id) {
    const l = lotsData().find(x => x.zone === id);
    const g = l && MAP.gates.find(x => x.id === l.gate);
    return g || MAP.gates.find(x => x.id === '남2문');
  }

  function renderDetail() {
    const d = state.data;
    const sel = state.mapSel;
    const occ = occupancyFor(state.dateKey);
    const box = $('#mapDetail');

    if (sel.kind === 'lot') {
      const cap = lotCapacity(sel.id);
      const venue = venueForLot(sel.id);
      const vData = venue ? d.venues.find(v => v.key === venue.key) : null;
      const gate = gateForLot(sel.id);
      const walk = vData ? (String(vData.nearest_parking).match(/도보\s*[0-9~]+분/) || [])[0] : null;
      const remain = cap ? Math.max(0, Math.round(cap * (1 - occ.pct / 100))) : null;

      box.innerHTML = `
        <p class="detail-kicker">주차장</p>
        <h2 class="detail-title">${esc(sel.id)}</h2>
        <p class="detail-sub">${esc(vData ? vData.name + ' 인접' : (lotFacilities(sel.id)[0] || '공원 내 주차장'))}${walk ? ' · ' + esc(walk) : ''}</p>
        <div class="detail-big"><b>${remain == null ? '—' : nfmt(remain)}</b><span>면 남음 (추정)</span></div>
        <dl class="detail-rows">
          <div><dt class="k">정원</dt><dd class="v">${cap ? nfmt(cap) + '면' : '규모 미공개'}</dd></div>
          <div><dt class="k">진입</dt><dd class="v">${esc(gate ? gate.id : '남2문')} 방면</dd></div>
          <div><dt class="k">도보</dt><dd class="v">${esc(walk || '안내 없음')}</dd></div>
        </dl>
        <p class="detail-note">남은 면 수는 이 날 예상 점유율 ${occ.pct}%를 정원에 적용한 추정치예요. 현장 안내가 우선입니다.</p>`;
      return;
    }

    const info = d.venues.find(v => v.key === sel.id) || d.venues[0];
    const shows = showsOn(state.dateKey).filter(s => s.ev.venue_key === info.key);
    const main = shows.length ? shows[0] : null;
    box.innerHTML = `
      <p class="detail-kicker">공연장</p>
      <h2 class="detail-title">${esc(info.name)}</h2>
      <p class="detail-sub">${esc(info.alias)} · ${nfmt(info.seats)}석</p>
      ${main ? `<div class="detail-big"><b>${esc(main.start)}</b><span>공연 시작</span></div>` : '<div class="detail-big is-none"><span>이 날 공연 없음</span></div>'}
      ${main ? `<p class="detail-sub" style="margin-top:6px">${esc(main.ev.title)}</p>` : ''}
      <dl class="detail-rows">
        <div><dt class="k">주차</dt><dd class="v">${esc(info.nearest_parking)}</dd></div>
        <div><dt class="k">진입</dt><dd class="v">${esc((info.gates || []).join(' · '))}</dd></div>
        <div><dt class="k">대피로</dt><dd class="v">${esc((info.gates || ['남2문'])[0])} 방면</dd></div>
      </dl>
      <p class="detail-note">${main ? '이 공연장은 이 날 ' + shows.length + '회 공연이 있어요.' : '이 날은 공연이 없어 주변이 한산해요.'}</p>`;
  }

  /* ─────────────────────────────── 맞춤·기상 */
  const WX_MODES = [
    { k: 'auto', label: '실시간' },
    { k: 'clear', label: '맑음' },
    { k: 'rain', label: '우천' },
    { k: 'heat', label: '폭염' },
    { k: 'cold', label: '한파' },
  ];

  const WX_IC = {
    sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    cloud: '<svg viewBox="0 0 24 24"><path d="M7 18h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.3A3.4 3.4 0 0 0 7 18z" fill="currentColor"/></svg>',
    rain: '<svg viewBox="0 0 24 24"><path d="M7 14.5h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.3A3.4 3.4 0 0 0 7 14.5z" fill="currentColor"/><path d="M8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    snow: '<svg viewBox="0 0 24 24"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  };

  const curModeOf = () => (state.wxSel === 'auto' ? wxModeFor(state.dateKey) : state.wxSel);

  function liveBadgeHTML() {
    const l = state.wxLive;
    if (l.status === 'live') {
      if (l.src === 'kma' && l.stale) {
        return `<span class="wx-dot is-wait" aria-hidden="true"></span>기상청 단기예보 · 최종 업데이트 ${esc(updOf(l.got))} · 갱신 늦음`;
      }
      return l.src === 'kma'
        ? `<span class="wx-dot" aria-hidden="true"></span>기상청 단기예보 · 최종 업데이트 ${esc(updOf(l.got))}`
        : `<span class="wx-dot" aria-hidden="true"></span>실시간 (Open-Meteo) · ${esc(hmOf(l.at))} 관측`;
    }
    if (l.status === 'loading') {
      return `<span class="wx-dot is-wait" aria-hidden="true"></span>실시간 기상 불러오는 중…`;
    }
    return `<span class="wx-dot is-fallback" aria-hidden="true"></span>실시간 날씨를 받지 못해 ${esc(String(state.data.live.collected_at).slice(5, 10).replace('-', '/'))} 수집 예보로 보여줘요`;
  }

  function liveModeOf(cur, hours, todayKey, lows, useObs = true) {
    if (!cur) return null;
    if (useObs && (Number(cur.precipitation || 0) > 0 || RAIN_CODES.has(Number(cur.weather_code)))) return 'rain';
    const todayProbs = hours.filter(h => h.t.slice(0, 10) === todayKey)
      .map(h => (h.p == null ? 0 : h.p));
    if (todayProbs.length && Math.max(...todayProbs) >= 60) return 'rain';   // 오늘 남은 시간 강수확률 기준
    if (useObs && Number(cur.temperature_2m) >= 33) return 'heat';
    if (lows && coldWaveOf(todayKey, lows.prev, lows.today, lows.next)) return 'cold';
    return 'clear';
  }

  /* 실시간 관측에서 강수·한파가 감지되면 위험도와 동선 안내에 자동 반영한다. */
  function liveHazard() {
    const l = state.wxLive;
    if (l.status !== 'live' || state.dateKey !== TODAY || !l.mode || l.mode === 'clear') return null;
    const c = l.cur;
    const observed = !l.stale && (Number(c.precipitation || 0) > 0 || RAIN_CODES.has(Number(c.weather_code)));
    const temp = Number(c.temperature_2m).toFixed(1);

    if (l.mode === 'rain') {
      const det = observed
        ? `강수량 ${Number(c.precipitation || 0).toFixed(1)}mm · ${cond(wmoCond(c.weather_code))}`
        : (l.maxAt ? `강수확률 최대 ${l.maxProb}% · ${hourOf(l.maxAt)}` : `강수확률 ${l.maxProb}%`);
      return {
        mode: 'rain',
        observed,
        det,
        headline: observed
          ? `실시간 강수 감지(${det}) — 지하주차장 우선 · 20분 일찍 도착`
          : `강수 예보 자동 반영(${det}) — 지하주차장 우선 · 20분 일찍 도착`,
        guide: observed
          ? `지금 비가 내리고 있어요(${det}) — 실내로 이어지는 지하주차장(P2·소마미술관 지하)으로 바로 진입하세요.`
          : `오늘 ${hourOf(l.maxAt)} 강수확률이 최대 ${l.maxProb}%까지 올라요 — 실내로 이어지는 지하주차장(P2·소마미술관 지하)으로 바로 진입하세요.`,
      };
    }

    if (l.mode === 'cold') {
      const lw = l.lows || {};
      const why = coldWaveOf(TODAY, lw.prev, lw.today, lw.next) === 'drop'
        ? `전날보다 ${(lw.prev - lw.today).toFixed(1)}℃ 하강`
        : '-12℃ 이하 2일 지속';
      const det = `오늘 최저 ${Number(lw.today).toFixed(1)}℃ · ${why}`;
      return {
        mode: 'cold',
        observed: false,
        det,
        headline: `기상청 한파주의보 기준 충족(${det}) — 교통약자는 위험도 1단계 상향`,
        guide: `${det}으로 기상청 한파주의보 기준에 해당해요 — 교통약자는 위험도가 1단계 높아요. 이동 시간을 조정하고 실내 대기를 늘리세요.`,
      };
    }

    const det = `현재 ${temp}℃`;
    return {
      mode: l.mode,
      observed: true,
      det,
      headline: `실시간 ${MODE_LABEL[l.mode]} 감지(${det}) — 교통약자는 위험도 1단계 상향`,
      guide: `지금 ${temp}℃ — 교통약자는 위험도가 1단계 높아요. 이동 시간을 조정하고 실내 대기를 늘리세요.`,
    };
  }

  /* 기상청 단기예보: GitHub Actions(scripts/fetch_kma.py)가 키를 숨긴 채 받아 둔 data/kma.json 을 읽는다.
     6시간 안이면 그대로, 그보다 오래됐으면 마지막으로 받은 값을 받은 시각과 함께 보여준다(stale).
     GitHub 예약 실행이 자주 늦어서, Open-Meteo·옛 예보 스냅샷으로 넘어가지 않게 한다.
     오래된 값은 '지금 비 옴' 같은 관측 판정에는 쓰지 않고 예보(강수확률·최저기온)로만 판정한다.
     파일이 없거나 48시간 넘게 못 받았을 때만 null → Open-Meteo 로 대체. */
  const KMA_MAX_AGE_H = 6;
  const KMA_KEEP_H = 48;
  async function loadKma() {
    if (location.protocol === 'file:') return null;   // 단일 HTML 파일로 열면 읽을 수 없다
    try {
      const res = await fetch(`data/kma.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const k = await res.json();
      const age = (Date.now() - Date.parse(k.fetched_at)) / 3600000;
      if (!(age >= -0.1 && age <= KMA_KEEP_H) || !k.now || !Array.isArray(k.hourly)) return null;
      const stale = age > KMA_MAX_AGE_H;
      const nowKey = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 13) + ':00';
      const hours = k.hourly.filter(h => h.t >= nowKey).slice(0, 12).map(h => ({ t: h.t, p: h.pop, mm: h.pcp_mm }));
      const todayHours = hours.filter(h => h.t.slice(0, 10) === TODAY);
      const maxP = todayHours.reduce((a, h) => Math.max(a, h.p == null ? 0 : h.p), 0);
      const maxAt = (todayHours.find(h => (h.p || 0) === maxP) || {}).t || null;
      const lw = k.lows || {};
      const lowOf = key => (lw[key] == null ? null : Number(lw[key]));
      const lows = { prev: lowOf(shiftDay(TODAY, -1)), today: lowOf(TODAY), next: lowOf(shiftDay(TODAY, 1)) };
      const cur = k.now;
      return {
        status: 'live', src: 'kma', cur, hours, at: cur.time, stale, got: k.fetched_at.slice(0, 16),
        mode: liveModeOf(cur, hours, TODAY, lows, !stale),
        maxProb: maxP, maxAt, lows,
      };
    } catch (e) {
      return null;
    }
  }

  /* 실시간 주차: GitHub Actions(scripts/fetch_parking.py)가 키를 숨긴 채 받아 둔 data/parking_live.json.
     2시간 안이면 '실시간', 그보다 오래됐으면 마지막으로 받은 값을 받은 시각과 함께('실측') 보여준다.
     GitHub 예약 실행은 늦거나 건너뛰는 일이 잦아서, 옛 수집 스냅샷(appdata.json)으로 돌아가지 않게 한다.
     48시간 넘게 못 받았거나 파일이 없을 때만 appdata.json 값을 쓴다. */
  const PARKING_MAX_AGE_H = 2;
  const PARKING_KEEP_H = 48;
  async function loadParkingLive() {
    if (location.protocol === 'file:') return;
    try {
      const res = await fetch(`data/parking_live.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const p = await res.json();
      const age = (Date.now() - Date.parse(p.fetched_at)) / 3600000;
      if (!(age >= -0.1 && age <= PARKING_KEEP_H) || !Number.isFinite(p.parked) || !p.capacity) return;
      const at = p.fetched_at.slice(0, 16);
      const prevLive = state.data.live;
      state.data.live = { ...prevLive, src: age <= PARKING_MAX_AGE_H ? 'live' : 'recent', at, date: at.slice(0, 10),
        official_date: prevLive.official_date || prevLive.date, realtime_parked: p.parked, capacity: p.capacity };
      renderToday();
      renderMap();
      renderDetail();
    } catch (e) { /* 수집 시점 값 유지 */ }
  }

  /* 날씨: 기상청 단기예보(data/kma.json) → 없으면 Open-Meteo → 그것도 실패하면 예보 스냅샷. */
  async function loadLiveWeather() {
    if (state.data) { renderToday(); renderCare(); }
    const kma = await loadKma();
    if (kma) {
      state.wxLive = kma;
      if (state.data) { renderToday(); renderCare(); }
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(OPEN_METEO_URL, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const cur = j.current || {};
      const h = j.hourly || {};
      const times = h.time || [];
      const probs = h.precipitation_probability || [];
      const mms = h.precipitation || [];
      const key = String(cur.time || '').slice(0, 13) + ':00';
      let idx = times.indexOf(key);
      if (idx < 0) idx = times.findIndex(t => t >= key);
      if (idx < 0) idx = 0;
      const hours = times.slice(idx, idx + 12).map((t, k) => ({ t: t, p: probs[idx + k], mm: mms[idx + k] }));
      const todayHours = hours.filter(h => h.t.slice(0, 10) === TODAY);
      const maxP = todayHours.reduce((a, h) => Math.max(a, h.p == null ? 0 : h.p), 0);
      const maxAt = (todayHours.find(h => (h.p || 0) === maxP) || {}).t || null;
      const dly = j.daily || {};
      const lowOf = k => {
        const i = (dly.time || []).indexOf(k);
        const v = i < 0 ? null : (dly.temperature_2m_min || [])[i];
        return v == null ? null : Number(v);
      };
      const lows = { prev: lowOf(shiftDay(TODAY, -1)), today: lowOf(TODAY), next: lowOf(shiftDay(TODAY, 1)) };
      state.wxLive = {
        status: 'live', src: 'open-meteo', cur, hours, at: cur.time,
        mode: liveModeOf(cur, hours, TODAY, lows),
        maxProb: maxP, maxAt, lows,
      };
    } catch (e) {
      state.wxLive = { status: 'fallback', cur: null, hours: [], at: null, mode: null };
    } finally {
      clearTimeout(timer);
      if (state.data) { renderToday(); renderCare(); }
    }
  }

  function renderCare() {
    const d = state.data;
    // 정적 예보 스냅샷 범위를 벗어난 날짜에는 다른 날 값을 대신 보여 주지 않는다(날짜 오표시 방지).
    const day = d.weather.days.find(x => x.date === state.dateKey);
    const now = d.weather.now;
    const aq = d.weather.air_quality;
    const mode = curModeOf();
    const live = state.wxLive;
    const lc = state.dateKey === TODAY ? liveNow() : null;

    $('#wxLive').innerHTML = liveBadgeHTML();
    $('#wxSrc').innerHTML = live.status === 'live' && live.src === 'kma'
      ? `날씨는 기상청 단기예보 조회서비스(공공데이터포털) 값이에요. 3시간마다 받아 둔 예보·실황을 보여줘요${live.stale ? ` — 최근 갱신이 늦어 ${esc(updOf(live.got))}에 받은 값이에요` : ''}. <a href="#sources" data-tab-link="sources">데이터 출처</a>`
      : '날씨는 Open-Meteo 예보 API를 접속할 때 직접 불러와요(기상청 API 아님). 불러오지 못하면 수집 시점 예보 스냅샷을 보여줘요. <a href="#sources" data-tab-link="sources">데이터 출처</a>';

    const label = MODE_LABEL[mode] || '맑음';
    const sim = state.wxSel !== 'auto';
    // 실시간 관측도, 그 날짜의 예보도 없으면(예보 범위 밖) 수집 시점 값을 대신 쓰지 않는다.
    const noFc = !lc && !day;
    const bigT = lc ? `${Number(lc.temperature_2m).toFixed(1)}°` : (day ? `${day.high_c}°` : '—');

    // 오늘 화면 맨 위(신호 카드) 한 줄: 맑은지·비 오는지 바로 보이게
    const skyRaw = lc ? wmoCond(lc.weather_code) : (day ? day.condition : '');
    // 시연(?wx=)일 때는 하늘 상태 대신 시연 조건을 보여준다.
    const skyTxt = noFc ? '예보 없음' : sim ? `${label}(시연)` : condShort(skyRaw);
    const tail = !sim && (mode === 'heat' || mode === 'cold') ? ` · ${label}` : '';
    const rainP = lc ? live.maxProb : (day ? day.precipitation_chance : null);
    const chipIc = sim ? ({ rain: 'rain', cold: 'snow' }[mode] || 'sun')
      : /Rain|Drizzle|Shower|Thunder/.test(skyRaw) || mode === 'rain' ? 'rain'
      : /Snow/.test(skyRaw) ? 'snow' : /Cloud|Fog/.test(skyRaw) ? 'cloud' : 'sun';
    $('#wxChip').innerHTML = `<span class="wc-ic" aria-hidden="true">${WX_IC[chipIc]}</span>`
      + `<span class="wc-t"><b>${esc(skyTxt)}</b> ${esc(bigT)}${esc(tail)}`
      + `${rainP != null ? ` · 강수확률 ${lc ? '최대 ' : ''}${rainP}%` : ''}</span>`
      + `<span class="wc-src">${noFc ? '이 날짜의 예보는 아직 없어요' : sim ? '시연 조건 · 실제 날씨 아님' : lc ? (live.src === 'kma' ? `기상청 · 최종 업데이트 ${esc(updOf(live.got))}${live.stale ? ' · 갱신 늦음' : ''}` : 'Open-Meteo 실시간') : '예보 스냅샷'}</span>`;
    $('#wxChip').dataset.mode = mode;
    queueMicrotask(renderSums);
    $('#wxNow').innerHTML = `${esc(skyTxt)}${noFc ? '' : ' ' + esc(bigT)}${esc(tail)}`
      + `<span>${noFc ? '공연일 3일 전부터 예보를 제공해요'
        : lc ? (live.stale ? `기상청 · 최종 업데이트 ${esc(updOf(live.got))}` : '실시간 관측') : '예보 스냅샷'}`
      + (day
        ? ` · ${md(day.date)}(${wd(day.date)}) 최고 ${day.high_c}° · 최저 ${day.low_c}°`
          + ` · 강수확률 ${lc ? `최대 ${live.maxProb}` : day.precipitation_chance}%`
        : '')
      + `</span>`;

    const grid = lc ? [
      ['기온', `${Number(lc.temperature_2m).toFixed(1)}℃`],
      ['습도', `${lc.relative_humidity_2m}%`],
      ['강수량(1시간)', `${Number(lc.precipitation || 0).toFixed(1)}mm`],
      ['풍속', `${Math.round(lc.wind_speed_10m)}km/h`],
    ] : noFc ? [
      ['기온', '—℃'],
      ['습도', '—%'],
      ['강수확률', '—%'],
      ['풍속', '—km/h'],
    ] : [
      ['기온', `${now.temperature_c}℃`],
      ['습도', `${now.humidity}%`],
      ['강수확률', `${day ? day.precipitation_chance : '—'}%`],
      ['풍속', `${now.wind_kmh}km/h`],
    ];
    $('#wxNowGrid').innerHTML = grid.map(([k, v]) =>
      `<div><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join('');

    const wrap = $('#wxHoursWrap');
    if (lc && live.hours.length) {
      const n = vw() <= 560 ? 8 : 12;
      wrap.hidden = false;
      $('#wxHours').innerHTML = live.hours.slice(0, n).map(h => {
        const p = h.p == null ? 0 : Math.round(h.p);
        return `<li><span class="p">${p}%</span>`
          + `<span class="bar" style="height:${Math.round(3 + p * 0.4)}px"></span>`
          + `<span class="t">${hourOf(h.t)}</span></li>`;
      }).join('');
    } else {
      wrap.hidden = true;
      $('#wxHours').innerHTML = '';
    }

    // 실시간 위험 경보 — 교통약자 케어 모드
    const haz = liveHazard();
    const box = $('#wxAlert');
    if (haz) {
      const rk = riskFor(state.dateKey);
      const moved = rk.gradeAdj.key !== rk.grade.key;
      box.hidden = false;
      box.innerHTML = `<p class="wx-alert-t">${esc(haz.headline)}</p>`
        + `<p class="wx-alert-b">예상 위험도 `
        + (moved
          ? `${esc(GRADE_TEXT[rk.grade.key])} → ${esc(GRADE_TEXT[rk.gradeAdj.key])}`
          : `${esc(GRADE_TEXT[rk.grade.key])} 유지 · 교통약자(휠체어·유모차·고령자) 모드에서 1단계 상향`)
        + ` · 아래 동선 안내에 반영했어요.</p>`;
    } else {
      box.hidden = true;
      box.innerHTML = '';
    }

    const risk = riskFor(state.dateKey);
    const main = mainShow(state.dateKey);
    const arrive = main ? fmtMin(toMin(main.start) - GRADE_X[risk.gradeAdj.key]) : null;
    const aqGrade = aq && aq.pm10 ? aq.pm10.grade_1h : null;

    let guide = {
      clear: [
        '주차와 도보 모두 기상 영향이 없어요.',
        aqGrade ? `미세먼지 ${aqGrade} · 야외 이동에 무리 없어요.` : '야외 이동에 무리 없는 날씨예요.',
        arrive ? `${arrive}까지 도착하면 가장 여유로워요.` : '공연이 없어 하루 종일 한산해요.',
      ],
      rain: [
        '강수확률이 높아요 — 지하주차장(P2·소마미술관 지하)을 먼저 이용하세요.',
        '입차 지연을 감안해 20분 일찍 도착하세요.',
        '지하철 5·9호선 올림픽공원역 3번 출구 → 도보 10분.',
      ],
      heat: [
        '폭염에는 교통약자 위험도가 1단계 올라가요 — 시간을 앞당기세요.',
        '음수전 18개소·옥외화장실 13개소에서 수분과 그늘을 챙기세요.',
        '실내 대기는 공연장 로비·카페를 이용하세요.',
      ],
      cold: [
        '한파에는 교통약자 위험도가 1단계 올라가요 — 시간을 앞두지 마세요.',
        '실내 대기는 공연장 로비·카페를 이용하세요.',
        '제상·예열 시간을 포함해 20분 일찍 출발하세요.',
      ],
    }[mode];
    if (haz) {
      const first = haz.guide;
      guide = [first].concat(guide);
    }
    $('#wxGuide').innerHTML = guide.map(t => `<li>${esc(t)}</li>`).join('');

    const pick = names => d.shelters.filter(s => names.some(n => s.name.includes(n)));
    const shelterSets = {
      clear: ['공연장 로비', 'GS25', 'CU'],
      rain: ['지하주차장', '공연장 로비', 'CU'],
      heat: ['음수전', '공연장 로비', 'GS25'],
      cold: ['공연장 로비', '올림픽홀 카페', 'GS25'],
    };
    const shelters = pick(shelterSets[mode]).slice(0, 3);
    $('#wxShelters').innerHTML = shelters.map(s =>
      `<li><span class="n">${esc(s.name)}</span><span class="w">${esc(s.why)}</span></li>`).join('');

    renderPersona();
  }

  const PERSONAS = [
    { k: 'general', label: '일반' },
    { k: 'wheel', label: '휠체어' },
    { k: 'stroller', label: '유모차' },
    { k: 'senior', label: '고령자' },
  ];

  function personaData(p) {
    const d = state.data;

    const v = venueForDate(state.dateKey);
    const lotId = lotIdOf(v.nearest_parking) || 'P5';
    const walk = (String(v.nearest_parking).match(/도보\s*[0-9~]+분/) || [])[0] || '도보 5분 내외';
    const gate = (v.gates || [])[0] || '남2문';

    return {
      general: {
        rows: [
          ['이동', `5·9호선 올림픽공원역 3번 출구 → ${esc(v.name)}까지 도보 10분`],
          ['주차', `${esc(lotId)} ${nfmt(lotCapacity(lotId))}면 · ${esc(walk)}`],
          ['요금', '10분당 600원 · 1일 최대 20,000원 (후불제)'],
        ],
        note: '행사·공연 관람 여부와 관계없이 같은 요금이에요. 출차 후 10분 이내 재입차는 무료입니다.',
      },
      wheel: {
        rows: [
          ['이동', '만남의 광장 방면 휠체어 진입로 — 동2문 → 그래피티의 벽 주차장 → 올림픽공원역 쪽 경사로'],
          ['편의', '장애인 주차구역은 각 주차장 안내문 확인 · 공연장별 휠체어 지정석 운영(현장 안내원)'],
          ['요금', '장애인 복지카드 제시 시 주차요금 50%'],
        ],
        note: state.subway ? '5호선 올림픽공원역 엘리베이터 앞 문은 안전지도의 ‘지하철 엘리베이터 타는 곳’을 펼쳐 보세요. 공원 안 시설은 안내센터(02-2180-3564~5)에 확인을 권장해요.' : '엘리베이터 정보는 공식 안내에 없어요. 방문 전 안내센터(02-2180-3564~5)에 확인을 권장해요.',
      },
      stroller: {
        rows: [
          ['지하 연결', 'P2(올림픽홀 지하) · 소마미술관 지하 · 서2문 지하주차장 — 비·한파에 유리'],
          ['보관', '물품보관소(메인로비·객석 1층) 공연 1시간 전 ~ 종료 30분 후'],
          ['주의', '유아 놀이방은 운영하지 않아요(도입 검토 중)'],
        ],
        note: '수유실은 홈페이지에 별도 안내가 없어요. 방문 전 안내센터 확인을 권장해요.',
      },
      senior: {
        rows: [
          ['이동', `${esc(lotId)} 주차 후 ${esc(v.name)}까지 ${esc(walk)} (${esc(gate)} 방면)`],
          ['안내', '평화의 광장 02-2180-3564~5 · 만남의 광장 02-2180-3566'],
          ['요금', '국가유공자·보훈대상자 주차요금 50%'],
        ],
        note: '안내센터에서 휠체어 대여 등 편의 제공 여부를 확인할 수 있어요.',
      },
    }[p];
  }

  function renderPersona() {
    const p = state.persona;
    const data = personaData(p);

    $('#planMoreT').textContent = p === 'general' ? '이동·주차·요금 자세히' : `${PERSONA_LABEL[p]} 이용 안내 자세히`;
    $('#bfRows').innerHTML = data.rows.map(([k, val]) =>
      `<div><dt>${esc(k)}</dt><dd>${val}</dd></div>`).join('');
    $('#bfNote').textContent = data.note;
    renderCareAcc();
  }

  /* 안전지도 아래 '동행자별 안내' — FAQ와 같은 세로 아코디언(처음엔 모두 접힘, 한 번에 하나만 열림).
     내용은 혼잡 상세의 동행별 안내와 같은 데이터. 요금 줄은 넣지 않는다. */
  function renderCareAcc() {
    ['wheel', 'stroller', 'senior'].forEach(k => {
      const box = document.getElementById('care-' + k);
      if (!box) return;
      const data = personaData(k);
      box.innerHTML = `<dl class="rows">${data.rows.filter(([t]) => t !== '요금').map(([t, val]) =>
        `<div><dt>${esc(t)}</dt><dd>${val}</dd></div>`).join('')}</dl><p class="fine">${esc(data.note)}</p>`;
    });
  }
  function wireCareAcc() {
    const all = () => Array.from(document.querySelectorAll('#careAcc details'));
    all().forEach(dt => dt.addEventListener('toggle', () => {
      if (dt.open) all().forEach(o => { if (o !== dt && o.open) o.open = false; });
    }));
  }

  /* ─────────────────────────────── FAQ · 연락 · 출처 */
  // 공식 FAQ 61건의 주제 분류(이 서비스가 붙인 것). 번호는 appdata.json faq 배열 순서.
  const FAQ_CATS = [
    { k: 'park', label: '주차·오시는 길', ids: [11, 20, 27, 48, 49, 50, 14, 15, 52] },
    { k: 'access', label: '교통약자·어린이', ids: [24, 45, 51, 29, 33] },
    { k: 'show', label: '공연 관람·티켓', ids: [2, 3, 22, 25, 23, 36, 35, 47, 34, 32, 37, 0, 7, 31, 46, 1, 44, 43] },
    { k: 'conv', label: '편의시설·보관·분실', ids: [30, 53, 28, 10, 16, 54] },
    { k: 'outdoor', label: '공원 이용', ids: [40, 41, 39, 9, 56, 57, 58, 59, 60] },
    { k: 'web', label: '홈페이지·회원', ids: [19, 26] },
    { k: 'rent', label: '대관·행사 주최', ids: [4, 5, 8, 12, 13, 17, 18, 21, 6, 38, 42, 55] },
  ];

  function faqGroups() {
    const all = state.data.faq;
    const seen = new Set();
    const groups = FAQ_CATS.map(c => ({ ...c, items: c.ids.filter(i => all[i] && !seen.has(i) && seen.add(i)).map(i => all[i]) }));
    const rest = all.filter((f, i) => !seen.has(i));
    if (rest.length) groups.push({ k: 'etc', label: '기타', items: rest });
    return groups;
  }

  function renderFaq() {
    const q = state.faqQuery.trim().toLowerCase();
    const groups = faqGroups();
    const total = state.data.faq.length;

    const shown = groups
      .map(g => ({ ...g, items: q ? g.items.filter(f => (f.q + ' ' + f.a).toLowerCase().includes(q)) : g.items }))
      .filter(g => g.items.length);
    const hits = shown.reduce((n, g) => n + g.items.length, 0);

    $('#faqMeta').textContent = q
      ? `‘${state.faqQuery.trim()}’ 검색 결과 ${hits}건`
      : `전체 ${total}건 · 주제를 누르면 질문이 열려요`;

    // 주제는 세로로 쭉 나열하고, 하나를 누르면 나머지는 접힌다(검색 중에는 찾은 주제를 모두 펼친다).
    $('#faqList').innerHTML = shown.length
      ? shown.map(g => `<details class="card faq-group" data-k="${esc(g.k)}"${q || state.faqOpen === g.k ? ' open' : ''}>
          <summary><span>${esc(g.label)}</span><small>${g.items.length}건</small></summary>
          <div class="faq-items">${g.items.map(f => `<details class="faq-item"><summary>${esc(f.q)}</summary><div class="a">${esc(f.a)}</div></details>`).join('')}</div>
        </details>`).join('')
      : `<p class="faq-empty">검색 결과가 없어요. 다른 단어로 찾아보세요.</p>`;
    $$('#faqList .faq-group').forEach(d => d.addEventListener('toggle', () => {
      if (state.faqQuery.trim()) return;
      if (d.open) {
        state.faqOpen = d.dataset.k;
        $$('#faqList .faq-group').forEach(o => { if (o !== d && o.open) o.open = false; });
      } else if (state.faqOpen === d.dataset.k) {
        state.faqOpen = null;
      }
    }));
  }

  function renderContacts() {
    // 국가 긴급전화(112·119)는 큰 버튼으로, 공원 번호(공식 홈페이지 게시)는 목록으로.
    const BIG = [
      { name: '119', note: '화재 · 구급 · 응급환자', tel: '119' },
      { name: '112', note: '범죄 · 실종 · 위급 상황', tel: '112' },
    ];
    $('#emgBig').innerHTML = BIG.map(c => `<a class="emg-call" href="tel:${c.tel}"><b>${c.name}</b><span>${esc(c.note)}</span></a>`).join('');
    $('#telList').innerHTML = state.data.contacts.filter(c => c.tel !== '119').map(c => `
      <li>
        <span class="tel-n">${esc(c.name)}<small>${esc(c.note)}</small></span>
        <a href="tel:${c.tel.split('~')[0].replace(/\D/g, '')}">${esc(c.tel)}</a>
      </li>`).join('');
  }

  /* 지하철: GitHub Actions(scripts/fetch_subway.py)가 매주 받아 둔 data/subway.json.
     서울교통공사 빠른하차정보에서 '엘리베이터'로 이어지는 하차 문만 골라 방면별로 보여 준다. */
  const SUBWAY_DIR = {
    '방이': { from: '광화문·강동 쪽에서 올 때', train: '마천행', back: '마천 쪽으로 갈 때' },
    '둔촌동': { from: '마천·오금 쪽에서 올 때', train: '방화행', back: '광화문·강동 쪽으로 갈 때' },
  };
  async function loadSubway() {
    if (location.protocol === 'file:') return;
    try {
      const res = await fetch('data/subway.json', { cache: 'no-store' });
      if (!res.ok) return;
      const s = await res.json();
      if (!Array.isArray(s.exits) || !Array.isArray(s.elevators)) return;
      state.subway = s;
      renderSubway();
      renderToday();
      renderCare();
    } catch (e) { /* 카드 숨김 유지 */ }
  }

  // 방면별 엘리베이터 하차 문: [{ dir, door, line }]
  function subwayElevDoors() {
    const s = state.subway;
    if (!s) return [];
    const seen = new Set();
    return s.exits
      .filter(x => /엘리베이터/.test(x.plfmCmgFac) && x.qckgffVhclDoorNo)
      .map(x => ({ dir: x.drtnInfo, door: x.qckgffVhclDoorNo, line: x.lineNm }))
      .filter(x => { const k = x.line + x.dir + x.door; if (seen.has(k)) return false; seen.add(k); return true; });
  }

  function renderSubway() {
    const s = state.subway;
    const doors = subwayElevDoors();
    if (!s || !doors.length) return;
    $('#subwayDirs').innerHTML = doors.map(d => {
      const m = SUBWAY_DIR[d.dir] || {};
      return `<div class="sub-dir">
        <span class="sub-k">${esc(m.from || `${d.dir} 방면 열차`)}${m.train ? ` <small>${esc(m.train)} · ${esc(d.dir)} 방면</small>` : ''}</span>
        <b class="sub-door">${esc(d.door)}</b>
        <span class="sub-s">${esc(d.door.split('-')[0])}번째 칸 ${esc(d.door.split('-')[1] || '')}번 문에서 내리기${m.back ? ` · ${esc(m.back)}도 이 문에서 타면 돼요` : ''}</span>
      </div>`;
    }).join('');
    const fl = (u, f) => `${u === '지상' ? '지상 ' : ''}${f}${u === '지상' && /^\d+$/.test(f) ? '층' : ''}`;
    const plat = s.elevators.find(e => e.vcntEntrcNo === '내부');
    const out = s.elevators.filter(e => e.vcntEntrcNo && e.vcntEntrcNo !== '내부');
    const steps = [];
    if (plat) steps.push(`승강장(${esc(fl(plat.endFlrGrndUdgdSe, plat.endFlr))}) 엘리베이터 → 대합실(${esc(fl(plat.bgngFlrGrndUdgdSe, plat.bgngFlr))})`);
    out.forEach(e => steps.push(`대합실 → <b>${esc(e.vcntEntrcNo)}번 출입구</b> 엘리베이터로 ${esc(fl(e.endFlrGrndUdgdSe, e.endFlr))}`));
    $('#subwayPath').innerHTML = steps.map(t => `<li>${t}</li>`).join('');
    const ymd = d => (d && d.length === 8) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : '';
    const exitAsOf = ymd((s.exits[0] || {}).crtrYmd);
    const elvAsOf = ymd((s.elevators[0] || {}).crtrYmd);
    $('#subwayNote').innerHTML = `서울교통공사 빠른하차정보${exitAsOf ? `(${esc(exitAsOf)} 기준)` : ''}·편의시설위치정보${elvAsOf ? `(${esc(elvAsOf)} 기준)` : ''}, 공공데이터포털. `
      + (s.fetched_at ? `최종 업데이트 ${esc(md(String(s.fetched_at)))}(매주 월요일 갱신). ` : '')
      + `이 데이터에서 지상으로 올라가는 엘리베이터는 ${out.length ? out.map(e => `${esc(e.vcntEntrcNo)}번`).join('·') + ' 출입구' : '확인되지 않았'}${out.length ? '에 있어요' : '어요'}. `
      + '9호선 승강장은 이 데이터에 없어요. 엘리베이터 점검 여부는 역 고객안전실에 확인하세요.';
    $('#subwayCard').hidden = false;
  }

  /* AED: GitHub Actions(scripts/fetch_aed.py)가 매주 받아 둔 data/aed.json.
     좌표는 등록 주소 기준이라 공원 안 여러 대가 한 점에 겹친다 → 거리 대신 설치 장소 이름으로 공연장을 맞춘다. */
  const AED_VENUE_KW = {
    dome: ['KSPO돔', '체조경기장'],
    arena: ['핸드볼경기장', '티켓링크'],
    hall: ['올림픽홀', '뮤즈라이브'],
    woori: ['우리금융아트홀', '역도경기장'],
    kart: ['K아트홀', 'K-아트홀', '태권도'],
    muse: ['뮤즈라이브', '올림픽홀'],
  };
  const AED_OUTDOOR_KW = ['광장'];
  async function loadAed() {
    if (location.protocol === 'file:') return;
    try {
      const res = await fetch('data/aed.json', { cache: 'no-store' });
      if (!res.ok) return;
      const a = await res.json();
      if (!Array.isArray(a.items) || !a.items.length) return;
      state.aed = a;
      renderAed();
      if (state.mapLayers.aed) renderMap();   // 지도에도 AED 점·표시를 그린다
    } catch (e) { /* 카드 숨김 유지 */ }
  }

  function renderAed() {
    const a = state.aed;
    if (!a) return;
    const venues = state.data.venues;
    const sel = state.aedVenue || venueForDate(state.dateKey).key;
    const norm = s => String(s || '').replace(/\s+/g, '');
    const has = (it, kws) => kws.some(k => norm(it.place).includes(norm(k)));
    const inPark = a.items.filter(it => /한국체육산업개발/.test(it.org));
    const here = inPark.filter(it => has(it, AED_VENUE_KW[sel] || []));
    const outdoor = inPark.filter(it => has(it, AED_OUTDOOR_KW) && !here.includes(it));
    const row = it => `<li><span class="tel-n">${esc(it.place.replace(/\s+/g, ' '))}<small>${esc(it.org)}</small></span></li>`;
    const vname = (venues.find(v => v.key === sel) || {}).name || '';

    $('#aedVenues').innerHTML = venues.map(v =>
      `<button type="button" data-v="${v.key}" aria-pressed="${v.key === sel}"><span>${esc(v.name)}</span></button>`).join('');
    $$('#aedVenues button').forEach(b => b.onclick = () => {
      state.aedVenue = b.dataset.v;
      renderAed();
      refocus(`#aedVenues [data-v="${b.dataset.v}"]`);
    });
    $('#aedList').innerHTML =
      `<h3>${esc(vname)}</h3>`
      + (here.length ? `<ul>${here.map(row).join('')}</ul>`
        : `<p class="aed-none">설치 장소 이름에 ${esc(vname)}이(가) 들어간 등록 AED가 없어요. 가까운 안내데스크·보안요원에게 물어보세요.</p>`)
      + (outdoor.length ? `<h3>공원 광장</h3><ul>${outdoor.map(row).join('')}</ul>` : '');
    const asOf = a.fetched_at ? ` · 최종 업데이트 ${esc(md(String(a.fetched_at)))}(매주 월요일 갱신)` : '';
    const area = Array.isArray(a.districts) && a.districts.length ? a.districts.join('·') : '송파구';
    $('#aedNote').innerHTML = `국립중앙의료원 AED 정보(공공데이터포털)${asOf} · 공원 중심 1.5km 안(${esc(area)} 등록분) ${nfmt(a.items.length)}대. `
      + '설치 장소는 기관이 등록한 이름 그대로이고, 실제 비치·작동 여부는 현장에서 확인하세요.';
    $('#aedCard').hidden = false;
    renderBrief();
  }

  function renderSources() {
    const d = state.data;
    $('#sourceList').innerHTML = Object.entries(d.sources).map(([k, s]) => `
      <details class="src-item"><summary>${k} · ${esc(s.name)}</summary>
        <div class="body">
          ${esc(s.id)} · ${esc(s.provider)}<br>
          기간 ${esc(s.period)} · 이용조건 ${esc(s.terms)}<br>
          제공 항목 — ${esc(s.fields)}
          ${s.note ? '<br>비고 — ' + esc(s.note) : ''}
          <br><a href="${s.url}" target="_blank" rel="noopener">원문 보기</a>
        </div>
      </details>`).join('');

    const m = d.model;
    $('#dataNote').innerHTML = `<b>산출 방식</b> — ${esc(m.formula)}`
      + `<br>최근접 근거: ${esc(m.anchors[0])}`
      + `<br><b>한계</b> — 공식 예상값은 주말 KSPO DOME 공연일에만 게시되어, 그 외 날짜는 자체 추정치입니다. 연계 데이터(7,803건)는 서비스키가 필요한 API로, 공개 표본 10건으로 필드 구조를 검증했습니다.`
      + `<br>데이터 기준 ${esc(d.meta.data_as_of)} · 수집 ${esc(d.live.collected_at)}`;
  }

  /* ─────────────────────────────── 조작 */
  function wireControls() {
    $('#daySelect').addEventListener('change', e => { state.calScrolled = false; selectDate(e.target.value); });

    const html = document.documentElement;
    $('#btnFont').onclick = e => {
      const on = html.dataset.font !== 'lg';
      html.dataset.font = on ? 'lg' : 'sm';
      e.currentTarget.setAttribute('aria-pressed', String(on));
    };
    $('#btnContrast').onclick = e => {
      const on = html.dataset.contrast !== 'high';
      html.dataset.contrast = on ? 'high' : 'normal';
      e.currentTarget.setAttribute('aria-pressed', String(on));
    };
    $('#faqSearch').addEventListener('input', e => {
      state.faqQuery = e.target.value;
      renderFaq();
    });
    $$('#sumList [data-sheet]').forEach(b => b.addEventListener('click', () => openSheet(b.dataset.sheet, b)));
    $('#sheetBg').addEventListener('click', () => closeSheet());
    document.addEventListener('keydown', e => {
      if (!sheetEl) return;
      if (e.key === 'Escape') { e.preventDefault(); closeSheet(); return; }
      if (e.key !== 'Tab') return;
      const f = [...sheetEl.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(n => !n.disabled && n.offsetParent !== null);
      if (!f.length) return;
      const a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    });
    // 화면이 넓어져 요약 줄이 사라지면 열린 시트를 닫는다.
    addEventListener('resize', () => { if (sheetEl && !sumVisible()) closeSheet(false); });
    // 지도: 실지도 ↔ 개략도 · 배경지도(브이월드 키가 있을 때) · 표시 항목 · 폰에서 지도 움직임 잠금
    $('#mapMode').addEventListener('click', async e => {
      const b = e.target.closest('button[data-mode]');
      if (!b) return;
      if (b.dataset.mode === 'real') {
        const fresh = !LM;
        const ok = await ensureRealMap();
        if (!ok) {
          state.mapMode = 'sketch';
          syncMapMode();
          mapMsg('이 환경에서는 실지도를 불러올 수 없어 개략도로 보여드려요.');
          return;
        }
        state.mapMode = 'real';
        syncMapMode();
        if (fresh) fitMapView();
        renderRealMap();
        mapMsg('');
      } else {
        state.mapMode = 'sketch';
        syncMapMode();
      }
      refocus(`#mapMode [data-mode="${state.mapMode}"]`);
    });
    $('#mapTile').addEventListener('click', e => {
      const b = e.target.closest('button[data-tile]');
      if (!b || MAPCFG.provider !== 'vworld') return;
      state.tile = b.dataset.tile;
      applyTiles();
      syncTileUI();
      syncMapCredit();
    });
    $('#mapFilters').addEventListener('click', e => {
      const b = e.target.closest('button[data-layer]');
      if (!b) return;
      const k = b.dataset.layer;
      state.mapLayers[k] = !state.mapLayers[k];
      b.setAttribute('aria-pressed', String(state.mapLayers[k]));
      renderMap();
      refocus(`#mapFilters [data-layer="${k}"]`);
    });
    $('#mapHandle').addEventListener('click', () => {
      state.dragLocked = !state.dragLocked;
      applyDrag();
    });
    addEventListener('resize', () => { if (LM) { LM.invalidateSize(); applyDrag(); } });
    $('#wxChip').addEventListener('click', e => {
      e.preventDefault();
      if (sumVisible()) { openSheet('wxCard', e.currentTarget); return; }
      $('#wxCard').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    });
  }

  async function init() {
    // 미리보기(파일로 열기)용 번들은 window.__APPDATA__ 에 데이터를 넣어 둔다.
    state.data = window.__APPDATA__ || await (await fetch('data/appdata.json', { cache: 'no-store' })).json();
    // ?d=YYYY-MM-DD 로 특정 날짜를 바로 열 수 있다(시연·공유용).
    const qd = new URLSearchParams(location.search).get('d');
    if (qd && /^\d{4}-\d{2}-\d{2}$/.test(qd)) state.dateKey = qd;
    // ?wx=rain|heat|cold|clear 로 기상 조건을 바꿔 시연할 수 있다(화면에는 버튼 없음).
    const qw = new URLSearchParams(location.search).get('wx');
    if (['rain', 'heat', 'cold', 'clear'].includes(qw)) state.wxSel = qw;
    wireTabs();
    wireCareAcc();
    wireControls();
    renderToday();
    renderMap();
    renderDetail();
    renderCare();
    renderFaq();
    renderContacts();
    renderSources();
    setTab((location.hash || '#today').slice(1), { silent: true });
    loadLiveWeather();   // 실시간 기상 — 실패해도 스냅샷 예보로 계속 동작
    loadParkingLive();   // 실시간 주차 — data/parking_live.json 이 없으면 수집 시점 값 유지
    loadAed();           // AED 위치 — data/aed.json 이 없으면 카드 숨김
    loadSubway();        // 지하철 엘리베이터 — data/subway.json 이 없으면 카드 숨김
    // 화면이 떠 있는 동안 10분마다 기상청·주차 JSON 을 다시 읽는다(?t= 로 GitHub Pages 캐시도 피함).
    // 다른 탭에 갔다가 돌아왔을 때 10분이 지났으면 바로 다시 읽는다. 공공 API 를 직접 부르지 않는다(키 노출 방지).
    const REFRESH_MS = 10 * 60 * 1000;
    let lastPull = Date.now();
    const pull = () => { lastPull = Date.now(); loadLiveWeather(); loadParkingLive(); };
    setInterval(() => { if (!document.hidden) pull(); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - lastPull >= REFRESH_MS) pull();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
