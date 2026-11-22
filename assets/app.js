/* 올팍 세이프패스 — app.js
   정적 웹앱: web/data/appdata.json 만 읽어 동작하며 서버·외부 API 호출이 없다. */
(() => {
  'use strict';

  const TODAY = '2026-11-22';
  const state = {
    data: null,
    tab: 'today',
    eventId: null,
    dateKey: TODAY,
    showIdx: 0,
    wx: 'auto',
    persona: 'wheel',
    faqQuery: '',
    faqCat: 'all',
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const pad = n => String(n).padStart(2, '0');
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const dObj = s => new Date(s + 'T00:00:00+09:00');
  const wd = s => WD[dObj(s).getDay()];
  const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  const ymd = s => `${s.slice(0, 4)}.${s.slice(5, 7)}.${s.slice(8, 10)}`;
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const fmtMin = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
  const escapeHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nfmt = n => n.toLocaleString('ko-KR');

  /* ---------------------------------------------------------------- model */
  function gradeOf(pct) {
    const g = state.data.model.grade_thresholds;
    return g.find(x => pct >= x.min && pct < x.max) || g[g.length - 1];
  }
  function gradeUp(gKey, steps = 1) {
    const order = ['safe', 'caution', 'busy', 'danger'];
    const i = Math.min(order.length - 1, order.indexOf(gKey) + steps);
    return state.data.model.grade_thresholds.find(x => x.key === order[i]);
  }

  function showsOn(dateKey) {
    const out = [];
    state.data.events.forEach(ev => {
      (ev.dates[dateKey] || []).forEach((t, i) => {
        out.push({ ev, start: t, dur: ev.duration_min, seats: ev.seats || 0, idx: i });
      });
    });
    return out.sort((a, b) => toMin(a.start) - toMin(b.start));
  }

  function officialFor(dateKey) {
    const l = state.data.live;
    if (l.date !== dateKey) return null;
    return l.official_forecast;
  }

  function occupancyFor(dateKey) {
    const shows = showsOn(dateKey);
    const totalSeats = shows.reduce((s, x) => s + x.seats, 0);
    const off = officialFor(dateKey);
    if (off && off.length) {
      const maxPct = Math.max(...off.map(o => o.pct));
      return { pct: maxPct, kind: 'official', totalSeats, shows };
    }
    const pct = Math.min(95, Math.round(12 + 74 * (totalSeats / 15000)));
    return { pct, kind: 'model', totalSeats, shows };
  }

  /* 기상 시나리오 */
  function wxMode() {
    if (state.wx !== 'auto') return state.wx;
    const d = state.data.weather.days.find(x => x.date === state.dateKey);
    if (!d) return 'clear';
    if (d.precipitation_chance >= 60) return 'rain';
    if (d.high_c >= 33) return 'heat';
    if (d.low_c <= -12) return 'cold';
    return 'clear';
  }
  function wxInfo(mode) {
    const d = state.data.weather.days.find(x => x.date === state.dateKey);
    const base = {
      clear: { label: '맑음·건조', icon: '☀️', up: 0 },
      rain: { label: '우천', icon: '🌧️', up: 1 },
      heat: { label: '폭염', icon: '🥵', up: 1 },
      cold: { label: '한파', icon: '🥶', up: 1 },
    }[mode];
    base.day = d || null;
    return base;
  }

  function computeRisk() {
    const occ = occupancyFor(state.dateKey);
    const mode = wxMode();
    const wx = wxInfo(mode);
    let g = gradeOf(occ.pct);
    let adj = 0;
    if (mode === 'rain') adj = 1;
    if ((mode === 'heat' || mode === 'cold') && ['wheel', 'stroller', 'child', 'senior'].includes(state.persona)) adj = 1;
    const gAdj = adj ? gradeUp(g.key, adj) : g;
    return { occ, mode, wx, grade: g, gradeAdj: gAdj, adj };
  }

  /* 시간대 곡선 (모델) */
  function timeline(dateKey) {
    const shows = showsOn(dateKey);
    const slots = [];
    for (let m = 8 * 60; m <= 23 * 60 + 30; m += 30) slots.push(m);
    const base = 1500; // 상시 수요(가정)
    const vals = slots.map(m => {
      let demand = base;
      shows.forEach(s => {
        const st = toMin(s.start), en = st + s.dur;
        const w = (t) => {
          if (t < st - 150 || t > en + 90) return 0;
          if (t >= st - 120 && t <= st - 20) return 1.0;          // 입차 집중
          if (t > st - 20 && t < st) return 0.85;                 // 관람 대기
          if (t >= st && t <= en - 20) return 0.45;               // 공연 중
          if (t > en - 20 && t <= en + 15) return 0.95;           // 종료 직후
          if (t > en + 15 && t <= en + 60) return 0.8;            // 분산
          if (t >= st - 150 && t < st - 120) return 0.4;
          return 0.2;
        };
        demand += s.seats * w(m);
      });
      const pct = Math.max(8, Math.min(98, Math.round(12 + 74 * (demand / 15000))));
      return pct;
    });
    return { slots, vals, shows };
  }

  /* ---------------------------------------------------------------- render: header/hero */
  function renderMeta() {
    const d = state.data;
    $('#asof').textContent = `데이터 기준 ${d.meta.data_as_of}`;
    $('#heroDate').textContent = `${ymd(TODAY)} (${wd(TODAY)}) · ${d.meta.contest}`;
    $('#srcCount').textContent = `출처 ${Object.keys(d.sources).length}종`;
  }

  function renderStats() {
    const d = state.data;
    const occ = occupancyFor(TODAY);
    const live = d.live;
    const realPct = Math.round((live.realtime_parked / live.capacity) * 1000) / 10;
    const todayShows = showsOn(TODAY);
    const wx = d.weather.days[0];
    const aq = d.weather.air_quality;
    const aqGrade = aq && aq.pm10 ? aq.pm10.grade_1h : '—';

    const stats = [
      {
        k: '실시간 주차 점유', v: `${nfmt(live.realtime_parked)}<small>대 / ${nfmt(live.capacity)}대</small>`,
        s: `${realPct}% · 수집 ${live.collected_at.split(' ')[1] || ''}`, meter: realPct,
        color: gradeOf(realPct).color, badge: '실측'
      },
      {
        k: '오늘 공연', v: todayShows.length ? `${todayShows[0].start}<small>${escapeHtml(todayShows[0].ev.venue_name)}</small>` : '없음',
        s: todayShows.length ? escapeHtml(todayShows[0].ev.title) : '공연 일정 없음', badge: '공식'
      },
      {
        k: '예상 주차 점유(공식)', v: `${occ.pct}<small>%</small>`,
        s: occ.kind === 'official' ? 'KSPO 게시값 · 16~20시' : '산식 추정', meter: occ.pct,
        color: gradeOf(occ.pct).color, badge: occ.kind === 'official' ? '실측' : '추정'
      },
      {
        k: `기상 · 대기질`, v: `${wx ? wx.high_c : '—'}°<small>/ ${wx ? wx.low_c : '—'}°</small>`,
        s: `${wx ? wx.condition : ''} · 미세먼지 ${aqGrade}`, badge: '실측'
      },
    ];
    $('#stats').innerHTML = stats.map(s => `
      <div class="stat">
        <span class="k">${s.k} <span class="${s.badge === '실측' ? 'badge-real' : 'badge-est'}">${s.badge}</span></span>
        <span class="v">${s.v}</span>
        <span class="s">${s.s}</span>
        ${s.meter != null ? `<span class="meter"><i style="width:${Math.min(100, s.meter)}%;background:${s.color}"></i></span>` : ''}
      </div>`).join('');

    const r = computeRisk();
    $('#heroBadge').innerHTML = `
      <span class="dot" style="background:${r.gradeAdj.color}"></span>
      <span>
        <b>${r.occ.shows.length ? '오늘 위험도 ' + r.gradeAdj.label : '공연 없는 날'}</b>
        <span>${r.occ.shows.length ? `예상 점유 ${r.occ.pct}% · ${r.adj && r.gradeAdj.key !== r.grade.key ? wxInfo(r.mode).label + ' 1단계 상향' : r.adj ? wxInfo(r.mode).label + ' 시나리오(등급 유지)' : '기상 영향 없음'}` : '주차 여유 예상'}</span>
      </span>`;
  }

  /* ---------------------------------------------------------------- schedule */
  const upcoming = () => {
    const withDates = state.data.events.map(ev => {
      const ds = Object.keys(ev.dates).sort();
      const future = ds.filter(x => x >= TODAY);
      return { ev, ds, future };
    });
    return withDates;
  };

  function renderTabs() {
    const tabs = [
      { k: 'today', label: `오늘 ${md(TODAY)}` },
      { k: 'soon', label: '다가오는 공연' },
      { k: 'past', label: '지난 공연' },
    ];
    $('#dayTabs').innerHTML = tabs.map(t => `
      <button role="tab" type="button" data-tab="${t.k}" aria-selected="${state.tab === t.k}">${t.label}</button>`).join('');
    $$('#dayTabs button').forEach(b => b.onclick = () => {
      state.tab = b.dataset.tab;
      const list = filteredEvents();
      if (list.length) selectEvent(list[0].ev.id, list[0].date);
      renderTabs(); renderStrip();
    });
  }

  function filteredEvents() {
    const out = [];
    upcoming().forEach(({ ev, ds, future }) => {
      if (state.tab === 'today') {
        if (ev.dates[TODAY]) out.push({ ev, date: TODAY });
      } else if (state.tab === 'soon') {
        const f = future.filter(x => x !== TODAY);
        if (f.length) out.push({ ev, date: f[0] });
      } else {
        const p = ds.filter(x => x < TODAY);
        if (p.length) out.push({ ev, date: p[p.length - 1] });
      }
    });
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : toMin((a.ev.dates[a.date] || ['00:00'])[0]) - toMin((b.ev.dates[b.date] || ['00:00'])[0])));
  }

  function selectEvent(id, date) {
    state.eventId = id;
    state.dateKey = date;
    const ev = state.data.events.find(e => e.id === id);
    state.showIdx = 0;
  }

  function renderStrip() {
    const list = filteredEvents();
    if (!state.eventId || !list.some(x => x.ev.id === state.eventId)) {
      if (list.length) selectEvent(list[0].ev.id, list[0].date);
    }
    $('#eventStrip').innerHTML = list.map(({ ev, date }) => {
      const times = (ev.dates[date] || []).join(' · ');
      const status = date === TODAY ? '<span class="tagline st-now">오늘</span>'
        : date > TODAY ? '<span class="tagline st-soon">예정</span>' : '<span class="tagline st-past">종료</span>';
      return `<button class="ev" type="button" role="listitem" data-id="${ev.id}" data-date="${date}" aria-pressed="${state.eventId === ev.id}">
        ${status}
        <span class="t">${escapeHtml(ev.title)}</span>
        <span class="m">${md(date)}(${wd(date)}) ${times} · ${escapeHtml(ev.venue_name)}${ev.estimated ? ' · 일정 추정' : ''}</span>
      </button>`;
    }).join('');
    $$('#eventStrip .ev').forEach(b => b.onclick = () => {
      selectEvent(b.dataset.id, b.dataset.date);
      renderStrip(); renderRisk(); renderChart(); renderMap(); renderRoute();
    });
  }

  /* ---------------------------------------------------------------- risk panel */
  function renderRisk() {
    const ev = state.data.events.find(e => e.id === state.eventId);
    if (!ev) { $('#riskPanel').innerHTML = '<p class="empty">선택된 공연이 없습니다.</p>'; return; }
    const date = state.dateKey;
    const r = computeRisk();
    const shows = showsOn(date);
    const others = shows.filter(s => s.ev.id !== ev.id);
    const seatsRatio = ev.seats ? (ev.seats / state.data.parking.inventory_realtime_scope) : null;
    const official = officialFor(date);

    const advice = [];
    if (r.gradeAdj.key === 'danger' || r.gradeAdj.key === 'busy') {
      advice.push('가급적 지하철 5·9호선 올림픽공원역 이용');
      advice.push('공연 시작 90분 전 도착 권장');
    } else {
      advice.push('주차 여유 — 자가용 이용 가능');
    }
    if (others.length) advice.push(`같은 날 다른 공연 ${others.length}건 동시 진행`);
    if (r.mode === 'rain') advice.push('지하주차장(P2·소마미술관 지하) 우선');
    advice.push(r.gradeAdj.key === 'danger' ? '종료 직후 15분 혼잡 — 로비에서 대기 후 이동' : '종료 후 분산 이동 권장');

    $('#riskPanel').innerHTML = `
      <div class="risk-top">
        <div class="grade" data-g="${r.gradeAdj.key}">
          <span class="g-dot" style="background:${r.gradeAdj.color}"></span>
          <span>${r.gradeAdj.label}</span>
        </div>
        <div>
          <div class="risk-title">${escapeHtml(ev.title)}</div>
          <div class="risk-sub">${md(date)}(${wd(date)}) ${(ev.dates[date] || []).join(' · ')} · ${escapeHtml(ev.venue_name)} · ${nfmt(ev.seats || 0)}석${ev.estimated ? ' · 회차 일정 추정' : ''}</div>
        </div>
      </div>
      <div class="risk-metrics">
        <div class="metric">
          <div class="k">예상 주차 점유 <span class="${r.occ.kind === 'official' ? 'badge-real' : 'badge-est'}">${r.occ.kind === 'official' ? '공식값' : '추정'}</span></div>
          <div class="v">${r.occ.pct}<em>%</em> ${r.gradeAdj.key !== r.grade.key ? `<em>→ ${r.gradeAdj.label} 보정</em>` : ''}</div>
        </div>
        <div class="metric">
          <div class="k">주차 1면당 관람객</div>
          <div class="v">${seatsRatio ? seatsRatio.toFixed(1) : '—'}<em>명 (2,200면 기준)</em></div>
        </div>
        <div class="metric">
          <div class="k">같은 날 공연</div>
          <div class="v">${shows.length}<em>건 / ${nfmt(r.occ.totalSeats)}석</em></div>
        </div>
      </div>
      ${others.length ? `<div class="alert-box"><b>⚠ 동시 개최 경보</b><span>${md(date)}(${wd(date)}) 같은 날 ${shows.length}개 공연이 겹칩니다. 입·출차와 종료 동선이 겹치므로 대중교통을 권장합니다.</span>
        <ul>${shows.map(s => `<li>${s.start} · ${escapeHtml(s.ev.venue_name)} (${nfmt(s.seats)}석) — ${escapeHtml(s.ev.title)}${s.ev.estimated ? ' <em class="est">(회차 일정 추정)</em>' : ''}</li>`).join('')}</ul></div>` : ''}
      <div class="advice"><ul>${advice.map(a => `<li>${escapeHtml(a)}</li>`).join('')}</ul></div>
      ${official ? `<p class="fine">공식 예측값(KSPO 주차장 예상 이용률): ${official[0].time.slice(11, 16)}~${official[official.length - 1].time.slice(11, 16)} 구간 <b>${official[0].pct}%</b> — 차트에 점선으로 표시했습니다.</p>` : ''}
    `;
  }

  /* ---------------------------------------------------------------- chart */
  function renderChart() {
    const svg = $('#chart');
    const W = 720, H = 260, L = 40, R = 14, T = 16, B = 34;
    const { slots, vals, shows } = timeline(state.dateKey);
    const n = slots.length;
    const x = i => L + (i + 0.5) * ((W - L - R) / n);
    const bw = Math.max(4, ((W - L - R) / n) * 0.62);
    const y = v => T + (1 - v / 100) * (H - T - B);

    let g = '';
    // grid
    [0, 25, 50, 70, 90, 100].forEach(v => {
      const th = state.data.model.grade_thresholds.find(t => t.min === v);
      const col = v === 50 ? '#c98a00' : v === 70 ? '#d9611c' : v === 90 ? '#c62828' : '#dde5ee';
      g += `<line x1="${L}" y1="${y(v)}" x2="${W - R}" y2="${y(v)}" stroke="${col}" stroke-width="${v && v < 100 ? 1 : 1}" stroke-dasharray="${v && v < 100 ? '4 4' : '0'}" opacity="${v && v < 100 ? .7 : .9}"/>`;
      g += `<text x="${L - 6}" y="${y(v) + 3.5}" text-anchor="end" font-size="9" fill="#8fa0b5">${v}</text>`;
    });

    // bands
    shows.forEach(s => {
      const st = toMin(s.start), en = st + s.dur;
      const x0 = L + ((st - 120 - 480) / 30) * ((W - L - R) / n);
      const x1 = L + ((st - 480) / 30) * ((W - L - R) / n);
      const y0 = L + ((en - 480) / 30) * ((W - L - R) / n);
      g += `<rect x="${x0}" y="${T}" width="${Math.max(2, x1 - x0)}" height="${H - T - B}" fill="#0b5cab" opacity=".07"/>`;
      g += `<rect x="${x1}" y="${T}" width="${Math.max(2, y0 - x1)}" height="${H - T - B}" fill="#c62828" opacity=".08"/>`;
    });

    // bars
    vals.forEach((v, i) => {
      const gr = gradeOf(v);
      g += `<rect x="${x(i) - bw / 2}" y="${y(v)}" width="${bw}" height="${y(0) - y(v)}" rx="2" fill="${gr.color}" opacity=".85"/>`;
    });

    // official overlay
    const off = officialFor(state.dateKey);
    if (off) {
      const pts = off.map(o => {
        const m = toMin(o.time.slice(11, 16));
        const i = (m - 480) / 30;
        return [L + i * ((W - L - R) / n), y(o.pct)];
      });
      g += `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="#0f1e2e" stroke-width="2.4" stroke-dasharray="6 4"/>`;
      pts.forEach(p => { g += `<circle cx="${p[0]}" cy="${p[1]}" r="3.2" fill="#fff" stroke="#0f1e2e" stroke-width="2"/>`; });
      g += `<text x="${pts[0][0]}" y="${pts[0][1] - 10}" font-size="10" font-weight="800" fill="#0f1e2e">공식 ${off[0].pct}%</text>`;
    }

    // x labels
    slots.forEach((m, i) => {
      if (m % 120 === 0) g += `<text x="${x(i)}" y="${H - 14}" text-anchor="middle" font-size="9.5" fill="#8fa0b5">${fmtMin(m)}</text>`;
    });
    // show markers
    shows.forEach(s => {
      const xi = L + ((toMin(s.start) - 480) / 30) * ((W - L - R) / n);
      g += `<line x1="${xi}" y1="${T}" x2="${xi}" y2="${H - B}" stroke="#0f1e2e" stroke-width="1" opacity=".35"/>`;
      g += `<text x="${xi + 3}" y="${H - B - 4}" font-size="9" fill="#42546b">${s.start} ${s.ev.venue_name}</text>`;
    });

    svg.innerHTML = `<title>시간대별 혼잡 예측</title>` + g;
    $('#chartDesc').textContent = `${state.dateKey} 시간대별 예상 주차 점유율 그래프. 최고 ${Math.max(...vals)}%.`;

    $('#chartLegend').innerHTML = state.data.model.grade_thresholds.map(t =>
      `<span><i style="background:${t.color}"></i>${t.label} ${t.min}~${t.max > 100 ? 100 : t.max}%</span>`).join('')
      + `<span><i style="background:#0b5cab;opacity:.14"></i>입차 집중 구간</span><span><i style="background:#c62828;opacity:.16"></i>종료·분산 구간</span>`;

    const peak = Math.max(...vals);
    const peakIdx = vals.indexOf(peak);
    $('#chartNote').innerHTML = `
      막대는 <b>자체 산출 모델</b> 추정값입니다(공연 시작 2시간 전 입차 집중, 종료 직후 분산 반영 · 기준 상시수요 1,500대 가정).
      ${off ? '검은 점선은 KSPO가 게시한 <b>공식 예상 이용률</b>입니다.' : '이 날짜는 KSPO 공식 예상 이용률이 게시되지 않아(주말 KSPO DOME 공연일만 제공) 추정값만 표시합니다.'}
      최고 예상 <b>${peak}%</b> (${fmtMin(slots[peakIdx])}경).`;
  }

  /* ---------------------------------------------------------------- map */
  const MAP = {
    gates: [
      { id: '북2문', x: 430, y: 44, label: '북2문' },
      { id: '동2문', x: 700, y: 190, label: '동2문' },
      { id: '남2문', x: 700, y: 344, label: '남2문' },
      { id: '남3문', x: 470, y: 400, label: '남3문' },
      { id: '남4문', x: 230, y: 400, label: '남4문' },
      { id: '서1문', x: 52, y: 300, label: '서1문' },
      { id: '서2문', x: 60, y: 150, label: '서2문' },
    ],
    lots: [
      { id: 'P4', x: 405, y: 96 }, { id: 'P5', x: 505, y: 124 }, { id: 'P11', x: 596, y: 86 },
      { id: 'P2', x: 596, y: 178 }, { id: 'P6', x: 560, y: 268 },
      { id: 'P7', x: 500, y: 372 }, { id: 'P1', x: 640, y: 352 },
    ],
    venues: [
      { key: 'dome', id: 'KSPO DOME', x: 512, y: 176 },
      { key: 'hall', id: '올림픽홀', x: 592, y: 226 },
      { key: 'arena', id: '라이브 아레나', x: 628, y: 296 },
      { key: 'woori', id: '우리금융아트홀', x: 540, y: 320 },
      { key: 'kart', id: 'K-아트홀', x: 448, y: 292 },
      { key: 'muse', id: '뮤즈라이브', x: 448, y: 358 },
    ],
  };

  function renderMap() {
    const ev = state.data.events.find(e => e.id === state.eventId);
    const v = ev ? ev.venue_key : 'dome';
    const svg = $('#parkMap');
    let s = '';
    s += `<defs><linearGradient id="parkG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eaf5ee"/><stop offset="1" stop-color="#e2eff3"/></linearGradient></defs>`;
    s += `<rect x="24" y="24" width="712" height="372" rx="26" fill="url(#parkG)" stroke="#c9dfd4" stroke-width="1.5"/>`;
    s += `<text x="44" y="52" font-size="11" fill="#7e9a8c" font-weight="700">올림픽공원 (개략도)</text>`;
    // water / green hint
    s += `<ellipse cx="300" cy="250" rx="120" ry="62" fill="#cfe7ef" opacity=".55"/>`;
    s += `<text x="300" y="254" text-anchor="middle" font-size="10" fill="#6b93a3">몽촌해자</text>`;
    s += `<rect x="150" y="120" width="150" height="80" rx="18" fill="#dcefdc" opacity=".8"/>`;
    s += `<text x="225" y="165" text-anchor="middle" font-size="10" fill="#6f8f6f">잔디마당·광장</text>`;

    // gates
    MAP.gates.forEach(g => {
      s += `<circle cx="${g.x}" cy="${g.y}" r="7" fill="#0b5cab"/>`;
      s += `<text x="${g.x}" y="${g.y - 12}" text-anchor="middle" font-size="10.5" font-weight="800" fill="#0b5cab">${g.label}</text>`;
    });
    // lots
    MAP.lots.forEach(l => {
      s += `<rect x="${l.x - 13}" y="${l.y - 9}" width="26" height="18" rx="4" fill="#ffffff" stroke="#97a9bd"/>`;
      s += `<text x="${l.x}" y="${l.y + 3.5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#42546b">${l.id}</text>`;
    });
    // venues
    MAP.venues.forEach(vn => {
      const on = vn.key === v;
      s += `<g><rect x="${vn.x - 46}" y="${vn.y - 13}" width="92" height="26" rx="7" fill="${on ? '#0b5cab' : '#ffffff'}" stroke="${on ? '#0b5cab' : '#b8c7d6'}"/>`;
      s += `<text x="${vn.x}" y="${vn.y + 4}" text-anchor="middle" font-size="9.5" font-weight="800" fill="${on ? '#fff' : '#54677e'}">${vn.id}</text></g>`;
    });
    // route
    if (ev) {
      const vInfo = state.data.venues.find(x => x.key === ev.venue_key) || {};
      const vn = MAP.venues.find(x => x.key === ev.venue_key);
      const gateName = (vInfo.gates || [])[0];
      const gate = MAP.gates.find(g => g.id === gateName);
      const lotId = ((vInfo.nearest_parking || '').match(/P\d+/) || [])[0];
      const lot = MAP.lots.find(l => l.id === lotId);
      if (vn && gate) {
        const pts = [[gate.x, gate.y]];
        if (lot) pts.push([lot.x, lot.y]);
        pts.push([vn.x, vn.y]);
        s += `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="#c62828" stroke-width="3" stroke-dasharray="7 5" stroke-linecap="round" opacity=".9"/>`;
        pts.slice(0, -1).forEach(p => { s += `<circle cx="${p[0]}" cy="${p[1]}" r="4.5" fill="#c62828"/>`; });
        s += `<text x="${gate.x - 10}" y="${gate.y + 4}" text-anchor="end" font-size="9" font-weight="800" fill="#c62828">출발</text>`;
      }
    }

    // legend
    s += `<g transform="translate(44,352)"><rect x="0" y="0" width="10" height="10" fill="#0b5cab"/><text x="14" y="9" font-size="9" fill="#6b7c93">출입문</text>
      <rect x="70" y="0" width="16" height="10" fill="#fff" stroke="#97a9bd"/><text x="90" y="9" font-size="9" fill="#6b7c93">주차장</text>
      <rect x="140" y="0" width="62" height="10" rx="3" fill="#0b5cab"/><text x="206" y="9" font-size="9" fill="#6b7c93">선택 공연장</text></g>`;
    svg.innerHTML = `<title>올림픽공원 개략도</title>` + s;
  }

  function renderRoute() {
    const ev = state.data.events.find(e => e.id === state.eventId);
    if (!ev) return;
    const v = state.data.venues.find(x => x.key === ev.venue_key) || {};
    const p = state.persona;
    const routeTitle = p === 'wheel' ? '휠체어 권장 동선' : p === 'stroller' ? '유모차 권장 동선' : p === 'child' ? '어린이 동반 동선' : '고령자 권장 동선';
    const rows = [];
    rows.push({
      n: 1, title: `${routeTitle} — ${v.name}`,
      steps: [`${v.gates && v.gates[0] ? v.gates[0] : '남2문'} 방면 진입`, `${v.nearest_parking || '최근접 주차장'} 주차`, `${v.name}까지 도보 이동`],
    });
    if (p === 'wheel') {
      rows.push({ n: 2, title: '만남의 광장 방면 휠체어 진입로 (공식 안내)', steps: state.data.access.routes[0].steps });
    }
    if (p === 'stroller' || p === 'child') {
      rows.push({ n: 2, title: '지하주차장 연결 구간', steps: ['올림픽홀 지하주차장 · 소마미술관 지하주차장 · 서2문 지하주차장', '우천·한파 시 계단 없는 구간 우선'] });
    }
    if (p === 'senior') {
      rows.push({ n: 2, title: '안내센터 위치', steps: ['평화의 광장 안내센터 02-2180-3564~5', '만남의 광장 안내센터 02-2180-3566'] });
    }
    const dist = v.nearest_parking || '';
    const timeMatch = dist.match(/도보\s*([0-9~]+분)/);
    $('#routeBox').innerHTML = rows.map(r => `
      <div class="route"><span class="n">${r.n}</span><div><b>${escapeHtml(r.title)}</b>
      <ol>${r.steps.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ol></div></div>`).join('')
      + `<p class="fine">최근접 주차장: ${escapeHtml(dist)} (출처: 올림픽공원 주차 안내). 약도의 붉은 점선은 출입문 → 주차장 → 공연장 경로를 단순화한 것입니다.</p>`;
  }

  /* ---------------------------------------------------------------- weather */
  function renderWeather() {
    const modes = [
      { k: 'auto', label: '자동' }, { k: 'clear', label: '맑음' },
      { k: 'rain', label: '우천' }, { k: 'heat', label: '폭염' },
    ];
    if (state.wx === 'cold') modes[3] = { k: 'cold', label: '한파' };
    const tabs = [
      {	k: 'auto', label: '자동' }, { k: 'clear', label: '맑음' },
      { k: 'rain', label: '우천' }, { k: 'heat', label: '폭염' }, { k: 'cold', label: '한파' },
    ];
    $('#wxTabs').className = 'seg grid5';
    $('#wxTabs').innerHTML = tabs.map(t => `<button role="tab" type="button" data-wx="${t.k}" aria-selected="${state.wx === t.k}">${t.label}</button>`).join('');
    $$('#wxTabs button').forEach(b => b.onclick = () => { state.wx = b.dataset.wx; renderWeather(); renderRisk(); renderStats(); });

    const mode = wxMode();
    const wx = wxInfo(mode);
    const d = state.data.weather.days.find(x => x.date === state.dateKey);
    const now = state.data.weather.now;
    const aq = state.data.weather.air_quality;

    $('#wxPill').textContent = state.wx === 'auto' ? '자동 · 예보 반영' : '가정 시나리오';
    $('#wxNow').innerHTML = `
      <span style="font-size:1.6rem" aria-hidden="true">${wx.icon}</span>
      <div>
        <div class="temp">${d ? d.high_c : now.temperature_c}°</div>
        <div class="cond">${wx.label}${state.wx !== 'auto' ? ' · 가정 적용' : ' · 예보'}</div>
        <div class="sub">${d ? `${d.date}(${wd(d.date)}) 예보 최고 ${d.high_c}° · 최저 ${d.low_c}° · 강수확률 ${d.precipitation_chance}%` : '해당 날짜 예보 없음'}</div>
      </div>`;

    const impacts = [];
    if (mode === 'clear') {
      impacts.push(['🅿️', '주차', '기상 영향 없음 — 공식 예측 점유율 그대로 적용']);
      impacts.push(['🚶', '도보', `야외 이동 무리 없음(습도 ${now.humidity}% · 바람 ${now.wind_kmh}km/h)`]);
      impacts.push(['🌫️', `대기질 ${aq && aq.pm10 ? aq.pm10.grade_1h : '—'}`, `PM10 ${aq && aq.pm10 ? aq.pm10.value : '—'}µg/m³ · ${aq && aq.station ? aq.station.name + ' 측정소' : ''}`]);
    } else if (mode === 'rain') {
      impacts.push(['🌧️', '주차 +1단계', `강수확률 ${d ? d.precipitation_chance : 91}% — 실내 연결 주차장(P2·소마미술관 지하) 우선, 입차 지연 대비 20분 추가`]);
      impacts.push(['☂️', '도보', '공연장 로비·편의점에서 대기 후 이동, 우산 소지 권장']);
      impacts.push(['🚇', '대안', '지하철 5·9호선 올림픽공원역 3번 출구 → 도보 10분']);
    } else if (mode === 'heat') {
      impacts.push(['🥵', '교통약자 +1단계', '일 최고 33℃ 이상 시나리오 — 고령자·어린이·유모차 동반 시각 조정']);
      impacts.push(['💧', '쉼터', '음수전 18개소 · 옥외화장실 13개소 · 공연장 로비 냉방 대기']);
      impacts.push(['⏰', '권장', '입차는 해가 진 뒤(공연 2시간 전)로 조정']);
    } else {
      impacts.push(['🥶', '교통약자 +1단계', `한파 시나리오 — 2025-12-26 08:00 실제 관측 -11.8℃(연계 데이터) 수준`]);
      impacts.push(['🧣', '대기', '실내 대기(공연장 로비·카페) 우선, 노면 결빙 구간 서행']);
      impacts.push(['🚗', '주차', '엔진 예열·제상 시간 포함 20분 일찍 도착']);
    }
    $('#wxImpact').innerHTML = impacts.map(([i, t, s]) => `
      <div class="imp"><span class="ico" aria-hidden="true">${i}</span><div><b>${escapeHtml(t)}</b><span>${escapeHtml(s)}</span></div></div>`).join('')
      + `<div class="shelter-box"><b>실내 대기·쉼터</b><ul>${state.data.shelters.slice(0, 5).map(sh => `<li>${escapeHtml(sh.name)} <span>${escapeHtml(sh.why)}</span></li>`).join('')}</ul></div>`
      + `<div class="days">${state.data.weather.days.slice(0, 6).map(dd => `
        <div class="day"><b>${md(dd.date)}</b>${wd(dd.date)}<div>${dd.high_c}°/${dd.low_c}°</div><div class="r">${dd.precipitation_chance}%</div></div>`).join('')}</div>
      <p class="fine">출처: ${escapeHtml(state.data.sources.S8.name)} · ${escapeHtml(state.data.weather.as_of)} 기준. 운영 배포 시 기상청 단기예보 API로 실시간 대체합니다.</p>`;
  }

  /* ---------------------------------------------------------------- barrier free */
  const PERSONA = {
    wheel: { label: '휠체어' },
    stroller: { label: '유모차' },
    child: { label: '어린이' },
    senior: { label: '고령자' },
  };

  function renderBF() {
    $('#bfTabs').innerHTML = Object.entries(PERSONA).map(([k, v]) =>
      `<button role="tab" type="button" data-p="${k}" aria-selected="${state.persona === k}">${v.label}</button>`).join('');
    $$('#bfTabs button').forEach(b => b.onclick = () => { state.persona = b.dataset.p; renderBF(); renderRisk(); renderStats(); renderRoute(); });

    const ev = state.data.events.find(e => e.id === state.eventId);
    const v = state.data.venues.find(x => x.key === (ev && ev.venue_key)) || state.data.venues[0];
    const p = state.persona;
    const rows = [];
    rows.push(['추천 주차', `${v.nearest_parking} · 출입문 ${v.gates.join('·')}`]);
    if (p === 'wheel') {
      rows.push(['장애인 주차', '각 주차장 내 장애인 이용구역 안내문 부착 (S5 52번)']);
      rows.push(['휠체어석', '공연장별 지정 구역 · 현장 안내원 안내 (S5 46번)']);
      rows.push(['할인', '주차요금 50% (장애인 복지카드 제시)']);
      rows.push(['진입로', '만남의 광장: 동2문 → 그래피티의 벽 주차장 → 경사로']);
    } else if (p === 'stroller') {
      rows.push(['지하 연결', 'P2(올림픽홀 지하)·소마미술관 지하·서2문 지하주차장']);
      rows.push(['보관', '물품보관소(메인로비·객석 1층) 공연 1시간 전~종료 30분 후']);
      rows.push(['주의', '유아·어린이 놀이방은 운영하지 않음(도입 검토 중)']);
    } else if (p === 'child') {
      rows.push(['관람연령', ev ? (ev.age_text || '공연별 상이') : '공연별 상이']);
      rows.push(['화장실', '옥외화장실 13개소 · 음수전 18개소']);
      rows.push(['주의', '유아 놀이방 미운영 · 공연 중 자리 이동 제한']);
    } else {
      rows.push(['최소 도보', `${v.nearest_parking} → 공연장 도보 5분 내외 (S5 50번)`]);
      rows.push(['안내센터', '평화의 광장 02-2180-3564~5 / 만남의 광장 02-2180-3566']);
      rows.push(['할인', '국가유공자·보훈대상자 주차 50%']);
    }
    $('#bfPanel').innerHTML = rows.map(([k, val]) => `<div class="bf-row"><span class="k">${k}</span><span class="v">${escapeHtml(val)}</span></div>`).join('')
      + `<div class="bf-warn">확인되지 않은 편의시설(수유실 등)은 표시하지 않았습니다. 방문 전 안내센터(02-2180-3564~5)로 확인을 권장합니다.</div>
         <div class="bf-links">
           <button type="button" data-faq="휠체어">휠체어 FAQ</button>
           <button type="button" data-faq="주차요금">주차요금 FAQ</button>
           <button type="button" data-faq="분실">분실물 안내</button>
         </div>`;
    $$('#bfPanel [data-faq]').forEach(b => b.onclick = () => {
      $('#faqSearch').value = b.dataset.faq;
      state.faqQuery = b.dataset.faq; state.faqCat = 'all';
      renderFaq(); $('#faqCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  /* ---------------------------------------------------------------- contacts */
  function renderContacts() {
    $('#telList').innerHTML = state.data.contacts.map(c => `
      <li><span><b>${escapeHtml(c.name)}</b><small>${escapeHtml(c.note)}</small></span>
      <a href="tel:${c.tel.replace(/[^0-9]/g, '')}">${escapeHtml(c.tel)}</a></li>`).join('');
  }

  /* ---------------------------------------------------------------- faq */
  const FAQ_CATS = [
    { k: 'all', label: '전체', re: null },
    { k: 'parking', label: '주차', re: /주차|요금|할인|입차|출차/ },
    { k: 'access', label: '교통약자', re: /휠체어|장애인|유모차|어린이|유아|고령/ },
    { k: 'view', label: '관람', re: /관람|입장|좌석|티켓|예매|촬영|음식/ },
    { k: 'facility', label: '편의시설', re: /화장실|식수|편의|보관|분실|놀이/ },
    { k: 'rent', label: '대관', re: /대관/ },
  ];

  function renderFaq() {
    const q = state.faqQuery.trim();
    const cat = FAQ_CATS.find(c => c.k === state.faqCat) || FAQ_CATS[0];
    let list = state.data.faq.filter(f => {
      const okCat = !cat.re || cat.re.test(f.q + f.a);
      const okQ = !q || (f.q + f.a).toLowerCase().includes(q.toLowerCase());
      return okCat && okQ;
    });
    $('#faqCount').textContent = `${list.length} / ${state.data.faq.length}건`;
    $('#faqChips').innerHTML = FAQ_CATS.map(c =>
      `<button type="button" data-c="${c.k}" aria-pressed="${state.faqCat === c.k}">${c.label}</button>`).join('');
    $$('#faqChips button').forEach(b => b.onclick = () => { state.faqCat = b.dataset.c; renderFaq(); });
    $('#faqList').innerHTML = list.length ? list.map((f, i) => `
      <details class="faq-item"${i === 0 ? ' open' : ''}><summary>${escapeHtml(f.q)}</summary><div class="a">${escapeHtml(f.a)}</div></details>`).join('')
      : '<p class="empty">검색 결과가 없습니다. 다른 단어로 찾아보세요.</p>';
  }

  /* ---------------------------------------------------------------- sources */
  function renderSources() {
    const d = state.data;
    $('#sourceList').innerHTML = Object.entries(d.sources).map(([k, s]) => `
      <details class="src"><summary><b>${k}. ${escapeHtml(s.name)}</b></summary>
        <div class="meta">${escapeHtml(s.id)} · ${escapeHtml(s.provider)}</div>
        <div class="meta">기간 ${escapeHtml(s.period)} · 이용조건 ${escapeHtml(s.terms)}</div>
        <div class="fields"><b>제공 항목</b> ${escapeHtml(s.fields)}</div>
        ${s.note ? `<div class="meta">비고 ${escapeHtml(s.note)}</div>` : ''}
        <div class="meta"><a href="${s.url}" target="_blank" rel="noopener">원문 보기</a></div>
      </details>`).join('');

    const m = d.model;
    $('#dataNote').innerHTML = `
      <b>산출 방식</b> — ${escapeHtml(m.formula)}<br>
      ${m.anchors.map(a => `· ${escapeHtml(a)}`).join('<br>')}<br>
      <b>한계</b> — 공식 예측값은 주말 KSPO DOME 공연일에만 게시되어, 그 외 날짜는 자체 산출 추정치이며 화면에 '추정'으로 표시합니다.
      연계 데이터(7,803건)는 서비스키가 필요한 API로, 현재 화면은 공개 게시된 표본 10건으로 필드 구조를 검증했습니다.
      실시간 주차대수는 KSPO 홈페이지 게시값(수집 시점)입니다.`;
  }

  /* ---------------------------------------------------------------- init */
  function wireA11y() {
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
    $('#faqSearch').addEventListener('input', e => { state.faqQuery = e.target.value; renderFaq(); });
  }

  async function init() {
    const res = await fetch('data/appdata.json');
    state.data = await res.json();
    wireA11y();
    renderMeta();
    renderStats();
    renderTabs();
    const list = filteredEvents();
    if (list.length) selectEvent(list[0].ev.id, list[0].date);
    renderStrip();
    renderRisk();
    renderChart();
    renderMap();
    renderRoute();
    renderWeather();
    renderBF();
    renderContacts();
    renderFaq();
    renderSources();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
