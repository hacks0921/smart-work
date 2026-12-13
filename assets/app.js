(function () {
  'use strict';

  const core = window.SmartWorkCore;

  const STORAGE_TOKEN_KEY = 'smartwork_token_v3';
  const STATUS_TIMEOUT_MS = 4000;
  const TOAST_DURATION_MS = 3200;

  let currentUser = 'PL';
  let adminUser = core.DEFAULT_ADMIN;
  let loginPeople = [core.DEFAULT_ADMIN, ...core.DEFAULT_MEMBERS];
  let page = 'dashboard';
  let modalAction = null;

  let needsSetup = false;
  let authToken = sessionStorage.getItem(STORAGE_TOKEN_KEY) || '';

  // 대시보드 상태
  const TARGET_GOAL_YEAR = 2027;
  let dashGranularity = 'day'; // 'day' | 'week' | 'month'
  let dashHeatMode = 'member'; // 'member' (개인별 6인 비교) | 'part' (파트 합계)
  let dashAnchor = core.todayISO();
  let dashYear = TARGET_GOAL_YEAR;
  let dashCache = null;

  // 연간계획 · 세부과제 상태 (전체 연도를 기본으로 하여 27년 목표와 테스트 데이터 모두 즉시 표시)
  let roadYear = '';
  let roadGoalFilter = '';
  let roadOwnerFilter = '';
  let roadStatusFilter = '';
  let roadSearch = '';
  let roadCache = null;
  let lastCreatedTaskId = '';

  // 과제 연결망 상태
  let graphYear = '';
  let graphGoalFilter = '';
  let graphOwnerFilter = '';
  let graphCrossOnly = false;
  let graphSelectedRawId = null;
  let graphCache = null;
  let graphInstance = null;

  // 근무계획 상태
  let schMode = 'week'; // 'week' | 'month'
  let schAnchor = core.todayISO();
  let schMonth = core.todayISO().slice(0, 7);
  let schCache = null;

  // 주간업무 계획 상태
  let wpMode = 'week'; // 'week' | 'month'
  let wpAnchor = core.todayISO();
  let wpMonth = core.todayISO().slice(0, 7);
  let wpCache = null;

  // 업무 히스토리(세로 타임라인) 상태
  let histMember = '';
  let histMemberInitialized = false;
  let histGoalId = '';
  let histSubTask = '';
  let histStatus = '';
  let histOrder = 'asc'; // 'asc' (시간순 ↓) | 'desc' (최신순 ↑)
  let histSearch = '';
  let histCache = null;

  // PL 전용 성과 평가 상태
  let perfQuarter = core.getQuarterStr();
  let perfCache = null;
  let lastWeeklyReportText = '';

  // 기술역량 상태
  let compTarget = '';
  let compEvalType = 'self';
  let compEvalTarget = '';
  let compQuarter = core.getQuarterStr();
  let compShowPrev = false;
  let compCache = null;

  const $ = id => document.getElementById(id);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function showToast(msg, type) {
    const wrap = $('toastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'ok');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => { el.remove(); }, TOAST_DURATION_MS);
  }

  function isPL() {
    return currentUser === 'PL';
  }

  function myDisplayName() {
    return isPL() ? adminUser : currentUser;
  }

  /**
   * 구성원 이름 옆 중복 표기를 없애기 위해 별도 배지 없이 이름만 간결하게 표시한다.
   * @returns {string}
   */
  function memberAnimalBadge() {
    return '';
  }

  function avatarName(n) {
    return n === 'PL' ? 'PL' : String(n || '').slice(0, 1);
  }

  function statusClass(s) {
    return s === '완료' ? 's-good' : s === '지연' ? 's-bad' : s === '계획' ? 's-warn' : 's-blue';
  }

  function handleSessionExpired() {
    authToken = '';
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    if ($('loginBack')) {
      $('loginBack').style.display = 'flex';
      if ($('loginPw')) $('loginPw').value = '';
      if ($('loginErr')) $('loginErr').textContent = '세션이 만료되었습니다. 다시 로그인해 주세요.';
    }
    showToast('세션이 만료되어 로그인 화면으로 이동했습니다.', 'warn');
  }

  async function api(reqPath, opts) {
    const o = opts || {};

    const headers = {};
    if (authToken) headers.Authorization = 'Bearer ' + authToken;
    const fetchOpts = { method: o.method || 'GET', headers, cache: 'no-store' };
    if (o.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(o.body);
    }
    const res = await fetch(reqPath, fetchOpts);
    const isAuthEntry = reqPath === '/api/login' || reqPath === '/api/setup' || reqPath === '/api/change-password';
    if (res.status === 401 && !isAuthEntry && !o.skipAuthRedirect) {
      handleSessionExpired();
    }
    return res;
  }

  function invalidateAllCaches() {
    dashCache = null;
    roadCache = null;
    graphCache = null;
    compCache = null;
    schCache = null;
    wpCache = null;
    histCache = null;
    perfCache = null;
  }

  function destroyGraphIfAny() {
    if (graphInstance) {
      graphInstance.destroy();
      graphInstance = null;
    }
  }

  function initUser() {
    $('userChip').textContent = myDisplayName() + (isPL() ? ' · 관리자' : '');
    $('topAvatar').textContent = avatarName(currentUser);
    if ($('navPerfBtn')) $('navPerfBtn').classList.toggle('hidden', !isPL());
  }

  function setPage(p) {
    if (page !== p) destroyGraphIfAny();
    // 연간계획에 새로 진입할 때는 이전 필터·검색어를 비워 목록이 바로 보이게 한다(메인 계획 필터는 대시보드 이동 용도로 유지).
    if (p === 'roadmap' && page !== 'roadmap') {
      roadOwnerFilter = '';
      roadStatusFilter = '';
      roadSearch = '';
    }
    page = p;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === p));
    render();
  }

  function pageHead(kicker, title, sub, button) {
    if (!sub && !button) return '';
    return `<div class="page-head"><div class="sub">${sub || ''}</div>${button || ''}</div>`;
  }

  function kpi(label, val, foot, extraHtml, cardClass) {
    return `<div class="card ${cardClass || ''}"><div class="kpi-label">${label}</div><div class="kpi-card-row"><div><div class="kpi-value">${val}</div></div>${extraHtml || ''}</div><div class="kpi-foot">${foot}</div></div>`;
  }

  function downloadCsv(filename, headers, rows) {
    const csv = core.toCsv(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 500);
    showToast('CSV 파일을 다운로드했습니다.', 'ok');
  }

  function printCurrentPage() {
    window.print();
  }

  // ===== 1. 대시보드 (세로 막대 그래프 상호 비교 + 일/주/월 업무량) =====
  function renderVerticalGroupedBarChart(members, metric, opts) {
    if (!members || !members.length) return '<div class="empty">표시할 구성원이 없습니다.</div>';

    const seriesDefs = metric === 'plans'
      ? [
          { key: 'periodPlanTotal', label: '계획 건수', color: '#3867e8', unit: '건' },
          { key: 'periodPlanDone', label: '완료 건수', color: '#169b72', unit: '건' }
        ]
      : metric === 'work'
        ? [
            { key: 'periodWorkHours', label: '실근무(h)', color: '#169b72', unit: 'h' }
          ]
        : metric === 'hours'
          ? [
              { key: 'periodWorkHours', label: '기간 실근무(h)', color: '#169b72', unit: 'h' },
              { key: 'periodHours', label: '일지 투입(h)', color: '#3867e8', unit: 'h' }
            ]
          : [
              { key: 'doneTasks', label: '완료 과제', color: '#169b72', unit: '' },
              { key: 'inProgressTasks', label: '진행·계획', color: '#3867e8', unit: '' },
              { key: 'delayedTasks', label: '지연 과제', color: '#d64d58', unit: '' }
            ];

    const values = members.flatMap(m => seriesDefs.map(s => Number(m[s.key]) || 0));
    const rawMax = Math.max(1, ...values);
    const isHoursMetric = metric === 'hours' || metric === 'work';
    const yMax = isHoursMetric ? Math.ceil(rawMax / 10) * 10 || 40 : Math.max(4, Math.ceil(rawMax));

    const W = Math.max(560, members.length * 110 + 90);
    const H = (opts && opts.height) || 270;
    const padL = 44;
    const padR = 20;
    const padT = 26;
    const padB = 48;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    let grid = '';
    for (let step = 0; step <= 4; step++) {
      const val = (yMax / 4) * step;
      const y = padT + plotH - (plotH * step / 4);
      const label = isHoursMetric ? (Number.isInteger(val) ? val + 'h' : val.toFixed(1) + 'h') : String(Math.round(val));
      grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#edf0f5" stroke-width="1"/>`;
      grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#8a95a8">${label}</text>`;
    }

    const groupW = plotW / members.length;
    const innerW = Math.min(groupW * 0.72, seriesDefs.length === 1 ? 34 : seriesDefs.length * 28);
    const barW = Math.max(14, Math.floor((innerW - (seriesDefs.length - 1) * 4) / seriesDefs.length));
    const totalBarsW = seriesDefs.length * barW + (seriesDefs.length - 1) * 4;

    let bars = '';
    members.forEach((m, idx) => {
      const gx = padL + idx * groupW + groupW / 2;
      const startX = gx - totalBarsW / 2;
      seriesDefs.forEach((s, sIdx) => {
        const val = Number(m[s.key]) || 0;
        const bh = Math.max(val > 0 ? 3 : 0, (val / yMax) * plotH);
        const bx = startX + sIdx * (barW + 4);
        const by = padT + plotH - bh;
        bars += `<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" rx="4" fill="${s.color}"><title>${esc(m.name)} · ${s.label}: ${val}${s.unit}</title></rect>`;
        if (val > 0) {
          bars += `<text x="${bx + barW / 2}" y="${by - 5}" text-anchor="middle" font-size="10" font-weight="700" fill="#33405a">${val}${s.unit}</text>`;
        }
      });
      let subTxt = `완료율 ${m.completionPct}%`;
      if (metric === 'plans') {
        subTxt = `달성률 ${m.periodPlanPct || 0}%`;
      } else if (metric === 'work') {
        const sc = m.scheduleSummary || {};
        const workD = (sc['출근'] || 0) + (sc['재택'] || 0) + (sc['출장/교육'] || 0);
        const ftD = sc['FT'] || 0;
        const vacD = (sc['휴가'] || 0) + (sc['반차'] || 0);
        subTxt = `출근 ${workD} · FT ${ftD}${vacD ? ' · 휴 ' + vacD : ''}`;
      }
      bars += `<text x="${gx}" y="${padT + plotH + 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#172033">${esc(m.name)}</text>`;
      bars += `<text x="${gx}" y="${padT + plotH + 33}" text-anchor="middle" font-size="10" fill="#748096">${subTxt}</text>`;
    });

    const legend = `<div class="vchart-legend">${seriesDefs.map(s => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>`;
    return legend + `<div class="vchart-wrap"><svg class="vchart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="사람 간 업무 상호 비교 세로 막대 그래프">${grid}${bars}</svg></div>`;
  }

  /**
   * 대시보드용 파트 전체 일간/주간/월간 업무계획 vs 완료 추이 세로 막대 차트를 렌더링한다.
   * @param {Array<{label:string, planTotal:number, planDone:number, pct:number}>} trend
   * @returns {string}
   */
  function renderPlanTrendBarChart(trend) {
    if (!Array.isArray(trend) || !trend.length) {
      return '<div class="empty">표시할 업무계획 추이 데이터가 없습니다.</div>';
    }
    const items = trend.map(b => ({
      name: b.label,
      periodPlanTotal: b.planTotal || 0,
      periodPlanDone: b.planDone || 0,
      periodPlanPct: b.pct || 0
    }));
    return renderVerticalGroupedBarChart(items, 'plans', { height: 175 });
  }

  /**
   * GitHub 잔디(Contribution Calendar) 스타일의 최근 1년 일별 업무 완료 히트맵 SVG를 렌더링한다.
   * @param {{days:Array<{date:string, done:number, total:number, level:number}>, totalDone:number}} heatmap
   * @param {{compact?:boolean, labelPrefix?:string}} [opts]
   * @returns {string}
   */
  function renderContributionHeatmap(heatmap, opts) {
    const o = opts || {};
    const compact = !!o.compact;
    const days = (heatmap && Array.isArray(heatmap.days)) ? heatmap.days : [];
    if (!days.length) return '<div class="empty">잔디 데이터가 없습니다.</div>';

    const colors = ['#ebedf0', '#9be9a8', '#40c463', '#2ea043', '#196c2e'];
    const cell = compact ? 10.5 : 12.5;
    const gap = compact ? 2.5 : 3;
    const step = cell + gap;
    const padL = compact ? 24 : 30;
    const padT = compact ? 17 : 20;
    const padR = 8;
    const padB = 5;
    const weeksCount = Math.ceil(days.length / 7);
    const W = padL + weeksCount * step + padR;
    const H = padT + 7 * step + padB;
    const dowKo = ['일', '월', '화', '수', '목', '금', '토'];
    const prefix = o.labelPrefix ? `${o.labelPrefix} · ` : '';
    const todayIso = core.todayISO();

    let svg = '';
    [1, 3, 5].forEach(r => {
      const y = padT + r * step + cell - 2;
      svg += `<text x="${padL - 6}" y="${y}" text-anchor="end" font-size="${compact ? '9.5' : '10.5'}" font-weight="600" fill="#475569">${dowKo[r]}</text>`;
    });

    let lastMonth = '';
    for (let w = 0; w < weeksCount; w++) {
      const firstDay = days[w * 7];
      if (!firstDay) continue;
      const ym = firstDay.date.slice(0, 7);
      const mNum = Number(firstDay.date.slice(5, 7));
      if (ym !== lastMonth && (w === 0 || Number(firstDay.date.slice(8, 10)) <= 7)) {
        lastMonth = ym;
        const x = padL + w * step;
        svg += `<text x="${x}" y="${compact ? '11.5' : '13'}" font-size="${compact ? '9.5' : '10.5'}" font-weight="700" fill="#334155">${mNum}월</text>`;
      }
    }

    days.forEach((item, idx) => {
      const w = Math.floor(idx / 7);
      const r = idx % 7;
      const x = padL + w * step;
      const y = padT + r * step;
      const fill = colors[Math.min(4, Math.max(0, Number(item.level) || 0))];
      const isToday = item.date === todayIso;
      const strokeAttr = isToday
        ? ' stroke="#2563eb" stroke-width="1.6"'
        : ' stroke="rgba(15,23,42,0.07)" stroke-width="0.6"';
      const tip = `${prefix}${item.date} (${dowKo[r]})${isToday ? ' [오늘]' : ''} · 완료 ${item.done}건 / 계획 ${item.total}건`;
      svg += `<rect class="gh-cell" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cell}" height="${cell}" rx="2.5" fill="${fill}"${strokeAttr} onclick="jumpToWeeklyDate('${esc(item.date)}')"><title>${esc(tip)}</title></rect>`;
    });

    if (compact) {
      return `<svg class="gh-svg is-compact" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(prefix)}연간 업무 완료 잔디">${svg}</svg>`;
    }

    return `<div class="gh-wrap">
      <svg class="gh-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 1년 업무 완료 잔디 히트맵">${svg}</svg>
      <div class="gh-foot">
        <span class="small-note">날짜 칸을 클릭하면 해당 주의 업무 계획/실적으로 이동합니다.</span>
        <div class="gh-legend">
          <span>적음</span>
          ${colors.map(c => `<i style="background:${c}"></i>`).join('')}
          <span>많음</span>
        </div>
      </div>
    </div>`;
  }

  function renderHeatmapSectionBody(heatmap) {
    const colors = ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'];
    const byMember = (heatmap && Array.isArray(heatmap.byMember)) ? heatmap.byMember : [];
    if (dashHeatMode === 'member' && byMember.length) {
      return `<div class="gh-member-grid">
        ${byMember.map(m => `<div class="gh-member-card">
          <div class="gh-member-head">
            <b style="font-size:13px">${esc(m.name)}</b>
            <div style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--muted)">
              <span>누적 <b style="color:var(--green)">${m.totalDone || 0}건</b></span>
              <span>· 주간 <b>${m.weeklyDone || 0}건</b></span>
              <span>· 월간 <b>${m.monthlyDone || 0}건</b></span>
            </div>
          </div>
          ${renderContributionHeatmap(m, { compact: true, labelPrefix: m.name })}
        </div>`).join('')}
      </div>
      <div class="gh-foot" style="margin-top:8px">
        <span class="small-note">날짜 칸을 클릭하면 해당 주의 업무 계획/실적으로 이동합니다.</span>
        <div class="gh-legend">
          <span>적음</span>
          ${colors.map(c => `<i style="background:${c}"></i>`).join('')}
          <span>많음</span>
        </div>
      </div>`;
    }
    return renderContributionHeatmap(heatmap);
  }

  function renderDashboardContent(d) {
    const s = d.summary || {};
    const cs = d.completionSummary || {};
    const trend = d.planTrend || [];
    const heatmap = d.contributionHeatmap || { days: [], totalDone: 0 };
    const delayedCount = s.delayedCount || 0;
    const totalHc = Number(s.totalHeadcountSaving) || 0;
    const achievedHc = Number(s.achievedHeadcountSaving) || 0;
    const remainHc = core.roundHours(Math.max(0, totalHc - achievedHc));
    const aCostPct = totalHc > 0 ? Math.round(achievedHc / totalHc * 100) : 0;
    const granLabel = d.granularity === 'month' ? '월간' : (d.granularity === 'week' ? '주간' : '일간');

    const mc = d.missingCheck || {};
    const noPlanList = mc.noPlanMembers || [];
    const noSchList = mc.noScheduleMembers || [];
    const plCheckHtml = (isPL() && (noPlanList.length || noSchList.length))
      ? `<div class="card" style="margin-bottom:10px;padding:10px 14px;background:#fffbf0;border:1px solid #f5d69b;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12.5px">
            <span class="status s-warn" style="font-weight:800">PL 점검</span>
            <span class="muted" style="font-size:12px">이번 주 (${esc(String(mc.weekStart || '').slice(5))}~${esc(String(mc.weekEnd || '').slice(5))})</span>
            ${noPlanList.length
              ? `<span>주간업무 미작성 <b style="color:var(--red)">${noPlanList.length}명</b>: ${noPlanList.map(n => `<button type="button" class="pill" style="background:#fff;border:1px solid #f2c5c5;color:#b4232d;cursor:pointer;margin-right:3px" onclick="setPage('weekly')">${esc(n)}</button>`).join('')}</span>`
              : ''}
            ${noSchList.length
              ? `<span>근무계획 미입력 <b style="color:#b45309">${noSchList.length}명</b>: ${noSchList.map(n => `<button type="button" class="pill" style="background:#fff;border:1px solid #f5d69b;color:#9a6700;cursor:pointer;margin-right:3px" onclick="setPage('schedule')">${esc(n)}</button>`).join('')}</span>`
              : ''}
          </div>
          <div style="display:flex;gap:6px">
            ${noPlanList.length ? `<button class="btn light xs" onclick="setPage('weekly')">업무 계획/실적 ›</button>` : ''}
            ${noSchList.length ? `<button class="btn light xs" onclick="setPage('schedule')">근무 계획/실적 ›</button>` : ''}
          </div>
        </div>`
      : '';

    return `
      ${plCheckHtml}
      <div class="dash-top">
        <div class="card kpi-hero" onclick="setPage('roadmap')" style="cursor:pointer" title="27년 목표 및 과제별 저감 인원 관리로 이동">
          <div class="kpi-label" style="display:flex;justify-content:space-between;align-items:center">
            <span style="color:var(--blue);font-weight:800">★ A-Cost 저감 목표 (핵심 KPI)</span>
            <span class="status s-good">${aCostPct}% 달성</span>
          </div>
          <div class="kpi-value" style="font-size:25px;color:var(--ink)">${achievedHc}명 <span class="muted" style="font-size:15px;font-weight:700">/ ${totalHc}명</span></div>
          <div class="acost-bar"><i style="width:${Math.min(100, aCostPct)}%"></i></div>
          <div class="kpi-foot" style="margin-top:4px">완료 과제 누적 저감 <strong style="color:var(--green)">${achievedHc}명</strong> · 잔여 <strong>${remainHc}명</strong></div>
        </div>
        ${kpi('27년 목표 과제', `${s.doneCount || 0} / ${s.taskCount || 0}건 <span class="status s-blue" style="vertical-align:middle;margin-left:4px">진행중</span>`,
          `완료율 <strong>${s.completionPct || 0}%</strong>${delayedCount ? ` · 지연 <strong style="color:var(--red)">${delayedCount}건</strong>` : ` · 잔여 ${Math.max(0, (s.taskCount || 0) - (s.doneCount || 0))}건`}`,
          '', delayedCount ? 'kpi-warn' : '')}
        <div class="card" onclick="setPage('weekly')" style="cursor:pointer" title="업무 계획/실적으로 이동">
          <div class="kpi-label">업무 완료 건수 (일 · 주 · 월)</div>
          <div class="kpi-value" style="font-size:19px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin:6px 0 4px">
            <span><small class="muted" style="font-size:11px;font-weight:600">일간</small> <b style="color:var(--green)">${cs.dailyDone || 0}</b><small class="muted" style="font-size:11px">건</small></span>
            <span><small class="muted" style="font-size:11px;font-weight:600">주간</small> <b style="color:var(--blue)">${cs.weeklyDone || 0}</b><small class="muted" style="font-size:11px">건</small></span>
            <span><small class="muted" style="font-size:11px;font-weight:600">월간</small> <b style="color:var(--ink)">${cs.monthlyDone || 0}</b><small class="muted" style="font-size:11px">건</small></span>
          </div>
          <div class="kpi-foot">선택 기간(${granLabel}) 완료 <strong>${s.periodPlanDone || 0}/${s.periodPlanTotal || 0}건</strong> (${s.periodPlanPct || 0}%)</div>
        </div>
      </div>

      <div class="dash-main">
        <div class="card" style="padding:14px 16px">
          <div class="section-title" style="margin-bottom:10px">
            <span>연간 업무 완료 현황 <span class="section-meta">최근 1년 파트 누적 완료 <b style="color:var(--green)">${heatmap.totalDone || 0}건</b></span></span>
            <div class="row-actions">
              <div class="seg" role="group" aria-label="잔디 보기 방식">
                <button class="${dashHeatMode === 'member' ? 'active' : ''}" onclick="setDashHeatMode('member')">개인별 비교</button>
                <button class="${dashHeatMode === 'part' ? 'active' : ''}" onclick="setDashHeatMode('part')">파트 합계</button>
              </div>
              <button class="btn light xs" onclick="setPage('weekly')">업무 계획/실적 ›</button>
            </div>
          </div>
          ${renderHeatmapSectionBody(heatmap)}
        </div>
      </div>`;
  }

  async function loadDashboard() {
    const box = $('dashBody');
    if (!box) return;
    try {
      const q = `/api/dashboard?granularity=${encodeURIComponent(dashGranularity)}&anchor=${encodeURIComponent(dashAnchor)}&year=${encodeURIComponent(dashYear)}`;
      const r = await api(q);
      if (!r.ok) throw new Error('load');
      dashCache = await r.json();
      if (page === 'dashboard' && $('dashBody')) {
        $('dashBody').innerHTML = renderDashboardContent(dashCache);
      }
    } catch (e) {
      if ($('dashBody')) $('dashBody').innerHTML = '<div class="card"><div class="empty">대시보드 데이터를 불러오지 못했습니다.</div></div>';
    }
  }

  function formatTodayBadgeHtml() {
    const todayIso = core.todayISO();
    const parts = todayIso.split('-').map(Number);
    const dt = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    const dayIdx = dt.getDay();
    const dowLabels = ['일', '월', '화', '수', '목', '금', '토'];
    const holiday = typeof core.getHolidayName === 'function' ? core.getHolidayName(todayIso) : '';
    const dowCls = (dayIdx === 0 || holiday) ? 'is-sun' : (dayIdx === 6 ? 'is-sat' : '');
    const holidayTag = holiday ? `<span class="holiday-tag">${esc(holiday)}</span>` : '';
    return `<div class="dash-today-badge" title="오늘 날짜 (${esc(todayIso)})"><span class="dash-today-dot"></span><span>${parts[0]}년 ${parts[1]}월 ${parts[2]}일</span><span class="dash-today-dow ${dowCls}">(${dowLabels[dayIdx]})</span>${holidayTag}</div>`;
  }

  function dashboard() {
    setTimeout(loadDashboard, 0);
    return pageHead('DASHBOARD', '대시보드', '27년 목표(A-Cost 저감)와 개인별 연간 업무 완료 잔디 현황을 한눈에 확인합니다.', '') +
      `<div id="dashBody">${dashCache ? renderDashboardContent(dashCache) : '<div class="card"><div class="empty">불러오는 중…</div></div>'}</div>`;
  }

  // ===== 2. 연간계획 · 세부과제 (1년 메인 계획 -> 하부 세부 과제) =====
  /**
   * 현재 날짜 기준으로 목표 완료일이 지난 미완료 과제를 자동으로 '지연'으로 판정한다.
   * @param {object} t
   * @returns {string}
   */
  function effectiveTaskStatus(t) {
    if (!t) return '진행';
    if (t.status === '완료') return '완료';
    const due = t.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate) ? t.dueDate : '';
    if (due && due < core.todayISO()) return '지연';
    return t.status || '진행';
  }

  function filterRoadTasks(tasks) {
    const q = roadSearch.trim().toLowerCase();
    return (tasks || []).filter(t => {
      if (roadOwnerFilter && t.owner !== roadOwnerFilter) return false;
      if (roadStatusFilter && effectiveTaskStatus(t) !== roadStatusFilter) return false;
      if (q) {
        const hay = `${t.title || ''} ${t.memo || ''} ${t.owner || ''} ${t.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function taskLinksCount(taskId, links) {
    return (links || []).filter(lk => lk.sourceTaskId === taskId || lk.targetTaskId === taskId).length;
  }

  function taskLoggedHours(taskId, logs) {
    return core.roundHours((logs || []).filter(l => l.taskId === taskId).reduce((s, l) => s + (Number(l.hours) || 0), 0));
  }

  function canEditTask(task) {
    return isPL() || task.owner === myDisplayName();
  }

  function renderTaskMonthlyGantt(t, chartYear) {
    const startStr = t.startDate && /^\d{4}-\d{2}-\d{2}$/.test(t.startDate) ? t.startDate : '';
    const dueStr = t.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate) ? t.dueDate : '';
    if (!startStr && !dueStr) {
      return '<div class="gantt-empty">일정 미정</div>';
    }
    const sDate = startStr || dueStr;
    const eDate = dueStr && dueStr >= sDate ? dueStr : sDate;
    const sYr = Number(sDate.slice(0, 4));
    const eYr = Number(eDate.slice(0, 4));
    const targetYr = Number(chartYear) || sYr;
    let startM = Number(sDate.slice(5, 7));
    let endM = Number(eDate.slice(5, 7));
    if (sYr < targetYr) startM = 1;
    if (eYr > targetYr) endM = 12;
    if (eYr < targetYr || sYr > targetYr) {
      // 조회 연도 밖의 일정이라도 원래 월 범위로 표시해 사용자가 일정을 확인·수정할 수 있게 함
      startM = Number(sDate.slice(5, 7));
      endM = Math.max(startM, Number(eDate.slice(5, 7)));
    }
    startM = Math.min(12, Math.max(1, startM));
    endM = Math.min(12, Math.max(startM, endM));
    const leftPct = ((startM - 1) / 12) * 100;
    const widthPct = ((endM - startM + 1) / 12) * 100;
    const effStatus = effectiveTaskStatus(t);
    const barCls = effStatus === '완료' ? 'is-done' : effStatus === '지연' ? 'is-delay' : effStatus === '계획' ? 'is-plan' : 'is-prog';
    const label = startM === endM ? `${startM}월` : `${startM}~${endM}월`;
    const todayIso = core.todayISO();
    const nowYr = Number(todayIso.slice(0, 4));
    const nowM = Number(todayIso.slice(5, 7));
    const nowLinePct = ((nowM - 0.5) / 12) * 100;
    const nowLineHtml = targetYr === nowYr
      ? `<div class="gantt-now-line" style="left:${nowLinePct.toFixed(2)}%" title="현재월 (${nowYr}년 ${nowM}월)"></div>`
      : '';
    const overdueTip = effStatus === '지연' && t.status !== '지연' ? ' · 기한 초과(지연)' : '';
    const tip = `${sDate} ~ ${eDate} (${label})${overdueTip}`;
    return `<div class="gantt-track" title="${esc(tip)}">
      <div class="gantt-grid-bg">${'<i></i>'.repeat(12)}</div>
      ${nowLineHtml}
      <div class="gantt-bar ${barCls}" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%"><span>${esc(label)}</span></div>
    </div>`;
  }

  function renderTaskRow(t, dataObj, chartYear) {
    const linkCnt = taskLinksCount(t.id, dataObj.links);
    const editable = canEditTask(t);
    const hc = Math.max(0, Math.round((Number(t.headcountSaving) || 0) * 10) / 10);
    const effStatus = effectiveTaskStatus(t);
    const isAutoOverdue = effStatus === '지연' && t.status !== '지연';

    const statusCell = editable
      ? `<select class="status-inline" onchange="quickChangeTaskStatus('${esc(t.id)}', this.value)" aria-label="과제 상태">
          ${core.TASK_STATUSES.map(st => `<option value="${esc(st)}" ${effStatus === st ? 'selected' : ''}>${esc(st)}</option>`).join('')}
         </select>${isAutoOverdue ? `<span class="status s-red" style="margin-left:4px;font-size:10px;padding:1px 5px" title="목표 완료일(${esc(t.dueDate)}) 초과">기한초과</span>` : ''}`
      : `<span class="status ${statusClass(effStatus)}">${esc(effStatus)}</span>`;

    const taskTip = [t.category, `중요도 ${t.priority}`, t.memo].filter(Boolean).join(' · ');
    return `<tr data-task-id="${esc(t.id)}"${lastCreatedTaskId === t.id ? ' class="row-flash"' : ''}>
      <td class="road-task-title" title="${esc(taskTip)}">${esc(t.title)}</td>
      <td class="nowrap"><div class="person">${memberAnimalBadge(t.owner, true)}${esc(t.owner)}</div></td>
      <td class="nowrap">${hc > 0 ? `<span class="hc-pill">${hc}명</span>` : '<span class="muted">-</span>'}</td>
      <td class="nowrap">${statusCell}</td>
      <td class="gantt-cell">${renderTaskMonthlyGantt(t, chartYear)}</td>
      <td class="nowrap">
        <div class="task-actions-inline">
          ${editable ? `<button class="btn secondary xs" onclick="openTaskModal('${esc(t.id)}')">수정</button>` : ''}
          ${editable ? `<button class="btn danger xs" onclick="deleteTaskAction('${esc(t.id)}')">삭제</button>` : ''}
        </div>
      </td>
    </tr>`;
  }

  function renderRoadmapContent(dataObj) {
    const goals = (dataObj.goals || []).filter(g => {
      if (roadYear && Number(g.year) !== Number(roadYear)) return false;
      if (roadGoalFilter && g.id !== roadGoalFilter) return false;
      return true;
    });

    const filteredTasks = filterRoadTasks(dataObj.tasks || []);
    const allTasksCount = (dataObj.tasks || []).length;
    const hasTaskFilter = Boolean(roadGoalFilter || roadOwnerFilter || roadStatusFilter || roadSearch.trim());
    const goalIdsInView = new Set(goals.map(g => g.id));
    const viewGoalTasks = (dataObj.tasks || []).filter(t => !goals.length || (t.goalId && goalIdsInView.has(t.goalId)));
    const sumDoneTasks = viewGoalTasks.filter(t => t.status === '완료').length;
    const sumGoalHc = goals.reduce((acc, g) => {
      const gt = (dataObj.tasks || []).filter(t => t.goalId === g.id);
      const tHc = gt.reduce((s, t) => s + (Number(t.headcountSaving) || 0), 0);
      return acc + (tHc > 0 ? tHc : (Number(g.headcountSaving) || 0));
    }, 0);
    const orphanHc = !roadGoalFilter
      ? (dataObj.tasks || []).filter(t => !t.goalId || !(dataObj.goals || []).some(g => g.id === t.goalId)).reduce((s, t) => s + (Number(t.headcountSaving) || 0), 0)
      : 0;
    const sumHeadcount = Math.round((sumGoalHc + orphanHc) * 10) / 10;
    const sumAchievedHc = Math.round(
      viewGoalTasks.filter(t => t.status === '완료').reduce((s, t) => s + (Number(t.headcountSaving) || 0), 0) * 10
    ) / 10;
    const sumAcostPct = sumHeadcount > 0 ? Math.round(sumAchievedHc / sumHeadcount * 100) : 0;
    const todayIso = core.todayISO();
    const nowYr = Number(todayIso.slice(0, 4));
    const nowM = Number(todayIso.slice(5, 7));
    const ganttHeadMonths = `<div class="gantt-head-months">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => `<span>${m}</span>`).join('')}</div>`;
    const ganttHeadTitle = yr => {
      const y = Number(yr) || TARGET_GOAL_YEAR;
      const tag = y > nowYr
        ? `<span style="font-weight:500;color:var(--muted)"> · 기준 ${String(nowYr).slice(2)}.${String(nowM).padStart(2, '0')} (예정)</span>`
        : (y === nowYr
          ? `<span style="font-weight:700;color:var(--red)"> · 현재 ${nowM}월</span>`
          : `<span style="font-weight:500;color:var(--muted)"> · 종료 연도</span>`);
      return `<span style="color:var(--blue);font-weight:800">${y}년</span> 월별 일정 (1~12월)${tag}${ganttHeadMonths}`;
    };
    let html = `<div class="road-summary-bar">
      <div class="road-summary-pill accent"><span>★ A-Cost 저감</span><b>${sumAchievedHc}명 / ${sumHeadcount}명 (${sumAcostPct}%)</b></div>
      <div class="road-summary-pill"><span>목표 건수</span><b>${goals.length}건</b></div>
      <div class="road-summary-pill"><span>세부 과제</span><b>${sumDoneTasks} / ${viewGoalTasks.length}건 진행중</b></div>
      <div class="gantt-legend">
        <span>간트 색상:</span>
        <span><i class="gantt-dot is-done"></i>완료</span>
        <span><i class="gantt-dot is-prog"></i>진행</span>
        <span><i class="gantt-dot is-plan"></i>계획</span>
        <span><i class="gantt-dot is-delay"></i>지연</span>
        <span><i class="gantt-dot-line"></i>현재월</span>
      </div>
    </div>`;
    if (hasTaskFilter && filteredTasks.length < allTasksCount) {
      html += `<div class="notice" style="margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <span>현재 필터가 적용 중입니다 (전체 ${allTasksCount}건 중 ${filteredTasks.length}건 표시).</span>
        <button class="btn light small" onclick="resetRoadFilters()">필터 초기화</button>
      </div>`;
    }

    for (const g of goals) {
      const gTasks = filteredTasks.filter(t => t.goalId === g.id);
      const allGoalTasks = (dataObj.tasks || []).filter(t => t.goalId === g.id);
      const doneCnt = allGoalTasks.filter(t => t.status === '완료').length;
      const pct = allGoalTasks.length ? Math.round(doneCnt / allGoalTasks.length * 100) : 0;
      const taskHcSum = Math.round(allGoalTasks.reduce((s, t) => s + (Number(t.headcountSaving) || 0), 0) * 10) / 10;
      const goalHc = taskHcSum > 0 ? taskHcSum : (Number(g.headcountSaving) || 0);

      html += `<div class="goal-card">
        <div class="goal-bar-line" style="background:${esc(g.color || '#3867e8')}"></div>
        <div class="goal-head">
          <div>
            <div class="goal-title-row">
              <span class="pill">${esc(g.year)}년 · ${esc(g.category)}</span>
              <span class="status ${statusClass(g.status)}">${esc(g.status)}</span>
              ${goalHc ? `<span class="pill" style="background:#e8f7f1;color:#117a59">인원 효율화 ${goalHc}명</span>` : ''}
              <b style="font-size:16px">${esc(g.title)}</b>
            </div>
            <div class="small-note" style="margin-top:6px">
              ${g.targetMetric ? `목표 지표: <b>${esc(g.targetMetric)}</b> · ` : ''}${g.description ? esc(g.description) + ' · ' : ''}세부과제 ${doneCnt}/${allGoalTasks.length}건 완료 (${pct}%)
            </div>
          </div>
          <div class="row-actions">
            <button class="btn light small" onclick="openTaskModal(null,'${esc(g.id)}')">＋ 하부 세부과제</button>
            ${isPL() ? `<button class="btn secondary small" onclick="openGoalModal('${esc(g.id)}')">수정</button><button class="btn danger small" onclick="deleteGoalAction('${esc(g.id)}')">삭제</button>` : ''}
          </div>
        </div>
        <div class="goal-body">
          <div class="table-wrap"><table class="road-table">
            <thead><tr><th>과제</th><th>담당자</th><th class="nowrap">인원 효율화</th><th>상태</th><th class="gantt-th">${ganttHeadTitle(g.year)}</th><th>관리</th></tr></thead>
            <tbody>${gTasks.length ? gTasks.map(t => renderTaskRow(t, dataObj, g.year)).join('') : '<tr><td colspan="6" class="empty">조건에 맞는 세부 과제가 없습니다.</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>`;
    }

    // 목표 미연결 과제
    if (!roadGoalFilter) {
      const orphans = filteredTasks.filter(t => !t.goalId || !(dataObj.goals || []).some(g => g.id === t.goalId));
      if (orphans.length) {
        const orphanYr = Number(roadYear) || TARGET_GOAL_YEAR;
        html += `<div class="goal-card">
          <div class="goal-head"><div><b>27년 목표 미연결 세부 과제</b> <span class="small-note">${orphans.length}건</span></div>
            <button class="btn light small" onclick="openTaskModal(null,'')">＋ 세부과제</button>
          </div>
          <div class="goal-body"><div class="table-wrap"><table class="road-table">
            <thead><tr><th>과제</th><th>담당자</th><th class="nowrap">인원 효율화</th><th>상태</th><th class="gantt-th">${ganttHeadTitle(orphanYr)}</th><th>관리</th></tr></thead>
            <tbody>${orphans.map(t => renderTaskRow(t, dataObj, orphanYr)).join('')}</tbody>
          </table></div></div>
        </div>`;
      }
    }

    return html || '<div class="card"><div class="empty">표시할 27년 목표 및 세부 과제가 없습니다.</div></div>';
  }

  function syncRoadmapFilterControls(dataObj) {
    const goalsList = (dataObj && dataObj.goals) || [];
    if (roadGoalFilter && !goalsList.some(g => g.id === roadGoalFilter)) {
      roadGoalFilter = '';
    }
    const goalSel = $('roadGoalFilterSel');
    if (goalSel) {
      goalSel.innerHTML = `<option value="">전체 목표</option>${goalsList.map(g => `<option value="${esc(g.id)}" ${roadGoalFilter === g.id ? 'selected' : ''}>[${esc(g.year)}] ${esc(g.title)}</option>`).join('')}`;
      goalSel.value = roadGoalFilter || '';
    }
    if ($('roadYearSel')) $('roadYearSel').value = roadYear ? String(roadYear) : '';
    if ($('roadOwnerFilterSel')) $('roadOwnerFilterSel').value = roadOwnerFilter || '';
    if ($('roadStatusFilterSel')) $('roadStatusFilterSel').value = roadStatusFilter || '';
    if ($('roadSearchInput')) $('roadSearchInput').value = roadSearch || '';
  }

  function refreshRoadmapBodyOnly() {
    if (page === 'roadmap' && roadCache && $('roadBody')) {
      syncRoadmapFilterControls(roadCache);
      $('roadBody').innerHTML = renderRoadmapContent(roadCache);
    }
  }

  async function loadRoadmap() {
    const box = $('roadBody');
    if (!box) return;
    try {
      const r = await api('/api/tasks');
      if (!r.ok) throw new Error('load');
      roadCache = await r.json();
      if (page === 'roadmap' && $('roadBody')) {
        syncRoadmapFilterControls(roadCache);
        $('roadBody').innerHTML = renderRoadmapContent(roadCache);
        if (lastCreatedTaskId) {
          const createdId = lastCreatedTaskId;
          lastCreatedTaskId = '';
          if (typeof document.querySelector === 'function') {
            const row = document.querySelector(`[data-task-id="${createdId}"]`);
            if (row && typeof row.scrollIntoView === 'function') {
              row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }
        }
      }
    } catch (e) {
      if ($('roadBody')) $('roadBody').innerHTML = '<div class="card"><div class="empty">과제 목록을 불러오지 못했습니다.</div></div>';
    }
  }

  function roadmap() {
    setTimeout(loadRoadmap, 0);
    const curYr = Number(core.todayISO().slice(0, 4));
    const years = [curYr - 1, curYr, curYr + 1];
    const goalsList = roadCache ? roadCache.goals : [];

    return pageHead('27 GOAL', '27년 목표', '27년 목표(과제 건수·인원 효율화 목표)와 하부 세부 실행 과제를 등록하고 진척 현황을 관리합니다.',
      `<div class="row-actions">
        <button class="btn secondary" onclick="printCurrentPage()">인쇄 / PDF</button>
        <button class="btn light" onclick="exportRoadmapCsv()">목표 CSV</button>
        <button class="btn secondary" onclick="openTaskModal()">＋ 세부 과제 추가</button>
        ${isPL() ? '<button class="btn" onclick="openGoalModal()">＋ 27년 목표 추가</button>' : ''}
      </div>`) +
      `<div class="filter-bar">
        <select id="roadYearSel" autocomplete="off" onchange="setRoadYear(this.value)">
          <option value="">전체 연도</option>
          ${years.map(y => `<option value="${y}" ${String(roadYear) === String(y) ? 'selected' : ''}>${y}년</option>`).join('')}
        </select>
        <select id="roadGoalFilterSel" autocomplete="off" onchange="setRoadGoalFilter(this.value)">
          <option value="">전체 목표</option>
          ${goalsList.map(g => `<option value="${esc(g.id)}" ${roadGoalFilter === g.id ? 'selected' : ''}>[${esc(g.year)}] ${esc(g.title)}</option>`).join('')}
        </select>
        <select id="roadOwnerFilterSel" autocomplete="off" onchange="setRoadOwnerFilter(this.value)">
          <option value="">전체 담당자</option>
          ${loginPeople.map(n => `<option value="${esc(n)}" ${roadOwnerFilter === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
        </select>
        <select id="roadStatusFilterSel" autocomplete="off" onchange="setRoadStatusFilter(this.value)">
          <option value="">전체 상태</option>
          ${core.TASK_STATUSES.map(st => `<option value="${esc(st)}" ${roadStatusFilter === st ? 'selected' : ''}>${esc(st)}</option>`).join('')}
        </select>
        <input class="field" id="roadSearchInput" type="search" name="road_task_query" autocomplete="off" readonly onfocus="this.removeAttribute('readonly')" value="${esc(roadSearch)}" placeholder="과제명·메모 검색..." oninput="onRoadSearchInput(this.value)">
        <button class="btn secondary small" onclick="resetRoadFilters()">초기화</button>
      </div>
      <div id="roadBody">${roadCache ? renderRoadmapContent(roadCache) : '<div class="card"><div class="empty">불러오는 중…</div></div>'}</div>`;
  }

  function exportRoadmapCsv() {
    if (!roadCache) return;
    const goalMap = {};
    (roadCache.goals || []).forEach(g => { goalMap[g.id] = g.title; });
    const rows = filterRoadTasks(roadCache.tasks || []).map(t => [
      t.goalId ? (goalMap[t.goalId] || '') : '미연결',
      t.title || '',
      t.owner || '',
      t.category || '',
      t.priority || '',
      t.status || '',
      t.dueDate || '',
      taskLoggedHours(t.id, roadCache.logs),
      t.estimatedHours || 0,
      taskLinksCount(t.id, roadCache.links),
      t.memo || ''
    ]);
    downloadCsv('smartwork-tasks-' + core.todayISO() + '.csv', ['1년메인계획', '세부과제', '담당자', '유형', '중요도', '상태', '목표일', '투입시간(h)', '예상시간(h)', '연결수', '메모'], rows);
  }

  // ===== 3. 옵시디언 과제 연결망 (Graph) =====
  function renderGraphInspector(gData) {
    const box = $('graphInspector');
    if (!box) return;
    if (!graphSelectedRawId) {
      box.innerHTML = `<h3 class="section-title">선택한 과제 정보</h3>
        <div class="empty" style="padding:20px 10px">왼쪽 그래프에서 과제 노드나 목표 노드를 클릭하면 연결된 고리와 상세 정보가 여기에 표시됩니다.</div>`;
      return;
    }

    const goal = (gData.goals || []).find(g => g.id === graphSelectedRawId);
    if (goal) {
      const childTasks = (gData.tasks || []).filter(t => t.goalId === goal.id);
      box.innerHTML = `<h3 class="section-title">1년 메인 계획</h3>
        <div class="pill">${esc(goal.year)}년 · ${esc(goal.category)}</div>
        <h4 style="margin:10px 0 6px">${esc(goal.title)}</h4>
        <div class="small-note">${esc(goal.description || '')}</div>
        <div class="note">하부 세부과제 <b>${childTasks.length}건</b><br>
          ${childTasks.map(t => `· <a href="#" onclick="focusGraphTask('${esc(t.id)}');return false">${esc(t.title)} (${esc(t.owner)})</a>`).join('<br>') || '없음'}
        </div>`;
      return;
    }

    const task = (gData.tasks || []).find(t => t.id === graphSelectedRawId);
    if (!task) {
      box.innerHTML = '<div class="empty">선택한 과제를 찾을 수 없습니다.</div>';
      return;
    }

    const taskById = {};
    (gData.tasks || []).forEach(t => { taskById[t.id] = t; });
    const myLinks = (gData.links || []).filter(lk => lk.sourceTaskId === task.id || lk.targetTaskId === task.id);

    const linksHtml = myLinks.length ? myLinks.map(lk => {
      const isOut = lk.sourceTaskId === task.id;
      const other = isOut ? taskById[lk.targetTaskId] : taskById[lk.sourceTaskId];
      if (!other) return '';
      const isCross = other.owner !== task.owner;
      const canDel = isPL() || lk.createdBy === myDisplayName() || task.owner === myDisplayName() || other.owner === myDisplayName();
      return `<div class="issue">
        <i class="dot" style="background:${isCross ? 'var(--green)' : 'var(--blue)'}"></i>
        <div style="flex:1">
          <strong>${isOut ? '→' : '←'} [${esc(lk.relation)}] ${esc(other.title)}</strong>
          <p>${esc(other.owner)} · ${esc(other.status)}${isCross ? ' · <b>타인 협업</b>' : ''}${lk.note ? '<br>' + esc(lk.note) : ''}</p>
        </div>
        <div class="row-actions">
          <button class="btn light xs" onclick="focusGraphTask('${esc(other.id)}')">이동</button>
          ${canDel ? `<button class="btn danger xs" onclick="deleteLinkAction('${esc(lk.id)}')">해제</button>` : ''}
        </div>
      </div>`;
    }).join('') : '<div class="small-note">아직 다른 과제와 연결된 고리가 없습니다.</div>';

    box.innerHTML = `<h3 class="section-title">세부 과제 연결 상세</h3>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
        <span class="pill">${esc(task.owner)}</span>
        <span class="status ${statusClass(task.status)}">${esc(task.status)}</span>
      </div>
      <h4 style="margin:6px 0">${esc(task.title)}</h4>
      <div class="small-note">${esc(task.category)}${task.memo ? ' · ' + esc(task.memo) : ''}</div>
      <div class="toolbar" style="margin-top:12px">
        <button class="btn small" onclick="openLinkModal('${esc(task.id)}')">＋ 이 과제에 연결 추가</button>
        ${canEditTask(task) ? `<button class="btn secondary small" onclick="openWorkLogModal('${esc(task.id)}')">＋ 업무 기록</button>` : ''}
      </div>
      <h4 style="margin:12px 0 6px;font-size:13px">연결된 과제 (${myLinks.length}개)</h4>
      ${linksHtml}`;
  }

  function renderGraphMetrics(gData) {
    const m = gData.metrics;
    const people = m.pairMatrix.people || [];
    const counts = m.pairMatrix.counts || {};

    const matrixHtml = people.length ? `<div class="table-wrap"><table>
      <thead><tr><th>구성원</th>${people.map(p => `<th style="text-align:center">${esc(p)}</th>`).join('')}</tr></thead>
      <tbody>${people.map(a => `<tr><td><b>${esc(a)}</b></td>${people.map(b => {
        const c = (counts[a] && counts[a][b]) || 0;
        const bg = a === b ? '#f8fafc' : (c >= 3 ? '#d8f3e8' : c >= 1 ? '#edf2ff' : '#fff');
        const col = a === b ? '#94a3b8' : (c >= 1 ? '#172033' : '#cbd5e1');
        return `<td><div class="matrix-cell" style="background:${bg};color:${col}">${a === b ? '·' : (c || 0)}</div></td>`;
      }).join('')}</tr>`).join('')}</tbody>
    </table></div>` : '';

    const hubsHtml = (m.topHubs || []).map(h => `<div class="issue" style="cursor:pointer" onclick="focusGraphTask('${esc(h.rawId)}')">
      <i class="dot" style="background:${h.color}"></i>
      <div style="flex:1"><strong>${esc(h.title)}</strong> <span class="muted">(${esc(h.owner)})</span>
        <p>총 연결 ${h.degree}개 · 타인 협업 ${h.crossDegree}개</p>
      </div>
    </div>`).join('') || '<div class="empty">아직 연결 데이터가 없습니다.</div>';

    return `<div class="grid kpis" style="margin-top:16px">
      ${kpi('표시 과제 수', m.totalTasks + '건', `메인 계획 ${m.totalGoals}개`)}
      ${kpi('총 연결 고리', m.totalLinks + '개', '과제 간 관계 수')}
      ${kpi('타인 협업 연결', m.crossMemberLinks + '개', `전체 연결의 <strong>${m.crossRatioPct}%</strong>`)}
      ${kpi('최다 협업 허브', m.topHubs[0] ? esc(m.topHubs[0].title.slice(0, 14)) : '-', m.topHubs[0] ? `${m.topHubs[0].owner} · 연결 ${m.topHubs[0].degree}개` : '연결 없음')}
    </div>
    <div class="grid two-col">
      <div class="card"><h3 class="section-title">파트원 간 협업 연계 매트릭스 <span class="section-meta">서로의 과제가 연결된 건수</span></h3>${matrixHtml}</div>
      <div class="card"><h3 class="section-title">연결 중심 허브 과제 Top 5 <span class="section-meta">클릭 시 그래프 포커스</span></h3>${hubsHtml}</div>
    </div>`;
  }

  async function loadGraph() {
    const stage = $('graphCanvas');
    if (!stage) return;
    try {
      const q = `/api/graph?year=${encodeURIComponent(graphYear)}&goalId=${encodeURIComponent(graphGoalFilter)}&owner=${encodeURIComponent(graphOwnerFilter)}&crossOnly=${graphCrossOnly ? '1' : '0'}`;
      const r = await api(q);
      if (!r.ok) throw new Error('load');
      graphCache = await r.json();
      if (page !== 'graph' || !$('graphCanvas')) return;

      destroyGraphIfAny();
      graphInstance = window.SmartWorkGraph.createTaskGraph($('graphCanvas'), graphCache, {
        initialSelectedId: graphSelectedRawId,
        onSelectNode: node => {
          graphSelectedRawId = node ? node.rawId : null;
          renderGraphInspector(graphCache);
        }
      });
      renderGraphInspector(graphCache);
      if ($('graphMetricsBox')) $('graphMetricsBox').innerHTML = renderGraphMetrics(graphCache);
    } catch (e) {
      if ($('graphMetricsBox')) $('graphMetricsBox').innerHTML = '<div class="card"><div class="empty">연결망 데이터를 불러오지 못했습니다.</div></div>';
    }
  }

  function graph() {
    setTimeout(loadGraph, 0);
    const goalsList = (graphCache && graphCache.goals) || (roadCache && roadCache.goals) || [];
    return pageHead('TASK NETWORK', '옵시디언 과제 연결망', '과제끼리 연결 고리(협업·선행·데이터공유·기술지원)를 만들어 누구와 얼마나 연계해 일하는지 한눈에 봅니다.',
      `<button class="btn" onclick="openLinkModal()">＋ 연결 고리 추가</button>`) +
      `<div class="filter-bar">
        <select onchange="setGraphGoalFilter(this.value)">
          <option value="">전체 메인 계획</option>
          ${goalsList.map(g => `<option value="${esc(g.id)}" ${graphGoalFilter === g.id ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}
        </select>
        <select onchange="setGraphOwnerFilter(this.value)">
          <option value="">전체 담당자</option>
          ${loginPeople.map(n => `<option value="${esc(n)}" ${graphOwnerFilter === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
        </select>
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;cursor:pointer">
          <input type="checkbox" ${graphCrossOnly ? 'checked' : ''} onchange="setGraphCrossOnly(this.checked)"> 타인 협업 연결만 보기
        </label>
        <button class="btn secondary small" onclick="resetGraphFilters()">초기화</button>
      </div>
      <div class="graph-layout">
        <div class="graph-stage">
          <div class="graph-controls">
            <button class="btn secondary small" onclick="fitGraphView()">화면 맞춤</button>
            <button class="btn secondary small" onclick="reheatGraph()">재배치</button>
          </div>
          <canvas id="graphCanvas" class="graph-canvas"></canvas>
          <div class="graph-hint">노드 클릭: 연결 이웃 하이라이트 · 드래그: 이동 · 휠: 확대/축소 · 원 크기: 연결 수</div>
        </div>
        <div class="card" id="graphInspector"><h3 class="section-title">선택한 과제 정보</h3><div class="empty">불러오는 중…</div></div>
      </div>
      <div id="graphMetricsBox"></div>`;
  }

  // ===== 4. 기술역량 (슬림) =====
  function scoresFor(obj) {
    return core.SKILL_NAMES.map((_, i) => Number((obj && obj[i]) || 0));
  }

  function avgScores(list) {
    return core.SKILL_NAMES.map((_, i) => {
      const a = list.map(x => Number((x.scores && x.scores[i]) || 0)).filter(v => v > 0);
      return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
    });
  }

  function mean(a) {
    const v = a.filter(x => x > 0);
    return v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0;
  }

  function fmt(v) {
    return v ? Number(v).toFixed(2) : '—';
  }

  const COMPACT_SKILL_LABELS = ['공정', '설비', '알고리즘', '시스템', '데이터', '자동화'];

  /**
   * 6개 기술역량 점수를 육각 방사형(레이더) SVG로 렌더링한다.
   * @param {Array<{label:string, values:number[]}>} series
   * @param {{compact?:boolean}} [options]
   */
  function radarSvg(series, options) {
    const opts = options || {};
    const compact = !!opts.compact;
    const vw = compact ? 260 : 420;
    const vh = compact ? 198 : 380;
    const cx = compact ? 130 : 210;
    const cy = compact ? 99 : 185;
    const R = compact ? 64 : 130;
    const labelFactor = compact ? 5.95 : 5.55;
    const n = core.SKILL_NAMES.length;
    const ang = i => -Math.PI / 2 + i * 2 * Math.PI / n;
    const pt = (i, v) => [cx + Math.cos(ang(i)) * R * (v / 5), cy + Math.sin(ang(i)) * R * (v / 5)];
    let grid = '';
    for (let level = 5; level >= 1; level--) {
      const bgFill = level === 5 ? '#f8fafc' : (level === 3 ? '#ffffff' : 'none');
      const strokeCol = level === 5 ? '#cbd5e1' : (level === 3 ? '#cbd5e1' : '#e2e8f0');
      const strokeW = level === 5 ? '1.2' : '1';
      grid += `<polygon points="${core.SKILL_NAMES.map((_, i) => pt(i, level).join(',')).join(' ')}" fill="${bgFill}" stroke="${strokeCol}" stroke-width="${strokeW}"/>`;
    }
    // 중앙 3점·외곽 5점 눈금 표기
    [3, 5].forEach(lv => {
      const p = pt(0, lv);
      grid += `<text x="${(p[0] + 4).toFixed(1)}" y="${(p[1] + 3).toFixed(1)}" font-size="${compact ? '8' : '10'}" font-weight="700" fill="#94a3b8">${lv}</text>`;
    });
    const axes = core.SKILL_NAMES.map((fullName, i) => {
      const q = pt(i, 5);
      const l = pt(i, labelFactor);
      const text = compact ? (COMPACT_SKILL_LABELS[i] || fullName) : fullName;
      return `<line x1="${cx}" y1="${cy}" x2="${q[0]}" y2="${q[1]}" stroke="#dfe6f0" stroke-width="1"/><text class="radar-label" x="${l[0]}" y="${l[1]}" text-anchor="middle" dominant-baseline="middle" font-weight="700" fill="#334155"><title>${esc(fullName)}</title>${esc(text)}</text>`;
    }).join('');
    const colors = ['#2563eb', '#ea580c', '#94a3b8'];
    const strokeW = compact ? '2.2' : '2.8';
    const dotR = compact ? 3.0 : 3.8;
    const shapes = series.map((s, k) => {
      const vals = s.values.map(v => Math.max(0, Math.min(5, v || 0)));
      if (!vals.some(v => v > 0)) return '';
      const pts = vals.map((v, i) => pt(i, v));
      const strokeColor = s.color || colors[k] || '#94a3b8';
      const dashAttr = s.dashed ? ' stroke-dasharray="4 3"' : '';
      const fillOp = s.fillOp != null ? String(s.fillOp) : (s.dashed ? '.10' : '.18');
      const poly = `<polygon points="${pts.map(p => p.join(',')).join(' ')}" fill="${strokeColor}" fill-opacity="${fillOp}" stroke="${strokeColor}" stroke-width="${s.strokeW || strokeW}"${dashAttr} stroke-linejoin="round"/>`;
      const dots = s.noDots ? '' : pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="${dotR}" fill="${strokeColor}" stroke="#ffffff" stroke-width="1.2"/>`).join('');
      return poly + dots;
    }).join('');
    return `<svg class="radar-svg${compact ? ' compact' : ''}" viewBox="0 0 ${vw} ${vh}" role="img" aria-label="기술역량 레이더 차트"><g>${grid}${axes}${shapes}</g></svg>`;
  }

  function openCompetencyGuideModal() {
    const bodyHtml = `
      <div class="table-wrap"><table><thead><tr><th style="width:140px">역량 항목</th><th>평가 기준</th></tr></thead>
        <tbody>${core.SKILL_GUIDES.map(g => `<tr><td><b>${esc(g.name)}</b></td><td style="white-space:normal;line-height:1.55">${esc(g.desc)}</td></tr>`).join('')}</tbody></table></div>
      <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th style="width:110px">등급</th><th>수준</th></tr></thead>
        <tbody>${core.SCORE_GUIDE.map(x => `<tr><td><b>${esc(x[0])}</b></td><td style="white-space:normal">${esc(x[1])}</td></tr>`).join('')}</tbody></table></div>
      <div class="note" style="margin-top:12px">
        <b>종합점수 산출 기준:</b> 6대 역량별 <b>자기평가 50% + 동료평가 평균 50%</b>로 합산합니다. (익명성 보호를 위해 동료평가 참여자가 <b>${core.MIN_PEER_DISCLOSURE_COUNT}명 미만</b>일 때는 동료 점수를 반영하지 않고 자기평가 100%로 표시됩니다.)
      </div>`;
    openModal('역량 정의 및 1~5점 기준 가이드', bodyHtml, null, { hideSave: true });
  }

  function renderQuarterTrendMini(historyList, activeQuarter) {
    const scored = (historyList || []).filter(h => Number(h.combined) > 0);
    if (scored.length < 2) return '';
    return `<div style="margin-top:8px;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:#f8fafc">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <span style="font-size:11px;font-weight:700;color:var(--ink)">분기별 종합 점수 추이</span>
        <span class="muted" style="font-size:10.5px">${scored.length}개 분기 누적</span>
      </div>
      <div style="display:flex;gap:6px;align-items:flex-end;height:44px">
        ${scored.map(h => {
          const pct = Math.max(12, Math.min(100, Math.round((Number(h.combined) / 5) * 100)));
          const isCur = h.quarter === activeQuarter;
          return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:2px" title="${esc(h.quarter)}: 종합 ${Number(h.combined).toFixed(2)} (자기 ${Number(h.selfAvg).toFixed(2)} · 동료 ${Number(h.peerAvg).toFixed(2)})">
            <span style="font-size:10px;font-weight:${isCur ? '800' : '600'};color:${isCur ? 'var(--blue)' : '#475569'}">${Number(h.combined).toFixed(2)}</span>
            <div style="width:100%;max-width:28px;height:20px;display:flex;align-items:flex-end;justify-content:center;background:#e2e8f0;border-radius:4px;overflow:hidden">
              <div style="width:100%;height:${pct}%;background:${isCur ? '#3867e8' : '#94a3b8'};border-radius:4px"></div>
            </div>
            <span style="font-size:9.5px;color:${isCur ? 'var(--blue)' : '#64748b'};font-weight:${isCur ? '700' : '500'}">${esc(h.quarter.slice(2))}</span>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }

  function renderCompetencyContent(cData) {
    const people = cData.people || loginPeople;
    if (!compTarget || !people.includes(compTarget)) compTarget = myDisplayName();
    const target = compTarget;
    const activeQ = cData.quarter || compQuarter;
    const prevQ = cData.prevQuarter || core.prevQuarterStr(activeQ);
    const lockInfo = cData.lock || { isLocked: false };
    const isLocked = !!lockInfo.isLocked;

    const meName = myDisplayName();
    const peerCandidates = people.filter(n => n !== meName);
    if (!compEvalTarget || !peerCandidates.includes(compEvalTarget)) {
      compEvalTarget = (target !== meName && peerCandidates.includes(target)) ? target : (peerCandidates[0] || '');
    }

    const votesFrom = (peerList, t) => (peerList || []).filter(v => v && v.target === t);
    const disclosedFrom = (peerList, t) => votesFrom(peerList, t).filter(v => !v.hidden && core.validScores(v.scores));
    const votesFor = t => votesFrom(cData.peer, t);
    const disclosedFor = t => disclosedFrom(cData.peer, t);
    const myPeerVoteFor = t => (cData.peer || []).find(v => v && !v.isSeed && !v.hidden && v.evaluator === meName && v.target === t && core.validScores(v.scores));

    const compositeFrom = (selfMap, peerList, t) => {
      const s = scoresFor(selfMap && selfMap[t]);
      const p = avgScores(disclosedFrom(peerList, t));
      const ready = votesFrom(peerList, t).length >= core.MIN_PEER_DISCLOSURE_COUNT;
      return core.SKILL_NAMES.map((_, i) => {
        let num = 0;
        let den = 0;
        if (s[i]) { num += s[i] * 0.5; den += 0.5; }
        if (ready && p[i]) { num += p[i] * 0.5; den += 0.5; }
        return den ? num / den : 0;
      });
    };
    const compositeFor = t => compositeFrom(cData.self, cData.peer, t);
    const prevCompositeFor = t => compositeFrom(cData.prevSelf || {}, cData.prevPeer || [], t);

    const self = scoresFor(cData.self[target]);
    const votes = votesFor(target);
    const peerReady = votes.length >= core.MIN_PEER_DISCLOSURE_COUNT;
    const peer = peerReady ? avgScores(disclosedFor(target)) : core.SKILL_NAMES.map(() => 0);
    const targetMyVote = myPeerVoteFor(target);
    const comp = compositeFor(target);
    const profile = (cData.profiles && cData.profiles[target]) || core.createDefaultProfile();
    const canEditProfile = isPL() || target === meName;
    const profileNorm = core.normalizeCertificationValues(profile.official, profile.certs);
    const targetAcquired = [profileNorm.ax, profileNorm.mas, profileNorm.sixSigma].filter(v => v && v !== '미취득');
    const targetHistory = (cData.quarterHistory && cData.quarterHistory[target]) || [];

    const radarCardsHtml = people.map((personName) => {
      const pSelf = scoresFor(cData.self[personName]);
      const pVotes = votesFor(personName);
      const pReady = pVotes.length >= core.MIN_PEER_DISCLOSURE_COUNT;
      const pPeer = pReady ? avgScores(disclosedFor(personName)) : core.SKILL_NAMES.map(() => 0);
      const pMyVote = myPeerVoteFor(personName);
      const peerSeriesValues = pReady ? pPeer : (pMyVote ? scoresFor(pMyVote.scores) : core.SKILL_NAMES.map(() => 0));
      const peerSeriesDashed = !pReady && !!pMyVote;
      const peerFootHtml = pReady
        ? `동료 <b>${fmt(mean(pPeer))}</b> (${pVotes.length}명)`
        : (pMyVote
          ? `동료(내 평가) <b>${fmt(mean(pMyVote.scores))}</b> (${pVotes.length}/${core.MIN_PEER_DISCLOSURE_COUNT}명)`
          : `동료 <b>비공개</b> (${pVotes.length}/${core.MIN_PEER_DISCLOSURE_COUNT}명)`);
      const pComp = compositeFor(personName);
      const pCompMean = mean(pComp);
      const pPrevComp = prevCompositeFor(personName);
      const pPrevMean = mean(pPrevComp);
      const deltaVal = (pCompMean > 0 && pPrevMean > 0) ? Math.round((pCompMean - pPrevMean) * 100) / 100 : null;
      const deltaHtml = deltaVal === null
        ? ''
        : (deltaVal > 0
          ? `<span style="font-size:10.5px;font-weight:700;color:#117a59" title="${esc(prevQ)} 대비">▲+${deltaVal.toFixed(2)}</span>`
          : (deltaVal < 0
            ? `<span style="font-size:10.5px;font-weight:700;color:#c44954" title="${esc(prevQ)} 대비">▼${deltaVal.toFixed(2)}</span>`
            : `<span style="font-size:10.5px;font-weight:600;color:#94a3b8" title="${esc(prevQ)} 대비">0.00</span>`));

      const series = [
        { label: '자기평가', values: pSelf },
        { label: '동료평가', values: peerSeriesValues, dashed: peerSeriesDashed }
      ];
      if (compShowPrev && pPrevMean > 0) {
        series.push({ label: `전분기(${prevQ})`, values: pPrevComp, color: '#94a3b8', dashed: true, fillOp: 0.05, strokeW: 1.6, noDots: true });
      }

      const pProfile = (cData.profiles && cData.profiles[personName]) || core.createDefaultProfile();
      const pNorm = core.normalizeCertificationValues(pProfile.official, pProfile.certs);
      const acquiredCerts = [pNorm.ax, pNorm.mas, pNorm.sixSigma].filter(v => v && v !== '미취득');
      const canEditCard = isPL() || personName === meName;
      return `
        <div class="radar-member-card${personName === target ? ' active' : ''}" onclick="setCompTarget('${esc(personName)}')">
          <div class="radar-card-head">
            <div class="radar-card-name">
              ${memberAnimalBadge(personName, true)}
              <b>${esc(personName)}</b>
            </div>
            <div style="display:flex;align-items:center;gap:5px">
              ${deltaHtml}
              <span class="radar-card-score" title="종합 점수 (자기 50% · 동료 50%)">${fmt(pCompMean)}</span>
              ${canEditCard ? `<button type="button" class="btn light xs" onclick="event.stopPropagation();openProfileEditor('${esc(personName)}')">자격</button>` : ''}
            </div>
          </div>
          <div class="radar-card-certs">
            ${acquiredCerts.length ? acquiredCerts.map(c => `<span class="pill">${esc(c)}</span>`).join('') : '<span class="muted">자격 미등록</span>'}
          </div>
          <div class="radar-card-chart">${radarSvg(series, { compact: true })}</div>
          <div class="radar-card-foot">
            <span>자기 <b>${fmt(mean(pSelf))}</b></span>
            <span>${peerFootHtml}</span>
          </div>
        </div>`;
    }).join('');

    setTimeout(syncEvalSliders, 0);
    return `
      <div class="comp-workspace">
        <div class="card comp-radar-panel">
          <div class="radar-grid-head">
            <h3 class="section-title" style="margin:0">
              파트원 전체 기술역량 (${people.length}명)
              <span class="pill" style="margin-left:6px;background:${isLocked ? '#ffebed' : '#edf2ff'};color:${isLocked ? '#b8323e' : '#2854d6'}">${esc(activeQ)}${isLocked ? ' · 🔒 마감됨' : ''}</span>
            </h3>
            <div class="legend" style="margin:0">
              <span><i style="background:#3867e8"></i>자기평가</span>
              <span><i style="background:#e28a25"></i>동료평균(3명+)</span>
              <span><i class="dashed"></i>동료(내 평가·3명 미만)</span>
              ${compShowPrev ? `<span><i style="background:#94a3b8"></i>전분기(${esc(prevQ)})</span>` : ''}
            </div>
          </div>
          <div class="radar-grid">${radarCardsHtml}</div>
        </div>

        <div class="card comp-side-panel">
          <div class="comp-side-profile">
            <div class="comp-target-row">
              <select id="skillTarget" onchange="setCompTarget(this.value)" aria-label="분석 대상 선택">${people.map(n => `<option ${n === target ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
              <span class="pill">동료 ${votes.length}명</span>
              ${canEditProfile ? `<button class="btn light xs" onclick="openProfileEditor('${esc(target)}')">자격 편집</button>` : ''}
            </div>
            <div class="comp-mini-scores">
              <div class="comp-mini-box"><small>자기평균</small><b>${fmt(mean(self))}</b></div>
              <div class="comp-mini-box"><small>${peerReady ? '동료평균' : (targetMyVote ? '동료(내 평가)' : '동료평균')}</small><b>${peerReady ? fmt(mean(peer)) : (targetMyVote ? fmt(mean(targetMyVote.scores)) : '비공개')}</b></div>
              <div class="comp-mini-box" style="background:#edf2ff"><small>종합</small><b style="color:#315bd1">${fmt(mean(comp))}</b></div>
            </div>
            <div style="font-size:10.5px;color:var(--muted);background:#f8fafc;border:1px solid var(--line);border-radius:7px;padding:5px 8px;line-height:1.45">
              ${peerReady
                ? `<b>종합 산출:</b> 자기(50%) + 동료평균(50%) · <span style="color:var(--ink)">(${fmt(mean(self))} + ${fmt(mean(peer))}) ÷ 2 = <b>${fmt(mean(comp))}</b></span>`
                : `<b>종합 산출:</b> 동료 ${core.MIN_PEER_DISCLOSURE_COUNT}명 이상 시 자기 50% + 동료 50% (현재 자기 100%)`}
            </div>
            <div class="comp-cert-strip">
              ${targetAcquired.map(c => `<span class="pill">${esc(c)}</span>`).join('')}
              ${profileNorm.otherCerts.map(c => `<span class="pill" style="background:#f1f5f9;color:#475569">${esc(c)}</span>`).join('')}
              ${(!targetAcquired.length && !profileNorm.otherCerts.length) ? '<span class="muted">등록된 자격인증 없음</span>' : ''}
              ${profile.status ? `<span class="small-note" style="margin-left:auto">${esc(profile.status)}</span>` : ''}
            </div>
            ${renderQuarterTrendMini(targetHistory, activeQ)}
          </div>

          <div class="comp-side-eval">
            <h3 class="section-title" style="margin:0;font-size:14px">평가 입력 (${esc(activeQ)}) <span class="pill" id="evalStatusBadge">불러오는 중</span></h3>
            ${isLocked ? `<div class="notice" style="margin:4px 0;padding:7px 10px;background:#ffebed;border-color:#f3c4c9;color:#b8323e">🔒 ${esc(activeQ)} 분기는 PL에 의해 마감(확정)되어 점수를 수정할 수 없습니다.</div>` : ''}
            <div class="comp-eval-selectors">
              <div><label class="small-note"><b>평가 유형</b></label><select id="evalType" onchange="toggleEvalTarget()" style="margin-top:3px"><option value="self" ${compEvalType === 'self' ? 'selected' : ''}>자기평가 (${esc(meName)})</option><option value="peer" ${compEvalType === 'peer' ? 'selected' : ''}>동료평가</option></select></div>
              <div id="evalTargetWrap" class="${compEvalType === 'peer' ? '' : 'hidden'}"><label class="small-note"><b>평가 대상</b></label><select id="evalTarget" onchange="onEvalTargetChange(this.value)" style="margin-top:3px">${peerCandidates.map(n => `<option value="${esc(n)}" ${n === compEvalTarget ? 'selected' : ''}>${esc(n)}${myPeerVoteFor(n) ? ' (완료)' : ''}</option>`).join('')}</select></div>
            </div>
            <div id="evalSliders">${core.SKILL_NAMES.map((n, i) => `<div class="comp-slider-item"><div class="eval-row"><label>${n}</label><input type="range" min="1" max="5" step="1" value="3" id="eval${i}" ${isLocked ? 'disabled' : ''} oninput="onEvalSliderInput(${i}, this.value)"><b id="evalVal${i}">3</b></div></div>`).join('')}</div>
            <button class="btn" style="width:100%;margin-top:auto" ${isLocked ? 'disabled' : ''} onclick="saveCompetency()">${isLocked ? '🔒 마감된 분기' : `${esc(activeQ)} 평가 저장`}</button>
          </div>
        </div>
      </div>`;
  }

  function syncEvalSliders() {
    const typeEl = $('evalType');
    if (!typeEl || !compCache) return;
    const type = typeEl.value;
    const me = myDisplayName();
    const target = type === 'self' ? me : ($('evalTarget') ? $('evalTarget').value : '');
    let existingScores = null;
    let fromPrev = false;
    if (type === 'self') {
      const s = compCache.self && compCache.self[me];
      if (core.validScores(s)) existingScores = s;
      else if (compCache.prevSelf && core.validScores(compCache.prevSelf[me])) {
        existingScores = compCache.prevSelf[me];
        fromPrev = true;
      }
    } else if (target) {
      const v = (compCache.peer || []).find(x => x && !x.isSeed && x.evaluator === me && x.target === target);
      if (v && core.validScores(v.scores)) existingScores = v.scores;
      else {
        const pv = (compCache.prevPeer || []).find(x => x && !x.isSeed && x.evaluator === me && x.target === target);
        if (pv && core.validScores(pv.scores)) {
          existingScores = pv.scores;
          fromPrev = true;
        }
      }
    }
    core.SKILL_NAMES.forEach((_, i) => {
      const val = existingScores ? Number(existingScores[i]) : 3;
      if ($('eval' + i)) $('eval' + i).value = String(val);
      if ($('evalVal' + i)) $('evalVal' + i).textContent = String(val);
    });
    const badge = $('evalStatusBadge');
    if (badge) {
      if (existingScores && !fromPrev) {
        badge.textContent = '기존 입력 점수 불러옴';
        badge.style.background = '#e2f5ed';
        badge.style.color = '#12805a';
      } else if (existingScores && fromPrev) {
        badge.textContent = '전분기 점수 불러옴 (수정 후 저장)';
        badge.style.background = '#edf2ff';
        badge.style.color = '#2854d6';
      } else {
        badge.textContent = '신규 입력 (기본 3점)';
        badge.style.background = '#f1f3f7';
        badge.style.color = '#6f7b91';
      }
    }
  }

  function toggleEvalTarget() {
    const t = $('evalType').value;
    compEvalType = t === 'peer' ? 'peer' : 'self';
    if (compEvalType === 'peer' && $('evalTarget')) {
      compEvalTarget = $('evalTarget').value;
    }
    $('evalTargetWrap').classList.toggle('hidden', compEvalType === 'self');
    syncEvalSliders();
  }

  function onEvalTargetChange(val) {
    compEvalTarget = val;
    syncEvalSliders();
  }

  async function saveCompetency() {
    const type = $('evalType').value === 'peer' ? 'peer' : 'self';
    const target = type === 'self' ? myDisplayName() : $('evalTarget').value;
    const scores = core.SKILL_NAMES.map((_, i) => Number($('eval' + i).value));
    const r = await api('/api/competency/eval', { method: 'POST', body: { type, target, scores, quarter: compQuarter } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '평가 저장 실패', 'err'); return; }
    compEvalType = type;
    if (type === 'peer') {
      compEvalTarget = target;
      compTarget = target;
    }
    compCache = null;
    await loadCompetency();
    showToast(type === 'peer' ? `${target} 님의 ${compQuarter} 동료평가를 저장했습니다.` : `${compQuarter} 자기평가를 저장했습니다.`, 'ok');
  }

  async function toggleCompQuarterLock() {
    if (!isPL()) return;
    const curLocked = !!(compCache && compCache.lock && compCache.lock.isLocked);
    const nextLocked = !curLocked;
    const msg = nextLocked
      ? `${compQuarter} 분기 기술역량 평가를 마감(확정)할까요?\n마감 후에는 해당 분기 점수를 수정할 수 없습니다.`
      : `${compQuarter} 분기 마감을 해제하여 다시 수정 가능하게 열까요?`;
    if (!confirm(msg)) return;
    const r = await api('/api/competency/quarter-lock', { method: 'POST', body: { quarter: compQuarter, locked: nextLocked } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '분기 마감 처리 실패', 'err'); return; }
    compCache = null;
    render();
    showToast(nextLocked ? `${compQuarter} 분기를 마감(확정)했습니다.` : `${compQuarter} 분기 마감을 해제했습니다.`, 'ok');
  }

  async function loadCompetency() {
    const box = $('compBody');
    if (!box) return;
    try {
      const r = await api('/api/competency?quarter=' + encodeURIComponent(compQuarter));
      if (!r.ok) throw new Error('load');
      compCache = await r.json();
      if (page === 'competency' && $('compBody')) {
        const lockBtn = $('compLockBtn');
        if (lockBtn) {
          const isLocked = !!(compCache.lock && compCache.lock.isLocked);
          lockBtn.textContent = isLocked ? '🔓 마감 해제' : '🔒 분기 마감';
          lockBtn.className = isLocked ? 'btn danger small' : 'btn secondary small';
        }
        $('compBody').innerHTML = renderCompetencyContent(compCache);
      }
    } catch (e) {
      if ($('compBody')) $('compBody').innerHTML = '<div class="card"><div class="empty">역량 데이터를 불러오지 못했습니다.</div></div>';
    }
  }

  function competency() {
    setTimeout(loadCompetency, 0);
    const qOpts = (compCache && Array.isArray(compCache.quarters)) ? compCache.quarters : core.listQuarterOptions();
    const isLocked = !!(compCache && compCache.lock && compCache.lock.isLocked);
    return pageHead('COMPETENCY', '기술 역량', '분기별 6개 핵심 역량을 자기평가(50%)와 동료평가(50%)로 누적 측정하고 전분기 대비 성장을 비교합니다.',
      `<div class="row-actions" style="align-items:center">
        <select id="compQuarterSel" class="field" style="width:auto;min-width:110px;padding:5px 10px;font-size:12.5px;font-weight:700" onchange="setCompQuarter(this.value)" aria-label="평가 분기 선택">
          ${qOpts.map(q => `<option value="${esc(q)}" ${q === compQuarter ? 'selected' : ''}>${esc(q)}</option>`).join('')}
        </select>
        <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--ink);cursor:pointer;padding:4px 8px;border:1px solid var(--line);border-radius:8px;background:#fff">
          <input type="checkbox" ${compShowPrev ? 'checked' : ''} onchange="toggleCompShowPrev(this.checked)">
          <span>전분기 비교선</span>
        </label>
        ${isPL() ? `<button id="compLockBtn" class="${isLocked ? 'btn danger small' : 'btn secondary small'}" onclick="toggleCompQuarterLock()">${isLocked ? '🔓 마감 해제' : '🔒 분기 마감'}</button>` : ''}
        <button class="btn secondary small" onclick="openCompetencyGuideModal()">기준 가이드</button>
        <button class="btn light small" onclick="exportCompetencyCsv()">CSV</button>
      </div>`) +
      `<div id="compBody">${compCache ? renderCompetencyContent(compCache) : '<div class="card"><div class="empty">불러오는 중…</div></div>'}</div>`;
  }

  function exportCompetencyCsv() {
    if (!compCache) return;
    const people = compCache.people || loginPeople;
    const q = compCache.quarter || compQuarter;
    const rows = people.map(n => {
      const s = scoresFor(compCache.self[n]);
      const votes = (compCache.peer || []).filter(v => v && v.target === n);
      const ready = votes.length >= core.MIN_PEER_DISCLOSURE_COUNT;
      const p = ready ? avgScores(votes.filter(v => !v.hidden && core.validScores(v.scores))) : core.SKILL_NAMES.map(() => 0);
      const comp = core.SKILL_NAMES.map((_, i) => {
        let num = 0; let den = 0;
        if (s[i]) { num += s[i] * 0.5; den += 0.5; }
        if (ready && p[i]) { num += p[i] * 0.5; den += 0.5; }
        return den ? (num / den).toFixed(2) : '';
      });
      return [q, n, ...comp];
    });
    downloadCsv(`smartwork-competency-${q}.csv`, ['분기', '구성원', ...core.SKILL_NAMES], rows);
  }

  // ===== 5. 설정 =====
  function settings() {
    const membersOnly = loginPeople.filter(n => n !== adminUser);
    const memberHtml = isPL()
      ? `<div class="table-wrap"><table><thead><tr><th>이름</th><th>구분</th><th>작업</th></tr></thead><tbody>
          <tr><td><b>${esc(adminUser)}</b></td><td>PL (관리자)</td><td>-</td></tr>
          ${membersOnly.map(n => `<tr><td><b>${esc(n)}</b></td><td>파트원</td><td><div class="row-actions">
            <button class="btn secondary xs" onclick="renameMemberPrompt('${esc(n)}')">이름 변경</button>
            <button class="btn danger xs" onclick="removeMemberPrompt('${esc(n)}')">제외</button>
          </div></td></tr>`).join('')}
        </tbody></table></div>
        <div class="toolbar" style="margin-top:12px">
          <input id="newMemberName" class="field" style="max-width:200px" placeholder="새 파트원 (예: 김 선임)">
          <button class="btn small" onclick="addMemberAction()">＋ 파트원 추가</button>
        </div>`
      : `<div class="table-wrap"><table><thead><tr><th>이름</th><th>역할</th></tr></thead><tbody>${membersOnly.map(n => `<tr><td><b>${esc(n)}</b></td><td>파트원</td></tr>`).join('')}</tbody></table></div>`;

    setTimeout(() => { loadDbInfo(); if (isPL()) { loadAccounts(); loadDailyBackups(); } }, 0);
    return pageHead('SETTINGS', '관리 설정', 'SQLite DB 상태, 파트원, 계정 및 백업을 관리합니다.') +
      `<div class="notice">현재 저장 엔진: <b>실제 SQLite DB (smartwork.db · WAL 모드)</b></div>
      <div class="grid equal-col">
        <div class="card"><h3 class="section-title">파트원 관리</h3>${memberHtml}
          <div class="note">이름 변경 시 SQLite 외래키(CASCADE)로 과거 과제·기록·역량평가가 자동 동기화됩니다.</div>
        </div>
        <div class="card"><h3 class="section-title">계정 / 백업 및 복원</h3>
          <div class="toolbar">
            <button class="btn secondary small" onclick="openChangePasswordModal()">비밀번호 변경</button>
            <button class="btn light small" onclick="exportMine()">내 데이터 JSON</button>
            ${isPL() ? '<button class="btn secondary small" onclick="exportData()">전체 백업 JSON</button><button class="btn light small" onclick="triggerRestoreFile()">JSON 복원</button><button class="btn light small" onclick="seedSampleDataAction()">예시 데이터 채우기</button><button class="btn danger small" onclick="clearBusinessDataAction()">업무 데이터 초기화</button><input type="file" id="restoreFileInput" accept="application/json,.json" class="hidden" onchange="handleRestoreFile(this)">' : ''}
          </div>
          ${isPL() ? `<h4 style="margin:14px 0 6px">파트원 계정 관리 (PL)</h4><div id="accountList" class="small-note">불러오는 중…</div>
            <div class="toolbar" style="margin-top:8px">
              <select id="acctName" class="field" style="max-width:170px">${loginPeople.map(n => `<option>${esc(n)}</option>`).join('')}</select>
              <input id="acctPw" type="password" class="field" style="max-width:190px" placeholder="초기 비밀번호 (4자 이상)">
              <button class="btn small" onclick="setAccount()">계정 설정</button>
            </div>
            <h4 style="margin:16px 0 6px">일별 자동 DB 백업 (smartwork_YYYY-MM-DD.db)</h4><div id="dailyBackupList" class="small-note">불러오는 중…</div>` : ''}
        </div>
      </div>
      <div class="card" style="margin-top:16px">
        <div class="section-title">
          <span>실제 DB 저장 현황 및 최근 기록 이력</span>
          ${isPL() ? '<button class="btn light small" onclick="downloadLiveDb()">현재 SQLite DB(.db) 내려받기</button>' : ''}
        </div>
        <div id="dbInfoBox" class="small-note">DB 상태를 불러오는 중…</div>
      </div>`;
  }

  // ===== 6. 근무계획 (출근/FT/휴가/반차/재택/출장·교육) =====
  function scheduleBadgeHtml(workType) {
    const meta = core.SCHEDULE_META[workType];
    if (!meta) return '<span class="sch-badge sch-none">미입력</span>';
    return `<span class="sch-badge ${meta.cls}">${esc(workType)}</span>`;
  }

  function renderScheduleContent(d) {
    const days = d.days || [];
    const rows = d.rows || [];
    const rangeLabel = d.mode === 'month'
      ? `${d.monthStr} 월간 근무계획`
      : (days.length ? `${days[0].date} ~ ${days[days.length - 1].date} (주간)` : '주간 근무계획');

    const legendHtml = `<div class="sch-legend">
      <span>구분:</span>
      ${core.SCHEDULE_TYPES.map(t => scheduleBadgeHtml(t)).join('')}
      ${scheduleBadgeHtml('')}
      <span class="small-note" style="margin-left:auto">셀을 클릭하면 출퇴근 시간(기본 08:30~17:30 · 8h)과 메모를 상세 입력할 수 있습니다.</span>
    </div>`;

    const isMonth = d.mode === 'month';
    const visibleDays = days.map((day, idx) => ({ day, idx })).filter(x => !x.day.isWeekend);
    const thead = `<tr>
      <th class="sch-name-col nowrap">구성원</th>
      ${visibleDays.map(({ day }) => {
        const thCls = [day.isToday ? 'is-today' : '', day.isHoliday ? 'is-holiday' : ''].filter(Boolean).join(' ');
        return `<th class="${thCls}" style="text-align:center" title="${esc(day.holidayName || '')}">
          <div style="font-size:${isMonth ? '12px' : '14px'};font-weight:800">${esc(day.weekday)}</div>
          <div class="${day.isToday || day.isHoliday ? '' : 'muted'}" style="font-size:11.5px;font-weight:${day.isToday || day.isHoliday ? '800' : '600'}">${esc(isMonth ? String(day.dayNum) : day.date.slice(5))}</div>
          ${day.isToday ? '<div><span class="today-tag">오늘</span></div>' : ''}
          ${day.holidayName ? `<div><span class="holiday-tag">${esc(day.holidayName)}</span></div>` : ''}
        </th>`;
      }).join('')}
      <th class="sch-stat-col nowrap">출근</th>
      <th class="sch-stat-col nowrap">FT</th>
      <th class="sch-stat-col nowrap">휴가·반차</th>
      <th class="sch-stat-col nowrap">재택·출장</th>
      <th class="sch-hours-col nowrap">누적 근무(h)</th>
    </tr>`;

    const tbody = rows.map(r => {
      const editable = isPL() || r.name === myDisplayName();
      const vacSum = (r.summary['휴가'] || 0) + (r.summary['반차'] || 0);
      const extSum = (r.summary['재택'] || 0) + (r.summary['출장/교육'] || 0);
      return `<tr>
        <td class="sch-name-col nowrap"><div class="person">${memberAnimalBadge(r.name)}<span class="sch-name-txt">${esc(r.name)}</span></div></td>
        ${visibleDays.map(({ day, idx }) => {
          const c = r.cells[idx];
          const isHol = !!(day && day.isHoliday);
          const cls = [
            'sch-cell',
            editable ? 'editable' : '',
            day && day.isToday ? 'is-today' : (isHol ? 'is-holiday' : '')
          ].filter(Boolean).join(' ');
          const clickAttr = editable ? ` onclick="openScheduleCellModal('${esc(r.name)}','${esc(c.date)}')"` : '';
          const meta = core.SCHEDULE_META[c.workType];
          const tileCls = meta ? meta.cls : (isHol ? 'sch-holiday-empty' : 'sch-none');
          const tileText = meta ? (isMonth ? meta.short : c.workType) : (isHol ? (isMonth ? '휴' : '공휴일') : '미입력');
          const hasCustomTime = !!(meta && c.workType !== '휴가' && c.startTime && c.endTime &&
            (c.startTime !== meta.defaultStart || c.endTime !== meta.defaultEnd));
          const hasDetail = !!(c.note || hasCustomTime);
          const tipParts = [];
          if (day && day.holidayName) tipParts.push(day.holidayName);
          if (c.workType) {
            tipParts.push(c.workType);
            if (c.workType === '휴가') tipParts.push('0h');
            else if (c.startTime && c.endTime) tipParts.push(`${c.startTime}~${c.endTime} (${c.workHours}h)`);
            if (c.note) tipParts.push(c.note);
          } else {
            tipParts.push(isHol ? '공휴일' : (editable ? '클릭하여 근무계획 입력' : '미입력'));
          }
          return `<td class="${cls}"${clickAttr} title="${esc(tipParts.join(' · '))}">
            <div class="sch-tile ${tileCls}">${esc(tileText)}${hasDetail ? '<i class="sch-detail-dot"></i>' : ''}</div>
          </td>`;
        }).join('')}
        <td class="sch-stat-col sch-sum-cell">${r.summary['출근'] || 0}</td>
        <td class="sch-stat-col sch-sum-cell" style="color:var(--blue)">${r.summary['FT'] || 0}</td>
        <td class="sch-stat-col sch-sum-cell" style="color:var(--red)">${vacSum}</td>
        <td class="sch-stat-col sch-sum-cell">${extSum}</td>
        <td class="sch-hours-col nowrap sch-sum-cell">${r.totalWorkHours || 0}h <small class="muted" style="font-weight:600">/ ${r.expectedWorkHours || 0}h</small></td>
      </tr>`;
    }).join('');

    const tfoot = `<tr>
      <th class="sch-name-col nowrap">일별 요약 (출근/FT/휴가)</th>
      ${visibleDays.map(({ day }) => {
        const ds = (d.dailySummary && d.dailySummary[day.date]) || {};
        const vac = (ds['휴가'] || 0) + (ds['반차'] || 0);
        const fCls = day.isToday ? 'is-today' : (day.isHoliday ? 'is-holiday' : '');
        return `<td class="${fCls} nowrap" style="text-align:center;font-size:${isMonth ? '10.5px' : '11.5px'};color:var(--muted);white-space:nowrap">
          <b style="color:var(--green)">${ds['출근'] || 0}</b>${isMonth ? '/' : ' / '}<b style="color:var(--blue)">${ds['FT'] || 0}</b>${isMonth ? '/' : ' / '}<b style="color:var(--red)">${vac}</b>
        </td>`;
      }).join('')}
      <td colspan="5" class="small-note right">기본 출근 08:30~17:30 (점심 12:00~13:00 제외 8h)</td>
    </tr>`;

    const mStats = d.monthlyStats || { monthStr: d.monthStr, days, rows };
    const mDays = mStats.days || [];
    const mRows = mStats.rows || [];
    const monthLabel = mStats.monthStr || d.monthStr || '';

    const memberPerfStats = mRows.map(r => {
      const cells = r.cells || [];
      const workedCells = cells.filter(c => (Number(c.workHours) || 0) > 0);
      const totalH = core.roundHours(Number(r.totalWorkHours) || 0);
      const avgDailyH = workedCells.length ? core.roundHours(totalH / workedCells.length) : 0;
      const overtimeCells = workedCells.filter(c => (Number(c.workHours) || 0) > core.STANDARD_DAILY_HOURS);
      const overtimeDays = overtimeCells.length;
      const overtimeHours = core.roundHours(overtimeCells.reduce((s, c) => s + ((Number(c.workHours) || 0) - core.STANDARD_DAILY_HOURS), 0));
      return { r, cells, totalH, workedDays: workedCells.length, avgDailyH, overtimeDays, overtimeHours };
    });

    const maxTotalH = Math.max(0, ...memberPerfStats.map(x => x.totalH));
    const topWorker = maxTotalH > 0 ? memberPerfStats.find(x => x.totalH === maxTotalH) : null;
    const globalMaxH = Math.max(12, ...memberPerfStats.flatMap(x => x.cells.map(c => Number(c.workHours) || 0)));
    const sharedYMax = Math.ceil(globalMaxH / 2) * 2;

    const totalMonthlySum = memberPerfStats.reduce((s, x) => s + x.totalH, 0);
    const partMonthlyAvg = memberPerfStats.length ? core.roundHours(totalMonthlySum / memberPerfStats.length) : 0;
    const activeDailyAvgs = memberPerfStats.filter(x => x.workedDays > 0);
    const partDailyAvg = activeDailyAvgs.length
      ? core.roundHours(activeDailyAvgs.reduce((s, x) => s + x.avgDailyH, 0) / activeDailyAvgs.length)
      : 0;

    const renderPersonMonthlyBars = item => {
      const { r, cells, totalH, workedDays, avgDailyH, overtimeDays, overtimeHours } = item;
      const isTop = maxTotalH > 0 && totalH === maxTotalH;
      const W = 380;
      const H = 136;
      const padL = 32;
      const padR = 10;
      const padT = 18;
      const padB = 22;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const yMax = sharedYMax;
      const n = Math.max(1, cells.length);
      const stepW = plotW / n;
      const barW = Math.max(4.5, stepW - 2);

      let svg = '';
      // 주말 배경 음영 (평일 근무 패턴이 즉시 구분되도록)
      cells.forEach((c, idx) => {
        const day = mDays[idx];
        if (day && (day.isWeekend || day.isHoliday)) {
          const sx = padL + idx * stepW;
          svg += `<rect x="${sx.toFixed(1)}" y="${padT}" width="${stepW.toFixed(1)}" height="${plotH}" fill="#f1f5f9" opacity="0.65"/>`;
        }
      });

      // 수평 기준선 (0h, 4h, 8h, yMax — 6명 모두 동일 스케일로 비교)
      [0, 4, 8, yMax].filter((v, i, arr) => v <= yMax && arr.indexOf(v) === i).forEach(v => {
        const y = padT + plotH - (v / yMax) * plotH;
        const dash = v === 8 ? ' stroke-dasharray="4 2.5" stroke="#94a3b8" stroke-width="1.2"' : ' stroke="#e2e8f0" stroke-width="1"';
        svg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"${dash}/>`;
        svg += `<text x="${padL - 5}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="${v === 8 ? '#334155' : '#64748b'}" font-weight="${v === 8 ? '800' : '600'}">${v}h</text>`;
      });

      // 일별 막대: 기본 근무시간(0~8h) 에메랄드 초록, 8h 초과근무 구간 로열 블루
      cells.forEach((c, idx) => {
        const day = mDays[idx];
        const hVal = Number(c.workHours) || 0;
        const x = padL + idx * stepW + (stepW - barW) / 2;
        const tip = `${c.date}${day ? '(' + day.weekday + ')' : ''} · ${hVal ? hVal + 'h' : '미근무'}${c.startTime && c.endTime ? ' (' + c.startTime + '~' + c.endTime + ')' : ''}`;
        if (hVal > 0) {
          const baseH = Math.min(hVal, core.STANDARD_DAILY_HOURS);
          const bh = Math.max(2.5, (baseH / yMax) * plotH);
          const y = padT + plotH - bh;
          svg += `<rect class="chart-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="#10b981"><title>${esc(tip)}</title></rect>`;
          if (hVal > core.STANDARD_DAILY_HOURS) {
            const totalBh = (hVal / yMax) * plotH;
            const overBh = Math.max(3, totalBh - bh);
            const overY = padT + plotH - totalBh;
            svg += `<rect class="chart-bar" x="${x.toFixed(1)}" y="${overY.toFixed(1)}" width="${barW.toFixed(1)}" height="${overBh.toFixed(1)}" rx="2" fill="#2563eb"><title>${esc(tip)} (초과 +${core.roundHours(hVal - core.STANDARD_DAILY_HOURS)}h)</title></rect>`;
          }
        }
        const dayNum = day ? day.dayNum : (idx + 1);
        if (dayNum === 1 || dayNum % 5 === 0 || idx === n - 1) {
          svg += `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="10" font-weight="600" fill="#64748b">${dayNum}</text>`;
        }
      });

      // 개인 일 평균 근무시간 점선 + 배경 필 배지 (막대와 겹치지 않도록 가독성 확보)
      if (avgDailyH > 0) {
        const avgY = padT + plotH - (Math.min(yMax, avgDailyH) / yMax) * plotH;
        const lbl = `평균 ${avgDailyH}h`;
        const pillW = 54;
        const pillH = 15;
        const pillX = W - padR - pillW;
        const pillY = Math.max(2, avgY - pillH - 2);
        svg += `<line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${W - padR}" y2="${avgY.toFixed(1)}" stroke="#d97706" stroke-width="1.8" stroke-dasharray="4 2.5"/>`;
        svg += `<rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="${pillH}" rx="4" fill="#fffbeb" stroke="#f59e0b" stroke-width="1"/>`;
        svg += `<text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 10.8).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#b45309">${lbl}</text>`;
      }

      const overtimeSummary = overtimeDays > 0
        ? `<span style="color:#1d4ed8;font-weight:700">초과근무 ${overtimeDays}일 (+${overtimeHours}h)</span>`
        : `<span class="muted">초과근무 없음</span>`;

      return `<div class="sch-perf-card"${isTop ? ' style="border-color:#93c5fd"' : ''}>
        <div class="sch-perf-head">
          <div class="person">${memberAnimalBadge(r.name, true)}<b>${esc(r.name)}</b>${isTop ? '<span class="pill" style="background:#eff6ff;color:#1d4ed8;padding:1px 6px;font-size:10px;margin-left:2px">최다</span>' : ''}</div>
          <div class="sch-perf-nums">
            <span style="font-size:13.5px;font-weight:800;color:var(--ink)">${totalH}h</span>
            <span class="muted" style="font-size:11.5px;font-weight:600">평균 ${avgDailyH}h</span>
          </div>
        </div>
        <svg class="sch-perf-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(r.name)} ${esc(monthLabel)} 일별 근무시간">${svg}</svg>
        <div class="sch-perf-foot">
          ${overtimeSummary}
          <span>근무 ${workedDays}일</span>
        </div>
      </div>`;
    };

    return `
      <div class="card" style="margin-bottom:10px;padding:9px 14px">
        <div class="toolbar">
          <div class="seg" role="group" aria-label="근무계획 보기 단위">
            <button class="${schMode === 'week' ? 'active' : ''}" onclick="setSchMode('week')">주간 보기</button>
            <button class="${schMode === 'month' ? 'active' : ''}" onclick="setSchMode('month')">월간 보기</button>
          </div>
          ${schMode === 'week'
            ? `<button class="btn light small" onclick="shiftSchWeek(-7)">◀ 이전 주</button>
               <button class="btn light small" onclick="resetSchToday()">이번 주</button>
               <button class="btn light small" onclick="shiftSchWeek(7)">다음 주 ▶</button>`
            : `<input type="month" class="field" style="max-width:160px" value="${esc(d.monthStr)}" onchange="setSchMonth(this.value)" />
               <button class="btn light small" onclick="resetSchToday()">이번 달</button>`}
          <span class="pill">${esc(rangeLabel)}</span>
          <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn secondary small" onclick="bulkFillWeekdayWork()">내 평일 '출근' 채우기</button>
            <button class="btn light small" onclick="exportScheduleCsv()">CSV</button>
            <button class="btn light small" onclick="printCurrentPage()">인쇄</button>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:12px">
        ${legendHtml}
        <div class="table-wrap">
          <table class="sch-table ${isMonth ? 'is-month' : ''}">
            <thead>${thead}</thead>
            <tbody>${tbody || '<tr><td colspan="12" class="empty">표시할 구성원이 없습니다.</td></tr>'}</tbody>
            <tfoot>${tfoot}</tfoot>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="section-title">
          <span>월간 근무실적 <span class="section-meta">${esc(monthLabel)} · <span style="color:#169b72">■</span> 기본(0~8h) · <span style="color:#2563eb">■</span> 8h 초과 · <span style="color:#d97706">---</span> 일 평균</span></span>
          <div class="row-actions">
            ${topWorker ? `<span class="pill" style="background:#eff6ff;color:#1d4ed8">최다 ${esc(topWorker.r.name)} ${topWorker.totalH}h</span>` : ''}
            <span class="pill" style="background:#f1f5f9;color:#334155">월 평균 ${partMonthlyAvg}h</span>
            <span class="pill" style="background:#fff4df;color:#a56a12">일 평균 ${partDailyAvg}h</span>
          </div>
        </div>
        <div class="sch-perf-grid">
          ${memberPerfStats.map(renderPersonMonthlyBars).join('')}
        </div>
      </div>`;
  }

  async function loadSchedule() {
    const box = $('schBody');
    if (!box) return;
    try {
      const q = `/api/schedules?mode=${encodeURIComponent(schMode)}&anchor=${encodeURIComponent(schAnchor)}&month=${encodeURIComponent(schMonth)}`;
      const r = await api(q);
      if (!r.ok) throw new Error('load');
      schCache = await r.json();
      if (page === 'schedule' && $('schBody')) {
        $('schBody').innerHTML = renderScheduleContent(schCache);
      }
    } catch (e) {
      if ($('schBody')) $('schBody').innerHTML = '<div class="card"><div class="empty">근무계획 데이터를 불러오지 못했습니다.</div></div>';
    }
  }

  function schedule() {
    setTimeout(loadSchedule, 0);
    return pageHead('WORK SCHEDULE', '근무계획', '개인별 출근 · FT · 휴가 · 반차 · 재택 · 출장/교육 일정을 기록하고 팀 현황을 공유합니다.',
      `<button class="btn" onclick="openScheduleModal()">＋ 근무계획 등록</button>`) +
      `<div id="schBody"><div class="card"><div class="empty">근무계획을 불러오는 중…</div></div></div>`;
  }

  const TIME_HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
  const TIME_MINS_10 = ['00', '10', '20', '30', '40', '50'];

  /**
   * HH:MM 문자열을 10분 단위 시/분 객체로 정규화한다.
   * @param {string} hhmm
   * @param {string} fallback
   * @returns {{h:string, m:string}}
   */
  function parseTime10m(hhmm, fallback) {
    const raw = (hhmm && /^\d{2}:\d{2}$/.test(hhmm)) ? hhmm : (fallback || '08:30');
    let h = Math.min(23, Math.max(0, Number(raw.slice(0, 2)) || 0));
    let m = Math.round((Number(raw.slice(3, 5)) || 0) / 10) * 10;
    if (m >= 60) {
      m = 0;
      h = Math.min(23, h + 1);
    }
    return { h: String(h).padStart(2, '0'), m: String(m).padStart(2, '0') };
  }

  function renderTime10mSelects(prefix, hhmm, disabled, fallback) {
    const { h, m } = parseTime10m(hhmm, fallback);
    const disAttr = disabled ? 'disabled' : '';
    const val = disabled ? '' : `${h}:${m}`;
    return `<div style="display:flex;gap:6px;align-items:center">
      <select id="${prefix}H" class="field" ${disAttr} onchange="onScheduleTimeInput()" aria-label="시">
        ${TIME_HOURS_24.map(hr => `<option value="${hr}" ${hr === h ? 'selected' : ''}>${hr}시</option>`).join('')}
      </select>
      <select id="${prefix}M" class="field" ${disAttr} onchange="onScheduleTimeInput()" aria-label="분 (10분 단위)">
        ${TIME_MINS_10.map(mn => `<option value="${mn}" ${mn === m ? 'selected' : ''}>${mn}분</option>`).join('')}
      </select>
      <input type="hidden" id="${prefix}" value="${esc(val)}" />
    </div>`;
  }

  function setTime10mValue(prefix, hhmm, disabled, fallback) {
    const hEl = $(prefix + 'H');
    const mEl = $(prefix + 'M');
    const hid = $(prefix);
    if (hhmm && /^\d{2}:\d{2}$/.test(hhmm)) {
      const { h, m } = parseTime10m(hhmm, fallback);
      if (hEl) hEl.value = h;
      if (mEl) mEl.value = m;
    }
    if (hEl) hEl.disabled = !!disabled;
    if (mEl) mEl.disabled = !!disabled;
    if (hid) {
      hid.value = disabled ? '' : ((hEl && mEl) ? `${hEl.value}:${mEl.value}` : (hhmm || ''));
    }
  }

  function readTime10mValue(prefix) {
    const hEl = $(prefix + 'H');
    const mEl = $(prefix + 'M');
    const hid = $(prefix);
    if (hEl && mEl) {
      const val = hEl.disabled ? '' : `${hEl.value}:${mEl.value}`;
      if (hid) hid.value = val;
      return val;
    }
    return hid ? hid.value : '';
  }

  function onScheduleTimeInput() {
    const wt = $('schType') ? $('schType').value : '';
    const st = readTime10mValue('schStart');
    const en = readTime10mValue('schEnd');
    const box = $('schCalcHours');
    if (!box) return;
    if (!wt) {
      box.textContent = '미입력 (0h · 기존 기록 삭제)';
      return;
    }
    const hrs = core.calcWorkHours(wt, st, en);
    box.innerHTML = wt === '휴가'
      ? '<b>0h</b> (휴가)'
      : `<b>${hrs}h</b> (점심 12:00~13:00 겹침 시간 자동 제외)`;
  }

  function onScheduleTypeChange() {
    const wt = $('schType') ? $('schType').value : '';
    const meta = core.SCHEDULE_META[wt];
    const disableTime = !wt || wt === '휴가';
    setTime10mValue('schStart', meta ? meta.defaultStart : '', disableTime, core.DEFAULT_WORK_START);
    setTime10mValue('schEnd', meta ? meta.defaultEnd : '', disableTime, core.DEFAULT_WORK_END);
    onScheduleTimeInput();
  }

  function openScheduleCellModal(memberName, workDate) {
    const targetName = memberName || myDisplayName();
    if (!isPL() && targetName !== myDisplayName()) {
      showToast('본인의 근무계획만 수정할 수 있습니다.', 'warn');
      return;
    }
    const targetDate = workDate || core.todayISO();
    let existing = { workType: '출근', startTime: core.DEFAULT_WORK_START, endTime: core.DEFAULT_WORK_END, note: '' };
    if (schCache && Array.isArray(schCache.rows)) {
      const row = schCache.rows.find(r => r.name === targetName);
      const cell = row && row.cells.find(c => c.date === targetDate);
      if (cell) {
        const initWt = cell.workType || '출근';
        const meta = core.SCHEDULE_META[initWt] || {};
        existing = {
          workType: cell.workType || '',
          startTime: cell.workType ? (cell.startTime || '') : (meta.defaultStart || core.DEFAULT_WORK_START),
          endTime: cell.workType ? (cell.endTime || '') : (meta.defaultEnd || core.DEFAULT_WORK_END),
          note: cell.note || ''
        };
      }
    }
    const selType = existing.workType || '출근';
    const disableTime = !selType || selType === '휴가';
    const members = (schCache && schCache.people) || loginPeople;

    openModal('근무계획 입력 · 수정', `<div class="form-grid">
      <div class="form-item"><label>대상 구성원</label>
        ${isPL()
          ? `<select id="schMember" class="field">${members.map(n => `<option value="${esc(n)}" ${n === targetName ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
          : `<input id="schMember" class="field" value="${esc(targetName)}" readonly />`}
      </div>
      <div class="form-item"><label>날짜</label><input id="schDate" type="date" class="field" value="${esc(targetDate)}" /></div>
      <div class="form-item"><label>근무 유형</label>
        <select id="schType" class="field" onchange="onScheduleTypeChange()">
          ${core.SCHEDULE_TYPES.map(t => `<option value="${esc(t)}" ${selType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
          <option value="">미입력 (기록 삭제)</option>
        </select>
      </div>
      <div class="form-item"><label>예상 실근무시간</label>
        <div id="schCalcHours" class="notice" style="margin:0;padding:8px 10px"></div>
      </div>
      <div class="form-item"><label>출근 시각 (기본 08:30 · 10분 단위)</label>${renderTime10mSelects('schStart', existing.startTime, disableTime, core.DEFAULT_WORK_START)}</div>
      <div class="form-item"><label>퇴근 시각 (기본 17:30 · 10분 단위)</label>${renderTime10mSelects('schEnd', existing.endTime, disableTime, core.DEFAULT_WORK_END)}</div>
      <div class="form-item full"><label>메모 (선택)</label><input id="schNote" class="field" value="${esc(existing.note)}" placeholder="예: 오전 반차, 유연근무(FT), 외부 교육" /></div>
    </div>`, () => {
      const wt = $('schType').value;
      const body = {
        memberName: $('schMember').value,
        workDate: $('schDate').value,
        workType: wt,
        startTime: wt && wt !== '휴가' ? readTime10mValue('schStart') : '',
        endTime: wt && wt !== '휴가' ? readTime10mValue('schEnd') : '',
        note: $('schNote').value.trim()
      };
      if (!body.workDate) {
        showToast('날짜를 선택해 주세요.', 'warn');
        return false;
      }
      api('/api/schedules', { method: 'POST', body }).then(async r => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j.error || '근무계획 저장 실패', 'err'); return; }
        invalidateAllCaches();
        render();
        showToast('근무계획이 저장되었습니다.', 'ok');
      });
      return true;
    });
    onScheduleTimeInput();
  }

  function openScheduleModal() {
    openScheduleCellModal(myDisplayName(), core.todayISO());
  }

  async function bulkFillWeekdayWork() {
    if (!schCache || !Array.isArray(schCache.days)) {
      showToast('근무계획을 먼저 불러온 뒤 시도해 주세요.', 'warn');
      return;
    }
    const meName = myDisplayName();
    const myRow = (schCache.rows || []).find(r => r.name === meName);
    const existingMap = {};
    if (myRow) myRow.cells.forEach(c => { existingMap[c.date] = c.workType; });

    const entries = schCache.days
      .filter(day => !day.isWeekend && !day.isHoliday && !existingMap[day.date])
      .map(day => ({
        memberName: meName,
        workDate: day.date,
        workType: '출근',
        startTime: core.DEFAULT_WORK_START,
        endTime: core.DEFAULT_WORK_END,
        note: ''
      }));

    if (!entries.length) {
      showToast('비어 있는 평일이 없습니다. 기존 입력값은 유지됩니다.', 'warn');
      return;
    }
    const r = await api('/api/schedules', { method: 'POST', body: { entries } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '일괄 입력 실패', 'err'); return; }
    invalidateAllCaches();
    render();
    showToast(`${meName} 님의 비어 있는 평일 ${entries.length}일에 '출근(08:30~17:30 · 8h)'을 반영했습니다.`, 'ok');
  }

  function exportScheduleCsv() {
    if (!schCache) return;
    const days = schCache.days || [];
    const headers = ['구성원', ...days.map(d => `${d.date}(${d.weekday})`), ...core.SCHEDULE_TYPES, '누적근무시간(h)'];
    const rows = (schCache.rows || []).map(r => [
      r.name,
      ...r.cells.map(c => {
        if (!c.workType) return '';
        const t = c.startTime && c.endTime ? `${c.workType} ${c.startTime}~${c.endTime}(${c.workHours}h)` : `${c.workType}(${c.workHours}h)`;
        return c.note ? `${t} - ${c.note}` : t;
      }),
      ...core.SCHEDULE_TYPES.map(t => r.summary[t] || 0),
      r.totalWorkHours || 0
    ]);
    downloadCsv(`근무계획_${schCache.mode === 'month' ? schCache.monthStr : schCache.anchorDate}.csv`, headers, rows);
  }

  // ===== 7. 주간업무 계획 (근무계획 매트릭스 포맷 · 일별 건수/완료 관리) =====
  function renderWeeklyPlanContent(d) {
    const days = d.days || [];
    const rows = d.rows || [];
    const isMonth = d.mode === 'month';
    const rangeLabel = isMonth
      ? `${d.monthStr} 월간 업무계획`
      : (days.length ? `${days[0].date} ~ ${days[days.length - 1].date} (주간)` : '주간 업무계획');

    const legendHtml = `<div class="sch-legend">
      <span>구분:</span>
      <span class="sch-badge sch-work">${isMonth ? '완료 실적' : '전체 완료 / 일별 완료(+건)'}</span>
      <span class="sch-badge sch-ft">진행 중</span>
      <span class="sch-badge sch-half">미완료</span>
      <span class="sch-badge sch-vac">공휴일</span>
      <span class="wp-req-badge-legend">PL</span><span class="small-note">PL 지정 요청</span>
      <span class="small-note" style="margin-left:auto">${isMonth ? '날짜 칸 클릭 시 해당 날짜·주의 업무 워크스페이스를 엽니다.' : '월요일에 [이번 주 계획]에 3~5건만 작성하고, 화~금에는 완료 체크·결과만 기록하면 완료 날짜에 자동 반영됩니다.'}</span>
    </div>`;

    const visibleWpDays = days.map((day, idx) => ({ day, idx })).filter(x => !x.day.isWeekend);
    const thead = `<tr>
      <th class="sch-name-col nowrap">구성원</th>
      ${!isMonth ? '<th class="nowrap" style="text-align:center;min-width:142px;background:#f8faff;border-right:1.5px solid var(--line)">이번 주 계획<div class="muted" style="font-size:10px;font-weight:600">클릭해 작성 · 완료 체크</div></th>' : ''}
      ${visibleWpDays.map(({ day }) => {
        const thCls = [day.isToday ? 'is-today' : '', day.isHoliday ? 'is-holiday' : ''].filter(Boolean).join(' ');
        return `<th class="${thCls}" style="text-align:center" title="${esc(day.holidayName || '')}">
          <div style="font-size:${isMonth ? '12px' : '14px'};font-weight:800">${esc(day.weekday)}</div>
          <div class="${day.isToday || day.isHoliday ? '' : 'muted'}" style="font-size:11.5px;font-weight:${day.isToday || day.isHoliday ? '800' : '600'}">${esc(isMonth ? String(day.dayNum) : day.date.slice(5))}</div>
          ${day.isToday ? '<div><span class="today-tag">오늘</span></div>' : ''}
          ${day.holidayName ? `<div><span class="holiday-tag">${esc(day.holidayName)}</span></div>` : ''}
        </th>`;
      }).join('')}
      ${isMonth ? '<th class="sch-stat-col nowrap">계획</th><th class="sch-stat-col nowrap">완료</th>' : ''}
      <th class="sch-stat-col nowrap">달성률</th>
    </tr>`;

    const tbody = rows.map(r => {
      const editable = r.name === myDisplayName();
      const wkMon = r.weekMonday || (days[0] ? days[0].date : core.todayISO());
      const wkTotal = r.totalCount || 0;
      const wkDone = r.doneCount || 0;
      const wkTileCls = wkTotal === 0 ? 'sch-none' : (wkDone === wkTotal ? 'wp-done' : (wkDone > 0 ? 'wp-partial' : 'wp-todo'));
      const wkTileTxt = wkTotal > 0 ? `완료 ${wkDone} / ${wkTotal}건` : (editable ? '＋ 주간 계획 작성' : '계획 없음');
      const wkReqDot = (r.assignedPendingTotal || 0) > 0
        ? `<span class="wp-req-dot" title="PL 지정 요청 ${r.assignedPendingTotal}건">PL</span>`
        : '';
      const wkTip = (r.periodItems && r.periodItems.length)
        ? r.periodItems.map(it => `${it.isDone ? '[완료]' : '[진행]'} ${it.title}`).join('\n')
        : (editable ? '클릭하여 이번 주 업무 계획 3~5건을 작성하세요.' : '등록된 주간 계획이 없습니다.');

      const weekPlanCell = !isMonth
        ? `<td class="sch-cell clickable${editable ? ' editable' : ''}" style="background:#fbfdff;border-right:1.5px solid var(--line);padding:4px 6px" onclick="openWeeklyCellModal('${esc(r.name)}','${esc(wkMon)}')" title="${esc(wkTip)}">
            <div class="sch-tile ${wkTileCls}" style="font-size:12.5px">${esc(wkTileTxt)}${wkReqDot}</div>
          </td>`
        : '';

      return `<tr>
        <td class="sch-name-col nowrap"><div class="person">${memberAnimalBadge(r.name)}<span class="sch-name-txt">${esc(r.name)}</span></div></td>
        ${weekPlanCell}
        ${visibleWpDays.map(({ day, idx }) => {
          const c = r.cells[idx];
          const isHol = !!(day && day.isHoliday);
          const cls = [
            'sch-cell',
            'clickable',
            editable ? 'editable' : '',
            day && day.isToday ? 'is-today' : (isHol ? 'is-holiday' : '')
          ].filter(Boolean).join(' ');

          const compCnt = Number(c.completedOnDay) || 0;
          const compItems = Array.isArray(c.completedItems) ? c.completedItems : [];
          const firstFocusId = compItems[0] ? compItems[0].id : (c.items && c.items[0] ? c.items[0].id : '');
          const clickDate = isMonth ? c.date : wkMon;
          const clickAttr = ` onclick="openWeeklyCellModal('${esc(r.name)}','${esc(clickDate)}'${firstFocusId ? `,'${esc(firstFocusId)}'` : ''})"`;

          let tileCls = 'sch-weekend-empty';
          let tileText = '·';
          if (compCnt > 0) {
            tileCls = 'wp-done';
            tileText = isMonth ? `✓${compCnt}` : `+${compCnt}건`;
          } else if (isHol) {
            tileCls = 'sch-holiday-empty';
            tileText = isMonth ? '휴' : '공휴일';
          } else if (isMonth && c.total > 0) {
            tileCls = 'wp-todo';
            tileText = `0/${c.total}`;
          }

          const tipLines = [];
          if (day && day.holidayName) tipLines.push(day.holidayName);
          if (compItems.length) {
            tipLines.push(`[${c.date} 완료 ${compItems.length}건]`);
            compItems.forEach(it => tipLines.push(`✓ ${it.title}`));
          } else {
            tipLines.push(editable ? '클릭하여 이번 주 계획 확인 및 완료 체크' : '클릭하여 이번 주 계획 열람');
          }

          return `<td class="${cls}"${clickAttr} title="${esc(tipLines.join('\n'))}">
            <div class="sch-tile ${tileCls}">${esc(tileText)}</div>
          </td>`;
        }).join('')}
        ${isMonth ? `<td class="sch-stat-col sch-sum-cell">${r.totalCount || 0}건</td><td class="sch-stat-col sch-sum-cell" style="color:var(--green)">${r.doneCount || 0}건</td>` : ''}
        <td class="sch-stat-col nowrap sch-sum-cell" style="color:var(--blue)">${r.completionPct || 0}%</td>
      </tr>`;
    }).join('');

    const tfoot = `<tr>
      <th class="sch-name-col nowrap">${isMonth ? '일별 완료' : '일별 완료 실적'}</th>
      ${!isMonth ? `<td style="text-align:center;font-size:11.5px;font-weight:700;color:var(--ink);background:#f8faff;border-right:1.5px solid var(--line)">${d.summary ? `완료 ${d.summary.doneCount} / ${d.summary.totalCount}건` : ''}</td>` : ''}
      ${visibleWpDays.map(({ day }) => {
        const ds = (d.dailySummary && d.dailySummary[day.date]) || { done: 0, total: 0, completedOnDay: 0 };
        const compDay = Number(ds.completedOnDay) || 0;
        const fCls = day.isToday ? 'is-today' : (day.isHoliday ? 'is-holiday' : '');
        return `<td class="${fCls} nowrap" style="text-align:center;font-size:${isMonth ? '10.5px' : '11.5px'};color:var(--muted);white-space:nowrap">
          ${compDay > 0 ? `<b style="color:var(--green)">+${compDay}${isMonth ? '' : '건'}</b>` : '<span class="muted">·</span>'}
        </td>`;
      }).join('')}
      <td colspan="${isMonth ? 3 : 1}" class="small-note right">파트 ${d.summary ? `${d.summary.completionPct}%` : ''}</td>
    </tr>`;

    const myReqs = Array.isArray(d.myAssignedRequests) ? d.myAssignedRequests : [];
    const reqBannerHtml = myReqs.length
      ? `<div class="wp-req-banner">
          <div class="wp-req-banner-head">
            <b>📌 나에게 요청된 PL 지정 과제 (${myReqs.length}건)</b>
            <span class="small-note">항목을 클릭하면 바로 주간계획·결과를 작성할 수 있습니다.</span>
          </div>
          <div class="wp-req-chips">
            ${myReqs.map(req => `<button type="button" class="wp-req-chip" onclick="openAssignedWeeklyItem('${esc(req.memberName)}','${esc(req.planDate)}','${esc(req.id)}')" title="${esc(req.requestNote || '클릭하여 계획/결과 작성')}">
              <span class="pill" style="background:#dbeafe;color:#1d4ed8">${esc(String(req.planDate || '').slice(5))}</span>
              <b>${esc(req.title)}</b>
              ${req.goalTitle ? `<span class="small-note">[${esc(req.goalTitle)}]</span>` : ''}
            </button>`).join('')}
          </div>
        </div>`
      : '';

    const mWp = d.monthlyStats || { monthStr: d.monthStr, days, rows, summary: d.summary };
    const mWpDays = mWp.days || [];
    const mWpRows = mWp.rows || [];
    const mWpLabel = mWp.monthStr || d.monthStr || '';

    const wpPerfStats = mWpRows.map(r => {
      const cells = r.cells || [];
      const activeDays = cells.filter(c => (Number(c.total) || 0) > 0).length;
      const totalCnt = Number(r.totalCount) || 0;
      const doneCnt = Number(r.doneCount) || 0;
      const pct = Number(r.completionPct) || 0;
      const avgDailyDone = activeDays ? Math.round((doneCnt / activeDays) * 10) / 10 : 0;
      return { r, cells, activeDays, totalCnt, doneCnt, pct, avgDailyDone };
    });

    const maxDoneCnt = Math.max(0, ...wpPerfStats.map(x => x.doneCnt));
    const topWpMember = maxDoneCnt > 0 ? wpPerfStats.find(x => x.doneCnt === maxDoneCnt) : null;
    const globalMaxDayPlan = Math.max(4, ...wpPerfStats.flatMap(x => x.cells.map(c => Number(c.total) || 0)));
    const sharedWpYMax = Math.ceil(globalMaxDayPlan / 2) * 2;
    const partDoneSum = wpPerfStats.reduce((s, x) => s + x.doneCnt, 0);
    const partPlanSum = wpPerfStats.reduce((s, x) => s + x.totalCnt, 0);
    const partAvgDone = wpPerfStats.length ? Math.round((partDoneSum / wpPerfStats.length) * 10) / 10 : 0;
    const partPct = partPlanSum > 0 ? Math.round(partDoneSum / partPlanSum * 100) : 0;

    const renderPersonMonthlyWpBars = item => {
      const { r, cells, activeDays, totalCnt, doneCnt, pct, avgDailyDone } = item;
      const isTop = maxDoneCnt > 0 && doneCnt === maxDoneCnt;
      const W = 380;
      const H = 136;
      const padL = 32;
      const padR = 10;
      const padT = 18;
      const padB = 22;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const yMax = sharedWpYMax;
      const n = Math.max(1, cells.length);
      const stepW = plotW / n;
      const barW = Math.max(4.5, stepW - 2);

      let svg = '';
      // 주말 배경 음영
      cells.forEach((c, idx) => {
        const day = mWpDays[idx];
        if (day && (day.isWeekend || day.isHoliday)) {
          const sx = padL + idx * stepW;
          svg += `<rect x="${sx.toFixed(1)}" y="${padT}" width="${stepW.toFixed(1)}" height="${plotH}" fill="#f1f5f9" opacity="0.65"/>`;
        }
      });

      const midTick = Math.round(yMax / 2);
      [0, midTick, yMax].filter((v, i, arr) => arr.indexOf(v) === i).forEach(v => {
        const y = padT + plotH - (v / yMax) * plotH;
        svg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`;
        svg += `<text x="${padL - 5}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" font-weight="600" fill="#64748b">${v}건</text>`;
      });

      // 일별 막대: 전체 계획은 차분한 슬레이트, 완료 건수는 선명한 에메랄드 초록
      cells.forEach((c, idx) => {
        const day = mWpDays[idx];
        const tot = Number(c.total) || 0;
        const dn = Number(c.done) || 0;
        const x = padL + idx * stepW + (stepW - barW) / 2;
        const tip = `${c.date}${day ? '(' + day.weekday + ')' : ''} · 완료 ${dn}건 / 계획 ${tot}건`;
        if (tot > 0) {
          const bh = Math.max(3, (tot / yMax) * plotH);
          const y = padT + plotH - bh;
          svg += `<rect class="chart-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="#cbd5e1"><title>${esc(tip)}</title></rect>`;
          if (dn > 0) {
            const dh = Math.max(3, (dn / yMax) * plotH);
            const dy = padT + plotH - dh;
            svg += `<rect class="chart-bar" x="${x.toFixed(1)}" y="${dy.toFixed(1)}" width="${barW.toFixed(1)}" height="${dh.toFixed(1)}" rx="2" fill="#10b981"><title>${esc(tip)}</title></rect>`;
          }
        }
        const dayNum = day ? day.dayNum : (idx + 1);
        if (dayNum === 1 || dayNum % 5 === 0 || idx === n - 1) {
          svg += `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="10" font-weight="600" fill="#64748b">${dayNum}</text>`;
        }
      });

      // 개인 일 평균 완료 건수 점선 + 필 배지
      if (avgDailyDone > 0) {
        const avgY = padT + plotH - (Math.min(yMax, avgDailyDone) / yMax) * plotH;
        const lbl = `평균 ${avgDailyDone}건`;
        const pillW = 58;
        const pillH = 15;
        const pillX = W - padR - pillW;
        const pillY = Math.max(2, avgY - pillH - 2);
        svg += `<line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${W - padR}" y2="${avgY.toFixed(1)}" stroke="#d97706" stroke-width="1.8" stroke-dasharray="4 2.5"/>`;
        svg += `<rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="${pillH}" rx="4" fill="#fffbeb" stroke="#f59e0b" stroke-width="1"/>`;
        svg += `<text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 10.8).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#b45309">${lbl}</text>`;
      }

      const doneSummary = totalCnt > 0
        ? `<span style="color:var(--green);font-weight:700">완료 ${doneCnt} / 계획 ${totalCnt}건</span>`
        : `<span class="muted">등록된 계획 없음</span>`;

      return `<div class="sch-perf-card"${isTop ? ' style="border-color:#86efac"' : ''}>
        <div class="sch-perf-head">
          <div class="person"><b>${esc(r.name)}</b>${isTop ? '<span class="pill" style="background:#e8f7f1;color:#117a59;padding:1px 6px;font-size:10px;margin-left:2px">최다</span>' : ''}</div>
          <div class="sch-perf-nums">
            <span style="font-size:13.5px;font-weight:800;color:var(--ink)">${doneCnt}건</span>
            <span class="muted" style="font-size:11.5px;font-weight:600">달성 ${pct}%</span>
          </div>
        </div>
        <svg class="sch-perf-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(r.name)} ${esc(mWpLabel)} 일별 업무실적">${svg}</svg>
        <div class="sch-perf-foot">
          ${doneSummary}
          <span>작성 ${activeDays}일</span>
        </div>
      </div>`;
    };

    return `
      <div class="card" style="margin-bottom:10px;padding:9px 14px">
        <div class="toolbar">
          <div class="seg" role="group" aria-label="주간업무 계획 보기 단위">
            <button class="${wpMode === 'week' ? 'active' : ''}" onclick="setWpMode('week')">주간 보기</button>
            <button class="${wpMode === 'month' ? 'active' : ''}" onclick="setWpMode('month')">월간 보기</button>
          </div>
          ${wpMode === 'week'
            ? `<button class="btn light small" onclick="shiftWpWeek(-7)">◀ 이전 주</button>
               <button class="btn light small" onclick="resetWpToday()">이번 주</button>
               <button class="btn light small" onclick="shiftWpWeek(7)">다음 주 ▶</button>`
            : `<input type="month" class="field" style="max-width:160px" value="${esc(d.monthStr)}" onchange="setWpMonth(this.value)" />
               <button class="btn light small" onclick="resetWpToday()">이번 달</button>`}
          <span class="pill">${esc(rangeLabel)}</span>
          <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn small" onclick="openWeeklyReportModal()">📋 주간보고</button>
            <button class="btn light small" onclick="exportWeeklyCsv()">CSV</button>
            <button class="btn light small" onclick="printCurrentPage()">인쇄</button>
          </div>
        </div>
      </div>

      ${reqBannerHtml}

      <div class="card" style="margin-bottom:12px">
        ${legendHtml}
        <div class="table-wrap">
          <table class="sch-table wp-table ${isMonth ? 'is-month' : ''}">
            <thead>${thead}</thead>
            <tbody>${tbody || '<tr><td colspan="10" class="empty">표시할 구성원이 없습니다.</td></tr>'}</tbody>
            <tfoot>${tfoot}</tfoot>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="section-title">
          <span>월간 업무실적 <span class="section-meta">${esc(mWpLabel)} · <span style="color:#64748b">■</span> 계획 · <span style="color:#169b72">■</span> 완료 · <span style="color:#d97706">---</span> 일 평균 완료</span></span>
          <div class="row-actions">
            ${topWpMember ? `<span class="pill" style="background:#e8f7f1;color:#117a59">최다 ${esc(topWpMember.r.name)} ${topWpMember.doneCnt}건</span>` : ''}
            <span class="pill" style="background:#f1f5f9;color:#334155">월 평균 ${partAvgDone}건</span>
            <span class="pill" style="background:#edf2ff;color:#2854d6">파트 달성률 ${partPct}%</span>
          </div>
        </div>
        <div class="sch-perf-grid">
          ${wpPerfStats.map(renderPersonMonthlyWpBars).join('')}
        </div>
      </div>`;
  }

  async function loadWeeklyPlans(refreshModalTarget) {
    const box = $('wpBody');
    try {
      const q = `/api/weekly-plans?mode=${encodeURIComponent(wpMode)}&anchor=${encodeURIComponent(wpAnchor)}&month=${encodeURIComponent(wpMonth)}`;
      const r = await api(q);
      if (!r.ok) throw new Error('load');
      wpCache = await r.json();
      if (page === 'weekly' && box) {
        box.innerHTML = renderWeeklyPlanContent(wpCache);
      }
      if (refreshModalTarget && (refreshModalTarget.forceOpen || ($('modalBack') && $('modalBack').classList.contains('show')))) {
        openWeeklyCellModal(refreshModalTarget.memberName, refreshModalTarget.planDate, refreshModalTarget.activeItemId);
      }
    } catch (e) {
      if (page === 'weekly' && box) {
        box.innerHTML = '<div class="card"><div class="empty">주간업무 계획 데이터를 불러오지 못했습니다.</div></div>';
      }
    }
  }

  function weekly() {
    setTimeout(() => loadWeeklyPlans(), 0);
    const assignBtn = isPL()
      ? `<button class="btn secondary" onclick="openAssignWeeklyModal()">📌 과제 지정·요청</button>`
      : '';
    return pageHead('WEEKLY PLAN', '주간업무 계획', '구성원별 일자별 할 일 건수와 완료 여부를 근무계획표 형식으로 관리합니다.',
      `<div class="row-actions">${assignBtn}<button class="btn" onclick="openWeeklyModal()">＋ 업무계획 등록</button></div>`) +
      `<div id="wpBody"><div class="card"><div class="empty">주간업무 계획을 불러오는 중…</div></div></div>`;
  }

  function openWeeklyReportModal() {
    if (!wpCache) { showToast('업무 데이터를 먼저 불러와 주세요.', 'warn'); return; }
    const d = wpCache;
    const rangeTxt = d.mode === 'month' ? `${d.monthStr} (월간)` : `${d.startDate} ~ ${d.endDate}`;
    const goalMap = new Map((d.goals || []).map(g => [g.id, g]));
    const allItems = [];
    (d.rows || []).forEach(r => {
      const seen = new Set();
      (r.cells || []).forEach(c => {
        (c.items || []).forEach(it => {
          if (seen.has(it.id)) return;
          seen.add(it.id);
          allItems.push({ ...it, memberName: r.name });
        });
      });
    });

    const totalCnt = allItems.length;
    const doneCnt = allItems.filter(i => i.isDone).length;
    const pct = totalCnt ? Math.round(doneCnt / totalCnt * 100) : 0;

    // 27년 목표(대과제)별 그룹핑
    const groups = new Map();
    allItems.forEach(it => {
      const key = it.goalId || '__general__';
      const g = it.goalId ? goalMap.get(it.goalId) : null;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          title: g ? g.title : '일반 / 수시 업무',
          year: g ? g.year : '',
          items: []
        });
      }
      groups.get(key).items.push(it);
    });
    const groupList = Array.from(groups.values());

    // 복사용 텍스트 생성
    const textLines = [
      `[검사운영 파트 주간업무 보고] ${rangeTxt}`,
      `전체 요약: 완료 ${doneCnt}건 / 계획 ${totalCnt}건 (달성률 ${pct}%)`,
      ''
    ];
    groupList.forEach((grp, idx) => {
      const gDone = grp.items.filter(i => i.isDone).length;
      textLines.push(`${idx + 1}. ${grp.title} (${gDone}/${grp.items.length}건 완료)`);
      grp.items.forEach(it => {
        const mark = it.isDone ? '[완료]' : '[진행중]';
        const planTxt = core.stripHtmlText(it.planHtml || '').replace(/\s+/g, ' ').trim();
        const resTxt = core.stripHtmlText(it.resultHtml || it.resultNote || '').replace(/\s+/g, ' ').trim();
        textLines.push(`  - ${mark} (${it.memberName}) ${it.title}`);
        if (planTxt) textLines.push(`    · 계획: ${planTxt}`);
        if (resTxt) textLines.push(`    · 결과: ${resTxt}`);
      });
      textLines.push('');
    });
    if (!groupList.length) textLines.push('등록된 주간업무 항목이 없습니다.');
    lastWeeklyReportText = textLines.join('\n').trim();

    const groupsHtml = groupList.length
      ? groupList.map((grp, idx) => {
          const gDone = grp.items.filter(i => i.isDone).length;
          return `<div class="card" style="margin-bottom:10px;padding:12px 14px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;border-bottom:1px solid var(--line);padding-bottom:6px">
              <div style="font-weight:800;font-size:13.5px;color:var(--ink)">${idx + 1}. ${esc(grp.title)}</div>
              <span class="status ${gDone === grp.items.length ? 's-good' : 's-blue'}">완료 ${gDone} / ${grp.items.length}건</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px">
              ${grp.items.map(it => {
                const planTxt = core.stripHtmlText(it.planHtml || '').trim();
                const resTxt = core.stripHtmlText(it.resultHtml || it.resultNote || '').trim();
                return `<div style="padding:8px 10px;border-radius:8px;background:#f8fafc;border:1px solid var(--line)">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px">
                    <span class="status ${it.isDone ? 's-good' : 's-warn'}" style="padding:1px 7px;font-size:10.5px">${it.isDone ? '완료' : '진행중'}</span>
                    <b style="font-size:12.5px">${esc(it.memberName)}</b>
                    <span style="font-weight:700;color:var(--ink)">${esc(it.title)}</span>
                    ${it.completedDate ? `<span class="small-note" style="margin-left:auto">완료일 ${esc(it.completedDate.slice(5))}</span>` : ''}
                  </div>
                  ${planTxt ? `<div style="font-size:12px;color:#334155"><b>계획:</b> ${esc(planTxt)}</div>` : ''}
                  ${resTxt ? `<div style="font-size:12px;color:#0f5132;margin-top:2px"><b>결과:</b> ${esc(resTxt)}</div>` : ''}
                </div>`;
              }).join('')}
            </div>
          </div>`;
        }).join('')
      : '<div class="empty">선택한 기간에 등록된 주간업무 항목이 없습니다.</div>';

    openModal(
      `주간업무 보고서 취합 (${rangeTxt})`,
      `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;padding:10px 12px;border-radius:10px;background:#edf2ff">
        <div style="font-size:13px"><b>파트 요약:</b> 완료 <b style="color:var(--green)">${doneCnt}건</b> / 계획 <b>${totalCnt}건</b> (달성률 <b>${pct}%</b>)</div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn small" onclick="copyWeeklyReportText()">📋 보고서 텍스트 복사</button>
          <button type="button" class="btn light small" onclick="printCurrentPage()">🖨 인쇄 / PDF</button>
        </div>
      </div>
      <div style="max-height:58vh;overflow-y:auto;padding-right:4px">${groupsHtml}</div>`,
      null,
      { wide: true, hideSave: true }
    );
  }

  async function copyWeeklyReportText() {
    if (!lastWeeklyReportText) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(lastWeeklyReportText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = lastWeeklyReportText;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast('주간보고서 텍스트를 클립보드에 복사했습니다. 메일·메신저에 바로 붙여넣으세요.', 'ok');
    } catch (e) {
      showToast('복사에 실패했습니다. 화면 내용을 직접 드래그해 복사해 주세요.', 'warn');
    }
  }

  let wpUploadTargetEditorId = 'wpPlanEditor';
  let wpActiveEditorId = 'wpPlanEditor';
  let wpViewMode = 'plan';
  let wpPrevCache = null;
  let wpModalPasteBound = false;
  let notifCache = { items: [], unreadCount: 0 };
  let notifPollTimer = null;
  let notifPrevUnread = 0;
  const WP_MAX_UPLOAD_IMAGE_BYTES = 4.5 * 1024 * 1024;
  const WP_MAX_IMAGE_WIDTH = 1920;
  const NOTIF_POLL_INTERVAL_MS = 30000;

  function wpToolbarHtml(editorId) {
    const textColors = [
      { c: '#172033', t: '기본 검정' },
      { c: '#dc2626', t: '빨강' },
      { c: '#2563eb', t: '파랑' },
      { c: '#16a34a', t: '초록' },
      { c: '#d97706', t: '주황' }
    ];
    const hlColors = [
      { c: '#fef08a', t: '노랑 형광펜' },
      { c: '#bbf7d0', t: '연두 형광펜' },
      { c: '#bae6fd', t: '하늘 형광펜' },
      { c: '#fecdd3', t: '분홍 형광펜' }
    ];
    return `<div class="wp-toolbar">
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="wpExecCmd('${editorId}','bold')" title="굵게"><b>B</b></button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="wpExecCmd('${editorId}','italic')" title="기울임"><i>I</i></button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="wpExecCmd('${editorId}','underline')" title="밑줄"><u>U</u></button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="wpExecCmd('${editorId}','formatBlock','H3')" title="소제목">H3</button>
      <span class="wp-tb-palette" title="글자 색">
        <span class="wp-tb-pal-lbl">A</span>
        ${textColors.map(x => `<button type="button" class="wp-color-dot" style="background:${x.c}" onmousedown="event.preventDefault()" onclick="wpExecCmd('${editorId}','foreColor','${x.c}')" title="글자색: ${x.t}" aria-label="글자색 ${x.t}"></button>`).join('')}
      </span>
      <span class="wp-tb-palette" title="형광펜(배경색)">
        <span class="wp-tb-pal-lbl">형광</span>
        ${hlColors.map(x => `<button type="button" class="wp-hl-dot" style="background:${x.c}" onmousedown="event.preventDefault()" onclick="wpApplyHighlight('${editorId}','${x.c}')" title="${x.t}" aria-label="${x.t}"></button>`).join('')}
        <button type="button" class="wp-hl-dot" style="background:#fff" onmousedown="event.preventDefault()" onclick="wpApplyHighlight('${editorId}','transparent')" title="형광펜 지우기" aria-label="형광펜 지우기">✕</button>
      </span>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="insertWpChecklist('${editorId}')" title="원노트 스타일 체크리스트 추가">☑ 체크</button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="wpExecCmd('${editorId}','insertUnorderedList')" title="글머리 기호">• 목록</button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="wpExecCmd('${editorId}','insertOrderedList')" title="번호 매기기">1. 번호</button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="insertWpTable('${editorId}')" title="표 삽입">⊞ 표</button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="addWpTableRow('${editorId}')" title="표 행 추가">+행</button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="addWpTableCol('${editorId}')" title="표 열 추가">+열</button>
      <button type="button" class="wp-tb-btn wp-tb-paste" onmousedown="event.preventDefault()" onclick="pasteWpClipboardImage('${editorId}')" title="방금 캡처한 화면(클립보드) 바로 붙여넣기">📋 캡처</button>
      <button type="button" class="wp-tb-btn" onmousedown="event.preventDefault()" onclick="triggerWpImageUpload('${editorId}')" title="이미지 파일 첨부">🖼 이미지</button>
    </div>`;
  }

  /**
   * 선택한 텍스트에 형광펜(배경색)을 적용하거나 제거한다.
   * @param {string} editorId
   * @param {string} bgColor
   */
  function wpApplyHighlight(editorId, bgColor) {
    const ed = $(editorId);
    if (!ed) return;
    if (typeof ed.focus === 'function') ed.focus();
    if (typeof document.execCommand === 'function') {
      try {
        if (!document.execCommand('hiliteColor', false, bgColor)) {
          document.execCommand('backColor', false, bgColor);
        }
      } catch (e) {
        try { document.execCommand('backColor', false, bgColor); } catch (ignore) { /* 무시 */ }
      }
    }
  }

  /**
   * 원노트(OneNote) 스타일의 클릭 가능한 문장별 체크리스트 항목을 삽입한다.
   * @param {string} editorId
   */
  function insertWpChecklist(editorId) {
    const ed = $(editorId);
    if (!ed) return;
    let selectedText = '';
    const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (sel && sel.rangeCount > 0 && typeof ed.contains === 'function' && ed.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      selectedText = String(sel.toString() || '').trim();
    }
    const label = selectedText ? esc(selectedText) : '할 일을 입력하세요';
    const html = `<div class="wp-todo-line"><input type="checkbox" class="wp-todo-chk" /><span class="wp-todo-txt">${label}</span></div>`;
    insertHtmlIntoEditor(editorId, html);
  }

  function insertHtmlIntoEditor(editorId, html) {
    const ed = $(editorId);
    if (!ed) return;
    wpActiveEditorId = editorId;
    const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
    const isSelInside = !!(sel && sel.rangeCount > 0 && typeof ed.contains === 'function' && ed.contains(sel.getRangeAt(0).commonAncestorContainer));
    if (isSelInside) {
      const range = sel.getRangeAt(0);
      if (typeof range.createContextualFragment === 'function') {
        range.deleteContents();
        const frag = range.createContextualFragment(html);
        const lastNode = frag.lastChild;
        range.insertNode(frag);
        if (lastNode) {
          range.setStartAfter(lastNode);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (typeof ed.focus === 'function') ed.focus();
        return;
      }
      if (typeof document.execCommand === 'function') {
        try {
          if (typeof ed.focus === 'function') ed.focus();
          if (document.execCommand('insertHTML', false, html)) return;
        } catch (ignore) { /* 폴백 사용 */ }
      }
    }
    ed.innerHTML = (ed.innerHTML || '') + html;
    if (typeof ed.focus === 'function') ed.focus();
    if (sel && typeof document.createRange === 'function' && typeof sel.removeAllRanges === 'function') {
      try {
        const endRange = document.createRange();
        endRange.selectNodeContents(ed);
        endRange.collapse(false);
        sel.removeAllRanges();
        sel.addRange(endRange);
      } catch (ignore) { /* 커서 이동 생략 */ }
    }
  }

  function wpExecCmd(editorId, cmd, val) {
    const ed = $(editorId);
    if (!ed) return;
    if (typeof ed.focus === 'function') ed.focus();
    if (typeof document.execCommand === 'function') {
      document.execCommand(cmd, false, val === undefined ? null : val);
    }
  }

  function insertWpTable(editorId) {
    const raw = prompt('삽입할 표 크기를 입력하세요 (행x열, 예: 3x3)', '3x3');
    if (!raw) return;
    const m = /^\s*(\d+)\s*[xX*×,]\s*(\d+)\s*$/.exec(raw);
    const rows = Math.min(12, Math.max(1, m ? Number(m[1]) : 3));
    const cols = Math.min(10, Math.max(1, m ? Number(m[2]) : 3));
    let ths = '';
    for (let c = 0; c < cols; c++) ths += `<th>항목 ${c + 1}</th>`;
    let bodyRows = '';
    for (let r = 1; r < rows; r++) {
      let tds = '';
      for (let c = 0; c < cols; c++) tds += '<td><br></td>';
      bodyRows += `<tr>${tds}</tr>`;
    }
    const tbl = `<table><thead><tr>${ths}</tr></thead><tbody>${bodyRows || `<tr>${'<td><br></td>'.repeat(cols)}</tr>`}</tbody></table><p><br></p>`;
    insertHtmlIntoEditor(editorId, tbl);
  }

  function findTargetTableInEditor(ed) {
    if (!ed) return null;
    const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (sel && sel.rangeCount > 0) {
      let node = sel.getRangeAt(0).commonAncestorContainer;
      while (node && node !== ed) {
        if (node.nodeName === 'TABLE') return node;
        node = node.parentNode;
      }
    }
    const tables = typeof ed.querySelectorAll === 'function' ? ed.querySelectorAll('table') : [];
    return tables.length ? tables[tables.length - 1] : null;
  }

  function addWpTableRow(editorId) {
    const ed = $(editorId);
    const tbl = findTargetTableInEditor(ed);
    if (!tbl || !tbl.rows || !tbl.rows.length) {
      showToast('행 추가 대상 표가 없습니다. 먼저 ⊞ 표를 삽입하세요.', 'warn');
      return;
    }
    const colCount = tbl.rows[0].cells.length || 2;
    const tr = document.createElement('tr');
    for (let i = 0; i < colCount; i++) {
      const td = document.createElement('td');
      td.innerHTML = '<br>';
      tr.appendChild(td);
    }
    const targetParent = (tbl.tBodies && tbl.tBodies[0]) ? tbl.tBodies[0] : tbl;
    targetParent.appendChild(tr);
  }

  function addWpTableCol(editorId) {
    const ed = $(editorId);
    const tbl = findTargetTableInEditor(ed);
    if (!tbl || !tbl.rows || !tbl.rows.length) {
      showToast('열 추가 대상 표가 없습니다. 먼저 ⊞ 표를 삽입하세요.', 'warn');
      return;
    }
    for (let r = 0; r < tbl.rows.length; r++) {
      const row = tbl.rows[r];
      const inHead = row.parentNode && row.parentNode.nodeName === 'THEAD';
      const cell = document.createElement(inHead ? 'th' : 'td');
      cell.innerHTML = inHead ? `항목 ${row.cells.length + 1}` : '<br>';
      row.appendChild(cell);
    }
  }

  function triggerWpImageUpload(editorId) {
    wpUploadTargetEditorId = editorId || 'wpPlanEditor';
    wpActiveEditorId = wpUploadTargetEditorId;
    const inp = $('wpImgInput');
    if (!inp) return;
    inp.value = '';
    if (typeof inp.click === 'function') inp.click();
  }

  function isSupportedImageFile(file) {
    if (!file) return false;
    const t = String(file.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    if (!t) return !name || /\.(png|jpe?g|gif|webp|bmp)$/.test(name);
    return /^image\/(png|jpeg|jpg|gif|webp|bmp|x-ms-bmp)$/.test(t) || t.startsWith('image/');
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (typeof FileReader === 'undefined') {
        reject(new Error('FileReader 미지원'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('파일 읽기 실패'));
      reader.readAsDataURL(file);
    });
  }

  function estimateDataUrlBytes(dataUrl) {
    const idx = String(dataUrl || '').indexOf(',');
    if (idx < 0) return 0;
    return Math.floor((dataUrl.length - idx - 1) * 0.75);
  }

  // BMP·빈 MIME·대용량 캡처 이미지를 PNG/JPEG로 자동 변환·리사이즈해 업로드 제한(5MB) 이내로 맞춘다.
  async function normalizeImageToDataUrl(file) {
    const rawDataUrl = await readFileAsDataUrl(file);
    const mime = String(file.type || '').toLowerCase();
    const isDirectMime = /^image\/(png|jpeg|jpg|gif|webp)$/.test(mime);
    const estBytes = file.size || estimateDataUrlBytes(rawDataUrl);
    if (isDirectMime && estBytes <= WP_MAX_UPLOAD_IMAGE_BYTES) {
      return rawDataUrl;
    }
    if (mime === 'image/gif' && estBytes > WP_MAX_UPLOAD_IMAGE_BYTES) {
      throw new Error('GIF 이미지는 4.5MB 이하만 첨부할 수 있습니다.');
    }
    if (typeof Image === 'undefined' || typeof document.createElement !== 'function') {
      return rawDataUrl;
    }
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width || 1;
          const origH = img.naturalHeight || img.height || 1;
          const scale = origW > WP_MAX_IMAGE_WIDTH ? (WP_MAX_IMAGE_WIDTH / origW) : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(origW * scale));
          canvas.height = Math.max(1, Math.round(origH * scale));
          const ctx = canvas.getContext && canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          let out = canvas.toDataURL('image/png');
          if (estimateDataUrlBytes(out) > WP_MAX_UPLOAD_IMAGE_BYTES) {
            out = canvas.toDataURL('image/jpeg', 0.88);
          }
          if (estimateDataUrlBytes(out) > WP_MAX_UPLOAD_IMAGE_BYTES) {
            out = canvas.toDataURL('image/jpeg', 0.75);
          }
          resolve(out);
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('이미지 디코딩에 실패했습니다.'));
      img.src = rawDataUrl;
    });
  }

  async function uploadWpDataUrl(dataUrl, editorId) {
    const targetId = editorId || wpActiveEditorId || 'wpPlanEditor';
    const r = await api('/api/uploads/image', { method: 'POST', body: { dataUrl } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.url) {
      showToast(j.error || '이미지 업로드 실패', 'err');
      return false;
    }
    insertHtmlIntoEditor(targetId, `<p><img src="${esc(j.url)}" class="wp-img" alt="캡처 이미지"></p>`);
    showToast('캡처 이미지를 본문에 삽입했습니다.', 'ok');
    return true;
  }

  async function uploadWpImageFile(file, editorId) {
    if (!file) return;
    if (!isSupportedImageFile(file)) {
      showToast('PNG, JPG, GIF, WEBP, BMP 이미지만 첨부할 수 있습니다.', 'warn');
      return;
    }
    try {
      const dataUrl = await normalizeImageToDataUrl(file);
      if (estimateDataUrlBytes(dataUrl) > 5 * 1024 * 1024) {
        showToast('이미지 용량이 5MB를 초과합니다. 더 작은 영역으로 캡처해 주세요.', 'warn');
        return;
      }
      await uploadWpDataUrl(dataUrl, editorId);
    } catch (err) {
      showToast((err && err.message) || '이미지 업로드 중 오류가 발생했습니다.', 'err');
    }
  }

  function onWpImageFileSelected(input) {
    const file = input && input.files && input.files[0];
    if (file) uploadWpImageFile(file, wpUploadTargetEditorId);
  }

  // 툴바 '📋 캡처 붙여넣기' 클릭 시 클립보드 이미지를 읽어 대상 에디터에 바로 삽입한다.
  async function pasteWpClipboardImage(editorId) {
    const targetId = editorId || 'wpPlanEditor';
    wpActiveEditorId = targetId;
    const ed = $(targetId);
    if (!ed) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.read === 'function') {
      try {
        const clipItems = await navigator.clipboard.read();
        for (let i = 0; i < clipItems.length; i++) {
          const item = clipItems[i];
          const imgType = (item.types || []).find(t => String(t || '').startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            await uploadWpImageFile(blob, targetId);
            return;
          }
        }
        showToast('클립보드에 캡처된 이미지가 없습니다. Win+Shift+S로 캡처한 뒤 다시 눌러 주세요.', 'warn');
        if (typeof ed.focus === 'function') ed.focus();
        return;
      } catch (err) {
        // HTTP 사내망 접속 등 브라우저 정책으로 clipboard.read()가 거부되면 Ctrl+V 안내로 폴백
      }
    }
    if (typeof ed.focus === 'function') ed.focus();
    showToast('에디터가 선택되었습니다. 바로 Ctrl+V를 눌러 캡처 이미지를 붙여넣어 주세요.', 'info');
  }

  function extractClipboardImageFiles(cd) {
    const files = [];
    if (!cd) return files;
    if (cd.items && cd.items.length) {
      for (let i = 0; i < cd.items.length; i++) {
        const item = cd.items[i];
        if (item && item.kind === 'file' && (!item.type || String(item.type).startsWith('image/'))) {
          const f = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
          if (f && isSupportedImageFile(f)) files.push(f);
        }
      }
    }
    if (!files.length && cd.files && cd.files.length) {
      for (let i = 0; i < cd.files.length; i++) {
        const f = cd.files[i];
        if (isSupportedImageFile(f)) files.push(f);
      }
    }
    return files;
  }

  function extractHtmlDataImages(cd) {
    if (!cd || typeof cd.getData !== 'function') return [];
    const html = String(cd.getData('text/html') || '');
    if (!html) return [];
    const urls = [];
    const re = /<img\b[^>]*\bsrc\s*=\s*(?:"(data:image\/[^"]+)"|'(data:image\/[^']+)')/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      urls.push(m[1] || m[2]);
    }
    return urls;
  }

  function handleWpClipboardPaste(e, editorId) {
    const cd = e && e.clipboardData;
    if (!cd) return false;
    const files = extractClipboardImageFiles(cd);
    if (files.length) {
      e.preventDefault();
      files.forEach(f => uploadWpImageFile(f, editorId));
      return true;
    }
    const inlineUrls = extractHtmlDataImages(cd);
    if (inlineUrls.length) {
      e.preventDefault();
      inlineUrls.forEach(u => uploadWpDataUrl(u, editorId));
      return true;
    }
    return false;
  }

  function bindWpPasteHandlers() {
    wpActiveEditorId = 'wpPlanEditor';
    ['wpPlanEditor', 'wpResultEditor'].forEach(editorId => {
      const ed = $(editorId);
      if (!ed || typeof ed.addEventListener !== 'function') return;
      const box = ed.parentNode;
      ed.addEventListener('focus', () => { wpActiveEditorId = editorId; });
      ed.addEventListener('mousedown', () => { wpActiveEditorId = editorId; });
      // 원노트 스타일 체크리스트 상태 DOM 반영 (innerHTML 저장 시 체크 여부 영속화)
      ed.addEventListener('change', e => {
        const tgt = e.target;
        if (!tgt || !tgt.classList || !tgt.classList.contains('wp-todo-chk')) return;
        if (tgt.checked) tgt.setAttribute('checked', 'checked');
        else tgt.removeAttribute('checked');
        const line = typeof tgt.closest === 'function' ? tgt.closest('.wp-todo-line') : tgt.parentNode;
        if (line && line.classList) line.classList.toggle('is-checked', !!tgt.checked);
      });
      // 체크리스트 줄에서 Enter 시 다음 체크리스트 항목 자동 생성 (빈 줄이면 일반 줄로 탈출)
      ed.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || e.shiftKey) return;
        const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
        if (!sel || !sel.rangeCount) return;
        const node = sel.anchorNode;
        const el = node && (node.nodeType === 1 ? node : node.parentElement);
        const todoLine = el && typeof el.closest === 'function' ? el.closest('.wp-todo-line') : null;
        if (!todoLine || !ed.contains(todoLine)) return;
        e.preventDefault();
        const txtEl = todoLine.querySelector('.wp-todo-txt');
        const curText = (txtEl ? txtEl.textContent : '').replace(/\u00A0/g, '').trim();
        if (!curText) {
          const p = document.createElement('div');
          p.innerHTML = '<br>';
          todoLine.parentNode.replaceChild(p, todoLine);
          const r = document.createRange();
          r.setStart(p, 0);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
          return;
        }
        const nextLine = document.createElement('div');
        nextLine.className = 'wp-todo-line';
        nextLine.innerHTML = '<input type="checkbox" class="wp-todo-chk" /><span class="wp-todo-txt">&nbsp;</span>';
        if (todoLine.nextSibling) todoLine.parentNode.insertBefore(nextLine, todoLine.nextSibling);
        else todoLine.parentNode.appendChild(nextLine);
        const nextTxt = nextLine.querySelector('.wp-todo-txt');
        if (nextTxt) {
          const r = document.createRange();
          r.selectNodeContents(nextTxt);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      });
      ed.addEventListener('paste', e => {
        wpActiveEditorId = editorId;
        handleWpClipboardPaste(e, editorId);
      });
      ed.addEventListener('dragover', e => {
        const dt = e.dataTransfer;
        if (!dt) return;
        const hasFiles = dt.types && (Array.from(dt.types).includes('Files') || (dt.files && dt.files.length));
        if (hasFiles) {
          e.preventDefault();
          if (box && box.classList) box.classList.add('drag-over');
        }
      });
      ed.addEventListener('dragleave', () => {
        if (box && box.classList) box.classList.remove('drag-over');
      });
      ed.addEventListener('drop', e => {
        if (box && box.classList) box.classList.remove('drag-over');
        const dt = e.dataTransfer;
        if (!dt || !dt.files || !dt.files.length) return;
        const imgFiles = Array.from(dt.files).filter(isSupportedImageFile);
        if (!imgFiles.length) return;
        e.preventDefault();
        wpActiveEditorId = editorId;
        imgFiles.forEach(f => uploadWpImageFile(f, editorId));
      });
    });

    if (!wpModalPasteBound && typeof document.addEventListener === 'function') {
      wpModalPasteBound = true;
      document.addEventListener('paste', e => {
        const modalBack = $('modalBack');
        if (!modalBack || !modalBack.classList || !modalBack.classList.contains('show')) return;
        const planEd = $('wpPlanEditor');
        const resEd = $('wpResultEditor');
        const editablePlan = planEd && planEd.getAttribute && planEd.getAttribute('contenteditable') === 'true';
        const editableRes = resEd && resEd.getAttribute && resEd.getAttribute('contenteditable') === 'true';
        if (!editablePlan && !editableRes) return;
        const tgt = e.target;
        if ((planEd && typeof planEd.contains === 'function' && planEd.contains(tgt)) ||
          (resEd && typeof resEd.contains === 'function' && resEd.contains(tgt))) {
          return;
        }
        const targetId = $(wpActiveEditorId) ? wpActiveEditorId : (editablePlan ? 'wpPlanEditor' : 'wpResultEditor');
        handleWpClipboardPaste(e, targetId);
      });
    }
  }

  function setWpViewMode(mode) {
    const next = (mode === 'plan' || mode === 'split' || mode === 'result') ? mode : 'split';
    wpViewMode = next;
    const splitEl = $('wpSplitEditors');
    if (splitEl && splitEl.classList) {
      splitEl.classList.remove('mode-plan', 'mode-split', 'mode-result');
      splitEl.classList.add('mode-' + next);
    }
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.wp-mode-btn').forEach(btn => {
        if (btn && btn.classList && btn.dataset) {
          btn.classList.toggle('active', btn.dataset.mode === next);
        }
      });
    }
    if (next === 'result') {
      wpActiveEditorId = 'wpResultEditor';
      if ($('wpResultEditor') && typeof $('wpResultEditor').focus === 'function') $('wpResultEditor').focus();
    } else if (next === 'plan') {
      wpActiveEditorId = 'wpPlanEditor';
      if ($('wpPlanEditor') && typeof $('wpPlanEditor').focus === 'function') $('wpPlanEditor').focus();
    }
  }

  function toggleWpModalFullscreen() {
    const box = $('modalBox');
    if (!box || !box.classList) return;
    if (box.style) {
      box.style.width = '';
      box.style.height = '';
    }
    const isFull = box.classList.toggle('modal-full');
    const btn = $('wpFullBtn');
    if (btn) btn.textContent = isFull ? '❐ 기본 크기' : '⛶ 크게 보기';
  }

  function getWeeklyCellItems(memberName, planDate) {
    if (!wpCache) return [];
    const row = (wpCache.rows || []).find(r => r.name === memberName);
    const cell = row && row.cells.find(c => c.date === planDate);
    return (cell && cell.items) || [];
  }

  function findPrevCachedItem(prevId) {
    if (!wpPrevCache) return null;
    return (wpPrevCache.items || []).find(i => i.id === prevId) ||
      (wpPrevCache.olderPending || []).find(i => i.id === prevId) ||
      null;
  }

  function buildPrevItemRowHtml(it) {
    const mmdd = String(it.planDate || '').slice(5);
    const summary = core.stripHtmlText(it.planHtml || '').slice(0, 70);
    const hasImg = /<img\b/i.test(it.planHtml || '') || /<img\b/i.test(it.resultHtml || '');
    const badgeCls = it.isDone ? 's-good' : 's-warn';
    const badgeTxt = it.isDone ? '완료' : '미완료';
    return `<div class="wp-prev-row">
      <div class="wp-prev-info">
        <div class="wp-prev-title">
          <span class="status ${badgeCls}" style="padding:2px 7px;font-size:10px">${badgeTxt}</span>
          <span class="pill" style="background:#eef2f8;color:#475569">${esc(mmdd)}</span>
          <b>${esc(it.title)}</b>
          ${it.goalTitle ? `<span class="pill" style="background:#edf2ff;color:#2850c8">${esc(it.goalTitle)}</span>` : ''}
          ${hasImg ? '<span class="pill" style="background:#ecfdf5;color:#047857">이미지 포함</span>' : ''}
        </div>
        ${summary ? `<div class="wp-prev-summary">${esc(summary)}</div>` : ''}
      </div>
      <div class="row-actions" style="flex:none">
        <button type="button" class="btn light small" onclick="applyWpPrevDraft('${esc(it.id)}')">이어서 작성</button>
        <button type="button" class="btn small" onclick="copyWpPrevItem('${esc(it.id)}')">바로 추가</button>
      </div>
    </div>`;
  }

  function renderWpPrevDrawer(data, targetName, targetDate) {
    const box = $('wpPrevDrawer');
    if (!box) return;
    const items = (data && data.items) || [];
    const older = (data && data.olderPending) || [];
    const pendingCnt = items.filter(i => !i.isDone).length;
    box.innerHTML = `
      <div class="wp-prev-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <b style="font-size:13px">지난주 업무 (${esc(data.prevStart)} ~ ${esc(data.prevEnd)})</b>
          <span class="small-note">계획·표·캡처 이미지를 그대로 가져와 이어서 작성할 수 있습니다.</span>
        </div>
        <div class="row-actions">
          ${pendingCnt ? `<button type="button" class="btn small" onclick="copyAllWpPrevPending()">미완료 일괄 복사 (${pendingCnt}건)</button>` : ''}
          <button type="button" class="btn secondary small" onclick="toggleWpPrevDrawer('${esc(targetName)}','${esc(targetDate)}')">닫기</button>
        </div>
      </div>
      <div class="wp-prev-list">
        ${items.length ? items.map(buildPrevItemRowHtml).join('') : '<div class="small-note" style="padding:6px 2px">지난주에 작성한 업무 항목이 없습니다.</div>'}
        ${older.length ? `<div class="wp-prev-section-lbl">이전 주 미완료 업무 (${older.length}건)</div>${older.map(buildPrevItemRowHtml).join('')}` : ''}
      </div>`;
  }

  async function toggleWpPrevDrawer(targetName, targetDate) {
    const box = $('wpPrevDrawer');
    if (!box) return;
    const isOpen = box.classList && !box.classList.contains('hidden');
    if (isOpen) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    if (box.classList) box.classList.remove('hidden');
    box.innerHTML = '<div class="small-note" style="padding:6px 4px">지난주 업무를 불러오는 중…</div>';
    try {
      const r = await api(`/api/weekly-plans/previous?date=${encodeURIComponent(targetDate || core.todayISO())}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        box.innerHTML = `<div class="small-note" style="color:var(--red)">${esc(j.error || '지난주 업무 조회 실패')}</div>`;
        return;
      }
      wpPrevCache = {
        targetName,
        targetDate,
        prevStart: j.prevStart,
        prevEnd: j.prevEnd,
        items: j.items || [],
        olderPending: j.olderPending || []
      };
      renderWpPrevDrawer(wpPrevCache, targetName, targetDate);
    } catch (e) {
      box.innerHTML = '<div class="small-note" style="color:var(--red)">지난주 업무를 불러오지 못했습니다.</div>';
    }
  }

  function applyWpPrevDraft(prevId) {
    const item = findPrevCachedItem(prevId);
    if (!item || !wpPrevCache) return;
    openWeeklyCellModal(wpPrevCache.targetName, wpPrevCache.targetDate, '__new__', {
      title: item.title || '',
      goalId: item.goalId || '',
      planHtml: item.planHtml || '',
      resultHtml: item.resultHtml || ''
    });
    showToast('지난주 업무 내용을 불러왔습니다. 수정 후 [저장]을 눌러주세요.', 'ok');
  }

  async function copyWpPrevItem(prevId) {
    const item = findPrevCachedItem(prevId);
    if (!item || !wpPrevCache) return;
    const { targetName, targetDate } = wpPrevCache;
    const existingTitles = new Set(getWeeklyCellItems(targetName, targetDate).map(i => String(i.title || '').trim().toLowerCase()));
    if (existingTitles.has(String(item.title || '').trim().toLowerCase())) {
      showToast('오늘 항목에 이미 같은 제목의 업무가 있습니다.', 'warn');
      return;
    }
    const r = await api('/api/weekly-plans', {
      method: 'POST',
      body: {
        memberName: targetName,
        planDate: targetDate,
        title: item.title,
        goalId: item.goalId || null,
        isDone: false,
        planHtml: item.planHtml || '',
        resultHtml: item.resultHtml || ''
      }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '업무 추가 실패', 'err'); return; }
    dashCache = null;
    await loadWeeklyPlans({ memberName: targetName, planDate: targetDate, activeItemId: j.plan && j.plan.id });
    showToast('지난주 업무를 오늘 항목에 추가했습니다.', 'ok');
  }

  async function copyAllWpPrevPending() {
    if (!wpPrevCache) return;
    const { targetName, targetDate } = wpPrevCache;
    const existingTitles = new Set(getWeeklyCellItems(targetName, targetDate).map(i => String(i.title || '').trim().toLowerCase()));
    const targets = (wpPrevCache.items || []).filter(i => !i.isDone && !existingTitles.has(String(i.title || '').trim().toLowerCase()));
    if (!targets.length) {
      showToast('새로 가져올 미완료 업무가 없거나 이미 모두 추가되어 있습니다.', 'warn');
      return;
    }
    let added = 0;
    let lastId = null;
    for (const item of targets) {
      const r = await api('/api/weekly-plans', {
        method: 'POST',
        body: {
          memberName: targetName,
          planDate: targetDate,
          title: item.title,
          goalId: item.goalId || null,
          isDone: false,
          planHtml: item.planHtml || '',
          resultHtml: item.resultHtml || ''
        }
      });
      if (r.ok) {
        const j = await r.json().catch(() => ({}));
        lastId = (j.plan && j.plan.id) || lastId;
        added += 1;
      }
    }
    dashCache = null;
    await loadWeeklyPlans({ memberName: targetName, planDate: targetDate, activeItemId: lastId });
    showToast(`지난주 미완료 업무 ${added}건을 가져왔습니다.`, 'ok');
  }

  async function openAssignWeeklyModal(defaultMember, defaultDate) {
    if (!isPL()) {
      showToast('과제 지정 및 작성 요청은 PL만 할 수 있습니다.', 'warn');
      return;
    }
    if (!wpCache) {
      await loadWeeklyPlans();
    }
    const members = (wpCache && wpCache.people) || [];
    const goalsList = (wpCache && wpCache.goals) || [];
    const nonAdmin = members.find(m => m !== myDisplayName());
    const initMember = defaultMember || nonAdmin || members[0] || myDisplayName();
    const initDate = defaultDate || core.todayISO();

    openModal('PL 과제 지정 · 주간계획 작성 요청', `<div class="form-grid">
      <div class="form-item"><label>담당 구성원 *</label><select id="wpAssignMember">${members.map(m => `<option value="${esc(m)}" ${m === initMember ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>
      <div class="form-item"><label>작성 요청일 *</label><input class="field" type="date" id="wpAssignDate" value="${esc(initDate)}"></div>
      <div class="form-item full"><label>연결 27년 목표</label><select id="wpAssignGoal"><option value="">목표 미연결 (일반)</option>${goalsList.map(g => `<option value="${esc(g.id)}">[${esc(g.year)}] ${esc(g.title)}</option>`).join('')}</select></div>
      <div class="form-item full"><label>지정 과제명 *</label><input class="field" id="wpAssignTitle" placeholder="예: AP4 검사 오검 재검증 및 기준안 도출"></div>
      <div class="form-item full"><label>PL 요청 메모 (선택)</label><textarea id="wpAssignNote" placeholder="계획/결과 작성 시 꼭 포함할 내용이나 기한 안내를 입력하세요."></textarea></div>
    </div>`, null);

    let saving = false;
    modalAction = () => {
      if (saving) return false;
      const memberName = $('wpAssignMember') ? $('wpAssignMember').value : '';
      const planDate = $('wpAssignDate') ? $('wpAssignDate').value : '';
      const goalId = $('wpAssignGoal') ? ($('wpAssignGoal').value || null) : null;
      const title = $('wpAssignTitle') ? $('wpAssignTitle').value.trim() : '';
      const requestNote = $('wpAssignNote') ? $('wpAssignNote').value.trim() : '';
      if (!memberName || !planDate || !title) {
        showToast('담당 구성원, 요청일, 지정 과제명을 입력해 주세요.', 'warn');
        return false;
      }
      saving = true;
      api('/api/weekly-plans/assign', {
        method: 'POST',
        body: { memberName, planDate, goalId, title, requestNote }
      }).then(async r => {
        const j = await r.json().catch(() => ({}));
        saving = false;
        if (!r.ok) { showToast(j.error || '과제 지정 실패', 'err'); return; }
        dashCache = null;
        closeModal();
        await loadWeeklyPlans();
        showToast(`${memberName} 님에게 과제 작성을 요청했습니다.`, 'ok');
      }).catch(() => {
        saving = false;
        showToast('요청 처리 중 오류가 발생했습니다.', 'err');
      });
      return false;
    };
  }

  function openAssignedWeeklyItem(memberName, planDate, itemId) {
    const inView = wpCache && (wpCache.days || []).some(d => d.date === planDate);
    if (inView) {
      openWeeklyCellModal(memberName, planDate, itemId);
      return;
    }
    wpMode = 'week';
    wpAnchor = planDate || core.todayISO();
    wpMonth = wpAnchor.slice(0, 7);
    loadWeeklyPlans({ memberName, planDate, activeItemId: itemId, forceOpen: true });
  }

  function formatNotifTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 16);
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function renderNotifBadge() {
    const badge = $('notifBadge');
    if (!badge) return;
    const cnt = Number((notifCache && notifCache.unreadCount) || 0);
    if (badge.classList) badge.classList.toggle('hidden', cnt <= 0);
    badge.textContent = cnt > 99 ? '99+' : String(cnt);
  }

  function renderNotifPanel() {
    const panel = $('notifPanel');
    if (!panel) return;
    const items = (notifCache && notifCache.items) || [];
    const unread = Number((notifCache && notifCache.unreadCount) || 0);
    panel.innerHTML = `
      <div class="notif-panel-head">
        <b>🔔 알림 메시지 (${unread > 0 ? `안 읽음 ${unread}건` : '모두 읽음'})</b>
        ${unread > 0 ? '<button type="button" class="btn light xs" onclick="markAllNotificationsReadAction()">모두 읽음</button>' : ''}
      </div>
      <div class="notif-list">
        ${items.length
          ? items.map(n => `<button type="button" class="notif-item${n.isRead ? '' : ' unread'}" onclick="openNotificationTarget('${esc(n.id)}')">
              <div class="notif-item-top">
                <span class="notif-title">${n.kind === 'assign' ? '📌 ' : '💬 '}${esc(n.title)}</span>
                <span class="notif-time">${esc(formatNotifTime(n.createdAt))}</span>
              </div>
              <div class="notif-msg">${esc(n.message)}</div>
              ${n.targetDate ? `<div class="notif-meta">${esc(n.targetMember)} · ${esc(n.targetDate)}</div>` : ''}
            </button>`).join('')
          : '<div class="empty" style="padding:20px">아직 도착한 알림 메시지가 없습니다.</div>'}
      </div>`;
  }

  async function loadNotifications(showNewToast) {
    if (!authToken) return;
    try {
      const r = await api('/api/notifications', { skipAuthRedirect: true });
      if (!r.ok) return;
      const j = await r.json();
      const prevUnread = notifPrevUnread;
      notifCache = { items: j.items || [], unreadCount: Number(j.unreadCount) || 0 };
      notifPrevUnread = notifCache.unreadCount;
      renderNotifBadge();
      const panel = $('notifPanel');
      if (panel && panel.classList && !panel.classList.contains('hidden')) {
        renderNotifPanel();
      }
      if (showNewToast && notifCache.unreadCount > prevUnread) {
        showToast('🔔 새 알림 메시지가 도착했습니다.', 'ok');
      }
    } catch (e) { /* 백그라운드 폴링 실패 무시 */ }
  }

  function toggleNotifPanel() {
    const panel = $('notifPanel');
    if (!panel || !panel.classList) return;
    const willOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !willOpen);
    if (willOpen) {
      renderNotifPanel();
      loadNotifications(false);
    }
  }

  async function markAllNotificationsReadAction() {
    try {
      const r = await api('/api/notifications/read-all', { method: 'POST' });
      if (!r.ok) return;
      notifCache = {
        items: (notifCache.items || []).map(x => ({ ...x, isRead: true })),
        unreadCount: 0
      };
      notifPrevUnread = 0;
      renderNotifBadge();
      renderNotifPanel();
    } catch (e) { /* 무시 */ }
  }

  async function openNotificationTarget(notifId) {
    const item = (notifCache.items || []).find(n => n.id === notifId);
    const panel = $('notifPanel');
    if (panel && panel.classList) panel.classList.add('hidden');
    if (item && !item.isRead) {
      item.isRead = true;
      notifCache.unreadCount = Math.max(0, (notifCache.unreadCount || 0) - 1);
      notifPrevUnread = notifCache.unreadCount;
      renderNotifBadge();
    }
    try {
      await api('/api/notifications/' + encodeURIComponent(notifId) + '/read', { method: 'POST' });
    } catch (e) { /* 무시 */ }
    if (!item || !item.targetMember || !item.targetDate) return;

    page = 'weekly';
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset && b.dataset.page === 'weekly'));
    }
    if ($('crumb')) $('crumb').textContent = '주간업무 계획';
    wpMode = 'week';
    wpAnchor = item.targetDate;
    wpMonth = item.targetDate.slice(0, 7);
    if ($('appContent')) $('appContent').innerHTML = weekly();
    await loadWeeklyPlans({
      memberName: item.targetMember,
      planDate: item.targetDate,
      activeItemId: item.targetPlanId || undefined,
      forceOpen: true
    });
  }

  async function loadWpComments(planId) {
    const listEl = $('wpCommentList');
    const cntEl = $('wpCommentCount');
    if (!listEl || !planId) return;
    try {
      const r = await api('/api/weekly-plans/' + encodeURIComponent(planId) + '/comments');
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        listEl.innerHTML = '<div class="small-note" style="color:var(--red)">댓글을 불러오지 못했습니다.</div>';
        return;
      }
      const comments = j.comments || [];
      if (cntEl) cntEl.textContent = String(comments.length);
      const meName = myDisplayName();
      listEl.innerHTML = comments.length
        ? comments.map(c => {
            const canDel = c.author === meName || isPL();
            return `<div class="wp-comment-item">
              <div class="wp-comment-main">
                <b>${esc(c.author)}</b>
                <span class="wp-comment-text">${esc(c.content)}</span>
                <span class="wp-comment-time">${esc(formatNotifTime(c.createdAt))}</span>
              </div>
              ${canDel ? `<button type="button" class="btn danger xs" onclick="deleteWpComment('${esc(c.id)}','${esc(planId)}')">삭제</button>` : ''}
            </div>`;
          }).join('')
        : '<div class="small-note">아직 등록된 피드백이나 댓글이 없습니다. (등록 시 담당자 종 알림으로 전송됩니다)</div>';
    } catch (e) {
      listEl.innerHTML = '<div class="small-note" style="color:var(--red)">댓글 조회 중 오류가 발생했습니다.</div>';
    }
  }

  async function submitWpComment(planId) {
    const inp = $('wpCommentInput');
    const content = inp ? inp.value.trim() : '';
    if (!content) { showToast('댓글 내용을 입력해 주세요.', 'warn'); return; }
    const r = await api('/api/weekly-plans/' + encodeURIComponent(planId) + '/comments', {
      method: 'POST',
      body: { content }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '댓글 등록 실패', 'err'); return; }
    if (inp) inp.value = '';
    await loadWpComments(planId);
    const notified = Number(j.notifiedCount) || 0;
    showToast(
      notified > 0
        ? `댓글을 등록하고 ${notified}명에게 종(🔔) 알림을 보냈습니다.`
        : '댓글을 등록했습니다. (본인 항목에 직접 작성한 글이라 본인 알림은 울리지 않습니다)',
      'ok'
    );
  }

  async function deleteWpComment(commentId, planId) {
    const r = await api('/api/weekly-plans/comments/' + encodeURIComponent(commentId), { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '댓글 삭제 실패', 'err'); return; }
    await loadWpComments(planId);
    showToast('댓글을 삭제했습니다.', 'ok');
  }

  function openWeeklyCellModal(memberName, planDate, activeItemId, draftPrefill) {
    const targetName = memberName || myDisplayName();
    const targetDate = planDate || core.todayISO();
    const isOwner = targetName === myDisplayName();
    if (!wpCache) {
      loadWeeklyPlans({ memberName: targetName, planDate: targetDate, activeItemId });
      return;
    }

    const row = (wpCache.rows || []).find(r => r.name === targetName);
    const isWeekView = wpCache.mode === 'week';
    const cell = row && row.cells.find(c => c.date === targetDate);
    const items = isWeekView
      ? ((row && Array.isArray(row.periodItems) && row.periodItems) || (cell && cell.items) || [])
      : ((cell && cell.items) || []);
    const goalsList = wpCache.goals || [];
    const holiday = core.getHolidayName(targetDate);
    const doneCnt = items.filter(i => i.isDone).length;
    const wkDays = wpCache.days || [];
    const headerDateLabel = isWeekView && wkDays.length >= 7
      ? `${wkDays[0].date} ~ ${wkDays[wkDays.length - 1].date.slice(5)} (주간)`
      : targetDate;

    let selectedItem = null;
    if (activeItemId !== '__new__') {
      selectedItem = (activeItemId ? items.find(i => i.id === activeItemId) : null) || items[0] || null;
    }

    const isDraftNew = !selectedItem;
    const prefill = isDraftNew && draftPrefill ? draftPrefill : null;
    const curId = selectedItem ? selectedItem.id : '';
    const curTitle = selectedItem ? selectedItem.title : (prefill ? (prefill.title || '') : '');
    const curGoalId = selectedItem ? (selectedItem.goalId || '') : (prefill ? (prefill.goalId || '') : '');
    const curDone = selectedItem ? !!selectedItem.isDone : false;
    const curPlanHtml = selectedItem ? (selectedItem.planHtml || '') : (prefill ? (prefill.planHtml || '') : '');
    const curResultHtml = selectedItem ? (selectedItem.resultHtml || '') : (prefill ? (prefill.resultHtml || '') : '');

    const tabsHtml = items.map(it => {
      const active = selectedItem && selectedItem.id === it.id;
      return `<button type="button" class="wp-tab-btn${active ? ' active' : ''}" onclick="selectWeeklyPlanItem('${esc(targetName)}','${esc(targetDate)}','${esc(it.id)}')">
        <span>${it.isDone ? '☑' : '☐'}</span>
        ${it.assignedBy ? '<span class="wp-tab-pl">PL</span>' : ''}
        <span>${esc(it.title)}</span>
      </button>`;
    }).join('');

    const newTabBtn = isOwner
      ? `<button type="button" class="wp-tab-btn${isDraftNew ? ' active' : ''}" onclick="selectWeeklyDraftNew('${esc(targetName)}','${esc(targetDate)}')">＋ 새 업무 작성</button>`
      : '';

    const safePlanView = curPlanHtml
      ? core.sanitizeRichHtml(curPlanHtml)
      : (isOwner ? '' : '<span class="muted">작성된 계획 내용이 없습니다.</span>');
    const safeResultView = curResultHtml
      ? core.sanitizeRichHtml(curResultHtml)
      : (selectedItem && selectedItem.resultNote
        ? esc(selectedItem.resultNote)
        : (isOwner ? '' : '<span class="muted">작성된 결과 내용이 없습니다.</span>'));

    wpViewMode = 'split';

    const plReqBannerHtml = selectedItem && selectedItem.assignedBy
      ? `<div class="wp-pl-req-box">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="wp-tab-pl">PL 지정</span>
            <b>${esc(selectedItem.assignedBy)} PL이 지정한 과제입니다 · 주간계획과 결과를 작성해 주세요.</b>
          </div>
          ${selectedItem.requestNote ? `<div class="wp-pl-req-note">요청 메모: ${esc(selectedItem.requestNote)}</div>` : ''}
        </div>`
      : '';
    const canPlCancelSelected = !isOwner && isPL() && selectedItem &&
      selectedItem.assignedBy === myDisplayName() &&
      !selectedItem.isDone && !selectedItem.planHtml && !selectedItem.resultHtml && !selectedItem.resultNote;

    const bodyHtml = `
      <div class="wp-workspace-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <b style="font-size:15px">${esc(targetName)}</b>
          <span class="pill" style="background:#f1f5f9;color:#334155">${esc(headerDateLabel)}</span>
          ${selectedItem && selectedItem.isDone && selectedItem.completedDate ? `<span class="pill" style="background:#e8f7f1;color:#117a59">완료일 ${esc(selectedItem.completedDate.slice(5))}</span>` : ''}
          ${holiday && !isWeekView ? `<span class="holiday-tag">${esc(holiday)}</span>` : ''}
          <span class="pill">완료 ${doneCnt} / ${items.length}건</span>
          ${!isOwner ? '<span class="pill" style="background:#fff4df;color:#945706">열람 전용 (본인만 작성·수정 가능)</span>' : ''}
        </div>
        <div class="row-actions">
          <div class="wp-mode-switch" role="group" aria-label="작성 화면 보기 전환">
            <button type="button" class="wp-mode-btn${wpViewMode === 'plan' ? ' active' : ''}" data-mode="plan" onclick="setWpViewMode('plan')">계획 크게</button>
            <button type="button" class="wp-mode-btn${wpViewMode === 'split' ? ' active' : ''}" data-mode="split" onclick="setWpViewMode('split')">계획 · 결과</button>
            <button type="button" class="wp-mode-btn${wpViewMode === 'result' ? ' active' : ''}" data-mode="result" onclick="setWpViewMode('result')">결과 크게</button>
          </div>
          <button type="button" id="wpFullBtn" class="btn secondary small" onclick="toggleWpModalFullscreen()" title="창 크기 최대로 확장">⛶ 크게 보기</button>
          ${!isOwner && isPL() ? `<button type="button" class="btn small" onclick="openAssignWeeklyModal('${esc(targetName)}','${esc(targetDate)}')" title="이 날짜에 과제 지정 및 작성 요청">📌 이 날짜에 과제 지정</button>` : ''}
          ${isOwner ? `<button type="button" class="btn secondary small" onclick="toggleWpPrevDrawer('${esc(targetName)}','${esc(targetDate)}')" title="지난주에 작성하던 세부 업무 불러오기">↩ 지난주 불러오기</button>
          <button type="button" class="btn light small" onclick="selectWeeklyDraftNew('${esc(targetName)}','${esc(targetDate)}')">＋ 새 업무 항목</button>` : ''}
        </div>
      </div>

      <div class="wp-tabs-bar">
        ${tabsHtml || (!isOwner ? '<span class="small-note">등록된 업무 항목이 없습니다.</span>' : '')}
        ${newTabBtn}
      </div>
      <div id="wpPrevDrawer" class="wp-prev-drawer hidden"></div>
      ${plReqBannerHtml}

      <div class="wp-meta-bar wp-meta-rows">
        <div class="wp-meta-row">
          <label class="wp-meta-lbl" for="wpEditGoal">목표 :</label>
          <select id="wpEditGoal" ${!isOwner ? 'disabled' : ''}>
            <option value="">목표 미연결 (일반)</option>
            ${goalsList.map(g => `<option value="${esc(g.id)}" ${curGoalId === g.id ? 'selected' : ''}>[${esc(g.year)}] ${esc(g.title)}</option>`).join('')}
          </select>
          <div class="wp-meta-actions">
            <label class="wp-done-chk">
              <input type="checkbox" id="wpEditDone" ${curDone ? 'checked' : ''} ${!isOwner ? 'disabled' : (curId ? `onchange="toggleWeeklyPlanDone('${esc(curId)}', this.checked, '${esc(targetName)}', '${esc(targetDate)}')"` : '')}>
              <span>완료</span>
            </label>
            ${isOwner ? `
            <button type="button" class="btn small" onclick="saveWeeklyPlanDetail('${esc(targetName)}','${esc(targetDate)}','${esc(curId)}')">저장</button>
            ${selectedItem ? `<button type="button" class="btn danger small" onclick="deleteWeeklyPlanItem('${esc(curId)}','${esc(targetName)}','${esc(targetDate)}')">삭제</button>` : ''}` : ''}
            ${canPlCancelSelected ? `<button type="button" class="btn danger small" onclick="deleteWeeklyPlanItem('${esc(curId)}','${esc(targetName)}','${esc(targetDate)}')">요청 취소</button>` : ''}
          </div>
        </div>
        <div class="wp-meta-row">
          <label class="wp-meta-lbl" for="wpEditTitle">과제 :</label>
          <input class="field" id="wpEditTitle" value="${esc(curTitle)}" placeholder="예: AP4 DL Filtering 임계치 검증" ${!isOwner ? 'readonly' : ''}>
        </div>
      </div>

      <div id="wpSplitEditors" class="wp-split-editors mode-${wpViewMode}">
        <div class="wp-pane" data-pane="plan">
          <div class="wp-pane-head wp-pane-plan"><b>계획</b></div>
          <div class="wp-pane-box">
            ${isOwner ? wpToolbarHtml('wpPlanEditor') : ''}
            <div id="wpPlanEditor" class="wp-editor-area" contenteditable="${isOwner ? 'true' : 'false'}" data-placeholder="자유 양식으로 업무 계획을 작성하세요. (표 삽입, 스크린샷 Ctrl+V 붙여넣기 지원)">${safePlanView}</div>
          </div>
        </div>
        <div class="wp-pane" data-pane="result">
          <div class="wp-pane-head wp-pane-result"><b>결과</b></div>
          <div class="wp-pane-box">
            ${isOwner ? wpToolbarHtml('wpResultEditor') : ''}
            <div id="wpResultEditor" class="wp-editor-area" contenteditable="${isOwner ? 'true' : 'false'}" data-placeholder="진행 결과, 검증 데이터 표, 캡처 이미지 등을 자유롭게 기록하세요.">${safeResultView}</div>
          </div>
        </div>
      </div>
      <input type="file" id="wpImgInput" accept="image/png,image/jpeg,image/gif,image/webp" class="hidden" onchange="onWpImageFileSelected(this)">
      ${selectedItem ? `<div class="wp-comments-bar">
        <div class="wp-comments-head">
          <b>💬 피드백 · 댓글 (<span id="wpCommentCount">0</span>)</b>
          <span class="small-note">글을 남기면 담당자·PL의 우측 상단 종(🔔) 알림으로 전달됩니다.</span>
        </div>
        <div class="wp-comment-form">
          <input class="field" id="wpCommentInput" placeholder="피드백이나 질문을 남기고 Enter 또는 [등록]을 누르세요" onkeydown="if(event.key==='Enter'){event.preventDefault();submitWpComment('${esc(curId)}');}">
          <button type="button" class="btn small" onclick="submitWpComment('${esc(curId)}')">등록</button>
        </div>
        <div id="wpCommentList" class="wp-comment-list"><div class="small-note">댓글을 불러오는 중…</div></div>
      </div>` : `<div class="wp-comments-bar">
        <div class="wp-comments-head">
          <b>💬 피드백 · 댓글</b>
          <span class="small-note">새 업무는 먼저 상단 <b>[저장]</b>을 눌러 등록한 뒤 댓글·피드백을 남길 수 있습니다.</span>
        </div>
      </div>`}`;

    openModal('주간업무 계획 · 결과 워크스페이스', bodyHtml, null, { hideSave: true, wide: true, hideFoot: true });
    if (selectedItem) {
      loadWpComments(selectedItem.id);
    }
    if (isOwner) {
      bindWpPasteHandlers();
      setTimeout(() => {
        if (isDraftNew && $('wpEditTitle') && typeof $('wpEditTitle').focus === 'function') {
          $('wpEditTitle').focus();
        } else if ($('wpPlanEditor') && typeof $('wpPlanEditor').focus === 'function') {
          $('wpPlanEditor').focus();
        }
      }, 0);
    }
  }

  function selectWeeklyPlanItem(memberName, planDate, itemId) {
    openWeeklyCellModal(memberName, planDate, itemId);
  }

  function selectWeeklyDraftNew(memberName, planDate) {
    openWeeklyCellModal(memberName, planDate, '__new__');
  }

  function openWeeklyModal() {
    openWeeklyCellModal(myDisplayName(), core.todayISO());
  }

  async function saveWeeklyPlanDetail(memberName, planDate, itemId) {
    const title = $('wpEditTitle') ? $('wpEditTitle').value.trim() : '';
    if (!title) { showToast('업무 항목 제목을 입력해 주세요.', 'warn'); return; }
    const goalId = $('wpEditGoal') ? ($('wpEditGoal').value || null) : null;
    const isDone = $('wpEditDone') ? !!$('wpEditDone').checked : false;
    const planHtml = $('wpPlanEditor') ? $('wpPlanEditor').innerHTML : '';
    const resultHtml = $('wpResultEditor') ? $('wpResultEditor').innerHTML : '';
    const isNew = !itemId;
    const r = await api(isNew ? '/api/weekly-plans' : '/api/weekly-plans/' + encodeURIComponent(itemId), {
      method: isNew ? 'POST' : 'PUT',
      body: isNew
        ? { memberName, planDate, title, goalId, isDone, planHtml, resultHtml }
        : { title, goalId, isDone, planHtml, resultHtml }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '저장 실패', 'err'); return; }
    dashCache = null;
    const savedId = (j.plan && j.plan.id) || itemId;
    await loadWeeklyPlans({ memberName, planDate, activeItemId: savedId });
    showToast(isNew ? '새 업무 항목을 저장했습니다.' : '업무 계획·결과를 저장했습니다.', 'ok');
  }

  async function toggleWeeklyPlanDone(id, isDone, memberName, planDate) {
    const body = { isDone: !!isDone };
    // 워크스페이스에서 작성 중이던 내용이 있으면 유실되지 않도록 함께 반영
    if ($('wpEditTitle')) {
      const t = $('wpEditTitle').value.trim();
      if (t) body.title = t;
    }
    if ($('wpEditGoal')) body.goalId = $('wpEditGoal').value || null;
    if ($('wpPlanEditor')) body.planHtml = $('wpPlanEditor').innerHTML;
    if ($('wpResultEditor')) body.resultHtml = $('wpResultEditor').innerHTML;
    const r = await api('/api/weekly-plans/' + encodeURIComponent(id), { method: 'PUT', body });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '상태 변경 실패', 'err'); return; }
    dashCache = null;
    await loadWeeklyPlans({ memberName, planDate, activeItemId: id });
    showToast(isDone ? '완료 처리되었습니다.' : '미완료 상태로 변경되었습니다.', 'ok');
  }

  async function deleteWeeklyPlanItem(id, memberName, planDate) {
    const r = await api('/api/weekly-plans/' + encodeURIComponent(id), { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '삭제 실패', 'err'); return; }
    dashCache = null;
    await loadWeeklyPlans({ memberName, planDate });
    showToast('업무 항목을 삭제했습니다.', 'ok');
  }

  function exportWeeklyCsv() {
    if (!wpCache) return;
    const days = wpCache.days || [];
    const headers = ['구성원', ...days.map(d => `${d.date}(${d.weekday})${d.holidayName ? ' ' + d.holidayName : ''}`), '계획(건)', '완료(건)', '달성률(%)'];
    const rows = (wpCache.rows || []).map(r => [
      r.name,
      ...r.cells.map(c => c.total > 0 ? `${c.done}/${c.total}건 (${c.items.map(i => (i.isDone ? '[완료]' : '[미완료]') + i.title).join('; ')})` : ''),
      r.totalCount || 0,
      r.doneCount || 0,
      r.completionPct || 0
    ]);
    downloadCsv(`주간업무계획_${wpCache.mode === 'month' ? wpCache.monthStr : wpCache.anchorDate}.csv`, headers, rows);
  }

  // ===== 8. 업무 히스토리 (개인·대과제·소과제별 세로 타임라인) =====
  function renderHistoryContent(d) {
    const rawItems = (d && Array.isArray(d.items)) ? d.items : [];
    const goals = (d && Array.isArray(d.goals)) ? d.goals : [];
    const people = (d && Array.isArray(d.people)) ? d.people : loginPeople;
    const dowKo = ['일', '월', '화', '수', '목', '금', '토'];

    // 현재 필터된 항목들에서 고유 소과제명 목록 추출
    const subTaskNames = Array.from(new Set(rawItems.map(x => (x.title || '').trim()).filter(Boolean)));
    if (histSubTask && !subTaskNames.includes(histSubTask)) {
      histSubTask = '';
    }
    const items = histSubTask
      ? rawItems.filter(x => (x.title || '').trim() === histSubTask)
      : rawItems;
    const doneCntAll = items.filter(x => !!x.isDone).length;

    const memberChips = `
      <div class="person-filter-bar" style="margin-bottom:10px">
        <button type="button" class="person-chip-btn${histMember === '' ? ' active' : ''}" onclick="setHistMember('')">전체 구성원</button>
        ${people.map(n => `<button type="button" class="person-chip-btn${histMember === n ? ' active' : ''}" onclick="setHistMember('${esc(n)}')">${esc(n)}</button>`).join('')}
      </div>`;

    const filterToolbar = `
      <div class="card" style="margin-bottom:12px;padding:10px 14px">
        ${memberChips}
        <div class="toolbar" style="margin-bottom:0">
          <select id="histGoalSel" class="field" style="max-width:250px" onchange="setHistGoalId(this.value)" aria-label="27년 목표(대과제) 필터">
            <option value="">전체 27년 목표 (대과제)</option>
            ${goals.map(g => `<option value="${esc(g.id)}" ${histGoalId === g.id ? 'selected' : ''}>[${esc(g.year)}] ${esc(g.title)}</option>`).join('')}
            <option value="__none__" ${histGoalId === '__none__' ? 'selected' : ''}>목표 미연결 (일반)</option>
          </select>
          <select id="histSubTaskSel" class="field" style="max-width:260px" onchange="setHistSubTask(this.value)" aria-label="소과제 필터">
            <option value="">전체 소과제 (${subTaskNames.length}종)</option>
            ${subTaskNames.map(st => `<option value="${esc(st)}" ${histSubTask === st ? 'selected' : ''}>${esc(st)}</option>`).join('')}
          </select>
          <select id="histStatusSel" class="field" style="width:auto" onchange="setHistStatus(this.value)" aria-label="완료 상태 필터">
            <option value="" ${histStatus === '' ? 'selected' : ''}>전체 상태</option>
            <option value="done" ${histStatus === 'done' ? 'selected' : ''}>완료만</option>
            <option value="pending" ${histStatus === 'pending' ? 'selected' : ''}>진행·미완료만</option>
          </select>
          <div class="seg" role="group" aria-label="정렬 순서">
            <button class="${histOrder === 'asc' ? 'active' : ''}" onclick="setHistOrder('asc')">시간순 ↓</button>
            <button class="${histOrder === 'desc' ? 'active' : ''}" onclick="setHistOrder('desc')">최신순 ↑</button>
          </div>
          <input class="field" id="histSearchInput" type="search" name="hist_timeline_query" autocomplete="off" readonly onfocus="this.removeAttribute('readonly')" value="${esc(histSearch)}" placeholder="과제명·계획·결과 검색..." style="min-width:150px;max-width:210px" oninput="onHistSearchInput(this.value)" />
          ${histSearch || histGoalId || histSubTask || histStatus ? '<button type="button" class="btn secondary small" onclick="resetHistFilters()">초기화</button>' : ''}
          <span class="pill" style="margin-left:auto;background:#e8f7f1;color:#117a59">총 ${items.length}건 (완료 ${doneCntAll}건)</span>
        </div>
      </div>`;

    if (!items.length) {
      return filterToolbar + '<div class="card"><div class="empty">선택한 조건에 해당하는 업무 히스토리가 없습니다.</div></div>';
    }

    // 대과제(27년 목표) > 소과제명 단위로 그룹핑하여 소과제별 세로 타임라인 표시
    const groupMap = new Map();
    items.forEach(it => {
      const subTitle = (it.title || '제목 없음').trim();
      const key = `${it.goalId || '__none__'}||${subTitle}`;
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          key,
          goalTitle: it.goalTitle || '목표 미연결 (일반)',
          subTitle,
          color: it.goalColor || '#64748b',
          year: it.goalYear || '',
          items: []
        });
      }
      groupMap.get(key).items.push(it);
    });

    // 날짜를 'M월 N주' 주차 정보로 변환하는 헬퍼
    const getWeekBucketInfo = dateStr => {
      const mon = core.mondayOf(dateStr);
      const sun = core.addDaysISO(mon, 6);
      // 목요일 기준으로 해당 주가 속한 월·주차 계산 (ISO 주간 기준과 동일한 체감)
      const thu = core.addDaysISO(mon, 3);
      const mNum = Number(thu.slice(5, 7));
      const dayOfMonth = Number(thu.slice(8, 10));
      const weekOfMonth = Math.ceil(dayOfMonth / 7);
      return {
        weekKey: mon,
        monthLabel: `${mNum}월`,
        weekLabel: `${weekOfMonth}주차`,
        rangeLabel: `${mon.slice(5).replace('-', '/')} ~ ${sun.slice(5).replace('-', '/')}`
      };
    };

    const groupsHtml = Array.from(groupMap.values()).map(grp => {
      const gDone = grp.items.filter(x => !!x.isDone).length;
      const gPct = grp.items.length ? Math.round(gDone / grp.items.length * 100) : 0;

      // 소과제 내부 항목들을 주차(weekKey = 월요일 날짜)별로 묶기
      const weekMap = new Map();
      grp.items.forEach(it => {
        const showDate = it.activityDate || (it.isDone ? (it.completedDate || it.planDate) : it.planDate);
        const wb = getWeekBucketInfo(showDate);
        if (!weekMap.has(wb.weekKey)) {
          weekMap.set(wb.weekKey, { ...wb, items: [] });
        }
        weekMap.get(wb.weekKey).items.push({ ...it, _showDate: showDate });
      });

      const weekBuckets = Array.from(weekMap.values());
      const rowsHtml = weekBuckets.map(wb => {
        const wDone = wb.items.filter(x => !!x.isDone).length;
        const wTotal = wb.items.length;
        const allDone = wTotal > 0 && wDone === wTotal;
        const firstIt = wb.items[0];
        const statusBadge = allDone
          ? `<span class="status s-good">완료${wTotal > 1 ? ` ${wDone}/${wTotal}` : ''}</span>`
          : `<span class="status s-warn">진행중 ${wDone}/${wTotal}</span>`;

        const entriesHtml = wb.items.map((it, idx) => {
          const planBody = (it.planHtml && core.stripHtmlText(it.planHtml)) || /<img\b|<table\b/i.test(it.planHtml || '')
            ? core.sanitizeRichHtml(it.planHtml)
            : '<span class="muted">계획 내용 없음</span>';
          const resultBody = (it.resultHtml && core.stripHtmlText(it.resultHtml)) || /<img\b|<table\b/i.test(it.resultHtml || '')
            ? core.sanitizeRichHtml(it.resultHtml)
            : (it.resultNote ? `<p>${esc(it.resultNote)}</p>` : '<span class="muted">결과 미입력</span>');
          const subHead = wTotal > 1
            ? `<div style="display:flex;justify-content:space-between;align-items:center;margin:${idx > 0 ? '8px' : '0'} 0 4px;padding-top:${idx > 0 ? '8px' : '0'};border-top:${idx > 0 ? '1px dashed var(--line)' : '0'}">
                <span class="small-note" style="font-weight:700;color:var(--ink2)">${it.isDone ? '☑' : '☐'} ${esc(it._showDate)} ${!histMember ? `· ${esc(it.memberName)}` : ''}</span>
                <button type="button" class="btn light xs" onclick="openHistoryItemInWeekly('${esc(it.memberName)}','${esc(it.planDate)}','${esc(it.id)}')">열기 ›</button>
              </div>`
            : '';
          return `${subHead}<div class="hist-card-cols">
            <div class="hist-box">
              <div class="hist-box-lbl">계획</div>
              ${planBody}
            </div>
            <div class="hist-box">
              <div class="hist-box-lbl">결과</div>
              ${resultBody}
            </div>
          </div>`;
        }).join('');

        return `<div class="hist-row">
          <div class="hist-axis">
            <div class="hist-node ${allDone ? 'is-done' : 'is-pending'}" title="${esc(wb.monthLabel)} ${esc(wb.weekLabel)} (${esc(wb.rangeLabel)})">
              <span>${esc(wb.monthLabel)}</span>
              <small>${esc(wb.weekLabel)}</small>
            </div>
          </div>
          <div class="hist-card">
            <div class="hist-card-head">
              <div class="hist-card-title">
                ${statusBadge}
                ${!histMember && wTotal === 1 ? `<span class="pill" style="background:#f1f5f9;color:#334155">${esc(firstIt.memberName)}</span>` : ''}
                ${wb.items.some(x => x.assignedBy) ? `<span class="pill" style="background:#dbeafe;color:#1d4ed8">PL 지정</span>` : ''}
                <span class="small-note" style="font-weight:700;color:var(--ink)">${esc(wb.monthLabel)} ${esc(wb.weekLabel)} <span class="muted" style="font-weight:500">(${esc(wb.rangeLabel)})</span></span>
              </div>
              <button type="button" class="btn light xs" onclick="openHistoryItemInWeekly('${esc(firstIt.memberName)}','${esc(firstIt.planDate)}','${esc(firstIt.id)}')">상세 보기 ›</button>
            </div>
            ${entriesHtml}
          </div>
        </div>`;
      }).join('');

      return `<div class="hist-group">
        <div class="goal-bar-line" style="background:${esc(grp.color)}"></div>
        <div class="hist-group-head">
          <div style="display:flex;flex-direction:column;gap:3px">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              ${grp.year ? `<span class="pill" style="font-size:10px;padding:2px 7px">${esc(grp.year)}년 대과제</span>` : ''}
              <span class="small-note" style="font-weight:700;color:var(--blue)">${esc(grp.goalTitle)}</span>
            </div>
            <b style="font-size:15.5px;color:var(--ink)">${esc(grp.subTitle)}</b>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            <span class="pill" style="background:#f1f5f9;color:#334155">${weekBuckets.length}개 주차</span>
            <span class="pill" style="background:#e8f7f1;color:#117a59">완료 ${gDone} / ${grp.items.length}건 (${gPct}%)</span>
          </div>
        </div>
        <div class="hist-timeline">
          ${rowsHtml}
          <div class="hist-arrow-row">
            <div class="hist-arrow" aria-hidden="true">↓</div>
            <div class="small-note">${histOrder === 'asc' ? '주차별 시간 흐름순으로 소과제 진행 이력이 누적됩니다.' : '최신 주차 기록이 상단에 표시됩니다.'}</div>
          </div>
        </div>
      </div>`;
    }).join('');

    return filterToolbar + groupsHtml;
  }

  let histSearchTimer = null;
  function onHistSearchInput(val) {
    histSearch = val;
    if (histSearchTimer) clearTimeout(histSearchTimer);
    histSearchTimer = setTimeout(() => {
      histCache = null;
      loadHistory();
    }, 180);
  }

  async function loadHistory() {
    const box = $('histBody');
    if (!box) return;
    if (!histMemberInitialized) {
      histMemberInitialized = true;
      histMember = myDisplayName();
    }
    try {
      const qs = new URLSearchParams({
        member: histMember || '',
        goalId: histGoalId || '',
        status: histStatus || '',
        order: histOrder || 'asc',
        q: histSearch || ''
      });
      const r = await api('/api/weekly-plans/history?' + qs.toString());
      if (!r.ok) throw new Error('load');
      histCache = await r.json();
      if (page === 'history' && $('histBody')) {
        $('histBody').innerHTML = renderHistoryContent(histCache);
      }
    } catch (e) {
      if ($('histBody')) $('histBody').innerHTML = '<div class="card"><div class="empty">업무 히스토리를 불러오지 못했습니다.</div></div>';
    }
  }

  function history() {
    setTimeout(loadHistory, 0);
    return pageHead('HISTORY', '업무 히스토리', '개인별·27년 목표별 업무 계획과 결과 흐름을 날짜 타임라인으로 한눈에 추적합니다.',
      `<div class="row-actions">
        <button class="btn secondary small" onclick="printCurrentPage()">인쇄 / PDF</button>
        <button class="btn light small" onclick="setPage('weekly')">업무 계획/실적 ›</button>
      </div>`) +
      `<div id="histBody">${histCache ? renderHistoryContent(histCache) : '<div class="card"><div class="empty">불러오는 중…</div></div>'}</div>`;
  }

  function openHistoryItemInWeekly(memberName, planDate, itemId) {
    wpMode = 'week';
    wpAnchor = planDate;
    wpMonth = String(planDate || '').slice(0, 7);
    wpCache = null;
    page = 'weekly';
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === 'weekly'));
    render();
    setTimeout(() => {
      loadWeeklyPlans({ memberName, planDate, activeItemId: itemId, forceOpen: true });
    }, 30);
  }

  // ===== 모달 & CRUD 액션 =====
  function openModal(title, body, saveFn, opts) {
    const hideSave = !!(opts && opts.hideSave);
    const wide = !!(opts && opts.wide);
    const hideFoot = !!(opts && opts.hideFoot);
    const box = $('modalBox');
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = body;
    modalAction = saveFn;
    if (box) {
      if (box.classList) {
        box.classList.remove('modal-full');
        box.classList.toggle('modal-wide', wide);
        box.classList.toggle('modal-hide-foot', hideFoot);
      }
      if (box.style) {
        box.style.width = '';
        box.style.height = '';
      }
    }
    if ($('modalSave')) $('modalSave').classList.toggle('hidden', hideSave);
    if ($('modalCancel')) $('modalCancel').textContent = hideSave ? '닫기' : '취소';
    $('modalBack').classList.add('show');
  }

  function closeModal() {
    $('modalBack').classList.remove('show');
    const box = $('modalBox');
    if (box) {
      if (box.classList) box.classList.remove('modal-wide', 'modal-full', 'modal-hide-foot');
      if (box.style) {
        box.style.width = '';
        box.style.height = '';
      }
    }
    if ($('modalSave')) $('modalSave').classList.remove('hidden');
    if ($('modalCancel')) $('modalCancel').textContent = '취소';
    modalAction = null;
  }

  async function openGoalModal(goalId) {
    if (!isPL()) { showToast('27년 목표는 PL만 등록·수정할 수 있습니다.', 'warn'); return; }
    const existing = goalId && roadCache ? roadCache.goals.find(g => g.id === goalId) : null;
    openModal(existing ? '27년 목표 수정' : '27년 목표 등록', `<div class="form-grid">
      <div class="form-item"><label>연도</label><input class="field" type="number" id="gYear" value="${existing ? existing.year : (roadYear || TARGET_GOAL_YEAR)}"></div>
      <div class="form-item"><label>업무 유형</label><select id="gCat">${core.CATEGORIES.map(c => `<option ${existing && existing.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="form-item full"><label>목표명 *</label><input class="field" id="gTitle" value="${existing ? esc(existing.title) : ''}" placeholder="예: AI/DL 기반 검사 오검·미검 획기적 개선"></div>
      <div class="form-item"><label>달성 기준 / 목표 지표</label><input class="field" id="gMetric" value="${existing ? esc(existing.targetMetric || '') : ''}" placeholder="예: 재검률 30% 절감"></div>
      <div class="form-item"><label>인원 효율화 목표 (명)</label><input class="field" type="number" step="1" min="0" inputmode="numeric" id="gHeadcount" value="${existing && existing.headcountSaving ? Math.round(Number(existing.headcountSaving)) : ''}" placeholder="예: 20"></div>
      <div class="form-item"><label>상태</label><select id="gStatus">${core.GOAL_STATUSES.map(s => `<option ${(existing ? existing.status : '진행') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="form-item full"><label>평가 기준 및 추진 내용</label><textarea id="gDesc" placeholder="27년 목표와 기대 효과">${existing ? esc(existing.description || '') : ''}</textarea></div>
    </div>`, null);

    let saving = false;
    modalAction = () => {
      if (saving) return false;
      const title = $('gTitle').value.trim();
      if (!title) { showToast('목표명을 입력해 주세요.', 'warn'); return false; }
      const body = {
        year: Number($('gYear').value),
        category: $('gCat').value,
        title,
        targetMetric: $('gMetric').value.trim(),
        headcountSaving: Math.max(0, Math.round(Number($('gHeadcount').value) || 0)),
        status: $('gStatus').value,
        description: $('gDesc').value.trim()
      };
      saving = true;
      if ($('modalSave')) $('modalSave').disabled = true;
      (async () => {
        try {
          const r = await api(existing ? '/api/goals/' + existing.id : '/api/goals', { method: existing ? 'PUT' : 'POST', body });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) { showToast(j.error || '저장 실패', 'err'); return; }
          if (!existing) {
            if (roadYear && Number(roadYear) !== Number(body.year)) roadYear = body.year;
            if (roadGoalFilter) roadGoalFilter = '';
          }
          closeModal();
          invalidateAllCaches();
          render();
          showToast(existing ? '메인 계획을 수정했습니다.' : '메인 계획을 등록했습니다.', 'ok');
        } catch (err) {
          showToast('네트워크 오류로 메인 계획을 저장하지 못했습니다.', 'err');
        } finally {
          saving = false;
          if ($('modalSave')) $('modalSave').disabled = false;
        }
      })();
      return false;
    };
  }

  async function deleteGoalAction(goalId) {
    if (!confirm('이 1년 메인 계획을 삭제할까요? (하부 세부 과제는 삭제되지 않고 미연결 상태로 남습니다)')) return;
    const r = await api('/api/goals/' + goalId, { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '삭제 실패', 'err'); return; }
    invalidateAllCaches();
    render();
    showToast('메인 계획을 삭제했습니다.', 'ok');
  }

  async function openTaskModal(taskId, presetGoalId) {
    if (!roadCache) {
      const r0 = await api('/api/tasks');
      if (r0.ok) roadCache = await r0.json();
    }
    const existing = taskId && roadCache ? roadCache.tasks.find(t => t.id === taskId) : null;
    const goalsList = (roadCache && roadCache.goals) || [];
    const selGoal = existing ? (existing.goalId || '') : (presetGoalId !== undefined ? presetGoalId : (roadGoalFilter || (goalsList[0] ? goalsList[0].id : '')));
    const owners = isPL() ? loginPeople : [myDisplayName()];
    const selOwner = existing ? existing.owner : myDisplayName();

    openModal(existing ? '세부 과제 수정' : '세부 과제 등록', `<div class="form-grid">
      <div class="form-item full"><label>상위 27년 목표</label><select id="tGoal"><option value="">미연결</option>${goalsList.map(g => `<option value="${esc(g.id)}" ${selGoal === g.id ? 'selected' : ''}>[${g.year}] ${esc(g.title)}</option>`).join('')}</select></div>
      <div class="form-item full"><label>세부 과제명 *</label><input class="field" id="tTitle" value="${existing ? esc(existing.title) : ''}" placeholder="예: AP4 DL Filtering 조건 개선"></div>
      <div class="form-item"><label>담당자</label><select id="tOwner" ${!isPL() ? 'disabled' : ''}>${owners.map(n => `<option ${selOwner === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="form-item"><label>업무 유형</label><select id="tCat">${core.CATEGORIES.map(c => `<option ${(existing ? existing.category : '기술개발') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="form-item"><label>중요도</label><select id="tPrio">${core.PRIORITIES.map(p => `<option ${(existing ? existing.priority : '중') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
      <div class="form-item"><label>상태</label><select id="tStatus">${core.TASK_STATUSES.map(s => `<option ${(existing ? existing.status : '진행') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="form-item"><label>시작일 (간트 시작)</label><input class="field" type="date" id="tStart" value="${existing ? esc(existing.startDate || '') : core.todayISO()}"></div>
      <div class="form-item"><label>목표 완료일 (간트 종료)</label><input class="field" type="date" id="tDue" value="${existing ? esc(existing.dueDate || '') : core.datePlus(60)}"></div>
      <div class="form-item full"><label>인원 효율화 (명)</label><input class="field" type="number" step="1" min="0" inputmode="numeric" id="tHeadcount" value="${existing && existing.headcountSaving ? Math.round(Number(existing.headcountSaving)) : ''}" placeholder="예: 15"></div>
      <div class="form-item full"><label>세부 내용 / 메모</label><textarea id="tMemo" placeholder="수행 방법과 완료 기준">${existing ? esc(existing.memo || '') : ''}</textarea></div>
    </div>`, null);

    let saving = false;
    modalAction = () => {
      if (saving) return false;
      const title = $('tTitle').value.trim();
      if (!title) { showToast('세부 과제명을 입력해 주세요.', 'warn'); return false; }
      const body = {
        goalId: $('tGoal').value || null,
        title,
        owner: $('tOwner').value,
        category: $('tCat').value,
        priority: $('tPrio').value,
        status: $('tStatus').value,
        startDate: $('tStart') ? ($('tStart').value || null) : null,
        dueDate: $('tDue').value || null,
        headcountSaving: $('tHeadcount') ? Math.max(0, Math.round(Number($('tHeadcount').value) || 0)) : 0,
        estimatedHours: $('tEst') ? (Number($('tEst').value) || 0) : 0,
        memo: $('tMemo').value.trim()
      };
      saving = true;
      if ($('modalSave')) $('modalSave').disabled = true;
      (async () => {
        try {
          const r = await api(existing ? '/api/tasks/' + existing.id : '/api/tasks', { method: existing ? 'PUT' : 'POST', body });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) { showToast(j.error || '저장 실패', 'err'); return; }
          if (!existing && j.task) {
            const saved = j.task;
            lastCreatedTaskId = saved.id;
            // 새로 등록한 과제가 기존 필터 조건에 가려지지 않도록 자동 보정
            if (roadOwnerFilter && roadOwnerFilter !== saved.owner) roadOwnerFilter = '';
            if (roadStatusFilter && roadStatusFilter !== saved.status) roadStatusFilter = '';
            if (roadGoalFilter && roadGoalFilter !== (saved.goalId || '')) roadGoalFilter = '';
            if (roadSearch && roadSearch.trim()) {
              const hay = `${saved.title || ''} ${saved.memo || ''} ${saved.owner || ''} ${saved.category || ''}`.toLowerCase();
              if (!hay.includes(roadSearch.trim().toLowerCase())) roadSearch = '';
            }
            if (saved.goalId && roadYear) {
              const targetGoal = goalsList.find(g => g.id === saved.goalId);
              if (targetGoal && String(targetGoal.year) !== String(roadYear)) {
                roadYear = targetGoal.year;
              }
            }
          }
          closeModal();
          invalidateAllCaches();
          render();
          showToast(existing ? '세부 과제를 수정했습니다.' : '세부 과제를 등록했습니다.', 'ok');
        } catch (err) {
          showToast('네트워크 오류로 세부 과제를 저장하지 못했습니다.', 'err');
        } finally {
          saving = false;
          if ($('modalSave')) $('modalSave').disabled = false;
        }
      })();
      return false;
    };
  }

  async function quickChangeTaskStatus(taskId, nextStatus) {
    const r = await api('/api/tasks/' + taskId, { method: 'PUT', body: { status: nextStatus } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '상태 변경 실패', 'err'); return; }
    invalidateAllCaches();
    render();
    showToast(`상태를 '${nextStatus}'(으)로 변경했습니다.`, 'ok');
  }

  async function deleteTaskAction(taskId) {
    if (!confirm('이 세부 과제를 삭제할까요? (하위 업무 기록과 연결 고리도 함께 삭제됩니다)')) return;
    const r = await api('/api/tasks/' + taskId, { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '삭제 실패', 'err'); return; }
    invalidateAllCaches();
    render();
    showToast('세부 과제를 삭제했습니다.', 'ok');
  }

  async function openWorkLogModal(taskId) {
    const r0 = await api('/api/logs?taskId=' + encodeURIComponent(taskId));
    const logsData = r0.ok ? (await r0.json()).logs : [];
    const task = (roadCache && roadCache.tasks.find(t => t.id === taskId)) || (graphCache && graphCache.tasks.find(t => t.id === taskId));
    const logsHtml = logsData.length
      ? logsData.slice(0, 8).map(l => `<div class="issue"><i class="dot" style="background:var(--blue)"></i>
          <div style="flex:1"><strong>${esc(l.logDate)} · ${l.hours}h (${esc(l.statusSnapshot)})</strong><p>${esc(l.note || '-')}</p></div>
          <button class="btn danger xs" onclick="deleteWorkLogAction('${esc(l.id)}','${esc(taskId)}')">삭제</button></div>`).join('')
      : '<div class="small-note">아직 등록된 업무 기록이 없습니다.</div>';

    openModal(`업무 시간 / 실적 기록 · ${task ? task.title : ''}`, `<div class="form-grid">
      <div class="form-item"><label>수행 날짜</label><input class="field" type="date" id="wlDate" value="${core.todayISO()}"></div>
      <div class="form-item"><label>투입 시간 (h)</label><input class="field" type="number" step="0.5" min="0" max="24" id="wlHours" value="2"></div>
      <div class="form-item"><label>과제 상태 반영</label><select id="wlStatus">${core.TASK_STATUSES.map(s => `<option ${(task ? task.status : '진행') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="form-item full"><label>수행 내용 한 줄 메모 *</label><input class="field" id="wlNote" placeholder="예: AP4 데이터 검증 및 임계치 조정"></div>
    </div>
    <h4 style="margin:16px 0 6px;font-size:13px">최근 기록 (${logsData.length}건)</h4>
    <div style="max-height:190px;overflow:auto">${logsHtml}</div>`, null);

    modalAction = () => {
      const note = $('wlNote').value.trim();
      if (!note) { showToast('수행 내용을 입력해 주세요.', 'warn'); return false; }
      const body = {
        taskId,
        logDate: $('wlDate').value || core.todayISO(),
        hours: Number($('wlHours').value) || 0,
        statusSnapshot: $('wlStatus').value,
        note
      };
      (async () => {
        const r = await api('/api/logs', { method: 'POST', body });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j.error || '기록 저장 실패', 'err'); return; }
        closeModal();
        invalidateAllCaches();
        render();
        showToast('업무 시간과 실적을 기록했습니다.', 'ok');
      })();
      return false;
    };
  }

  async function deleteWorkLogAction(logId, taskId) {
    if (!confirm('이 업무 기록을 삭제할까요?')) return;
    const r = await api('/api/logs/' + logId, { method: 'DELETE' });
    if (!r.ok) { showToast('삭제 실패', 'err'); return; }
    invalidateAllCaches();
    render();
    openWorkLogModal(taskId);
  }

  async function openLinkModal(presetSourceId) {
    const r0 = await api('/api/tasks');
    if (!r0.ok) { showToast('과제 목록을 불러오지 못했습니다.', 'err'); return; }
    const dataObj = await r0.json();
    const tasks = dataObj.tasks || [];
    if (tasks.length < 2) { showToast('연결하려면 세부 과제가 2개 이상 필요합니다.', 'warn'); return; }

    const srcId = presetSourceId || tasks[0].id;
    const defTgt = (tasks.find(t => t.id !== srcId) || tasks[0]).id;

    openModal('과제 간 연결 고리 추가', `<div class="form-grid">
      <div class="form-item full"><label>출발 과제 (From)</label><select id="lkSrc">${tasks.map(t => `<option value="${esc(t.id)}" ${t.id === srcId ? 'selected' : ''}>[${esc(t.owner)}] ${esc(t.title)}</option>`).join('')}</select></div>
      <div class="form-item full"><label>연결 대상 과제 (To)</label><select id="lkTgt">${tasks.map(t => `<option value="${esc(t.id)}" ${t.id === defTgt ? 'selected' : ''}>[${esc(t.owner)}] ${esc(t.title)}</option>`).join('')}</select></div>
      <div class="form-item"><label>연결 관계</label><select id="lkRel">${core.LINK_RELATIONS.map(rel => `<option>${rel}</option>`).join('')}</select></div>
      <div class="form-item full"><label>연계 내용 메모</label><input class="field" id="lkNote" placeholder="예: 정제 데이터셋을 검증 과제에 전달"></div>
    </div>`, null);

    modalAction = () => {
      const sourceTaskId = $('lkSrc').value;
      const targetTaskId = $('lkTgt').value;
      if (sourceTaskId === targetTaskId) { showToast('같은 과제끼리는 연결할 수 없습니다.', 'warn'); return false; }
      (async () => {
        const r = await api('/api/links', {
          method: 'POST',
          body: { sourceTaskId, targetTaskId, relation: $('lkRel').value, note: $('lkNote').value.trim() }
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j.error || '연결 실패', 'err'); return; }
        closeModal();
        invalidateAllCaches();
        render();
        showToast('과제 연결 고리를 추가했습니다.', 'ok');
      })();
      return false;
    };
  }

  async function deleteLinkAction(linkId) {
    if (!confirm('이 과제 연결 고리를 해제할까요?')) return;
    const r = await api('/api/links/' + linkId, { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '해제 실패', 'err'); return; }
    invalidateAllCaches();
    render();
    showToast('연결 고리를 해제했습니다.', 'ok');
  }

  function openProfileEditor(personName) {
    if (!isPL() && personName !== myDisplayName()) return;
    const cur = (compCache && compCache.profiles && compCache.profiles[personName]) || core.createDefaultProfile();
    const norm = core.normalizeCertificationValues(cur.official, cur.certs);
    const selectOpts = (opts, selected) => opts.map(o => `<option value="${esc(o)}" ${o === selected ? 'selected' : ''}>${esc(o)}</option>`).join('');
    openModal(`인력 프로필 · 자격인증 편집 (${personName})`, `<div class="form-grid">
      <div class="form-item"><label>역할</label><input class="field" id="pfRole" value="${esc(cur.role || '파트원')}"></div>
      <div class="form-item"><label>상태 메모</label><input class="field" id="pfStatus" value="${esc(cur.status || '')}"></div>
      <div class="form-item"><label>AX Level</label><select class="field" id="pfAx">${selectOpts(core.AX_LEVEL_OPTIONS, norm.ax)}</select></div>
      <div class="form-item"><label>MAS</label><select class="field" id="pfMas">${selectOpts(core.MAS_LEVEL_OPTIONS, norm.mas)}</select></div>
      <div class="form-item"><label>6 Sigma</label><select class="field" id="pfSixSigma">${selectOpts(core.SIX_SIGMA_OPTIONS, norm.sixSigma)}</select></div>
      <div class="form-item"><label>기타 자격 / 인증 (쉼표로 구분)</label><input class="field" id="pfCerts" value="${esc(norm.otherCerts.join(', '))}" placeholder="예: 빅데이터분석기사, ADsP, SQLD"></div>
    </div>`, null);

    modalAction = () => {
      const profile = {
        role: $('pfRole').value.trim() || '파트원',
        status: $('pfStatus').value.trim(),
        official: {
          ax: $('pfAx').value || '미취득',
          mas: $('pfMas').value || '미취득',
          sixSigma: $('pfSixSigma').value || '미취득'
        },
        certs: $('pfCerts').value.split(',').map(s => s.trim()).filter(Boolean),
        notes: cur.notes || {}
      };
      (async () => {
        const r = await api('/api/competency/profile', { method: 'PUT', body: { name: personName, profile } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j.error || '프로필 저장 실패', 'err'); return; }
        closeModal();
        compCache = null;
        loadCompetency();
        showToast('프로필을 저장했습니다.', 'ok');
      })();
      return false;
    };
  }

  function openChangePasswordModal() {
    openModal('비밀번호 변경', `<div class="form-grid">
      <div class="form-item full"><label>현재 비밀번호</label><input class="field" type="password" id="cpCurrent"></div>
      <div class="form-item full"><label>새 비밀번호 (4자 이상)</label><input class="field" type="password" id="cpNext"></div>
      <div class="form-item full"><label>새 비밀번호 확인</label><input class="field" type="password" id="cpConfirm"></div>
    </div>`, null);
    modalAction = () => {
      const cur = $('cpCurrent').value;
      const p1 = $('cpNext').value;
      const p2 = $('cpConfirm').value;
      if (p1.length < 4) { showToast('새 비밀번호는 4자 이상이어야 합니다.', 'warn'); return false; }
      if (p1 !== p2) { showToast('새 비밀번호 확인이 일치하지 않습니다.', 'warn'); return false; }
      (async () => {
        const r = await api('/api/change-password', { method: 'POST', body: { current: cur, next: p1 } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j.error || '비밀번호 변경 실패', 'err'); return; }
        if (j.token) {
          authToken = j.token;
          sessionStorage.setItem(STORAGE_TOKEN_KEY, authToken);
        }
        closeModal();
        showToast('비밀번호를 변경했습니다.', 'ok');
      })();
      return false;
    };
  }

  // ===== 설정 관리 API 연동 =====
  async function loadAccounts() {
    const box = $('accountList');
    if (!box) return;
    const r = await api('/api/accounts');
    if (!r.ok) { box.textContent = '계정 목록을 불러오지 못했습니다.'; return; }
    const j = await r.json();
    box.innerHTML = j.accounts.map(a => esc(a.name) + ' : ' + (a.hasAccount ? '계정 있음' : '<b style="color:var(--red)">계정 없음</b>')).join(' · ');
  }

  async function setAccount() {
    const name = $('acctName').value;
    const pw = $('acctPw').value;
    if (pw.length < 4) { showToast('초기 비밀번호는 4자 이상이어야 합니다.', 'warn'); return; }
    const r = await api('/api/accounts', { method: 'POST', body: { name, password: pw } });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { showToast(name + ' 계정을 설정했습니다.', 'ok'); $('acctPw').value = ''; loadAccounts(); }
    else showToast(j.error || '설정 실패', 'err');
  }

  async function loadDailyBackups() {
    const box = $('dailyBackupList');
    if (!box) return;
    const r = await api('/api/backups');
    if (!r.ok) { box.textContent = '백업 목록 조회 실패'; return; }
    const j = await r.json();
    const list = j.backups || [];
    if (!list.length) {
      box.textContent = '아직 생성된 일별 DB 백업이 없습니다.';
      return;
    }
    box.innerHTML = `<div class="backup-list">${list.slice(0, 7).map(b => `<div class="backup-item">
      <span><b>${esc(b.date)}</b> · ${esc(b.file)} (${Math.max(1, Math.round(b.size / 1024))} KB)</span>
      <button class="btn secondary xs" onclick="downloadDailyBackup('${esc(b.file)}')">내려받기</button>
    </div>`).join('')}</div>`;
  }

  async function addMemberAction() {
    const inp = $('newMemberName');
    const name = inp ? inp.value.trim() : '';
    if (!name) { showToast('추가할 파트원 이름을 입력해 주세요.', 'warn'); return; }
    const r = await api('/api/members', { method: 'POST', body: { name } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '추가 실패', 'err'); return; }
    loginPeople = j.people;
    invalidateAllCaches();
    render();
    showToast(`${name} 님을 추가했습니다.`, 'ok');
  }

  async function renameMemberPrompt(oldName) {
    const newName = prompt(`'${oldName}' 님의 새 이름을 입력하세요`, oldName);
    if (!newName || newName.trim() === oldName) return;
    const r = await api('/api/members', { method: 'PUT', body: { oldName, newName: newName.trim() } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '이름 변경 실패', 'err'); return; }
    loginPeople = j.people;
    invalidateAllCaches();
    render();
    showToast(`'${newName.trim()}'(으)로 변경했습니다.`, 'ok');
  }

  async function removeMemberPrompt(name) {
    if (!confirm(`'${name}' 님을 파트원 명단에서 제외할까요? (기존 과제·기록은 보존됩니다)`)) return;
    const removeAccount = confirm(`'${name}' 님의 로그인 계정도 함께 삭제할까요?`);
    const r = await api('/api/members', { method: 'DELETE', body: { name, removeAccount } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '제외 실패', 'err'); return; }
    loginPeople = j.people;
    invalidateAllCaches();
    render();
    showToast(`${name} 님을 명단에서 제외했습니다.`, 'ok');
  }

  async function clearBusinessDataAction() {
    if (!isPL()) return;
    if (!confirm('등록된 모든 연간 목표, 세부 과제, 업무 기록, 연결 고리, 근무계획, 역량 평가 점수를 삭제할까요?\n(구성원 명단과 가입 계정은 유지되며, 삭제 전 자동 DB 백업이 저장됩니다)')) return;
    if (!confirm('정말 깨끗한 실운영 상태로 초기화할까요? 이 작업은 실행 전 backups/ 폴더에 pre-reset 백업을 남깁니다.')) return;
    const r = await api('/api/admin/clear-business-data', { method: 'POST', body: {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '업무 데이터 초기화 실패', 'err'); return; }
    invalidateAllCaches();
    render();
    showToast('업무 데이터를 깨끗하게 초기화했습니다. (구성원·계정 유지)', 'ok');
  }

  async function seedSampleDataAction() {
    if (!isPL()) return;
    if (!confirm('6명(서종학, 박정수, 이정식, 이지민, 정영석, 최은혁)의 임의 예시 데이터(목표·과제·업무일지·근무계획·연결망·역량평가)를 채울까요?\n실행 전 backups/ 폴더에 pre-seed 백업이 자동 저장됩니다.')) return;
    const r = await api('/api/admin/seed-sample-data', { method: 'POST', body: {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '예시 데이터 채우기 실패', 'err'); return; }
    if (Array.isArray(loginPeople)) {
      loginPeople = [core.DEFAULT_ADMIN, ...core.DEFAULT_MEMBERS];
    }
    invalidateAllCaches();
    render();
    showToast('6명의 예시 업무·근무계획 데이터를 생성했습니다.', 'ok');
  }

  function triggerRestoreFile() {
    if ($('restoreFileInput')) $('restoreFileInput').click();
  }

  async function handleRestoreFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (!confirm(`'${file.name}' 백업 파일로 SQLite DB를 복원할까요?\n복원 직전 상태는 pre-restore 백업으로 자동 보관됩니다.`)) return;
    try {
      const parsed = JSON.parse(await file.text());
      const r = await api('/api/restore', { method: 'POST', body: parsed });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || '복원 실패', 'err'); return; }
      invalidateAllCaches();
      render();
      showToast('백업 파일로부터 DB를 복원했습니다.', 'ok');
    } catch (e) {
      showToast('올바른 JSON 백업 파일이 아닙니다.', 'err');
    }
  }

  async function downloadFrom(reqPath, fallbackName) {
    const r = await api(reqPath);
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      showToast(j.error || '다운로드 실패', 'err');
      return;
    }
    const blob = await r.blob();
    const cd = r.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="([^"]+)"/);
    const name = m ? decodeURIComponent(m[1]) : fallbackName;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 500);
  }

  function copyBookmarkUrl() {
    const url = (typeof location !== 'undefined' && location.href) ? location.href.split('#')[0] : 'http://127.0.0.1:8787';
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).then(() => {
        showToast('접속 주소를 클립보드에 복사했습니다.', 'ok');
      }).catch(() => {
        showToast('주소 복사 권한이 없어 직접 복사해 주세요.', 'warn');
      });
    } else {
      const inp = $('bookmarkUrlInput');
      if (inp && typeof inp.select === 'function') {
        inp.select();
        try { document.execCommand('copy'); showToast('접속 주소를 복사했습니다.', 'ok'); } catch (e) { /* 무시 */ }
      }
    }
  }

  /**
   * 브라우저 즐겨찾기(북마크) 등록 안내 모달을 열고 현재 주소를 쉽게 복사할 수 있게 한다.
   */
  function openBookmarkGuide() {
    const url = (typeof location !== 'undefined' && location.href) ? location.href.split('#')[0] : 'http://127.0.0.1:8787';
    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
    const keyCombo = isMac ? '⌘ + D' : 'Ctrl + D';
    const barCombo = isMac ? '⌘ + Shift + B' : 'Ctrl + Shift + B';
    const bodyHtml = `
      <div style="display:flex;align-items:center;gap:14px;padding:12px 14px;background:#f7f9fd;border:1px solid var(--line);border-radius:12px;margin-bottom:14px">
        <img src="./assets/favicon.svg" alt="검사운영 파트 로고" style="width:44px;height:44px;border-radius:10px;flex-shrink:0;box-shadow:0 4px 12px rgba(29,78,216,.2)" />
        <div>
          <div style="font-size:15px;font-weight:800;color:var(--ink)">검사운영 파트 업무관리</div>
          <div class="small-note" style="margin-top:2px">전용 로고와 함께 브라우저 즐겨찾기에 바로 등록할 수 있습니다.</div>
        </div>
      </div>
      <div class="notice" style="margin:0 0 12px;line-height:1.7">
        <b>① 원클릭 즐겨찾기 등록:</b> 지금 키보드에서 <span class="kbd-chip">${keyCombo}</span> 를 누르고 <b>[완료]</b>를 클릭하세요.<br>
        <b>② 즐겨찾기 바 항상 표시:</b> <span class="kbd-chip">${barCombo}</span> 를 누르면 상단에 고정됩니다.
      </div>
      <div class="form-item">
        <label>현재 접속 주소 (동료 공유 · 수동 북마크용)</label>
        <div style="display:flex;gap:8px">
          <input id="bookmarkUrlInput" class="field" value="${esc(url)}" readonly onclick="this.select()" />
          <button type="button" class="btn secondary" onclick="copyBookmarkUrl()">주소 복사</button>
        </div>
      </div>`;
    openModal('★ 즐겨찾기 등록 안내', bodyHtml, null, { hideSave: true });
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).catch(() => {});
    }
  }

  function exportMine() { downloadFrom('/api/my-data', 'smartwork-my-data.json'); }
  function exportData() { downloadFrom('/api/backup', 'smart-work-backup.json'); }
  function downloadDailyBackup(file) { downloadFrom('/api/backups/' + encodeURIComponent(file), file); }
  function downloadLiveDb() { downloadFrom('/api/db-download', 'smartwork-' + core.todayISO() + '.db'); }

  async function loadDbInfo() {
    const box = $('dbInfoBox');
    if (!box) return;
    const r = await api('/api/db-info');
    if (!r.ok) { box.textContent = 'DB 저장 현황을 불러오지 못했습니다.'; return; }
    const d = await r.json();
    const c = d.counts || {};
    const sizeKb = Math.max(1, Math.round((Number(d.fileSize) || 0) / 1024));
    const logs = d.recentActivity || [];
    const lanHtml = Array.isArray(d.lanUrls) && d.lanUrls.length
      ? `<div style="margin:6px 0 10px">동료 PC 공유 주소: ${d.lanUrls.map(u => `<span class="lan-chip">${esc(u)}</span>`).join('')}</div>`
      : '';
    box.innerHTML = `<div class="small-note">파일: <b>${esc(d.dbFile)}</b> (${sizeKb} KB) · 활성 세션 ${c.sessions || 0}건</div>
      ${lanHtml}
      <div class="db-stats">
        <div class="db-stat-box"><small>구성원 / 가입계정</small><b>${c.members || 0} / ${c.accounts || 0}</b></div>
        <div class="db-stat-box"><small>연간 KPI</small><b>${c.goals || 0}건</b></div>
        <div class="db-stat-box"><small>세부 과제 / 연결고리</small><b>${c.tasks || 0} / ${c.links || 0}</b></div>
        <div class="db-stat-box"><small>주간업무 / 근무계획</small><b>${c.weeklyPlans || 0} / ${c.schedules || 0}건</b></div>
        <div class="db-stat-box"><small>업무기록 / 활동이력</small><b>${c.logs || 0} / ${c.activityLogs || 0}</b></div>
      </div>
      <h4 style="margin:14px 0 6px;color:var(--ink)">최근 DB 영구 기록 이력 (최근 20건)</h4>
      <div class="table-wrap"><table><thead><tr><th>시각</th><th>사용자</th><th>작업</th><th>내용</th></tr></thead>
        <tbody>${logs.length ? logs.map(l => `<tr>
          <td class="nowrap">${esc((l.createdAt || '').replace('T', ' ').slice(0, 19))}</td>
          <td><b>${esc(l.actor)}</b></td>
          <td><span class="pill">${esc(l.action)}</span></td>
          <td>${esc(l.summary)}</td>
        </tr>`).join('') : '<tr><td colspan="4" class="empty">아직 기록된 활동 이력이 없습니다.</td></tr>'}</tbody>
      </table></div>`;
  }

  // ===== PL 전용: 성과 평가 (분기 · 연말 종합) =====
  function renderPerformanceChart(d) {
    const rows = (d && d.rows) || [];
    if (!rows.length) return '';
    const w = d.weights || { goal: 40, exec: 25, comp: 25, work: 10 };
    const wSum = Math.max(1, w.goal + w.exec + w.comp + w.work);
    const isAnnual = !!d.isAnnual;
    const sorted = rows.slice().sort((a, b) => (Number(b.finalScore) || 0) - (Number(a.finalScore) || 0));
    const gradeColor = g => (g === 'S' ? '#10b981' : (g === 'A' ? '#2563eb' : (g === 'B' ? '#f59e0b' : '#ef4444')));

    const legendHtml = isAnnual
      ? `<div class="legend" style="margin:0;font-size:11.5px">
          <span><i style="background:#10b981"></i>S (90↑)</span>
          <span><i style="background:#2563eb"></i>A (80↑)</span>
          <span><i style="background:#f59e0b"></i>B (70↑)</span>
          <span><i style="background:#ef4444"></i>C (70 미만)</span>
        </div>`
      : `<div class="legend" style="margin:0;font-size:11.5px">
          <span><i style="background:#3b82f6"></i>목표·A-Cost (${w.goal}%)</span>
          <span><i style="background:#10b981"></i>주간 실행 (${w.exec}%)</span>
          <span><i style="background:#8b5cf6"></i>역량·자격 (${w.comp}%)</span>
          <span><i style="background:#f59e0b"></i>근무 성실 (${w.work}%)</span>
        </div>`;

    const barsHtml = sorted.map((r, idx) => {
      const score = Math.max(0, Math.min(100, Number(r.finalScore) || 0));
      let segsHtml = '';
      if (isAnnual) {
        segsHtml = `<div class="perf-bar-seg" style="width:${score}%;background:${gradeColor(r.grade)}" title="${esc(r.memberName)} 연간 종합 ${score.toFixed(1)}점"></div>`;
      } else {
        const pGoal = Math.max(0, (Number(r.goalScore) || 0) * w.goal / wSum);
        const pExec = Math.max(0, (Number(r.execScore) || 0) * w.exec / wSum);
        const pComp = Math.max(0, (Number(r.compScore) || 0) * w.comp / wSum);
        const pWork = Math.max(0, (Number(r.workScore) || 0) * w.work / wSum);
        const adj = Number(r.plAdjust) || 0;
        segsHtml = `
          ${pGoal > 0 ? `<div class="perf-bar-seg" style="width:${pGoal.toFixed(2)}%;background:#3b82f6" title="목표·A-Cost 기여: ${pGoal.toFixed(1)}점"></div>` : ''}
          ${pExec > 0 ? `<div class="perf-bar-seg" style="width:${pExec.toFixed(2)}%;background:#10b981" title="주간 실행 기여: ${pExec.toFixed(1)}점"></div>` : ''}
          ${pComp > 0 ? `<div class="perf-bar-seg" style="width:${pComp.toFixed(2)}%;background:#8b5cf6" title="역량·자격 기여: ${pComp.toFixed(1)}점"></div>` : ''}
          ${pWork > 0 ? `<div class="perf-bar-seg" style="width:${pWork.toFixed(2)}%;background:#f59e0b" title="근무 성실 기여: ${pWork.toFixed(1)}점"></div>` : ''}
          ${adj > 0 ? `<div class="perf-bar-seg" style="width:${Math.min(10, adj).toFixed(2)}%;background:#0f172a" title="PL 정성 가점: +${adj.toFixed(1)}점"></div>` : ''}`;
      }
      const adjBadge = (!isAnnual && Number(r.plAdjust))
        ? `<span class="pill" style="font-size:10px;padding:1px 5px;background:${r.plAdjust > 0 ? '#e8f7f1' : '#ffebed'};color:${r.plAdjust > 0 ? '#117a59' : '#b8323e'}">${r.plAdjust > 0 ? '+' : ''}${r.plAdjust}</span>`
        : '';
      return `<div class="perf-chart-row">
        <div class="perf-chart-name"><span class="perf-rank">${idx + 1}</span><b>${esc(r.memberName)}</b></div>
        <div class="perf-bar-track">
          <div class="perf-ref-line" style="left:70%" title="B 등급 기준 (70점)"></div>
          <div class="perf-ref-line" style="left:80%" title="A 등급 기준 (80점)"></div>
          <div class="perf-ref-line is-s" style="left:90%" title="S 등급 기준 (90점)"></div>
          <div class="perf-bar-stack">${segsHtml}</div>
        </div>
        <div class="perf-chart-val">
          <b style="color:${gradeColor(r.grade)};font-size:14px">${score.toFixed(1)}</b>
          ${adjBadge}
          <span class="status ${r.grade === 'S' ? 's-good' : (r.grade === 'A' ? 's-blue' : (r.grade === 'B' ? 's-warn' : 's-bad'))}" style="font-weight:800;min-width:24px;text-align:center;padding:1px 6px">${esc(r.grade || '-')}</span>
        </div>
      </div>`;
    }).join('');

    return `<div class="card" style="margin-bottom:10px;padding:14px 16px">
      <div class="section-title" style="margin-bottom:12px">
        <span>구성원별 성과 비교 <span class="section-meta">${esc(d.quarter)} · 높은 점수순 정렬 · 기준선 70(B) / 80(A) / 90(S)</span></span>
        ${legendHtml}
      </div>
      <div class="perf-chart-list">
        <div class="perf-chart-scale">
          <div></div>
          <div class="perf-scale-track">
            <span style="left:0%">0</span>
            <span style="left:50%">50</span>
            <span style="left:70%;color:#b45309;font-weight:700">70 (B)</span>
            <span style="left:80%;color:#1d4ed8;font-weight:700">80 (A)</span>
            <span style="left:90%;color:#047857;font-weight:800">90 (S)</span>
            <span style="left:100%">100</span>
          </div>
          <div></div>
        </div>
        ${barsHtml}
      </div>
    </div>`;
  }

  function renderPerformanceContent(d) {
    if (!d) return '<div class="card"><div class="empty">성과 평가 데이터를 불러오는 중...</div></div>';
    const w = d.weights || { goal: 40, exec: 25, comp: 25, work: 10 };
    const wSum = w.goal + w.exec + w.comp + w.work;
    const isAnnual = !!d.isAnnual;
    const gradeBadge = g => {
      const cls = g === 'S' ? 's-good' : (g === 'A' ? 's-blue' : (g === 'B' ? 's-warn' : 's-bad'));
      return `<span class="status ${cls}" style="font-weight:800;min-width:28px;text-align:center">${esc(g || '-')}</span>`;
    };

    const qOptions = [
      ...(d.quarters || []).map(q => `<option value="${esc(q)}" ${d.quarter === q ? 'selected' : ''}>${esc(q)} (분기 평가)</option>`),
      ...(d.years || []).map(y => `<option value="${esc(y)}-ALL" ${d.quarter === (y + '-ALL') ? 'selected' : ''}>★ ${esc(y)}년 연말 종합 (Q1~Q4)</option>`)
    ].join('');

    const toolbarHtml = `
      <div class="card" style="margin-bottom:10px;padding:10px 14px">
        <div class="toolbar">
          <select class="field" style="max-width:210px;font-weight:700" onchange="setPerfQuarter(this.value)">${qOptions}</select>
          ${isAnnual
            ? `<span class="pill" style="background:#edf2ff;color:#2854d6">Q1~Q4 분기 종합 평균</span>`
            : (d.isFinalized
                ? `<span class="status s-good">분기 확정 완료</span>`
                : `<span class="status s-warn">작성 / 조정 중</span>`)}
          <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
            ${!isAnnual ? `<button class="btn light small" onclick="savePerformanceAction(null)">임시 저장</button>` : ''}
            ${!isAnnual
              ? (d.isFinalized
                  ? `<button class="btn light small" onclick="savePerformanceAction(false)">확정 해제</button>`
                  : `<button class="btn small" onclick="savePerformanceAction(true)">분기 확정</button>`)
              : ''}
            <button class="btn light small" onclick="exportPerformanceCsv()">CSV</button>
            <button class="btn light small" onclick="printCurrentPage()">인쇄 / PDF</button>
          </div>
        </div>
      </div>`;

    const weightsHtml = `
      <div class="card" style="margin-bottom:10px;padding:10px 14px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12.5px">
            <b>평가 가중치 (%)</b>
            <label>27년 목표·A-Cost <input type="number" id="pwGoal" class="field" style="width:62px;display:inline-block;padding:4px 6px" min="0" max="100" value="${w.goal}"></label>
            <label>주간 실행력 <input type="number" id="pwExec" class="field" style="width:62px;display:inline-block;padding:4px 6px" min="0" max="100" value="${w.exec}"></label>
            <label>기술역량·자격 <input type="number" id="pwComp" class="field" style="width:62px;display:inline-block;padding:4px 6px" min="0" max="100" value="${w.comp}"></label>
            <label>근무 성실도 <input type="number" id="pwWork" class="field" style="width:62px;display:inline-block;padding:4px 6px" min="0" max="100" value="${w.work}"></label>
            <span class="pill" style="background:${wSum === 100 ? '#e8f7f1' : '#fff4e5'};color:${wSum === 100 ? '#117a59' : '#b45309'}">합계 ${wSum}%</span>
          </div>
          <button class="btn light small" onclick="savePerformanceWeightsAction()">가중치 적용</button>
        </div>
      </div>`;

    if (isAnnual) {
      const rowsHtml = (d.rows || []).map(r => {
        const qs = r.quarterScores || {};
        const fmtQ = v => (v === null || v === undefined ? '<span class="muted">-</span>' : `<b>${Number(v).toFixed(1)}</b>`);
        return `<tr>
          <td><b>${esc(r.memberName)}</b></td>
          <td style="text-align:center">${fmtQ(qs.Q1)}</td>
          <td style="text-align:center">${fmtQ(qs.Q2)}</td>
          <td style="text-align:center">${fmtQ(qs.Q3)}</td>
          <td style="text-align:center">${fmtQ(qs.Q4)}</td>
          <td style="text-align:center">${r.countedQuarters}분기</td>
          <td style="text-align:center;font-size:14px"><b style="color:var(--blue)">${Number(r.finalScore || 0).toFixed(1)}점</b></td>
          <td style="text-align:center">${gradeBadge(r.grade)}</td>
        </tr>`;
      }).join('');
      return `${toolbarHtml}${weightsHtml}${renderPerformanceChart(d)}
        <div class="card">
          <div class="section-title">
            <span>${esc(d.year)}년 연말 종합 평가표 <span class="section-meta">등급 기준: S(90↑) · A(80↑) · B(70↑) · C(70 미만)</span></span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr>
                <th>구성원</th><th style="text-align:center">Q1</th><th style="text-align:center">Q2</th><th style="text-align:center">Q3</th><th style="text-align:center">Q4</th>
                <th style="text-align:center">반영 분기</th><th style="text-align:center">연간 종합</th><th style="text-align:center">추천 등급</th>
              </tr></thead>
              <tbody>${rowsHtml || '<tr><td colspan="8" class="empty">표시할 구성원이 없습니다.</td></tr>'}</tbody>
            </table>
          </div>
        </div>`;
    }

    const rowsHtml = (d.rows || []).map((r, idx) => `<tr>
      <td><b>${esc(r.memberName)}</b></td>
      <td style="text-align:center"><b>${r.goalScore.toFixed(1)}</b><div class="small-note">${esc(r.goalDetail)}</div></td>
      <td style="text-align:center"><b>${r.execScore.toFixed(1)}</b><div class="small-note">${esc(r.execDetail)}</div></td>
      <td style="text-align:center"><b>${r.compScore.toFixed(1)}</b><div class="small-note">${esc(r.compDetail)}</div></td>
      <td style="text-align:center"><b>${r.workScore.toFixed(1)}</b><div class="small-note">${esc(r.workDetail)}</div></td>
      <td style="text-align:center"><b>${r.autoScore.toFixed(1)}</b></td>
      <td style="text-align:center">
        <input type="number" step="0.5" min="-10" max="10" class="field perf-adj-input" data-idx="${idx}" data-name="${esc(r.memberName)}" style="width:70px;text-align:center;padding:4px 6px" value="${r.plAdjust}" ${d.isFinalized ? 'disabled' : ''}>
      </td>
      <td style="text-align:center;font-size:14px"><b style="color:var(--blue)">${r.finalScore.toFixed(1)}점</b></td>
      <td style="text-align:center">${gradeBadge(r.grade)}</td>
      <td style="min-width:190px">
        <input type="text" class="field perf-comment-input" data-idx="${idx}" data-name="${esc(r.memberName)}" placeholder="면담/정성 코멘트 입력" value="${esc(r.plComment || '')}" ${d.isFinalized ? 'disabled' : ''} style="padding:5px 8px;font-size:12px">
      </td>
    </tr>`).join('');

    return `${toolbarHtml}${weightsHtml}${renderPerformanceChart(d)}
      <div class="card">
        <div class="section-title">
          <span>${esc(d.quarter)} 분기 성과 평가표 <span class="section-meta">4개 지표 자동 산출 + PL 정성 조정(±10점) · S(90↑)/A(80↑)/B(70↑)/C</span></span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>구성원</th>
              <th style="text-align:center">목표·A-Cost (${w.goal}%)</th>
              <th style="text-align:center">주간 실행 (${w.exec}%)</th>
              <th style="text-align:center">역량·자격 (${w.comp}%)</th>
              <th style="text-align:center">근무 성실 (${w.work}%)</th>
              <th style="text-align:center">자동 점수</th>
              <th style="text-align:center">PL 조정(±10)</th>
              <th style="text-align:center">최종 점수</th>
              <th style="text-align:center">등급</th>
              <th>PL 면담 코멘트</th>
            </tr></thead>
            <tbody>${rowsHtml || '<tr><td colspan="10" class="empty">표시할 구성원이 없습니다.</td></tr>'}</tbody>
          </table>
        </div>
      </div>`;
  }

  async function loadPerformance() {
    const box = $('perfBody');
    if (!box) return;
    if (!isPL()) {
      box.innerHTML = '<div class="card"><div class="empty">성과 평가는 PL 전용 메뉴입니다.</div></div>';
      return;
    }
    try {
      const r = await api(`/api/performance?quarter=${encodeURIComponent(perfQuarter)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'load');
      perfCache = j;
      if (page === 'performance' && $('perfBody')) {
        $('perfBody').innerHTML = renderPerformanceContent(perfCache);
      }
    } catch (e) {
      if ($('perfBody')) $('perfBody').innerHTML = `<div class="card"><div class="empty">${esc((e && e.message) || '성과 평가 데이터를 불러오지 못했습니다.')}</div></div>`;
    }
  }

  function performance() {
    if (!isPL()) {
      return '<div class="card"><div class="empty">성과 평가는 PL 전용 메뉴입니다.</div></div>';
    }
    setTimeout(loadPerformance, 0);
    return `<div id="perfBody">${perfCache ? renderPerformanceContent(perfCache) : '<div class="card"><div class="empty">성과 평가 데이터를 불러오는 중...</div></div>'}</div>`;
  }

  function readPerfWeightsFromDom() {
    return {
      goal: Number($('pwGoal') ? $('pwGoal').value : 40) || 0,
      exec: Number($('pwExec') ? $('pwExec').value : 25) || 0,
      comp: Number($('pwComp') ? $('pwComp').value : 25) || 0,
      work: Number($('pwWork') ? $('pwWork').value : 10) || 0
    };
  }

  async function savePerformanceWeightsAction() {
    const weights = readPerfWeightsFromDom();
    const sum = weights.goal + weights.exec + weights.comp + weights.work;
    if (sum <= 0) { showToast('가중치 합계는 0보다 커야 합니다.', 'warn'); return; }
    const r = await api('/api/performance/save', { method: 'POST', body: { weights } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '가중치 저장 실패', 'err'); return; }
    perfCache = null;
    showToast(`가중치를 적용했습니다. (합계 ${sum}%)`, 'ok');
    loadPerformance();
  }

  async function savePerformanceAction(finalizeFlag) {
    if (!perfCache || perfCache.isAnnual) return;
    const adjInputs = document.querySelectorAll('.perf-adj-input');
    const cmtInputs = document.querySelectorAll('.perf-comment-input');
    const entries = (perfCache.rows || []).map((r, idx) => {
      const adjEl = adjInputs[idx];
      const cmtEl = cmtInputs[idx];
      return {
        memberName: r.memberName,
        plAdjust: adjEl ? Number(adjEl.value || 0) : r.plAdjust,
        plComment: cmtEl ? cmtEl.value : r.plComment,
        isFinalized: r.isFinalized
      };
    });
    const weights = readPerfWeightsFromDom();
    const r = await api('/api/performance/save', {
      method: 'POST',
      body: { quarter: perfCache.quarter, weights, entries, finalize: finalizeFlag }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '저장 실패', 'err'); return; }
    perfCache = null;
    const msg = finalizeFlag === true ? `${perfQuarter} 성과 평가를 확정했습니다.`
      : (finalizeFlag === false ? `${perfQuarter} 확정을 해제했습니다.` : `${perfQuarter} 성과 평가를 저장했습니다.`);
    showToast(msg, 'ok');
    loadPerformance();
  }

  function exportPerformanceCsv() {
    if (!perfCache) return;
    if (perfCache.isAnnual) {
      const headers = ['구성원', 'Q1', 'Q2', 'Q3', 'Q4', '반영분기', '연간종합', '추천등급'];
      const rows = (perfCache.rows || []).map(r => {
        const q = r.quarterScores || {};
        return [r.memberName, q.Q1 ?? '-', q.Q2 ?? '-', q.Q3 ?? '-', q.Q4 ?? '-', r.countedQuarters, r.finalScore, r.grade];
      });
      downloadCsv(`성과평가_${perfCache.year}_연말종합.csv`, headers, rows);
      return;
    }
    const headers = ['분기', '구성원', '목표·A-Cost', '주간실행', '역량·자격', '근무성실', '자동점수', 'PL조정', '최종점수', '등급', 'PL코멘트'];
    const rows = (perfCache.rows || []).map(r => [
      perfCache.quarter, r.memberName, r.goalScore, r.execScore, r.compScore, r.workScore,
      r.autoScore, r.plAdjust, r.finalScore, r.grade, r.plComment || ''
    ]);
    downloadCsv(`성과평가_${perfCache.quarter}.csv`, headers, rows);
  }

  // ===== 렌더링 & 로그인 =====
  function render() {
    initUser();
    const crumbs = {
      dashboard: '대시보드',
      roadmap: '27년 목표',
      competency: '기술 역량',
      performance: '성과 평가',
      schedule: '근무 계획/실적',
      weekly: '업무 계획/실적',
      history: '업무 히스토리',
      graph: '과제 연결망',
      settings: '설정'
    };
    const pages = { dashboard, schedule, weekly, history, roadmap, graph, competency, performance, settings };
    $('crumb').textContent = crumbs[page] || '대시보드';
    if ($('topTodayBadge')) $('topTodayBadge').innerHTML = formatTodayBadgeHtml();
    $('appContent').innerHTML = (pages[page] || dashboard)();
  }

  let registeredNamesSet = new Set();
  let unregisteredNamesList = [];
  let authTab = 'login';

  function renderAuthSelectors() {
    const sel = $('loginName');
    if (sel) {
      sel.innerHTML = loginPeople.map(n => {
        const regMark = registeredNamesSet.size ? (registeredNamesSet.has(n) ? '' : ' (미가입)') : '';
        return `<option value="${esc(n)}">${esc(n + regMark)}</option>`;
      }).join('');
    }
    const regSel = $('regExistingName');
    if (regSel) {
      if (unregisteredNamesList.length) {
        regSel.innerHTML = unregisteredNamesList.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      } else {
        regSel.innerHTML = '<option value="">미가입 인원 없음 (새 이름으로 가입 선택)</option>';
      }
    }
  }

  function switchAuthTab(tab) {
    authTab = tab === 'register' ? 'register' : 'login';
    if ($('tabLogin')) $('tabLogin').classList.toggle('active', authTab === 'login');
    if ($('tabRegister')) $('tabRegister').classList.toggle('active', authTab === 'register');
    if ($('loginPanel')) $('loginPanel').classList.toggle('hidden', authTab !== 'login');
    if ($('registerPanel')) $('registerPanel').classList.toggle('hidden', authTab !== 'register');
    if ($('loginErr')) $('loginErr').textContent = '';
    if (authTab === 'register') toggleRegMode();
  }

  function toggleRegMode() {
    const mode = $('regMode') ? $('regMode').value : 'existing';
    const useExisting = mode === 'existing' && unregisteredNamesList.length > 0;
    if (mode === 'existing' && !unregisteredNamesList.length && $('regMode')) {
      $('regMode').value = 'new';
    }
    if ($('regExistingWrap')) $('regExistingWrap').classList.toggle('hidden', !useExisting);
    if ($('regNewWrap')) $('regNewWrap').classList.toggle('hidden', useExisting);
  }

  function showServerOfflineGuide() {
    if ($('serverOfflinePanel')) $('serverOfflinePanel').classList.remove('hidden');
    if ($('authTabs')) $('authTabs').classList.add('hidden');
    if ($('loginPanel')) $('loginPanel').classList.add('hidden');
    if ($('registerPanel')) $('registerPanel').classList.add('hidden');
    if ($('loginErr')) $('loginErr').textContent = '';
    const isLocalFile = typeof location !== 'undefined' && location.protocol === 'file:';
    if ($('offlineMsg')) {
      $('offlineMsg').innerHTML = isLocalFile
        ? '<code>index.html</code> 파일을 직접 열면 SQLite DB에 저장할 수 없습니다.<br>폴더의 <code>start.bat</code> 또는 <code>start-bg.vbs</code>를 실행한 뒤 <code>http://127.0.0.1:8787</code> 으로 접속해 주세요.'
        : 'PL PC에서 <code>start.bat</code> 또는 <code>start-bg.vbs</code> 서버가 실행 중인지 확인한 뒤 아래 버튼을 눌러 주세요.';
    }
  }

  function hideServerOfflineGuide() {
    if ($('serverOfflinePanel')) $('serverOfflinePanel').classList.add('hidden');
    if ($('authTabs')) $('authTabs').classList.remove('hidden');
    switchAuthTab(authTab);
  }

  function refreshLoginForm() {
    const selName = $('loginName') ? $('loginName').value : '';
    const isUnreg = !needsSetup && registeredNamesSet.size > 0 && !registeredNamesSet.has(selName);
    $('loginPwWrap').classList.toggle('hidden', needsSetup);
    $('loginSetWrap').classList.toggle('hidden', !needsSetup);
    if ($('loginUnregHint')) $('loginUnregHint').classList.toggle('hidden', !isUnreg);
    $('loginBtn').textContent = needsSetup ? '관리자 비밀번호 설정하고 시작' : '로그인';
    $('loginErr').textContent = '';
  }

  function enterApp(name) {
    currentUser = name === adminUser ? 'PL' : name;
    $('loginBack').style.display = 'none';
    page = 'dashboard';
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === 'dashboard'));
    render();
    notifPrevUnread = 0;
    loadNotifications(false);
    if (notifPollTimer && typeof clearInterval === 'function') clearInterval(notifPollTimer);
    if (typeof setInterval === 'function') {
      notifPollTimer = setInterval(() => loadNotifications(true), NOTIF_POLL_INTERVAL_MS);
    }
  }

  let loginEventsBound = false;

  async function initLogin() {
    renderAuthSelectors();
    if (!loginEventsBound) {
      loginEventsBound = true;
      $('loginName').addEventListener('change', refreshLoginForm);
      ['loginPw', 'loginPwNew', 'loginPwConfirm'].forEach(id =>
        $(id).addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); })
      );
      ['regNewName', 'regPw', 'regPwConfirm', 'regCode'].forEach(id => {
        if ($(id)) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') doRegister(); });
      });
    }

    let status = null;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), STATUS_TIMEOUT_MS);
      const r = await fetch('/api/status', { signal: ctl.signal });
      clearTimeout(timer);
      if (r.ok) status = await r.json();
    } catch (e) { /* 서버 미실행 또는 file:// 접속 */ }

    if (!status || typeof status.needsSetup !== 'boolean') {
      showServerOfflineGuide();
      return;
    }

    hideServerOfflineGuide();
    adminUser = status.admin || core.DEFAULT_ADMIN;
    if (Array.isArray(status.people) && status.people.length) {
      loginPeople = status.people;
    }
    registeredNamesSet = new Set(status.registeredNames || []);
    unregisteredNamesList = Array.isArray(status.unregisteredNames) ? status.unregisteredNames : [];
    renderAuthSelectors();

    if ($('regCodeWrap')) $('regCodeWrap').classList.toggle('hidden', !status.requireSignupCode);

    needsSetup = status.needsSetup;
    if (needsSetup) {
      $('loginName').value = adminUser;
      $('loginName').disabled = true;
    } else {
      $('loginName').disabled = false;
    }
    if (authToken && !needsSetup) {
      try {
        const r = await api('/api/dashboard', { skipAuthRedirect: true });
        if (r.ok) {
          const j = await r.json();
          dashCache = j;
          if (Array.isArray(j.people)) loginPeople = j.people;
          enterApp(j.me);
          return;
        }
      } catch (e) { /* 로그인 폼 */ }
    }
    refreshLoginForm();
  }

  function retryServerConnection() {
    if (typeof location !== 'undefined' && location.protocol === 'file:') {
      location.href = 'http://127.0.0.1:8787';
      return;
    }
    initLogin();
  }

  async function doRegister() {
    try {
      const mode = $('regMode') ? $('regMode').value : 'existing';
      const name = mode === 'existing' ? ($('regExistingName').value || '').trim() : ($('regNewName').value || '').trim();
      const role = mode === 'new' && $('regNewRole') ? ($('regNewRole').value || '파트원').trim() : '파트원';
      const p1 = $('regPw').value;
      const p2 = $('regPwConfirm').value;
      const signupCode = $('regCode') ? $('regCode').value : '';

      if (!name) { $('loginErr').textContent = '가입할 이름을 선택하거나 입력해 주세요.'; return; }
      if (p1.length < 4) { $('loginErr').textContent = '비밀번호는 4자 이상으로 정해 주세요.'; return; }
      if (p1 !== p2) { $('loginErr').textContent = '비밀번호 확인이 일치하지 않습니다.'; return; }

      const r = await api('/api/register', {
        method: 'POST',
        body: { name, role, password: p1, signupCode }
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { $('loginErr').textContent = j.error || '회원가입 실패'; return; }

      authToken = j.token;
      sessionStorage.setItem(STORAGE_TOKEN_KEY, authToken);
      if (!loginPeople.includes(j.name)) loginPeople.push(j.name);
      registeredNamesSet.add(j.name);
      unregisteredNamesList = unregisteredNamesList.filter(n => n !== j.name);
      invalidateAllCaches();
      enterApp(j.name);
      showToast(`${j.name} 님 가입이 완료되었습니다.`, 'ok');
    } catch (e) {
      $('loginErr').textContent = '서버에 연결할 수 없습니다. PL PC 서버가 켜져 있는지 확인하세요.';
    }
  }

  async function doLogin() {
    try {
      if (needsSetup) {
        const p1 = $('loginPwNew').value;
        const p2 = $('loginPwConfirm').value;
        if (p1.length < 4) { $('loginErr').textContent = '비밀번호는 4자 이상으로 정해 주세요.'; return; }
        if (p1 !== p2) { $('loginErr').textContent = '비밀번호 확인이 일치하지 않습니다.'; return; }
        const r = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p1 }) });
        const j = await r.json();
        if (!r.ok) { $('loginErr').textContent = j.error || '설정 실패'; return; }
        authToken = j.token;
        sessionStorage.setItem(STORAGE_TOKEN_KEY, authToken);
        needsSetup = false;
        $('loginName').disabled = false;
        enterApp(j.name);
        return;
      }
      const name = $('loginName').value;
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password: $('loginPw').value })
      });
      const j = await r.json();
      if (!r.ok) { $('loginErr').textContent = j.error || '로그인 실패'; return; }
      authToken = j.token;
      sessionStorage.setItem(STORAGE_TOKEN_KEY, authToken);
      enterApp(j.name);
    } catch (e) {
      $('loginErr').textContent = '서버에 연결할 수 없습니다. PL PC 서버가 켜져 있는지 확인하세요.';
    }
  }

  async function logout() {
    if (notifPollTimer && typeof clearInterval === 'function') {
      clearInterval(notifPollTimer);
      notifPollTimer = null;
    }
    notifCache = { items: [], unreadCount: 0 };
    notifPrevUnread = 0;
    try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* 무시 */ }
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    location.reload();
  }

  // ===== 이벤트 바인딩 & 전역 노출 =====
  document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => setPage(b.dataset.page)));
  $('modalClose').onclick = $('modalCancel').onclick = closeModal;
  $('modalSave').onclick = () => { if (modalAction && modalAction()) closeModal(); };
  $('modalBack').addEventListener('click', e => { if (e.target === $('modalBack')) closeModal(); });
  document.addEventListener('click', e => {
    const wrap = $('notifWrap');
    const panel = $('notifPanel');
    if (wrap && panel && panel.classList && !panel.classList.contains('hidden')) {
      if (typeof wrap.contains === 'function' && !wrap.contains(e.target)) {
        panel.classList.add('hidden');
      }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('modalBack') && $('modalBack').classList.contains('show')) closeModal();
  });

  Object.assign(window, {
    setPage,
    render,
    printCurrentPage,
    setDashGranularity: g => { dashGranularity = ['day', 'week', 'month'].includes(g) ? g : 'day'; dashCache = null; render(); },
    setDashHeatMode: m => { dashHeatMode = m === 'part' ? 'part' : 'member'; if (dashCache && $('dashBody')) $('dashBody').innerHTML = renderDashboardContent(dashCache); },
    jumpToWeeklyDate: dateStr => { if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) { wpMode = 'week'; wpAnchor = dateStr; wpMonth = dateStr.slice(0, 7); wpCache = null; setPage('weekly'); } },
    shiftDashAnchor: days => { dashAnchor = core.addDaysISO(dashAnchor, days); dashCache = null; render(); },
    resetDashToday: () => { dashAnchor = core.todayISO(); dashCache = null; render(); },
    openGoalInRoadmap: goalId => { roadGoalFilter = goalId; setPage('roadmap'); },

    setSchMode: m => { schMode = m === 'month' ? 'month' : 'week'; schCache = null; render(); },
    setSchMonth: ym => { if (/^\d{4}-\d{2}$/.test(ym)) { schMonth = ym; schCache = null; render(); } },
    shiftSchWeek: days => { schAnchor = core.addDaysISO(schAnchor, days); schMonth = schAnchor.slice(0, 7); schCache = null; render(); },
    resetSchToday: () => { schAnchor = core.todayISO(); schMonth = schAnchor.slice(0, 7); schCache = null; render(); },
    onScheduleTypeChange,
    onScheduleTimeInput,
    openScheduleCellModal,
    openScheduleModal,
    bulkFillWeekdayWork,
    exportScheduleCsv,

    setWpMode: m => { wpMode = m === 'month' ? 'month' : 'week'; wpCache = null; render(); },
    setWpMonth: ym => { if (/^\d{4}-\d{2}$/.test(ym)) { wpMonth = ym; wpCache = null; render(); } },
    shiftWpWeek: days => { wpAnchor = core.addDaysISO(wpAnchor, days); wpMonth = wpAnchor.slice(0, 7); wpCache = null; render(); },
    resetWpToday: () => { wpAnchor = core.todayISO(); wpMonth = wpAnchor.slice(0, 7); wpCache = null; render(); },
    openWeeklyCellModal,
    openWeeklyModal,
    openAssignWeeklyModal,
    openAssignedWeeklyItem,
    setWpViewMode,
    toggleWpModalFullscreen,
    toggleWpPrevDrawer,
    applyWpPrevDraft,
    copyWpPrevItem,
    copyAllWpPrevPending,
    submitWpComment,
    deleteWpComment,
    toggleNotifPanel,
    openNotificationTarget,
    markAllNotificationsReadAction,
    selectWeeklyPlanItem,
    selectWeeklyDraftNew,
    saveWeeklyPlanDetail,
    wpExecCmd,
    wpApplyHighlight,
    insertWpChecklist,
    insertWpTable,
    addWpTableRow,
    addWpTableCol,
    triggerWpImageUpload,
    pasteWpClipboardImage,
    onWpImageFileSelected,
    toggleWeeklyPlanDone,
    deleteWeeklyPlanItem,
    exportWeeklyCsv,
    openWeeklyReportModal,
    copyWeeklyReportText,
    setPerfQuarter: q => { perfQuarter = q; perfCache = null; loadPerformance(); },
    savePerformanceWeightsAction,
    savePerformanceAction,
    exportPerformanceCsv,
    setHistMember: val => { histMember = val; histMemberInitialized = true; histSubTask = ''; histCache = null; loadHistory(); },
    setHistGoalId: val => { histGoalId = val; histSubTask = ''; histCache = null; loadHistory(); },
    setHistSubTask: val => { histSubTask = val; if (histCache && $('histBody')) $('histBody').innerHTML = renderHistoryContent(histCache); },
    setHistStatus: val => { histStatus = val; histCache = null; loadHistory(); },
    setHistOrder: val => { histOrder = val === 'desc' ? 'desc' : 'asc'; histCache = null; loadHistory(); },
    onHistSearchInput,
    resetHistFilters: () => { histGoalId = ''; histSubTask = ''; histStatus = ''; histSearch = ''; histCache = null; loadHistory(); },
    openHistoryItemInWeekly,

    setRoadYear: val => { roadYear = val; refreshRoadmapBodyOnly(); },
    setRoadGoalFilter: val => { roadGoalFilter = val; refreshRoadmapBodyOnly(); },
    setRoadOwnerFilter: val => { roadOwnerFilter = val; refreshRoadmapBodyOnly(); },
    setRoadStatusFilter: val => { roadStatusFilter = val; refreshRoadmapBodyOnly(); },
    onRoadSearchInput: val => { roadSearch = val; refreshRoadmapBodyOnly(); },
    resetRoadFilters: () => { roadGoalFilter = ''; roadOwnerFilter = ''; roadStatusFilter = ''; roadSearch = ''; render(); },
    exportRoadmapCsv,
    openGoalModal,
    deleteGoalAction,
    openTaskModal,
    quickChangeTaskStatus,
    deleteTaskAction,
    openWorkLogModal,
    deleteWorkLogAction,

    jumpToGraph: rawId => { graphSelectedRawId = rawId; setPage('graph'); },
    focusGraphTask: rawId => { graphSelectedRawId = rawId; if (graphInstance) graphInstance.selectByRawId(rawId); else if (graphCache) renderGraphInspector(graphCache); },
    setGraphGoalFilter: val => { graphGoalFilter = val; loadGraph(); },
    setGraphOwnerFilter: val => { graphOwnerFilter = val; loadGraph(); },
    setGraphCrossOnly: checked => { graphCrossOnly = !!checked; loadGraph(); },
    resetGraphFilters: () => { graphGoalFilter = ''; graphOwnerFilter = ''; graphCrossOnly = false; graphSelectedRawId = null; render(); },
    fitGraphView: () => { if (graphInstance) graphInstance.fitView(); },
    reheatGraph: () => { if (graphInstance) graphInstance.reheat(); },
    openLinkModal,
    deleteLinkAction,

    setCompTarget: val => { compTarget = val; if (compCache && $('compBody')) $('compBody').innerHTML = renderCompetencyContent(compCache); },
    setCompQuarter: val => { if (core.isValidQuarterStr(val)) { compQuarter = val; compCache = null; render(); } },
    toggleCompShowPrev: checked => { compShowPrev = !!checked; if (compCache && $('compBody')) $('compBody').innerHTML = renderCompetencyContent(compCache); },
    toggleCompQuarterLock,
    openCompetencyGuideModal,
    onEvalSliderInput: (i, val) => { if ($('evalVal' + i)) $('evalVal' + i).textContent = val; },
    toggleEvalTarget,
    onEvalTargetChange,
    syncEvalSliders,
    saveCompetency,
    openProfileEditor,
    exportCompetencyCsv,

    openChangePasswordModal,
    setAccount,
    addMemberAction,
    renameMemberPrompt,
    removeMemberPrompt,
    clearBusinessDataAction,
    seedSampleDataAction,
    triggerRestoreFile,
    handleRestoreFile,
    openBookmarkGuide,
    copyBookmarkUrl,
    exportMine,
    exportData,
    downloadDailyBackup,
    downloadLiveDb,

    retryServerConnection,
    switchAuthTab,
    toggleRegMode,
    doRegister,
    doLogin,
    logout
  });

  initLogin();
}());
