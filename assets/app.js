/* 올팍 세이프패스 — app.js
   정적 웹앱: data/appdata.json(공단 스냅샷)을 기본 데이터로 읽고,
   실시간 기상은 Open-Meteo Forecast API(키 불필요)를 fetch()로 직접 호출한다.
   화면은 4개 탭(오늘 · 안전지도 · 맞춤·기상 · 자주 묻는 질문)으로 나뉜다. */
(() => {
  'use strict';

  /* '오늘'은 접속 시각(KST) 기준. 스냅샷 데이터는 appdata.json 이 갖는다. */
  const TODAY = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const TABS = ['today', 'map', 'care', 'faq'];

  const state = {
    data: null,
    tab: 'today',
    dateKey: TODAY,
    wxSel: 'auto',          // 'auto' = 실시간 자동, 그 외 = 시뮬레이션 모드
    wxLive: { status: 'loading', cur: null, hours: [], mode: null, at: null },
    persona: 'general',
    mapSel: { kind: 'venue', id: 'dome' },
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
    if (l.date !== dateKey) return null;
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
      return Math.max(8, Math.min(98, Math.round(12 + 74 * (demand / 15000))));
    });
    return { slots, vals, shows };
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

  function lotIdOf(text) {
    const m = String(text || '').match(/P\d+[A-B]?/);
    return m ? m[0] : null;
  }

  /* ─────────────────────────────── 탭 */
  function setTab(tab, opts = {}) {
    if (!TABS.includes(tab)) tab = 'today';
    state.tab = tab;
    TABS.forEach(k => {
      const v = document.getElementById('view-' + k);
      if (v) v.hidden = k !== tab;
    });
    $$('[data-tab-link]').forEach(b => {
      if (b.dataset.tabLink === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    if (!opts.silent) {
      history.replaceState(null, '', '#' + tab);
      window.scrollTo({ top: 0, behavior: opts.instant ? 'auto' : 'auto' });
    }
  }

  function wireTabs() {
    $$('[data-tab-link]').forEach(b => {
      b.addEventListener('click', e => {
        e.preventDefault();
        setTab(b.dataset.tabLink);
        if (window.innerWidth <= 760) window.scrollTo({ top: 0 });
      });
    });
    window.addEventListener('hashchange', () => {
      setTab((location.hash || '#today').slice(1), { silent: true });
    });
  }

  /* ─────────────────────────────── 오늘 */
  const PERSONA_LABEL = { general: '일반', wheel: '휠체어', stroller: '유모차', senior: '고령자' };
  const ICON = {
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    route: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="6" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.4 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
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
    $('#whoSeg').innerHTML = PERSONAS.map(x =>
      `<button type="button" data-p="${x.k}" aria-pressed="${state.persona === x.k}">${x.label}</button>`).join('');
    $$('#whoSeg button').forEach(b => b.onclick = () => {
      state.persona = b.dataset.p;
      renderToday();
      renderCare();
      refocus(`#whoSeg [data-p="${b.dataset.p}"]`);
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
    const alertRow = $('#alertRow');
    alertRow.hidden = !alerts.length;
    alertRow.innerHTML = alerts.length ? `<ul>${alerts.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '';

    // 신호 카드
    const signal = $('#signal');
    setGradeVars(signal, g.key);
    setGradeVars($('.plan'), g.key);
    $('#lamp').dataset.g = g.key;
    $('#todayDate').textContent = `${+dateKey.slice(5, 7)}월 ${+dateKey.slice(8, 10)}일 ${wd(dateKey)}요일` + (dateKey === TODAY ? ' · 오늘' : '');
    $('#todayLive').innerHTML = liveBadgeHTML();
    $('#heroGrade').textContent = GRADE_TEXT[g.key] || g.label;
    $('#signalStatus').textContent = `${md(dateKey)} ${GRADE_TEXT[g.key] || g.label}, 예상 주차 점유 ${risk.occ.pct}%`;
    $('#heroPct').innerHTML = `예상 주차 점유 <b>${risk.occ.pct}%</b>`;
    const kind = $('#heroKind');
    kind.textContent = risk.occ.kind === 'official' ? '공식' : '추정';
    kind.className = 'tag' + (risk.occ.kind === 'official' ? ' t-official' : '');

    const evEl = $('#heroEvent');
    if (!main) {
      const nb = nextBusyDay(dateKey);
      evEl.innerHTML = (risk.adj
        ? `공연은 없지만 ${MODE_LABEL[risk.mode]} 영향으로 한 단계 높여 안내해요.`
        : '예정된 공연이 없어 주차장이 여유로운 날이에요.')
        + (nb ? `<small>다음 혼잡일: <button type="button" class="link-btn" data-dk="${nb.dk}">${md(nb.dk)}(${wd(nb.dk)}) ${nb.r.occ.pct}% ${esc(GRADE_TEXT[nb.r.gradeAdj.key])} 보기 →</button></small>` : '');
      const lb = evEl.querySelector('.link-btn');
      if (lb) lb.onclick = () => selectDate(lb.dataset.dk);
    } else {
      const others = eventCount > 1 ? `<small>같은 날 다른 공연 ${eventCount - 1}건 · 총 ${nfmt(risk.occ.totalSeats)}석</small>` : `<small>${esc(venueOf(main.ev).name)} ${nfmt(main.seats)}석</small>`;
      evEl.innerHTML = `<span class="when">${main.start}</span>${esc(main.ev.title)}${others}`;
    }

    renderWho();

    // 이 등급이 나온 이유
    const why = [];
    const occ = risk.occ;
    if (occ.kind === 'official') {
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
    const mLabel = MODE_LABEL[risk.mode] || '맑음';
    const wxSrc = state.wxSel !== 'auto' ? '시뮬레이션' : (dateKey === TODAY && state.wxLive.mode ? '실시간' : (wxDay ? '예보' : '예보 없음'));
    const weak = state.persona !== 'general';
    let wxEff;
    if (risk.mode === 'rain') wxEff = '<b class="up">+1단계</b>';
    else if (risk.mode === 'heat' || risk.mode === 'cold') wxEff = weak ? '<b class="up">+1단계</b>' : '<b class="flat">교통약자만 +1</b>';
    else wxEff = '<b class="flat">영향 없음</b>';
    if (risk.adj && risk.grade.key === 'danger') wxEff = '<b class="flat">최고 단계 유지</b>';
    why.push([`날씨 ${mLabel} (${wxSrc}) · 동행 ${PERSONA_LABEL[state.persona]}`, wxEff]);
    $('#whyList').innerHTML = why.map(([k, v]) => `<li><span>${k}</span>${v}</li>`).join('')
      + `<li class="why-sum"><span>최종 신호</span><b>${esc(GRADE_TEXT[g.key])}</b></li>`;

    renderPlan(risk, main, shows);

    // 지금 확인한 수치
    const live = d.live;
    const realPct = Math.round((live.realtime_parked / live.capacity) * 1000) / 10;
    const lc = dateKey === TODAY ? liveNow() : null;
    const facts = [
      { k: '주차 현황 <span class="tag t-real">실측</span>', v: `${nfmt(live.realtime_parked)}<small>대</small>`, s: `${nfmt(live.capacity)}면 중 ${realPct}% · ${md(live.date)} 수집` },
      { k: `예상 점유 <span class="tag${occ.kind === 'official' ? ' t-official' : ''}">${occ.kind === 'official' ? '공식' : '추정'}</span>`, v: `${occ.pct}<small>%</small>`, s: occ.bonus ? `동시공연 +${occ.bonus}%p 포함` : (occ.kind === 'official' ? 'KSPO 게시값' : '좌석 규모 산식') },
      lc
        ? { k: '날씨 <span class="tag t-live">실시간</span>', v: `${Math.round(lc.temperature_2m)}<small>℃</small>`, s: `${condShort(wmoCond(lc.weather_code))} · 습도 ${lc.relative_humidity_2m}%` }
        : { k: '날씨 <span class="tag">예보</span>', v: wxDay ? `${wxDay.high_c}<small>℃</small>` : '—', s: wxDay ? `${condShort(wxDay.condition)} · 비 ${wxDay.precipitation_chance}%` : '예보 없음' },
    ];
    $('#facts').innerHTML = facts.map(f => `<div class="fact"><span class="fact-k">${f.k}</span><span class="fact-v">${f.v}</span><span class="fact-s">${esc(f.s)}</span></div>`).join('');

    renderGantt(shows);
    renderChart(risk, main, shows);
  }

  function renderPlan(risk, main, shows) {
    const g = risk.gradeAdj;
    const v = venueForDate(state.dateKey);
    const lotId = lotIdOf(v.nearest_parking) || 'P5';
    const cap = lotCapacity(lotId);
    const walk = (String(v.nearest_parking).match(/도보\s*[0-9~]+분/) || [])[0] || '도보 5분 내외';
    const gate = (v.gates || [])[0] || '남2문';
    const p = state.persona;
    const items = [];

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

    // 2. 이동·주차
    if (p === 'wheel') {
      items.push({ ic: 'route', k: '이동 · 휠체어', v: '동2문 휠체어 진입로', s: '그래피티의 벽 주차장 → 올림픽공원역 쪽 경사로 · 복지카드 주차 50%' });
    } else if (risk.mode === 'rain') {
      items.push({ ic: 'route', k: '이동 · 우천', v: '지하주차장 먼저 (P2·소마미술관 지하)', s: '실내로 바로 이어져요 · 입차 지연 감안해 20분 일찍' });
    } else if (p === 'stroller') {
      items.push({ ic: 'route', k: '이동 · 유모차', v: '지하 연결 주차장 P2 (올림픽홀 지하)', s: '물품보관소는 공연 1시간 전부터 · 유아 놀이방은 없어요' });
    } else if (main && (g.key === 'danger' || g.key === 'busy')) {
      items.push({ ic: 'route', k: '이동', v: '지하철 5·9호선 올림픽공원역', s: `3번 출구 → ${v.name} 도보 10분 · 주차장 만차 가능성 높음` });
    } else {
      items.push({ ic: 'route', k: p === 'senior' ? '이동 · 고령자' : '주차', v: `${lotId} 주차장${cap ? ` ${nfmt(cap)}면` : ''}`, s: `${v.name}까지 ${walk} · ${gate} 진입${p === 'senior' ? ' · 국가유공자 주차 50%' : ''}` });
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

    $('#planList').innerHTML = items.map(it => `<li${it.warn ? ' class="is-warn"' : ''}>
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
    const { slots, vals } = timeline(state.dateKey);
    const peak = Math.max(...vals);
    const off = officialFor(state.dateKey);

    if (!shows.length) {
      $('#chart').innerHTML = '<p class="chart-empty">공연이 없는 날이에요. 시간대별 예측은 공연 일정이 있는 날에 표시돼요.</p>';
      $('#chartConcl').innerHTML = '';
      return;
    }

    const bars = vals.map((v, i) => `<i class="g-${gradeOf(v).key}${v >= peak - 3 ? ' is-peak' : ''}" style="--v:${v}" title="${fmtMin(slots[i])} ${v}%"></i>`).join('');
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
    $('#chartConcl').innerHTML = `<b>${t1}~${t2}</b>에 가장 붐벼요. 공연 ${minBefore}분 전(${hm})까지 도착하세요.`;
  }

  /* ─────────────────────────────── 안전지도 */
  const MAP = {
    gates: [
      { id: '서2문', x: 70, y: 215 },
      { id: '서1문', x: 70, y: 455 },
      { id: '북2문', x: 355, y: 58 },
      { id: '동2문', x: 830, y: 255 },
      { id: '남2문', x: 742, y: 620 },
      { id: '남3문', x: 468, y: 620 },
      { id: '남4문', x: 205, y: 620 },
    ],
    lots: [
      { id: 'P4', x: 330, y: 150 },
      { id: 'P5', x: 534, y: 196 },
      { id: 'P11', x: 700, y: 152 },
      { id: 'P2', x: 742, y: 312 },
      { id: 'P6', x: 788, y: 396 },
      { id: 'P7', x: 640, y: 540 },
      { id: 'P1', x: 600, y: 588 },
    ],
    venues: [
      { key: 'dome', id: 'KSPO DOME', x: 556, y: 268, w: 150 },
      { key: 'hall', id: '올림픽홀', x: 648, y: 360, w: 118 },
      { key: 'arena', id: '라이브 아레나', x: 734, y: 442, w: 150 },
      { key: 'woori', id: '우리금융아트홀', x: 566, y: 472, w: 180 },
      { key: 'kart', id: 'K-아트홀', x: 452, y: 420, w: 118 },
      { key: 'muse', id: '뮤즈라이브', x: 444, y: 516, w: 118 },
    ],
    paths: [
      'M355,58 L355,124 L430,186 L470,232',
      'M830,255 L760,268 L690,280 L632,272',
      'M742,620 L690,560 L650,512 L608,492',
      'M468,620 L455,572 L444,548',
      'M205,620 L300,560 L380,470 L392,432',
      'M70,455 L200,450 L330,436 L392,426',
      'M70,215 L200,210 L282,176 L296,162',
    ],
  };

  const isMainVenue = key => venueForDate(state.dateKey).key === key;

  function renderMap() {
    const d = state.data;
    const sel = state.mapSel;
    let s = '';

    s += '<defs><marker id="evacArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#E2A23C"/></marker></defs>';

    // 공원 바탕
    s += '<rect class="park" x="70" y="58" width="760" height="562" rx="64"/>';
    s += '<path class="water" d="M188,246 C246,200 384,198 432,244 C470,280 452,352 388,378 C326,402 238,388 198,346 C164,310 156,278 188,246 Z"/>';
    s += '<text class="lbl" x="310" y="300" text-anchor="middle">몽촌해자</text>';
    s += '<rect class="lawn" x="524" y="100" width="186" height="86" rx="26"/>';
    s += '<text class="lbl" x="617" y="148" text-anchor="middle">잔디마당</text>';

    // 보행 동선
    MAP.paths.forEach(p => { s += `<path class="path" d="${p}"/>`; });

    // 대피로
    s += '<path class="evac" marker-end="url(#evacArrow)" d="M556,244 L556,150 L392,104"/>';
    s += '<path class="evac" marker-end="url(#evacArrow)" d="M708,462 L740,560 L742,606"/>';

    // 선택 지점 → 진입 동선 (핀보다 아래에 그린다)
    const route = routeForSel();
    if (route) s += `<path class="route" d="${route}"/>`;

    // 지하철역
    s += `<g><rect class="stn" x="592" y="648" width="214" height="42" rx="21"/>
      <circle class="stn-badge" cx="616" cy="669" r="13"/>
      <text class="stn-badge-lbl" x="616" y="674" text-anchor="middle" font-size="10">5·9</text>
      <text class="stn-lbl" x="638" y="675" font-size="15">올림픽공원역</text></g>`;
    s += `<g><rect class="stn" x="52" y="648" width="200" height="42" rx="21"/>
      <circle class="stn-badge" cx="76" cy="669" r="13"/>
      <text class="stn-badge-lbl" x="76" y="674" text-anchor="middle" font-size="12">8</text>
      <text class="stn-lbl" x="98" y="675" font-size="15">몽촌토성역</text></g>`;

    // 출입문
    MAP.gates.forEach(g => {
      s += `<circle class="gate-dot" cx="${g.x}" cy="${g.y}" r="7"/>`;
      const anchor = g.x > 700 ? 'end' : g.x < 100 ? 'start' : 'middle';
      const dx = g.x > 700 ? -14 : g.x < 100 ? 14 : 0;
      const dy = g.y > 600 ? -16 : g.y < 100 ? -14 : 5;
      s += `<text class="gate-lbl" x="${g.x + dx}" y="${g.y + dy}" text-anchor="${anchor}" font-size="15">${g.id}</text>`;
    });

    // 주차장
    MAP.lots.forEach(l => {
      const on = sel.kind === 'lot' && sel.id === l.id;
      s += `<g class="pin${on ? ' is-sel' : ''}" data-kind="lot" data-id="${l.id}" tabindex="0" role="button" aria-label="${l.id} 주차장 정보">
        <rect class="lot" x="${l.x - 35}" y="${l.y - 17}" width="70" height="34" rx="10"/>
        <text class="lot-lbl" x="${l.x}" y="${l.y + 7}" text-anchor="middle" font-size="19">${l.id}</text>
      </g>`;
    });

    // 공연장
    MAP.venues.forEach(v => {
      const wide = v.w;
      const on = sel.kind === 'venue' && sel.id === v.key;
      const main = isMainVenue(v.key);
      s += `<g class="pin${on ? ' is-sel' : ''}" data-kind="venue" data-id="${v.key}" tabindex="0" role="button" aria-label="${v.id} 정보">
        <rect class="venue${main ? ' is-main' : ''}" x="${v.x - wide / 2}" y="${v.y - 21}" width="${wide}" height="42" rx="12"/>
        <text class="venue-lbl" x="${v.x}" y="${v.y + 7}" text-anchor="middle" font-size="20">${v.id}</text>
      </g>`;
    });

    // 선택 지점 → 진입 동선: 위에서 이미 그림

    $('#parkMap').innerHTML = s;
    $$('#parkMap .pin').forEach(pin => {
      const pick = () => {
        state.mapSel = { kind: pin.dataset.kind, id: pin.dataset.id };
        renderMap();
        renderDetail();
      };
      pin.addEventListener('click', pick);
      pin.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
      });
    });

    const live = d.live;
    $('#mapLive').innerHTML = `지금 <b>${nfmt(live.realtime_parked)}대</b> / ${nfmt(live.capacity)}대 주차 중`;
  }

  function routeForSel() {
    const sel = state.mapSel;
    const lot = MAP.lots.find(l => l.id === sel.id);
    if (sel.kind === 'lot' && lot) {
      const venue = venueForLot(sel.id);
      const gate = gateForLot(sel.id);
      if (gate && venue) return `M${gate.x},${gate.y} L${lot.x},${lot.y} L${venue.x},${venue.y - 24}`;
    }
    if (sel.kind === 'venue') {
      const v = MAP.venues.find(x => x.key === sel.id);
      const info = state.data.venues.find(x => x.key === sel.id);
      if (v && info) {
        const gate = MAP.gates.find(g => g.id === (info.gates || [])[0]);
        const lotId = lotIdOf(info.nearest_parking);
        const l = MAP.lots.find(x => x.id === lotId);
        if (gate && l) return `M${gate.x},${gate.y} L${l.x},${l.y} L${v.x},${v.y - 24}`;
        if (gate) return `M${gate.x},${gate.y} L${v.x},${v.y - 24}`;
      }
    }
    return '';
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
      <div class="detail-big"><b>${main ? esc(main.start) : '—'}</b><span>${main ? '공연 시작' : '이 날 공연 없음'}</span></div>
      ${main ? `<p class="detail-sub" style="margin-top:6px">${esc(main.ev.title)}</p>` : ''}
      <dl class="detail-rows">
        <div><dt class="k">주차</dt><dd class="v">${esc(info.nearest_parking)}</dd></div>
        <div><dt class="k">진입</dt><dd class="v">${esc((info.gates || []).join(' · '))}</dd></div>
        <div><dt class="k">대피로</dt><dd class="v">${esc((info.gates || ['남2문'])[0])} 방면</dd></div>
      </dl>
      <p class="detail-note">${main ? '이 공연장은 이 날 ' + shows.length + '회 공연이 있어요.' : '이 날은 공연이 없어 주변이 한산해요.'} 약도는 실제 축척이 아닙니다.</p>`;
  }

  /* ─────────────────────────────── 맞춤·기상 */
  const WX_MODES = [
    { k: 'auto', label: '실시간' },
    { k: 'clear', label: '맑음' },
    { k: 'rain', label: '우천' },
    { k: 'heat', label: '폭염' },
    { k: 'cold', label: '한파' },
  ];

  const curModeOf = () => (state.wxSel === 'auto' ? wxModeFor(state.dateKey) : state.wxSel);

  function liveBadgeHTML() {
    const l = state.wxLive;
    if (l.status === 'live') {
      return `<span class="wx-dot" aria-hidden="true"></span>실시간 (Open-Meteo Live) · ${esc(hmOf(l.at))} 관측`;
    }
    if (l.status === 'loading') {
      return `<span class="wx-dot is-wait" aria-hidden="true"></span>실시간 기상 불러오는 중…`;
    }
    return `<span class="wx-dot is-fallback" aria-hidden="true"></span>실시간 연결 실패 — 예보 스냅샷(${esc(state.data.live.collected_at)})으로 계속 동작`;
  }

  function liveModeOf(cur, hours, todayKey, lows) {
    if (!cur) return null;
    if (Number(cur.precipitation || 0) > 0 || RAIN_CODES.has(Number(cur.weather_code))) return 'rain';
    const todayProbs = hours.filter(h => h.t.slice(0, 10) === todayKey)
      .map(h => (h.p == null ? 0 : h.p));
    if (todayProbs.length && Math.max(...todayProbs) >= 60) return 'rain';   // 오늘 남은 시간 강수확률 기준
    if (Number(cur.temperature_2m) >= 33) return 'heat';
    if (lows && coldWaveOf(todayKey, lows.prev, lows.today, lows.next)) return 'cold';
    return 'clear';
  }

  /* 실시간 관측에서 강수·한파가 감지되면 위험도와 동선 안내에 자동 반영한다. */
  function liveHazard() {
    const l = state.wxLive;
    if (l.status !== 'live' || state.dateKey !== TODAY || !l.mode || l.mode === 'clear') return null;
    const c = l.cur;
    const observed = Number(c.precipitation || 0) > 0 || RAIN_CODES.has(Number(c.weather_code));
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

  /* Open-Meteo 호출 — 실패·오프라인이면 예보 스냅샷으로 자동 대체된다. */
  async function loadLiveWeather() {
    if (state.data) { renderToday(); renderCare(); }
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
        status: 'live', cur, hours, at: cur.time,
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
    const day = d.weather.days.find(x => x.date === state.dateKey) || d.weather.days[0];
    const now = d.weather.now;
    const aq = d.weather.air_quality;
    const mode = curModeOf();
    const live = state.wxLive;
    const lc = state.dateKey === TODAY ? liveNow() : null;

    $('#wxSeg').innerHTML = WX_MODES.map(m =>
      `<button type="button" data-wx="${m.k}" aria-pressed="${state.wxSel === m.k}">${m.label}</button>`).join('');
    $$('#wxSeg button').forEach(b => b.onclick = () => {
      state.wxSel = b.dataset.wx;
      renderToday();
      renderCare();
      refocus(`#wxSeg [data-wx="${b.dataset.wx}"]`);
    });

    $('#wxLive').innerHTML = liveBadgeHTML();
    $('#wxCap').textContent = state.wxSel === 'auto'
      ? '실시간 기상이 자동 반영돼요. 버튼을 누르면 시뮬레이션으로 바꿔 테스트할 수 있어요.'
      : '시뮬레이션 모드예요 — ‘실시간’을 누르면 실제 관측값으로 돌아갑니다.';

    const label = MODE_LABEL[mode] || '맑음';
    const bigT = lc ? `${Number(lc.temperature_2m).toFixed(1)}°` : (day ? `${day.high_c}°` : `${now.temperature_c}°`);
    $('#wxNow').innerHTML = `${label} ${bigT}`
      + `<span>${lc ? '실시간 관측' : '예보 스냅샷'}`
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
      const n = window.innerWidth <= 560 ? 8 : 12;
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

  function renderPersona() {
    const d = state.data;
    const p = state.persona;
    $('#personaSeg').innerHTML = PERSONAS.map(x =>
      `<button type="button" data-p="${x.k}" aria-pressed="${p === x.k}">${x.label}</button>`).join('');
    $$('#personaSeg button').forEach(b => b.onclick = () => {
      state.persona = b.dataset.p;
      renderToday();
      renderCare();
      refocus(`#personaSeg [data-p="${b.dataset.p}"]`);
    });

    const v = venueForDate(state.dateKey);
    const lotId = lotIdOf(v.nearest_parking) || 'P5';
    const walk = (String(v.nearest_parking).match(/도보\s*[0-9~]+분/) || [])[0] || '도보 5분 내외';
    const gate = (v.gates || [])[0] || '남2문';

    const data = {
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
        note: '엘리베이터 정보는 공식 안내에 없어요. 방문 전 안내센터(02-2180-3564~5)에 확인을 권장해요.',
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

    $('#bfReco').innerHTML = `<b>${esc(lotId)}</b><span>추천 주차 · ${esc(v.name)} ${esc(walk)}</span>`;
    $('#bfRows').innerHTML = data.rows.map(([k, val]) =>
      `<div><dt>${esc(k)}</dt><dd>${val}</dd></div>`).join('');
    $('#bfNote').textContent = data.note;
  }

  /* ─────────────────────────────── FAQ · 연락 · 출처 */
  function renderFaq() {
    const q = state.faqQuery.trim().toLowerCase();
    const all = state.data.faq;
    const list = q ? all.filter(f => (f.q + ' ' + f.a).toLowerCase().includes(q)) : all;

    $$('#faqChips button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.q === state.faqQuery.trim())));
    $('#faqMeta').textContent = q
      ? `‘${state.faqQuery.trim()}’ 검색 결과 ${list.length}건`
      : `전체 ${all.length}건 · 질문을 누르면 답이 열려요`;

    $('#faqList').innerHTML = list.length
      ? list.map(f => `<details class="faq-item"><summary>${esc(f.q)}</summary><div class="a">${esc(f.a)}</div></details>`).join('')
      : `<p class="faq-empty">검색 결과가 없어요. 다른 단어로 찾아보세요.</p>`;
  }

  function renderContacts() {
    $('#telList').innerHTML = state.data.contacts.map((c, i) => `
      <li${i === 0 ? ' class="is-emg"' : ''}>
        <span class="tel-n">${esc(c.name)}<small>${esc(c.note)}</small></span>
        <a href="tel:${c.tel.replace(/[^0-9]/g, '')}">${esc(c.tel)}</a>
      </li>`).join('');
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
      + `<br>데이터 기준 ${esc(d.meta.data_as_of)} · 수집 ${esc(d.live.collected_at)}`
      + `<br><b>실시간 기상</b> — Open-Meteo Forecast API(API 키 불필요, CC BY 4.0)를 브라우저에서 직접 호출합니다. 좌표 37.5206, 127.1213(올림픽공원). 호출이 실패하거나 오프라인이면 위 스냅샷 예보로 자동 대체됩니다.`;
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
    const CHIPS = ['휠체어', '주차', '요금', '유모차', '물품보관', '분실'];
    $('#faqChips').innerHTML = CHIPS.map(c => `<button type="button" data-q="${c}" aria-pressed="false">${c}</button>`).join('');
    $$('#faqChips button').forEach(b => b.onclick = () => {
      const on = state.faqQuery.trim() !== b.dataset.q;
      state.faqQuery = on ? b.dataset.q : '';
      $('#faqSearch').value = state.faqQuery;
      renderFaq();
    });
  }

  async function init() {
    // 미리보기(파일로 열기)용 번들은 window.__APPDATA__ 에 데이터를 넣어 둔다.
    state.data = window.__APPDATA__ || await (await fetch('data/appdata.json', { cache: 'no-store' })).json();
    // ?d=YYYY-MM-DD 로 특정 날짜를 바로 열 수 있다(시연·공유용).
    const qd = new URLSearchParams(location.search).get('d');
    if (qd && /^\d{4}-\d{2}-\d{2}$/.test(qd)) state.dateKey = qd;
    wireTabs();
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
    setInterval(() => { if (!document.hidden) loadLiveWeather(); }, 10 * 60 * 1000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
