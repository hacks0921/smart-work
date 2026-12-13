(function () {
  'use strict';

  const core = window.SmartWorkCore;
  const demo = window.SmartWorkDemo.createDemoAdapter();

  const STORAGE_TOKEN_KEY = 'smartwork_token';
  const SAVE_DEBOUNCE_MS = 250;
  const STATUS_TIMEOUT_MS = 4000;
  const TOAST_DURATION_MS = 3200;

  let data = core.buildSeedApp();
  let loginPeople = core.getPeople(data);
  let currentUser = 'PL';
  let page = 'dashboard';
  let selectedPeriod = '이번 달';
  let modalAction = null;
  let teamTab = 'all';
  let weekOffset = 0;
  let weeklyCache = null;
  let planSummaryCache = null;

  let prWeekOffset = 0;
  let prCache = null;
  let prOwnerFilter = '';
  let prSearch = '';
  let prCatFilter = '';
  let prMonth = '';
  let prRollupMode = 'month'; // 'month' | 'quarter'
  let prMonthlyCache = null;
  let prEditImages = [];
  let prEditTable = null;

  let taskSearch = '';
  let taskStatusFilter = '';
  let taskCategoryFilter = '';
  let achSearch = '';

  let demoMode = false;
  let needsSetup = false;
  let authToken = sessionStorage.getItem(STORAGE_TOKEN_KEY) || '';
  let saveTimer = null;
  let saveDirty = false;
  let pendingDeletes = { tasks: [], logs: [], achievements: [] };
  const imgUrlCache = new Map();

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
    setTimeout(() => {
      el.remove();
    }, TOAST_DURATION_MS);
  }

  function adminName() {
    return core.getAdmin(data);
  }

  function isPL() {
    return currentUser === 'PL';
  }

  function competencyPerson() {
    return isPL() ? adminName() : currentUser;
  }

  function competencyPeople() {
    return core.getPeople(data);
  }

  function avatarName(n) {
    return n === 'PL' ? 'PL' : String(n || '').slice(0, 1);
  }

  function statusClass(s) {
    return s === '완료' ? 's-good' : s === '보류' ? 's-warn' : s === '지연' ? 's-bad' : 's-blue';
  }

  function invalidateCaches() {
    planSummaryCache = null;
    prCache = null;
    prMonthlyCache = null;
    weeklyCache = null;
  }

  function handleSessionExpired() {
    authToken = '';
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    saveDirty = false;
    clearTimeout(saveTimer);
    if ($('loginBack')) {
      $('loginBack').style.display = 'flex';
      if ($('loginPw')) $('loginPw').value = '';
      if ($('loginErr')) $('loginErr').textContent = '세션이 만료되었습니다. 다시 로그인해 주세요.';
    }
    showToast('세션이 만료되어 로그인 화면으로 이동했습니다.', 'warn');
  }

  async function api(reqPath, opts) {
    const o = opts || {};
    if (demoMode) return demo.api(reqPath, o);

    const headers = {};
    if (authToken) headers.Authorization = 'Bearer ' + authToken;
    const fetchOpts = { method: o.method || 'GET', headers };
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

  function save() {
    saveDirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushData, SAVE_DEBOUNCE_MS);
  }

  async function flushSave() {
    if (!saveDirty) return;
    clearTimeout(saveTimer);
    await pushData();
  }

  async function pushData() {
    const snapshotDeletes = {
      tasks: pendingDeletes.tasks.slice(),
      logs: pendingDeletes.logs.slice(),
      achievements: pendingDeletes.achievements.slice()
    };
    try {
      const r = await api('/api/data', {
        method: 'POST',
        body: { data, deletedIds: snapshotDeletes }
      });
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        showToast('저장 거부: ' + (e.error || r.status) + ' · 최신 데이터를 다시 불러옵니다.', 'err');
        await loadData();
        render();
        return;
      }
      saveDirty = false;
      pendingDeletes = { tasks: [], logs: [], achievements: [] };
      weeklyCache = null;
    } catch (err) {
      showToast('서버에 연결할 수 없습니다. PL PC 서버 상태를 확인하세요.', 'err');
    }
  }

  async function loadData() {
    const r = await api('/api/data');
    if (r.ok) {
      const j = await r.json();
      data = core.ensureAppShape(j.data);
      loginPeople = core.getPeople(data);
    }
  }

  window.addEventListener('beforeunload', e => {
    if (saveDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ===== 인증 헤더 기반 이미지 로더 & 라이트박스 =====
  async function resolveAuthImgUrl(file) {
    if (demoMode) {
      const url = demo.getImageDataUrl(file);
      if (url) return url;
    }
    if (imgUrlCache.has(file)) return imgUrlCache.get(file);
    const r = await api('/uploads/' + encodeURIComponent(file));
    if (!r.ok) throw new Error('이미지 조회 실패');
    const blob = await r.blob();
    const objUrl = URL.createObjectURL(blob);
    imgUrlCache.set(file, objUrl);
    return objUrl;
  }

  function loadAuthImages(root) {
    const container = root || document;
    const imgs = container.querySelectorAll('img[data-auth-file]');
    imgs.forEach(async img => {
      const file = img.getAttribute('data-auth-file');
      if (!file || img.dataset.loaded === '1') return;
      img.dataset.loaded = '1';
      try {
        const url = await resolveAuthImgUrl(file);
        img.src = url;
      } catch (e) {
        img.alt = '이미지를 불러올 수 없습니다.';
      }
    });
  }

  function openLightbox(file, title) {
    const lb = $('lightbox');
    const lbImg = $('lightboxImg');
    const lbCap = $('lightboxCap');
    if (!lb || !lbImg) return;
    lbCap.textContent = title || '';
    lbImg.removeAttribute('src');
    lb.classList.add('show');
    resolveAuthImgUrl(file)
      .then(url => { lbImg.src = url; })
      .catch(() => { lbCap.textContent = '이미지를 불러오지 못했습니다.'; });
  }

  function closeLightbox() {
    const lb = $('lightbox');
    if (lb) lb.classList.remove('show');
  }

  // ===== 공통 UI 헬퍼 =====
  function initUser() {
    $('userChip').textContent = competencyPerson() + (isPL() ? ' · 관리자' : '');
    $('topAvatar').textContent = avatarName(currentUser);
  }

  function setPage(p) {
    page = p;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === p));
    render();
  }

  function pageHead(kicker, title, sub, button) {
    return `<div class="page-head"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><div class="sub">${sub}</div></div>${button || ''}</div>`;
  }

  function kpi(label, val, foot) {
    return `<div class="card"><div class="kpi-label">${label}</div><div class="kpi-value">${val}</div><div class="kpi-foot">${foot}</div></div>`;
  }

  function visibleTasks() {
    return isPL() ? data.tasks : data.tasks.filter(t => t.owner === currentUser);
  }

  function visibleLogs() {
    return isPL() ? data.logs : data.logs.filter(l => l.owner === currentUser);
  }

  function visibleAchs() {
    return isPL() ? data.achievements : data.achievements.filter(a => a.owner === currentUser);
  }

  function canModifyRecord(owner) {
    return isPL() || owner === currentUser || owner === competencyPerson();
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

  function filterTasks(list) {
    const q = taskSearch.trim().toLowerCase();
    return (list || []).filter(t => {
      if (taskStatusFilter && t.status !== taskStatusFilter) return false;
      if (taskCategoryFilter && t.category !== taskCategoryFilter) return false;
      if (q) {
        const hay = `${t.title || ''} ${t.goal || ''} ${t.owner || ''} ${t.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function taskFilterBarHtml(includeCsv) {
    return `<div class="filter-bar">
      <input class="field" id="taskSearchInp" value="${esc(taskSearch)}" placeholder="업무명·목표·담당자 검색..." oninput="onTaskFilterInput(this.value)">
      <select onchange="setTaskStatusFilter(this.value)">
        <option value="">전체 상태</option>
        ${core.TASK_STATUSES.map(st => `<option value="${esc(st)}" ${taskStatusFilter === st ? 'selected' : ''}>${esc(st)}</option>`).join('')}
      </select>
      <select onchange="setTaskCategoryFilter(this.value)">
        <option value="">전체 유형</option>
        ${core.CATEGORIES.map(c => `<option value="${esc(c)}" ${taskCategoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
      </select>
      <button class="btn secondary small" onclick="resetTaskFilters()">초기화</button>
      ${includeCsv ? '<button class="btn light small" onclick="exportTasksCsv()">업무 CSV</button>' : ''}
    </div>`;
  }

  function currentTaskListForPage() {
    if (page === 'mywork') {
      return isPL() ? data.tasks : data.tasks.filter(t => t.owner === currentUser);
    }
    if (page === 'team') {
      return teamTab === 'all' ? visibleTasks() : data.tasks.filter(t => t.owner === teamTab);
    }
    return visibleTasks();
  }

  function refreshTaskTable() {
    const tbody = $('taskTbody');
    if (!tbody) return;
    const withOwner = tbody.dataset.withOwner === '1';
    tbody.innerHTML = taskRows(filterTasks(currentTaskListForPage()), withOwner);
  }

  function onTaskFilterInput(val) {
    taskSearch = val;
    refreshTaskTable();
  }

  function resetTaskFilters() {
    taskSearch = '';
    taskStatusFilter = '';
    taskCategoryFilter = '';
    render();
  }

  function exportTasksCsv() {
    const rows = filterTasks(currentTaskListForPage()).map(t => [
      t.title || '',
      t.owner || '',
      t.category || '',
      t.priority || '',
      t.due || '',
      t.status || '',
      t.goal || '',
      t.created || '',
      t.completedAt || ''
    ]);
    downloadCsv('smartwork-tasks-' + core.todayISO() + '.csv', ['업무명', '담당자', '업무유형', '중요도', '목표완료일', '상태', '목표', '등록일', '완료일'], rows);
  }

  function taskRows(tasks, withOwner) {
    if (!tasks.length) return `<tr><td colspan="${withOwner ? 6 : 5}" class="empty">등록된 업무가 없습니다.</td></tr>`;
    return tasks.map(t => {
      const canEdit = canModifyRecord(t.owner);
      const logCount = data.logs.filter(l => l.taskId === t.id).length;
      const statusCell = canEdit
        ? `<select class="status-inline" onchange="changeTaskStatus('${esc(t.id)}', this.value)" aria-label="업무 상태">
            ${core.TASK_STATUSES.map(st => `<option value="${esc(st)}" ${t.status === st ? 'selected' : ''}>${esc(st)}</option>`).join('')}
           </select>`
        : `<span class="status ${statusClass(t.status)}">${esc(t.status)}</span>`;

      const actionBtns = canEdit
        ? `<div class="row-actions">
            <button class="btn light xs" onclick="openLog('${esc(t.id)}')">실적</button>
            <button class="btn secondary xs" onclick="openTask('${esc(t.id)}')">수정</button>
            <button class="btn danger xs" onclick="deleteTask('${esc(t.id)}')">삭제</button>
           </div>`
        : `<button class="btn light xs" onclick="openLog('${esc(t.id)}')">실적</button>`;

      return `<tr>
        <td><div class="task-title">${esc(t.title)}</div><div class="task-sub">${esc(t.category)} · 중요도 ${esc(t.priority)}</div></td>
        ${withOwner ? `<td>${esc(t.owner)}</td>` : ''}
        <td class="nowrap">${esc(t.due || '-')}</td>
        <td>${statusCell}</td>
        <td>${logCount}건</td>
        <td>${actionBtns}</td>
      </tr>`;
    }).join('');
  }

  // ===== 진행 상황 시각화 =====
  const VIZ_COLORS = { done: '#169b72', prog: '#3867e8', late: '#d64d58' };

  function vizLegend() {
    return `<div class="viz-legend"><span><i style="background:${VIZ_COLORS.done}"></i>완료</span><span><i style="background:${VIZ_COLORS.prog}"></i>진행 중</span><span><i style="background:${VIZ_COLORS.late}"></i>지연</span></div>`;
  }

  function stackedBar(done, prog, late) {
    const total = done + prog + late;
    if (!total) return `<div class="stack-bar" title="등록된 업무 없음"></div>`;
    const w = n => Math.round(n / total * 1000) / 10;
    return `<div class="stack-bar" title="완료 ${done} · 진행 ${prog} · 지연 ${late}">
      ${done ? `<i style="width:${w(done)}%;background:${VIZ_COLORS.done}"></i>` : ''}
      ${prog ? `<i style="width:${w(prog)}%;background:${VIZ_COLORS.prog}"></i>` : ''}
      ${late ? `<i style="width:${w(late)}%;background:${VIZ_COLORS.late}"></i>` : ''}
    </div>`;
  }

  function groupedBarsHtml(rows) {
    const max = Math.max(1, ...rows.flatMap(r => [r.done, r.prog, r.late]));
    const bar = (label, n, color) =>
      `<div class="gbar"><span>${label}</span><div class="track"><i class="fill" style="width:${Math.round(n / max * 100)}%;background:${color}"></i></div><b>${n}건</b></div>`;
    return vizLegend() + `<div class="group-chart">` + rows.map(r => `
      <div class="group-row"><div class="group-name">${esc(r.name)}</div><div class="group-bars">
        ${bar('완료', r.done, VIZ_COLORS.done)}${bar('진행', r.prog, VIZ_COLORS.prog)}${bar('지연', r.late, VIZ_COLORS.late)}
      </div></div>`).join('') + `</div>`;
  }

  function dailyMatrixRows(names, monday) {
    const today = core.todayISO();
    const days = core.WEEKDAYS.map((wd, i) => {
      const date = core.addDaysISO(monday, i);
      return { date, weekday: wd, isToday: date === today, isFuture: date > today };
    });
    const rows = names.map(name => {
      const daily = days.map(d => {
        const count = data.logs.filter(l => l.owner === name && l.date === d.date).length;
        const state = count > 0 ? 'written' : (d.date > today ? 'future' : (d.date === today ? 'today' : 'missed'));
        return { date: d.date, weekday: d.weekday, count, written: count > 0, isToday: d.isToday, state };
      });
      return {
        name,
        daily,
        writtenWeekdays: daily.slice(0, 5).filter(d => d.written).length,
        elapsedWeekdays: daily.slice(0, 5).filter(d => d.date <= today).length,
        writtenDays: daily.filter(d => d.written).length
      };
    });
    return { days, rows };
  }

  function matrixHtml(days, rows) {
    const cell = d => {
      let cls, mark, label;
      if (d.written) {
        cls = d.isToday ? 'cell-today-done' : 'cell-written';
        mark = '✓';
        label = d.count > 1 ? d.count + '건' : '작성';
      } else if (d.state === 'today') {
        cls = 'cell-today';
        mark = '△';
        label = '오늘 미작성';
      } else if (d.state === 'future') {
        cls = 'cell-future';
        mark = '·';
        label = '예정';
      } else {
        cls = 'cell-missed';
        mark = '✗';
        label = '미작성';
      }
      return `<td><div class="cell ${cls}" title="${d.date} (${d.weekday}) ${label}">${mark}<small>${label}</small></div></td>`;
    };
    const head = days.map(d =>
      `<th class="${d.isToday ? 'today-col' : ''}">${d.weekday}${d.isToday ? ' · 오늘' : ''}<br><span style="font-weight:500;color:#a3adbd">${d.date.slice(5).replace('-', '/')}</span></th>`
    ).join('');
    const body = rows.map(r => {
      const pct = Math.round(r.writtenWeekdays / 5 * 100);
      return `<tr><td class="name-cell"><div class="person"><span class="mini-avatar">${avatarName(r.name)}</span>${esc(r.name)}</div></td>
        ${r.daily.map(cell).join('')}
        <td class="sum-cell"><b>${r.writtenWeekdays}/5일</b> <span class="muted">평일 작성</span>
          <div class="sum-bar"><i style="width:${pct}%"></i></div>
          <span class="muted" style="font-size:10px">오늘까지 평일 ${r.elapsedWeekdays}일 중 ${Math.min(r.writtenWeekdays, r.elapsedWeekdays)}일</span></td></tr>`;
    }).join('');
    return `<div class="viz-legend">
      <span><i style="background:#e2f5ed"></i>✓ 작성함</span>
      <span><i style="background:#ffe3e7"></i>✗ 미작성 (지난 날)</span>
      <span><i style="background:#fff4df;box-shadow:inset 0 0 0 2px var(--amber)"></i>△ 오늘 아직 미작성</span>
      <span><i style="background:#f1f3f7"></i>· 앞으로 올 요일</span>
    </div>
    <div class="matrix-wrap"><table class="matrix"><thead><tr><th style="text-align:left">파트원</th>${head}<th style="text-align:left;padding-left:8px">작성일수</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function memberProgressPanel() {
    const names = isPL() ? data.members : [currentUser];
    const mon = core.mondayOf('');
    const today = core.todayISO();
    const cards = names.map(n => {
      const ts = data.tasks.filter(t => t.owner === n);
      const done = ts.filter(t => t.status === '완료').length;
      const late = ts.filter(t => t.status !== '완료' && t.due && t.due < today).length;
      const prog = ts.filter(t => t.status !== '완료').length - late;
      const pct = ts.length ? Math.round(done / ts.length * 100) : 0;
      const weekLogs = data.logs.filter(l => l.owner === n && l.date >= mon && l.date <= today);
      const todayLog = weekLogs.some(l => l.date === today);
      const lastLog = data.logs.filter(l => l.owner === n).map(l => l.date).sort().pop() || '';
      const issues = weekLogs.filter(l => l.issue && String(l.issue).trim()).length;
      const barColor = late ? 'var(--red)' : pct >= 70 ? 'var(--green)' : 'var(--blue)';
      return `<div class="card" style="padding:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <div class="person"><span class="mini-avatar">${avatarName(n)}</span><b>${esc(n)}</b></div>
          <span class="status ${weekLogs.length ? 's-good' : 's-warn'}">${weekLogs.length ? '이번 주 실적 입력' : '이번 주 실적 미입력'}</span>
        </div>
        <div style="display:flex;align-items:baseline;gap:8px;margin:14px 0 6px"><span style="font-size:26px;font-weight:800">${pct}%</span><span class="muted">진행률 (완료 ${done}/${ts.length}건)</span></div>
        <div class="progress" style="height:10px"><i style="width:${pct}%;background:${barColor}"></i></div>
        ${stackedBar(done, prog, late)}
        <div style="display:flex;gap:14px;margin-top:12px;font-size:13px;flex-wrap:wrap">
          <span>✅ 완료 <b>${done}</b></span><span>🔵 진행 <b>${prog}</b></span><span style="color:${late ? 'var(--red)' : 'inherit'}">🔴 지연 <b>${late}</b></span>
        </div>
        <div class="sub" style="margin-top:10px;line-height:1.7">
          이번 주 실적 ${weekLogs.length}건 · 오늘 ${todayLog ? '입력 완료' : '미입력'}<br>
          최근 실적 ${lastLog || '없음'}${issues ? ` · <span style="color:var(--red)">이슈 ${issues}건</span>` : ''}
        </div>
      </div>`;
    }).join('');
    const chartRows = names.map(n => {
      const ts = data.tasks.filter(t => t.owner === n);
      const done = ts.filter(t => t.status === '완료').length;
      const late = ts.filter(t => t.status !== '완료' && t.due && t.due < today).length;
      return { name: n, done, late, prog: ts.filter(t => t.status !== '완료').length - late };
    });
    const mx = dailyMatrixRows(names, mon);
    return `<div class="card" style="margin-bottom:18px"><h3 class="section-title">파트원별 업무 진척 현황 <span class="section-meta">이번 주 ${mon}(월) ~ 오늘 · 실시간</span></h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:14px">${cards}</div>
      <h3 class="section-title" style="margin-top:22px">파트원별 완료 · 진행 · 지연 비교 <span class="section-meta">등록 업무 건수 기준</span></h3>
      ${groupedBarsHtml(chartRows)}
      <h3 class="section-title" style="margin-top:22px">개인별 요일별 일일 실적 작성 현황 <span class="section-meta">이번 주 월~일 · ✓ 작성 / ✗ 미작성</span></h3>
      ${matrixHtml(mx.days, mx.rows)}
    </div>`;
  }

  // ===== 역량 계산 헬퍼 =====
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

  function myPeerVotes(target) {
    return (data.competency.peer || []).filter(v => v && v.target === target);
  }

  function disclosedPeerVotes(target) {
    return myPeerVotes(target).filter(v => !v.hidden && core.validScores(v.scores));
  }

  function peerScores(target) {
    return avgScores(disclosedPeerVotes(target));
  }

  function compositeScores(target) {
    const self = scoresFor(data.competency.self[target]);
    const votes = myPeerVotes(target);
    const peer = peerScores(target);
    return core.SKILL_NAMES.map((_, i) => {
      let n = 0;
      let d = 0;
      if (self[i]) { n += self[i] * 0.5; d += 0.5; }
      if (votes.length >= core.MIN_PEER_DISCLOSURE_COUNT && peer[i]) { n += peer[i] * 0.5; d += 0.5; }
      return d ? n / d : 0;
    });
  }

  // ===== 대시보드 =====
  async function loadPlanSummary() {
    try {
      const r = await api('/api/plan-summary?start=' + core.mondayOf(''));
      if (!r.ok) throw new Error('load');
      planSummaryCache = await r.json();
      if (page === 'dashboard' && $('planCoreBody')) $('planCoreBody').innerHTML = planCoreHtml(planSummaryCache);
    } catch (e) {
      if ($('planCoreBody')) $('planCoreBody').innerHTML = '<div class="empty">계획 달성 현황을 불러오지 못했습니다.</div>';
    }
  }

  function planCoreHtml(r) {
    const noPlanCount = r.members.filter(m => !m.total).length;
    const uncheckedTotal = r.members.reduce((sum, m) => sum + (m.unchecked || 0), 0);
    const rows = r.members.map(m => `<div style="margin:12px 0">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px">
        <span class="person"><span class="mini-avatar">${avatarName(m.name)}</span><b>${esc(m.name)}</b></span>
        <span>${m.total ? `<b>${esc(m.label)}</b> · 달성률 <b style="color:var(--green)">${m.ratePct}%</b>${m.partial ? ' · 부분 ' + m.partial + '건' : ''}${m.missed ? ' · <span style="color:var(--red)">미달성 ' + m.missed + '건</span>' : ''}${m.unchecked ? ' · 미체크 ' + m.unchecked + '건' : ''}` : '<span class="muted">이번 주 계획 없음</span>'}</span>
      </div>
      <div class="rate-bar" style="margin-top:6px"><i style="width:${m.ratePct}%"></i></div>
      ${m.plans.length ? `<div class="small-note" style="margin-top:5px">${m.plans.map(pl => esc(pl.title) + ' ' + (pl.achievement === 'done' ? '✅' : pl.achievement === 'partial' ? '🟡' : pl.achievement === 'missed' ? '🔴' : '⬜')).join(' · ')}</div>` : ''}
    </div>`).join('');
    return `<div class="notice" style="margin-bottom:6px">월요일에 계획만 적고, 금요일 전에 달성 체크만 하면 됩니다. 일일 실적은 선택입니다.</div>
      <div class="small-note">파트 전체: <b>${esc(r.totals.label)}</b> · 달성률 <b style="color:var(--green)">${r.totals.ratePct}%</b>${isPL() ? ` · 미작성 인원 <b style="color:${noPlanCount ? 'var(--red)' : 'var(--green)'}">${noPlanCount}명</b> · 미체크 계획 <b>${uncheckedTotal}건</b>` : ''}</div>${rows}
      <button class="btn" style="margin-top:10px" onclick="setPage('planresult')">주간 계획 작성 / 달성 체크</button>`;
  }

  function competencyCoreHtml() {
    const names = isPL() ? competencyPeople() : [competencyPerson()];
    const rows = names.map(n => {
      const comp = compositeScores(n);
      const m = mean(comp);
      const self = mean(scoresFor(data.competency.self[n]));
      const votes = myPeerVotes(n).length;
      const ax = data.profiles[n] && data.profiles[n].official && data.profiles[n].official.ax;
      return `<div class="bar-row" style="grid-template-columns:96px 1fr 92px"><span><b>${esc(n)}</b></span>
        <div class="progress" style="height:10px"><i style="width:${Math.round(m / 5 * 100)}%"></i></div>
        <b>종합 ${fmt(m)} / 5</b></div>
        <div class="small-note" style="margin:-8px 0 8px 106px">자기평가 ${fmt(self)} · 동료평가 ${votes}명${votes >= core.MIN_PEER_DISCLOSURE_COUNT ? '' : ' (3명 이상부터 공개)'}${ax ? ' · ' + esc(ax) : ''}</div>`;
    }).join('');
    return rows + `<button class="btn secondary" style="margin-top:8px" onclick="setPage('competency')">기술역량 자세히 보기</button>`;
  }

  function dashboard() {
    const tasks = visibleTasks();
    const today = core.todayISO();
    const done = tasks.filter(t => t.status === '완료').length;
    const progress = tasks.filter(t => t.status === '진행').length;
    const late = tasks.filter(t => t.status !== '완료' && t.due && t.due < today).length;
    const ach = visibleAchs().length;
    const mon = core.mondayOf('');
    const sun = core.addDaysISO(mon, 6);

    const memberRows = (isPL() ? data.members : [currentUser]).map(n => {
      const ts = tasks.filter(t => t.owner === n);
      const d = ts.filter(t => t.status === '완료').length;
      const p = ts.length ? Math.round(d / ts.length * 100) : 0;
      return `<tr><td><div class="person"><span class="mini-avatar">${avatarName(n)}</span>${esc(n)}</div></td>
        <td>${ts.length}</td><td>${d}</td><td>${ts.filter(t => t.status === '진행').length}</td>
        <td>${ts.filter(t => t.status !== '완료' && t.due && t.due < today).length}</td>
        <td><div style="display:flex;align-items:center;gap:8px"><div class="progress" style="width:75px"><i style="width:${p}%"></i></div><b>${p}%</b></div></td></tr>`;
    }).join('');

    setTimeout(loadPlanSummary, 0);
    return pageHead('OVERVIEW', '팀 업무 대시보드', '이번 주 계획 달성과 개인 역량, 두 가지만 봅니다.', `<button class="btn" onclick="setPage('planresult')">＋ 주간 계획 작성</button>`) +
      `<div class="core-grid">
        <div class="card"><h3 class="section-title">이번 주 계획 달성 현황 <span class="section-meta">${mon}(월) ~ ${sun}(일)</span></h3>
          <div id="planCoreBody">${planSummaryCache && planSummaryCache.start === mon ? planCoreHtml(planSummaryCache) : '<div class="empty">불러오는 중…</div>'}</div></div>
        <div class="card"><h3 class="section-title">개인 역량 요약 <span class="section-meta">종합 점수 (자기 50% · 동료 50%)</span></h3>${competencyCoreHtml()}</div>
      </div>
      <details class="fold card" style="margin-bottom:16px"><summary>기존 진척 현황 · 일일 실적 작성 현황 (선택)</summary>
        <div style="margin-top:14px">
          <div class="grid kpis">${kpi('전체 업무', tasks.length + '건', '등록된 업무 기준')}${kpi('완료 업무', done + '건', `<strong>${tasks.length ? Math.round(done / tasks.length * 100) : 0}%</strong> 완료 비율`)}${kpi('진행 중', progress + '건', '현재 수행 중')}${kpi('지연 업무', late + '건', late ? '<span style="color:var(--red)">확인 필요</span>' : '지연 없음')}${kpi('누적 주요 성과', ach + '건', '성과 등록 기준')}</div>
          ${memberProgressPanel()}
        </div>
      </details>
      <div class="grid two-col">
        <div class="card"><h3 class="section-title">파트원별 업무 현황 <span class="section-meta">현재 등록 업무 기준</span></h3><div class="table-wrap"><table><thead><tr><th>파트원</th><th>계획</th><th>완료</th><th>진행</th><th>지연</th><th>완료율</th></tr></thead><tbody>${memberRows}</tbody></table></div></div>
        <div class="card"><h3 class="section-title">주요 이슈 및 확인 사항</h3>${late ? tasks.filter(t => t.status !== '완료' && t.due && t.due < today).map(t => `<div class="issue"><i class="dot" style="background:var(--red)"></i><div><strong>${esc(t.title)}</strong><p>${esc(t.owner)} · 목표일 ${esc(t.due)} 지남</p></div></div>`).join('') : '<div class="issue"><i class="dot" style="background:var(--green)"></i><div><strong>현재 등록된 지연 업무가 없습니다.</strong><p>매일 실적을 입력하면 현황이 자동 갱신됩니다.</p></div></div>'}
          <div class="issue"><i class="dot"></i><div><strong>PL 피드백 기록</strong><p>${data.feedbacks.filter(f => f.reply && (isPL() || f.owner === currentUser)).length}건의 피드백 · 성과 및 지원 요청을 확인하세요.</p></div></div>
        </div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">최근 등록된 업무 <button class="btn light small" onclick="openTask()">＋ 업무 등록</button></h3><div class="table-wrap"><table><thead><tr><th>업무</th><th>담당자</th><th>목표일</th><th>상태</th><th>실적</th><th>관리</th></tr></thead><tbody>${taskRows(tasks.slice().sort((a, b) => String(b.created || '').localeCompare(String(a.created || ''))).slice(0, 6), true)}</tbody></table></div></div>`;
  }

  // ===== 내 업무 / 팀 업무 =====
  function logRowHtml(l, showOwner) {
    const taskTitle = (data.tasks.find(t => t.id === l.taskId) || {}).title || '삭제된 업무';
    const canEdit = canModifyRecord(l.owner);
    return `<tr>
      <td class="nowrap">${esc(l.date)}</td>
      ${showOwner ? `<td>${esc(l.owner)}</td>` : ''}
      <td>${esc(taskTitle)}</td>
      <td>${esc(l.detail)}</td>
      <td><span class="status ${statusClass(l.status)}">${esc(l.status)}</span></td>
      <td>${esc(l.issue || '-')}</td>
      <td>${canEdit ? `<div class="row-actions"><button class="btn secondary xs" onclick="openLog('${esc(l.taskId)}','${esc(l.id)}')">수정</button><button class="btn danger xs" onclick="deleteLog('${esc(l.id)}')">삭제</button></div>` : '-'}</td>
    </tr>`;
  }

  function mywork() {
    const mine = filterTasks(isPL() ? data.tasks : data.tasks.filter(t => t.owner === currentUser));
    const logs = (isPL() ? data.logs : data.logs.filter(l => l.owner === currentUser))
      .slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return pageHead('MY WORK', '나의 업무', '일일 실적은 선택입니다. 핵심은 주간 계획과 달성 체크예요.', `<button class="btn" onclick="openTask()">＋ 주간 업무계획</button>`) +
      `<div class="notice">💡 일일 실적은 <b>선택 입력</b>입니다. 안 써도 주간 계획 달성 체크만으로 운영됩니다. 남기고 싶은 날만 간단히 기록하세요.</div>
      <div class="grid two-col">
        <div class="card"><h3 class="section-title">주간 업무계획 <span class="section-meta">${isPL() ? '전체 업무' : '내 담당 업무'}</span></h3>
          ${taskFilterBarHtml(true)}
          <div class="table-wrap"><table><thead><tr><th>업무명 / 유형</th><th>목표 완료일</th><th>상태</th><th>실적</th><th>관리</th></tr></thead><tbody id="taskTbody" data-with-owner="0">${taskRows(mine, false)}</tbody></table></div></div>
        <div class="card"><h3 class="section-title">일일 실적 빠른 입력</h3><p class="sub" style="margin:0 0 14px">오늘 수행한 업무를 선택해 1~2분 안에 기록합니다.</p><button class="btn" onclick="openLog()">＋ 오늘 실적 작성</button><div class="note">일일 실적은 날짜별로 누적됩니다. 완료 여부뿐 아니라 실제 수행 내용과 이슈를 기록해 두면 월간·분기 성과 분석에 활용할 수 있습니다.</div></div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">최근 일일 실적</h3><div class="table-wrap"><table><thead><tr><th>날짜</th><th>업무</th><th>수행 내용</th><th>상태</th><th>이슈 / 지원 요청</th><th>관리</th></tr></thead><tbody>${logs.length ? logs.slice(0, 20).map(l => logRowHtml(l, false)).join('') : '<tr><td colspan="6" class="empty">아직 작성된 일일 실적이 없습니다.</td></tr>'}</tbody></table></div></div>`;
  }

  function team() {
    const members = isPL() ? competencyPeople() : [currentUser];
    if (!isPL()) teamTab = currentUser;
    const chosen = filterTasks(teamTab === 'all' ? visibleTasks() : data.tasks.filter(t => t.owner === teamTab));
    const logs = visibleLogs().slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const feedbacks = data.feedbacks.filter(f => isPL() || f.owner === currentUser).slice().reverse();

    return pageHead('TEAM WORK', '팀 업무관리', '파트원별 계획·실적·이슈를 확인하고 피드백을 남깁니다.',
      `${isPL() ? '<button class="btn" onclick="openFeedback()">＋ PL 피드백</button>' : ''}`) +
      `<div class="toolbar"><div class="tabs">${isPL() ? `<button class="tab ${teamTab === 'all' ? 'active' : ''}" onclick="setTeamTab('all')">전체</button>` : ''}${members.map(n => `<button class="tab ${teamTab === n ? 'active' : ''}" onclick="setTeamTab('${esc(n)}')">${esc(n)}</button>`).join('')}</div></div>
      <div class="card"><h3 class="section-title">${teamTab === 'all' ? '전체 업무 목록' : esc(teamTab) + ' 담당 업무'} <button class="btn light small" onclick="openTask()">＋ 업무 등록</button></h3>
        ${taskFilterBarHtml(true)}
        <div class="table-wrap"><table><thead><tr><th>업무</th><th>담당자</th><th>목표일</th><th>상태</th><th>일일 기록</th><th>관리</th></tr></thead><tbody id="taskTbody" data-with-owner="1">${taskRows(chosen, true)}</tbody></table></div></div>
      <div class="grid two-col" style="margin-top:16px">
        <div class="card"><h3 class="section-title">최근 일일 실적 <button class="btn light small" onclick="openLog()">＋ 실적 입력</button></h3>
          ${logs.slice(0, 8).map(l => `<div class="issue"><i class="dot" style="background:var(--blue)"></i><div style="flex:1">
            <strong>${esc(l.owner)} · ${esc((data.tasks.find(t => t.id === l.taskId) || {}).title || '업무')}</strong>
            <p>${esc(l.date)} · ${esc(l.detail)}</p>
          </div>${canModifyRecord(l.owner) ? `<div class="row-actions"><button class="btn secondary xs" onclick="openLog('${esc(l.taskId)}','${esc(l.id)}')">수정</button><button class="btn danger xs" onclick="deleteLog('${esc(l.id)}')">삭제</button></div>` : ''}</div>`).join('') || '<div class="empty">등록된 실적이 없습니다.</div>'}
        </div>
        <div class="card"><h3 class="section-title">PL 피드백 이력</h3>
          ${feedbacks.slice(0, 8).map(f => `<div class="issue"><i class="dot" style="background:var(--green)"></i><div style="flex:1">
            <strong>${esc(f.owner)} · ${esc(f.type)} <span class="muted" style="font-weight:500">(${esc(f.date || '')})</span></strong>
            <p>${esc(f.text)}</p>
          </div>${isPL() ? `<div class="row-actions"><button class="btn secondary xs" onclick="openFeedback('${esc(f.id)}')">수정</button><button class="btn danger xs" onclick="deleteFeedback('${esc(f.id)}')">삭제</button></div>` : ''}</div>`).join('') || '<div class="empty">아직 피드백이 없습니다.</div>'}
        </div>
      </div>`;
  }

  // ===== 성과 분석 (실제 기간 필터 반영) =====
  function currentPeriodAchs() {
    const range = core.periodRange(selectedPeriod);
    const inPeriod = d => (!range.start && !range.end) || core.inRange(d, range.start, range.end);
    const q = achSearch.trim().toLowerCase();
    return visibleAchs().filter(a => {
      if (!inPeriod(a.date)) return false;
      if (q) {
        const hay = `${a.title || ''} ${a.detail || ''} ${a.impact || ''} ${a.owner || ''} ${a.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function achRowsHtml(achs) {
    if (!achs.length) return '<tr><td colspan="7" class="empty">조건에 맞는 주요 성과가 없습니다.</td></tr>';
    return achs.slice().reverse().map(a => `<tr>
      <td class="nowrap">${esc(a.date)}</td><td>${esc(a.owner)}</td><td><b>${esc(a.title)}</b></td>
      <td>${esc(a.category)}</td><td>${esc(a.detail)}</td><td>${esc(a.impact || '-')}</td>
      <td>${canModifyRecord(a.owner) ? `<div class="row-actions"><button class="btn secondary xs" onclick="openAchievement('${esc(a.id)}')">수정</button><button class="btn danger xs" onclick="deleteAchievement('${esc(a.id)}')">삭제</button></div>` : '-'}</td>
    </tr>`).join('');
  }

  function onAchSearchInput(val) {
    achSearch = val;
    const tbody = $('achTbody');
    if (tbody) tbody.innerHTML = achRowsHtml(currentPeriodAchs());
  }

  function exportAchievementsCsv() {
    const rows = currentPeriodAchs().map(a => [a.date || '', a.owner || '', a.title || '', a.category || '', a.detail || '', a.impact || '']);
    downloadCsv('smartwork-achievements-' + core.todayISO() + '.csv', ['등록일', '담당자', '성과명', '유형', '성과내용', '수치/효과'], rows);
  }

  function performance() {
    const range = core.periodRange(selectedPeriod);
    const inPeriod = d => (!range.start && !range.end) || core.inRange(d, range.start, range.end);

    const tasks = visibleTasks().filter(t => inPeriod(t.completedAt || t.created || t.due));
    const logs = visibleLogs().filter(l => inPeriod(l.date));
    const achs = visibleAchs().filter(a => inPeriod(a.date));
    const filteredAchs = currentPeriodAchs();
    const feedbacks = data.feedbacks.filter(f => (isPL() || f.owner === currentUser) && inPeriod(f.date));

    const names = isPL() ? competencyPeople() : [currentUser];
    const member = names.map(n => {
      const ts = tasks.filter(t => t.owner === n);
      const done = ts.filter(t => t.status === '완료').length;
      return {
        n,
        total: ts.length,
        done,
        pct: ts.length ? Math.round(done / ts.length * 100) : 0,
        logs: logs.filter(l => l.owner === n).length,
        achs: achs.filter(a => a.owner === n).length
      };
    });

    return pageHead('PERFORMANCE', '성과 분석', '업무 데이터와 주요 성과를 기간별로 집계해 확인합니다.',
      `<div class="row-actions"><button class="btn secondary" onclick="printCurrentPage()">인쇄 / PDF</button><button class="btn light" onclick="exportAchievementsCsv()">성과 CSV</button><button class="btn" onclick="openAchievement()">＋ 주요 성과 등록</button></div>`) +
      `<div class="toolbar">
        <div class="tabs">${core.PERIOD_OPTIONS.map(p => `<button class="tab ${selectedPeriod === p ? 'active' : ''}" onclick="setPeriod('${p}')">${p}</button>`).join('')}</div>
        <span class="pill">${esc(range.label)}</span>
      </div>
      <div class="grid kpis">${kpi('기간 내 업무', tasks.length + '건', '생성/완료/목표일 기준')}${kpi('일일 실적', logs.length + '건', '작성일 기준')}${kpi('주요 성과', achs.length + '건', '성과 등록일 기준')}${kpi('PL 피드백', feedbacks.length + '건', '피드백 등록일 기준')}${kpi('완료율', `${tasks.length ? Math.round(tasks.filter(t => t.status === '완료').length / tasks.length * 100) : 0}%`, '기간 내 업무 기준')}</div>
      <div class="grid two-col">
        <div class="card"><h3 class="section-title">파트원별 업무 완료율</h3>${member.map(m => `<div class="bar-row"><span>${esc(m.n)}</span><div class="progress"><i style="width:${m.pct}%"></i></div><b>${m.pct}%</b></div>`).join('')}</div>
        <div class="card"><h3 class="section-title">성과 유형별 등록 현황</h3>${core.CATEGORIES.map(c => {
          const count = achs.filter(a => a.category === c).length;
          return `<div class="bar-row"><span style="width:105px">${esc(c)}</span><div class="progress"><i style="width:${achs.length ? count / achs.length * 100 : 0}%"></i></div><b>${count}건</b></div>`;
        }).join('')}</div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">주요 성과 기록</h3>
        <div class="filter-bar"><input class="field" value="${esc(achSearch)}" placeholder="성과명·내용·담당자 검색..." oninput="onAchSearchInput(this.value)"></div>
        <div class="table-wrap"><table><thead><tr><th>등록일</th><th>담당자</th><th>성과명</th><th>유형</th><th>성과 내용</th><th>수치 / 효과</th><th>관리</th></tr></thead>
          <tbody id="achTbody">${achRowsHtml(filteredAchs)}</tbody>
        </table></div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">개인별 활동 요약</h3>
        <div class="table-wrap"><table><thead><tr><th>파트원</th><th>업무 수</th><th>완료</th><th>완료율</th><th>일일 기록</th><th>주요 성과</th></tr></thead>
          <tbody>${member.map(m => `<tr><td><b>${esc(m.n)}</b></td><td>${m.total}</td><td>${m.done}</td><td>${m.pct}%</td><td>${m.logs}</td><td>${m.achs}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>`;
  }

  // ===== 기술역량 관리 =====
  function radarSvg(series) {
    const cx = 220;
    const cy = 190;
    const R = 135;
    const n = core.SKILL_NAMES.length;
    const ang = i => -Math.PI / 2 + i * 2 * Math.PI / n;
    const pt = (i, v) => [cx + Math.cos(ang(i)) * R * (v / 5), cy + Math.sin(ang(i)) * R * (v / 5)];
    let grid = '';
    for (let level = 1; level <= 5; level++) {
      const pts = core.SKILL_NAMES.map((_, i) => pt(i, level).join(',')).join(' ');
      grid += `<polygon points="${pts}" fill="none" stroke="#e5eaf2" stroke-width="1"/>`;
    }
    const axes = core.SKILL_NAMES.map((_, i) => {
      const q = pt(i, 5);
      const l = pt(i, 5.55);
      return `<line x1="${cx}" y1="${cy}" x2="${q[0]}" y2="${q[1]}" stroke="#e5eaf2"/><text class="radar-label" x="${l[0]}" y="${l[1]}" text-anchor="middle" dominant-baseline="middle">${core.SKILL_NAMES[i]}</text>`;
    }).join('');
    const colors = ['#3867e8', '#e28a25', '#169b72'];
    const shapes = series.map((s, k) => {
      const vals = s.values.map(v => Math.max(0, Math.min(5, v || 0)));
      if (!vals.some(v => v > 0)) return '';
      const points = vals.map((v, i) => pt(i, v).join(',')).join(' ');
      return `<polygon points="${points}" fill="${colors[k]}" fill-opacity=".12" stroke="${colors[k]}" stroke-width="2.6" stroke-linejoin="round"/>`;
    }).join('');
    return `<svg class="radar-svg" viewBox="0 0 440 390" role="img" aria-label="자기평가와 동료평가 방사형 차트"><g>${grid}${axes}${shapes}</g></svg>`;
  }

  function syncEvalSliders() {
    const typeEl = $('evalType');
    if (!typeEl) return;
    const type = typeEl.value;
    const me = competencyPerson();
    const target = type === 'self' ? me : ($('evalTarget') ? $('evalTarget').value : '');
    let existingScores = null;
    if (type === 'self') {
      const s = data.competency.self[me];
      if (core.validScores(s)) existingScores = s;
    } else if (target) {
      const v = (data.competency.peer || []).find(x => x && !x.seed && x.by === me && x.target === target);
      if (v && core.validScores(v.scores)) existingScores = v.scores;
    }
    core.SKILL_NAMES.forEach((_, i) => {
      const val = existingScores ? Number(existingScores[i]) : 3;
      const inp = $('eval' + i);
      const lbl = $('evalVal' + i);
      if (inp) inp.value = String(val);
      if (lbl) lbl.textContent = String(val);
    });
    const badge = $('evalStatusBadge');
    if (badge) {
      badge.textContent = existingScores ? '기존 입력 점수 불러옴 (수정 시 덮어씀)' : '신규 입력 (기본값 3점)';
      badge.style.background = existingScores ? '#e2f5ed' : '#f1f3f7';
      badge.style.color = existingScores ? '#12805a' : '#6f7b91';
    }
  }

  function exportCompetencyCsv() {
    const people = isPL() ? competencyPeople() : [competencyPerson()];
    const headers = ['구성원', ...core.SKILL_NAMES, '종합점수'];
    const rows = people.map(n => {
      const a = compositeScores(n);
      const m = mean(a);
      return [n, ...a.map(v => (v ? v.toFixed(2) : '')), m ? m.toFixed(2) : ''];
    });
    downloadCsv('smartwork-competency-' + core.todayISO() + '.csv', headers, rows);
  }

  function competency() {
    const people = competencyPeople();
    let target = $('skillTarget') ? $('skillTarget').value : competencyPerson();
    if (!people.includes(target)) target = competencyPerson();

    const self = scoresFor(data.competency.self[target]);
    const votes = myPeerVotes(target);
    const peer = peerScores(target);
    const peerReady = votes.length >= core.MIN_PEER_DISCLOSURE_COUNT;
    const comp = compositeScores(target);
    const peerDisplay = peerReady ? peer : core.SKILL_NAMES.map(() => 0);
    const totalSelf = mean(self);
    const totalPeer = peerReady ? mean(peer) : 0;
    const totalComp = mean(comp);

    const rows = core.SKILL_NAMES.map((n, i) =>
      `<tr><td><b>${n}</b></td><td>${self[i] ? self[i].toFixed(1) : '—'}</td><td>${peerReady ? peer[i].toFixed(1) : '비공개'}</td><td><b>${comp[i] ? comp[i].toFixed(2) : '—'}</b></td></tr>`
    ).join('');
    const diffRows = core.SKILL_NAMES.map((n, i) => {
      const d = self[i] && peerReady ? self[i] - peer[i] : null;
      return `<tr><td>${n}</td><td>${d === null ? '—' : (d > 0 ? '+' : '') + d.toFixed(1)}</td><td>${d === null ? '평가 대기' : Math.abs(d) >= 1 ? '확인 필요' : '유사'}</td></tr>`;
    }).join('');

    const profile = data.profiles[target] || core.createDefaultProfile();
    const canEditProfile = isPL() || target === competencyPerson();

    setTimeout(syncEvalSliders, 0);
    return pageHead('PEOPLE DEVELOPMENT', '기술역량 관리', '6개 핵심 역량을 자기평가와 동료평가로 확인하고, AX Level·MAS는 별도 관리합니다.',
      `<div class="row-actions"><button class="btn light" onclick="exportCompetencyCsv()">역량 히트맵 CSV</button><button class="btn secondary" onclick="exportMine()">내 데이터 가져가기</button></div>`) +
      `<div class="notice">자기평가 50% · 동료평가 50%로 종합 점수를 산정합니다. 동료평가는 3명 이상 모일 때만 서버에서 점수를 공개합니다(3명 미만일 때는 타인 점수가 전송되지 않습니다). PL도 동료평가자 1명과 동일 가중치입니다.</div>
      <div class="card" style="margin-bottom:16px"><details><summary style="cursor:pointer;font-weight:800;font-size:15px">역량 정의 및 평가 가이드 <span class="small-note">(펼쳐서 공통 평가 기준 확인)</span></summary>
        <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th style="width:145px">역량 항목</th><th>무엇을 평가하나요?</th><th>판단할 때 참고할 업무 사례</th></tr></thead><tbody>${core.SKILL_GUIDES.map(g => `<tr><td><b>${g.name}</b></td><td style="white-space:normal;min-width:260px;line-height:1.65">${g.desc}</td><td style="white-space:normal;min-width:230px;line-height:1.65">${g.examples}</td></tr>`).join('')}</tbody></table></div>
        <h4 style="margin:18px 0 8px">공통 1~5점 등급 기준</h4>
        <div class="table-wrap"><table><thead><tr><th style="width:120px">등급</th><th>판단 기준</th></tr></thead><tbody>${core.SCORE_GUIDE.map(x => `<tr><td><b>${x[0]}</b></td><td style="white-space:normal;line-height:1.6">${x[1]}</td></tr>`).join('')}</tbody></table></div>
      </details></div>
      <div class="toolbar"><label><b>분석 대상</b></label><select id="skillTarget" onchange="render()">${people.map(n => `<option ${n === target ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <span class="pill">평가자 ${votes.length}명</span>
        ${votes.some(v => v.seed) ? `<span class="pill" style="background:#fff4df;color:#b57918">초기 시드 ${votes.filter(v => v.seed).length}건 포함</span>` : ''}
        <span class="small-note">※ 평가자 이름은 대상자 화면에 표시하지 않습니다.</span>
      </div>
      <div class="card" style="margin-bottom:16px">
        <div class="section-title"><span>인력 프로필 · ${esc(target)} <span class="section-meta">${esc(profile.role || '파트원')}</span></span>
          ${canEditProfile ? `<button class="btn light small" onclick="openProfileEditor('${esc(target)}')">프로필 / 자격 편집</button>` : ''}
        </div>
        <div class="table-wrap"><table><thead><tr><th>AX Level</th><th>MAS</th><th>상태</th></tr></thead><tbody><tr><td><b>${esc(profile.official?.ax || '확인 필요')}</b></td><td><b>${esc(profile.official?.mas || '확인 필요')}</b></td><td>${esc(profile.status || '')}</td></tr></tbody></table></div>
        <div class="toolbar" style="margin-top:12px"><b>기타 자격 / 인증</b>${(profile.certs || []).length ? profile.certs.map(c => `<span class="pill">${esc(c)}</span>`).join('') : '<span class="small-note">등록된 항목 없음</span>'}</div>
        <div class="table-wrap"><table><thead><tr><th style="width:160px">역량</th><th>현재 파악 내용</th></tr></thead><tbody>${core.SKILL_NAMES.map(n => `<tr><td><b>${n}</b></td><td>${esc(profile.notes?.[n] || '확인 필요')}</td></tr>`).join('')}</tbody></table></div>
      </div>
      <div class="skill-layout">
        <div class="card"><h3 class="section-title">${esc(target)} · 역량 오버랩</h3><div class="radar-wrap">${radarSvg([{ label: '자기평가', values: self }, { label: '동료평가', values: peerDisplay }])}</div>
          <div class="legend"><span><i style="background:#3867e8"></i>자기평가</span><span><i style="background:#e28a25"></i>동료평가 (PL 포함)</span></div>
          <div class="score-cards"><div class="score-box"><small>자기평가 평균</small><b>${fmt(totalSelf)}</b></div><div class="score-box"><small>동료평가 평균</small><b>${peerReady ? fmt(totalPeer) : '비공개'}</b></div></div>
          <div class="score-box" style="margin-top:10px;background:#edf2ff"><small>종합 역량 점수 · 가중 평균</small><b style="color:#315bd1;font-size:29px">${fmt(totalComp)} <small style="display:inline;font-size:12px">/ 5.00</small></b></div>
        </div>
        <div class="card"><h3 class="section-title">역량별 점수 비교</h3><div class="table-wrap"><table><thead><tr><th>역량</th><th>자기평가</th><th>동료평가</th><th>종합</th></tr></thead><tbody>${rows}</tbody></table></div>
          <div class="note">종합점수는 자기평가 50%와 동료평가 50%를 반영합니다. 동료평가는 3명 이상일 때만 공개·반영하며, PL도 다른 구성원과 동일한 1명의 평가자로 계산합니다.</div>
        </div>
      </div>
      <div class="grid two-col" style="margin-top:16px">
        <div class="card"><h3 class="section-title">자기인식 vs 타인인식 차이</h3><div class="table-wrap"><table><thead><tr><th>역량</th><th>자기-동료 차이</th><th>상태</th></tr></thead><tbody>${diffRows}</tbody></table></div><div class="small-note">양수는 자기평가가 더 높고, 음수는 동료평가가 더 높다는 뜻입니다.</div></div>
        <div class="card"><h3 class="section-title">평가 입력 <span class="pill" id="evalStatusBadge">불러오는 중</span></h3>
          <div class="toolbar"><span class="pill">현재 사용자: ${esc(competencyPerson())}</span></div>
          <div class="eval-form">
            <div><label class="small-note"><b>평가 유형</b></label><select id="evalType" onchange="toggleEvalTarget()" style="width:100%;margin-top:5px"><option value="self">자기평가</option><option value="peer">동료평가</option></select></div>
            <div id="evalTargetWrap" class="hidden"><label class="small-note"><b>평가 대상</b></label><select id="evalTarget" onchange="syncEvalSliders()" style="width:100%;margin-top:5px">${people.filter(n => n !== competencyPerson()).map(n => `<option>${esc(n)}</option>`).join('')}</select></div>
            <div id="evalSliders">${core.SKILL_NAMES.map((n, i) => `<div style="padding:9px 0;border-bottom:1px solid #f0f2f6"><div class="eval-row"><label>${n}</label><input type="range" min="1" max="5" step="1" value="3" id="eval${i}" oninput="onEvalSliderInput(${i}, this.value)"><b id="evalVal${i}">3</b></div><div class="small-note" style="margin:4px 0 0">${core.SKILL_GUIDES[i].desc}</div></div>`).join('')}</div>
            <button class="btn" onclick="saveCompetency()">평가 저장</button>
            <div class="small-note" id="evalHelp">자기평가: 본인의 기술 수준을 1~5점으로 입력하세요.</div>
          </div>
        </div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">파트 기술역량 히트맵</h3><div class="table-wrap"><table><thead><tr><th>구성원</th>${core.SKILL_NAMES.map(n => `<th>${n}</th>`).join('')}<th>종합</th></tr></thead><tbody>${people.map(n => { const a = compositeScores(n); const m = mean(a); return `<tr><td><b>${esc(n)}</b></td>${a.map(v => `<td><span class="heat" style="background:${v >= 4 ? '#e2f5ed' : v >= 3 ? '#edf2ff' : v > 0 ? '#fff2dc' : '#f1f3f7'};color:${v >= 4 ? '#16845f' : v >= 3 ? '#315bd1' : v > 0 ? '#a56a12' : '#8993a5'}">${v ? v.toFixed(1) : '—'}</span></td>`).join('')}<td><b>${fmt(m)}</b></td></tr>`; }).join('')}</tbody></table></div></div>`;
  }

  function toggleEvalTarget() {
    const t = $('evalType').value;
    $('evalTargetWrap').classList.toggle('hidden', t === 'self');
    $('evalHelp').textContent = t === 'self'
      ? '자기평가: 본인의 기술 수준을 1~5점으로 입력하세요.'
      : '동료평가: PL을 포함해 함께 업무한 구성원이 동일한 기준으로 평가합니다.';
    syncEvalSliders();
  }

  function saveCompetency() {
    const type = $('evalType').value;
    const me = competencyPerson();
    const target = type === 'self' ? me : $('evalTarget').value;
    if (type === 'peer' && target === me) {
      showToast('본인은 동료평가 대상에서 제외됩니다.', 'warn');
      return;
    }
    const scores = core.SKILL_NAMES.map((_, i) => Number($('eval' + i).value));
    if (type === 'self') {
      data.competency.self[target] = scores;
      data.competency.selfMeta = data.competency.selfMeta || {};
      data.competency.selfMeta[target] = new Date().toISOString();
    } else {
      data.competency.peer = (data.competency.peer || []).filter(v => !(v && !v.seed && v.by === me && v.target === target));
      data.competency.peer.push({ by: me, target, scores, date: core.todayISO(), updatedAt: new Date().toISOString() });
    }
    save();
    render();
    showToast('역량 평가를 저장했습니다.', 'ok');
  }

  // ===== 주간 보고 =====
  function weekMondayOffset(offset) {
    return core.addDaysISO(core.mondayOf(''), (offset || 0) * 7);
  }

  async function loadWeekly() {
    const start = weekMondayOffset(weekOffset);
    const box = $('weeklyBody');
    if (!box) return;
    try {
      const r = await api('/api/weekly?start=' + start);
      if (!r.ok) throw new Error('load');
      weeklyCache = await r.json();
      if (page === 'weekly' && $('weeklyBody')) $('weeklyBody').innerHTML = weeklyHtml(weeklyCache);
    } catch (e) {
      if ($('weeklyBody')) $('weeklyBody').innerHTML = '<div class="card"><div class="empty">주간 보고를 불러오지 못했습니다. 서버 연결을 확인하세요.</div></div>';
    }
  }

  function weeklyList(title, items, fmtFn, color) {
    return `<div style="margin-top:12px"><b style="color:${color}">${title}</b> <span class="muted">${items.length}건</span>` +
      (items.length ? items.map(it => `<div class="issue"><i class="dot" style="background:${color}"></i><div><strong>${esc(fmtFn(it).t)}</strong>${fmtFn(it).s ? `<p>${esc(fmtFn(it).s)}</p>` : ''}</div></div>`).join('') : '<div class="empty" style="padding:8px 0">없음</div>') + '</div>';
  }

  function weeklyHtml(r) {
    const head = `<div class="grid kpis">${kpi('완료 업무', r.totals.completed + '건', '이번 주 기준')}${kpi('진행 중', r.totals.inProgress + '건', '현재 진행')}${kpi('지연 업무', r.totals.delayed + '건', r.totals.delayed ? '<span style="color:var(--red)">확인 필요</span>' : '지연 없음')}${kpi('주요 성과', r.totals.achievements + '건', '이번 주 등록')}${kpi('이슈/지원 요청', r.totals.issues + '건', '일일 실적 기준')}</div>`;
    const chartRows = r.members.map(m => ({ name: m.name, done: m.counts.completed, prog: m.counts.inProgress, late: m.counts.delayed }));
    const viz = `<div class="card" style="margin-top:16px"><h3 class="section-title">파트원별 완료 · 진행 · 지연 비교 <span class="section-meta">${r.start}(월) ~ ${r.end}(일)</span></h3>
      ${groupedBarsHtml(chartRows)}
      <h3 class="section-title" style="margin-top:22px">개인별 요일별 일일 실적 작성 현황 <span class="section-meta">✓ 작성 / ✗ 미작성 · 주차 이동과 연동</span></h3>
      ${matrixHtml(r.days || [], r.members)}
    </div>`;
    const cards = r.members.map(m => `<div class="card" style="margin-top:16px"><h3 class="section-title">${esc(m.name)} <span class="section-meta">완료 ${m.counts.completed} · 진행 ${m.counts.inProgress} · 지연 ${m.counts.delayed} · 실적 ${m.counts.logs}건 · 평일 작성 ${m.writtenWeekdays}/5일</span></h3>` +
      stackedBar(m.counts.completed, m.counts.inProgress, m.counts.delayed) +
      weeklyList('완료 업무', m.completed, t => ({ t: t.title, s: t.due ? '목표일 ' + t.due : '' }), 'var(--green)') +
      weeklyList('진행 중 업무', m.inProgress, t => ({ t: t.title, s: (t.due ? '목표일 ' + t.due : '') + (t.goal ? ' · ' + t.goal : '') }), 'var(--blue)') +
      weeklyList('지연 업무', m.delayed, t => ({ t: t.title, s: '목표일 ' + t.due + ' 지남' }), 'var(--red)') +
      weeklyList('주요 성과', m.achievements, a => ({ t: a.title, s: a.impact || a.detail || '' }), 'var(--amber)') +
      weeklyList('이슈 / 지원 요청', m.issues, i => ({ t: i.issue, s: i.date + ' · ' + i.taskTitle }), 'var(--red)') +
      `</div>`).join('');
    return head + viz + cards + `<div class="card" style="margin-top:16px"><h3 class="section-title">보고 텍스트 미리보기</h3><pre style="white-space:pre-wrap;font:inherit;font-size:13px;line-height:1.7;margin:0">${esc(r.text)}</pre></div>`;
  }

  function weekly() {
    const start = weekMondayOffset(weekOffset);
    const end = core.addDaysISO(start, 6);
    setTimeout(loadWeekly, 0);
    return pageHead('WEEKLY REPORT', '주간 업무 보고', (isPL() ? '파트 전체' : '내 업무') + '의 한 주(월~일) 완료·진행·지연·성과·이슈를 자동으로 정리합니다.',
      `<div class="row-actions"><button class="btn secondary" onclick="printCurrentPage()">인쇄 / PDF</button><button class="btn" onclick="copyWeeklyText()">보고 텍스트 복사</button></div>`) +
      `<div class="toolbar"><button class="btn secondary small" onclick="moveWeek(-1)">← 이전 주</button><button class="btn light small" onclick="goThisWeek()">이번 주</button><button class="btn secondary small" onclick="moveWeek(1)">다음 주 →</button><b style="margin-left:6px">${start}(월) ~ ${end}(일)</b>${weekOffset === 0 ? ' <span class="status s-blue">이번 주</span>' : ''}</div>
      <div id="weeklyBody"><div class="card"><div class="empty">불러오는 중…</div></div></div>`;
  }

  async function copyTextSafe(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg, 'ok');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(okMsg, 'ok');
      } catch (e2) {
        prompt('아래 텍스트를 복사하세요', text);
      }
      ta.remove();
    }
  }

  async function copyWeeklyText() {
    if (!weeklyCache || weeklyCache.start !== weekMondayOffset(weekOffset)) await loadWeekly();
    if (!weeklyCache) { showToast('보고 내용을 불러오지 못했습니다.', 'err'); return; }
    await copyTextSafe(weeklyCache.text, '주간 보고 텍스트를 복사했습니다.');
  }

  // ===== 주간 계획/결과 =====
  function prMonday() {
    return weekMondayOffset(prWeekOffset);
  }

  function prTableHtml(table) {
    if (!table || !table.length) return '';
    return `<div class="table-wrap" style="margin-top:8px"><table class="pr-table"><tbody>${table.map((row, i) => `<tr>${row.map(c => i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  const ACH_LABEL = { done: '✅ 완료', partial: '🟡 부분 달성', missed: '🔴 미달성' };

  function achButtons(e) {
    if (e.type !== 'plan') return '';
    if (e.owner !== competencyPerson()) {
      return e.achievement ? `<div class="ach-btns"><span class="ach-btn on-${e.achievement}">${ACH_LABEL[e.achievement]}</span></div>` : '';
    }
    return `<div class="ach-btns">${core.ACH_STATES.map(a =>
      `<button class="ach-btn ${e.achievement === a ? 'on-' + a : ''}" onclick="setAchievement('${esc(e.id)}','${e.achievement === a ? '' : a}')">${ACH_LABEL[a]}</button>`
    ).join('')}<span class="small-note" style="align-self:center">${e.achievement ? '다시 누르면 해제' : '금요일 전에 체크하세요'}</span></div>`;
  }

  function prImagesBlock(images) {
    if (!images || !images.length) return '';
    return `<div class="pr-images">${images.map(im =>
      `<img class="js-zoom-img" data-auth-file="${esc(im.file)}" data-auth-name="${esc(im.name)}" alt="${esc(im.name)}" title="${esc(im.name)} (클릭하여 확대)">`
    ).join('')}</div>`;
  }

  function prEntryCard(e) {
    const mine = e.owner === competencyPerson();
    const linked = e.linkedTaskId ? ((data.tasks.find(t => t.id === e.linkedTaskId) || {}).title || '') : '';
    const linkedPlan = e.linkedPlanId && prCache ? ((prCache.entries.find(x => x.id === e.linkedPlanId) || {}).title || '') : '';
    return `<div class="pr-entry">
      <div class="pr-entry-head"><span class="pill">${esc(e.category)}</span><b>${esc(e.title)}</b>
        ${e.carriedFrom ? '<span class="pill" style="background:#fff4df;color:#b57918">이월</span>' : ''}
        ${isPL() ? `<span class="small-note">${esc(e.owner)}</span>` : ''}
        ${mine ? `<span class="pr-actions">${e.type === 'plan' ? `<button class="btn light xs" onclick="openResultFromPlan('${esc(e.id)}')">결과 작성</button>` : ''}<button class="btn secondary xs" onclick="openPrEditor('${esc(e.id)}')">수정</button><button class="btn danger xs" onclick="deletePrEntry('${esc(e.id)}')">삭제</button></span>` : ''}
      </div>
      ${linkedPlan ? `<div class="small-note">연결 계획: ${esc(linkedPlan)}</div>` : ''}
      ${linked ? `<div class="small-note">연결 업무: ${esc(linked)}</div>` : ''}
      ${achButtons(e)}
      ${e.body ? `<div class="pr-body">${esc(e.body)}</div>` : ''}
      ${prTableHtml(e.table)}
      ${prImagesBlock(e.images)}
    </div>`;
  }

  function filterPrEntries(entries) {
    const q = prSearch.trim().toLowerCase();
    return (entries || []).filter(e => {
      if (prCatFilter && e.category !== prCatFilter) return false;
      if (q) {
        const hay = `${e.title || ''} ${e.body || ''} ${e.owner || ''} ${e.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function refreshPrBodyOnly() {
    if (page === 'planresult' && prCache && $('prBody')) {
      $('prBody').innerHTML = prHtml(prCache);
      loadAuthImages($('prBody'));
    }
  }

  function prHtml(r) {
    const allPlans = r.entries.filter(e => e.type === 'plan');
    const myPlans = allPlans.filter(e => e.owner === competencyPerson());
    const st = core.planStats(myPlans);
    const filtered = filterPrEntries(r.entries);
    const plans = filtered.filter(e => e.type === 'plan');
    const results = filtered.filter(e => e.type === 'result');
    const rateHead = myPlans.length ? `<div class="notice" style="margin-bottom:12px">내 계획 <b>${myPlans.length}건 중 ${st.done}건 달성</b> · 달성률 <b style="color:var(--green)">${st.ratePct}%</b>${st.partial ? ' · 부분 ' + st.partial + '건' : ''}${st.missed ? ' · 미달성 ' + st.missed + '건' : ''}${st.unchecked ? ' · 미체크 ' + st.unchecked + '건' : ''}
      <div class="rate-bar" style="margin-top:8px"><i style="width:${st.ratePct}%"></i></div></div>` : '';
    const col = (title, items, type, color) => `<div class="card"><h3 class="section-title" style="color:${color}">${title} <span class="section-meta">${items.length}건</span></h3>
      ${type === 'plan' ? `<div class="quick-plan"><input class="field" id="quickPlanTitle" placeholder="계획 한 줄 입력 후 Enter (사진·표는 선택)" onkeydown="if(event.key==='Enter')quickAddPlan()"><button class="btn small" onclick="quickAddPlan()">추가</button></div>` : ''}
      ${items.length ? items.map(prEntryCard).join('') : '<div class="empty">아직 작성된 항목이 없습니다.</div>'}
      <button class="btn secondary" style="margin-top:12px" onclick="openPrEditor(null,'${type}')">＋ ${title} 자세히 추가</button></div>`;
    return rateHead + `<div class="grid pr-cols">${col('계획', plans, 'plan', 'var(--blue)')}${col('결과', results, 'result', 'var(--green)')}</div>`;
  }

  function planresult() {
    const start = prMonday();
    const end = core.addDaysISO(start, 6);
    if (!prMonth) prMonth = core.todayISO().slice(0, 7);
    setTimeout(() => { loadPr(); loadMonthly(prRollupMode === 'quarter'); }, 0);
    const ownerSel = isPL() ? `<select id="prOwner" onchange="setPrOwnerFilter(this.value)">
      <option value="">전체 파트원</option>${loginPeople.map(n => `<option value="${esc(n)}" ${prOwnerFilter === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : '';
    const copyLabel = prRollupMode === 'quarter' ? '분기 정리 텍스트 복사' : '월간 정리 텍스트 복사';
    return pageHead('WEEKLY PLAN / RESULT', '주간 계획/결과', '월요일에 계획 한 줄씩, 금요일 전에 달성 체크. 사진·표는 필요할 때만 넣으세요.',
      `<button class="btn secondary" onclick="printCurrentPage()">인쇄 / PDF</button>`) +
      `<div class="toolbar"><button class="btn secondary small" onclick="movePrWeek(-1)">← 이전 주</button>
        <button class="btn light small" onclick="goPrThisWeek()">이번 주</button>
        <button class="btn secondary small" onclick="movePrWeek(1)">다음 주 →</button>
        <b style="margin-left:6px">${start}(월) ~ ${end}(일)</b>${prWeekOffset === 0 ? ' <span class="status s-blue">이번 주</span>' : ''}${ownerSel}
        <button class="btn light small" onclick="carryOverPlans()">지난주 미달성 이월</button></div>
      <div class="filter-bar">
        <input class="field" value="${esc(prSearch)}" placeholder="주간 계획·결과 제목/내용 검색..." oninput="onPrSearchInput(this.value)">
        <select onchange="setPrCatFilter(this.value)">
          <option value="">전체 분류</option>
          ${core.PR_CATEGORIES.map(c => `<option value="${esc(c)}" ${prCatFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <button class="btn secondary small" onclick="resetPrFilters()">초기화</button>
      </div>
      <div id="prBody"><div class="card"><div class="empty">불러오는 중…</div></div></div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">월간 / 분기 실적 정리 <span class="section-meta">주간 계획·결과를 모아 봅니다</span></h3>
        <div class="toolbar">
          <input type="month" id="prMonthInput" class="field" value="${prMonth}" onchange="setPrMonth(this.value)">
          <div class="tabs">
            <button class="tab ${prRollupMode === 'month' ? 'active' : ''}" id="btnRollupMonth" onclick="loadMonthly(false)">월간 보기</button>
            <button class="tab ${prRollupMode === 'quarter' ? 'active' : ''}" id="btnRollupQuarter" onclick="loadMonthly(true)">분기 보기</button>
          </div>
          <button class="btn small" id="btnCopyRollup" onclick="copyMonthlyText()">${copyLabel}</button>
          <button class="btn light small" onclick="exportMonthlyCsv()">월간/분기 CSV</button>
        </div>
        <div id="prMonthlyBody"><div class="empty">불러오는 중…</div></div></div>`;
  }

  async function loadMonthly(quarter) {
    prRollupMode = quarter ? 'quarter' : 'month';
    if ($('btnRollupMonth')) $('btnRollupMonth').classList.toggle('active', !quarter);
    if ($('btnRollupQuarter')) $('btnRollupQuarter').classList.toggle('active', !!quarter);
    if ($('btnCopyRollup')) $('btnCopyRollup').textContent = quarter ? '분기 정리 텍스트 복사' : '월간 정리 텍스트 복사';

    const box = $('prMonthlyBody');
    if (!box) return;
    let q;
    if (quarter) {
      const y = prMonth.slice(0, 4);
      const m = Number(prMonth.slice(5, 7));
      q = '/api/monthly?quarter=' + y + '-Q' + (Math.floor((m - 1) / 3) + 1);
    } else {
      q = '/api/monthly?month=' + prMonth;
    }
    try {
      const r = await api(q);
      if (!r.ok) throw new Error('load');
      prMonthlyCache = await r.json();
      if ($('prMonthlyBody')) {
        $('prMonthlyBody').innerHTML = monthlyHtml(prMonthlyCache);
        loadAuthImages($('prMonthlyBody'));
      }
    } catch (e) {
      if ($('prMonthlyBody')) $('prMonthlyBody').innerHTML = '<div class="empty">월간/분기 정리를 불러오지 못했습니다.</div>';
    }
  }

  function monthlyHtml(r) {
    const catLine = Object.entries(r.counts.byCategory).map(([c, v]) => c + ' 계획 ' + v.plan + '·결과 ' + v.result).join(' / ');
    const head = `<div class="notice"><b>${esc(r.label)}</b> (${r.start} ~ ${r.end}) · 계획 ${r.counts.plan}건 · 결과 ${r.counts.result}건<br>${esc(catLine)}</div>`;
    if (!r.weeks.length) return head + '<div class="empty">등록된 계획/결과가 없습니다.</div>';
    return head + r.weeks.map(w => `<h4 style="margin:16px 0 8px">${w.weekStart}(월) ~ ${w.weekEnd}(일) 주</h4>` +
      w.members.map(m => `<div style="margin:8px 0"><b>${esc(m.name)}</b>${m.entries.map(e =>
        `<div class="issue"><i class="dot" style="background:${e.type === 'plan' ? 'var(--blue)' : 'var(--green)'}"></i><div>
          <strong>${e.type === 'plan' ? '계획' : '결과'} · ${esc(e.category)} · ${esc(e.title)}</strong>
          ${e.body ? `<p style="white-space:pre-wrap">${esc(e.body)}</p>` : ''}${prTableHtml(e.table)}
          ${prImagesBlock(e.images)}
        </div></div>`).join('')}</div>`).join('')).join('');
  }

  async function loadPr() {
    const box = $('prBody');
    if (!box) return;
    try {
      const q = '/api/plan-results?start=' + prMonday() + (prOwnerFilter ? '&owner=' + encodeURIComponent(prOwnerFilter) : '');
      const r = await api(q);
      if (!r.ok) throw new Error('load');
      prCache = await r.json();
      if (page === 'planresult' && $('prBody')) {
        $('prBody').innerHTML = prHtml(prCache);
        loadAuthImages($('prBody'));
      }
    } catch (e) {
      if ($('prBody')) $('prBody').innerHTML = '<div class="card"><div class="empty">계획/결과를 불러오지 못했습니다. 서버 연결을 확인하세요.</div></div>';
    }
  }

  async function copyMonthlyText() {
    if (!prMonthlyCache) await loadMonthly(prRollupMode === 'quarter');
    if (!prMonthlyCache) { showToast('정리 데이터를 불러오지 못했습니다.', 'err'); return; }
    await copyTextSafe(prMonthlyCache.text, (prRollupMode === 'quarter' ? '분기' : '월간') + ' 정리 텍스트를 복사했습니다.');
  }

  async function exportMonthlyCsv() {
    if (!prMonthlyCache) await loadMonthly(prRollupMode === 'quarter');
    if (!prMonthlyCache) { showToast('정리 데이터를 불러오지 못했습니다.', 'err'); return; }
    const rows = [];
    for (const w of prMonthlyCache.weeks) {
      for (const m of w.members) {
        for (const e of m.entries) {
          rows.push([
            w.weekStart + ' ~ ' + w.weekEnd,
            m.name,
            e.type === 'plan' ? '계획' : '결과',
            e.category || '',
            e.title || '',
            e.type === 'plan' ? (ACH_LABEL[e.achievement] || '미체크') : '',
            e.body || ''
          ]);
        }
      }
    }
    downloadCsv('smartwork-rollup-' + core.todayISO() + '.csv', ['주차', '작성자', '구분', '분류', '제목', '달성여부', '내용'], rows);
  }

  async function setAchievement(id, val) {
    const r = await api('/api/plan-results/' + id + '/achievement', { method: 'POST', body: { achievement: val || null } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '달성 체크 실패', 'err'); return; }
    invalidateCaches();
    loadPr();
    loadMonthly(prRollupMode === 'quarter');
  }

  async function quickAddPlan() {
    const inp = $('quickPlanTitle');
    const title = inp.value.trim();
    if (!title) { showToast('계획 제목 한 줄만 입력하세요.', 'warn'); return; }
    const r = await api('/api/plan-results', {
      method: 'POST',
      body: { type: 'plan', category: '업무', title, body: '', table: null, images: [], weekStart: prMonday() }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '저장 실패', 'err'); return; }
    inp.value = '';
    invalidateCaches();
    loadPr();
    loadMonthly(prRollupMode === 'quarter');
  }

  async function carryOverPlans() {
    if (!confirm('지난주 미달성 계획을 이번 주로 이월할까요? (같은 제목은 건너뜁니다)')) return;
    const r = await api('/api/plan-results/carry-over', { method: 'POST', body: { toWeekStart: prMonday() } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '이월 실패', 'err'); return; }
    showToast(j.carried ? ('지난주 미달성 계획 ' + j.carried + '건을 이월했습니다.' + (j.skipped ? ' (중복 ' + j.skipped + '건 건너뜀)' : '')) : '이월할 지난주 미달성 계획이 없습니다.', j.carried ? 'ok' : 'warn');
    invalidateCaches();
    loadPr();
    loadMonthly(prRollupMode === 'quarter');
  }

  /* --- 주간 계획/결과 모달 편집기 --- */
  function prTableEditorHtml() {
    if (!prEditTable) {
      return '<div class="small-note">표가 없습니다. 첫 행은 제목 행으로 표시됩니다.</div><div class="toolbar" style="margin-top:8px"><button class="btn light small" onclick="prInitTable()">＋ 표 추가</button></div>';
    }
    return `<div class="table-wrap"><table class="pr-table pr-table-edit"><tbody>${prEditTable.map((row, i) =>
      `<tr>${row.map((c, j) => `<td><input value="${esc(c)}" oninput="prEditCell(${i},${j},this.value)"></td>`).join('')}
        <td><button class="btn secondary small" onclick="prDelRow(${i})">행 삭제</button></td></tr>`).join('')}</tbody></table></div>
      <div class="toolbar" style="margin-top:8px"><button class="btn light small" onclick="prAddRow()">＋ 행 추가</button>
        <button class="btn light small" onclick="prAddCol()">＋ 열 추가</button>
        <button class="btn secondary small" onclick="prClearTable()">표 제거</button></div>`;
  }

  function prImagesHtml() {
    return prEditImages.length ? `<div class="pr-images">${prEditImages.map((im, i) =>
      `<span class="pr-thumb"><img data-auth-file="${esc(im.file)}" alt="${esc(im.name)}"><button class="btn secondary small" onclick="prDelImg(${i})">삭제</button></span>`).join('')}</div>`
      : '<div class="small-note">첨부 이미지가 없습니다. 파일 선택 또는 본문에 Ctrl+V 붙여넣기로 추가하세요. (장당 5MB 이하)</div>';
  }

  function refreshPrEditorParts() {
    if ($('prTableBox')) $('prTableBox').innerHTML = prTableEditorHtml();
    if ($('prImagesBox')) {
      $('prImagesBox').innerHTML = prImagesHtml();
      loadAuthImages($('prImagesBox'));
    }
  }

  async function prUploadFile(file) {
    if (!file || !file.type.startsWith('image/')) { showToast('이미지 파일만 첨부할 수 있습니다.', 'warn'); return; }
    if (file.size > 5 * 1024 * 1024) { showToast('이미지는 5MB 이하만 첨부할 수 있습니다.', 'warn'); return; }
    const dataBase64 = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).split(',')[1]);
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    const r = await api('/api/upload', { method: 'POST', body: { name: file.name || '붙여넣은 이미지.png', mime: file.type, dataBase64 } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '이미지 업로드 실패', 'err'); return; }
    prEditImages.push({ file: j.file, name: j.name });
    refreshPrEditorParts();
    showToast('이미지를 첨부했습니다.', 'ok');
  }

  function openPrEditor(id, type, preset) {
    const e = id && prCache ? prCache.entries.find(x => x.id === id) : null;
    if (id && !e) { showToast('항목을 찾을 수 없습니다. 새로고침 후 다시 시도하세요.', 'err'); return; }
    const pre = preset || {};
    const t = e ? e.type : (type || 'plan');
    prEditImages = e ? core.clone(e.images || []) : [];
    prEditTable = e && e.table ? core.clone(e.table) : null;
    const myTasks = data.tasks.filter(x => x.owner === competencyPerson());
    const myPlans = prCache ? prCache.entries.filter(x => x.type === 'plan' && x.owner === competencyPerson()) : [];
    const selCat = e ? e.category : (pre.category || '업무');
    const selTask = e ? e.linkedTaskId : (pre.linkedTaskId || '');
    const selPlan = e ? e.linkedPlanId : (pre.linkedPlanId || '');
    const initTitle = e ? e.title : (pre.title || '');
    openModal((t === 'plan' ? '주간 계획' : '주간 결과') + (e ? ' 수정' : ' 추가'), `<div class="form-grid">
      <div class="form-item"><label>분류</label><select id="prCat">${core.PR_CATEGORIES.map(c => `<option ${selCat === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="form-item"><label>연결 업무 (선택)</label><select id="prTask"><option value="">연결 안 함</option>${myTasks.map(x => `<option value="${esc(x.id)}" ${selTask === x.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></div>
      ${t === 'result' ? `<div class="form-item"><label>연결 계획 (선택)</label><select id="prPlan"><option value="">연결 안 함</option>${myPlans.map(x => `<option value="${esc(x.id)}" ${selPlan === x.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></div>` : ''}
      ${t === 'plan' ? `<div class="form-item"><label>달성 체크</label><select id="prAch"><option value="">미체크</option>${core.ACH_STATES.map(a => `<option value="${a}" ${e && e.achievement === a ? 'selected' : ''}>${ACH_LABEL[a]}</option>`).join('')}</select></div>` : ''}
      <div class="form-item full"><label>제목 *</label><input class="field" id="prTitle" value="${esc(initTitle)}" placeholder="예: AP4 DL Filtering 조건 개선"></div>
      <div class="form-item full"><label>내용 (자유 양식 · 이미지 Ctrl+V 붙여넣기 가능)</label>
        <textarea id="prBodyText" style="min-height:120px" placeholder="계획/결과를 자유롭게 작성하세요. 캡처 이미지는 여기에 붙여넣으면 첨부됩니다.">${e ? esc(e.body) : ''}</textarea></div>
      <div class="form-item full"><label>표</label><div id="prTableBox">${prTableEditorHtml()}</div></div>
      <div class="form-item full"><label>이미지 첨부</label><div id="prImagesBox">${prImagesHtml()}</div>
        <input type="file" id="prFile" accept="image/*" multiple style="margin-top:8px"></div>
    </div>`, null);

    loadAuthImages($('prImagesBox'));
    modalAction = () => {
      const title = $('prTitle').value.trim();
      if (!title) { showToast('제목을 입력해 주세요.', 'warn'); return false; }
      const payload = {
        type: t,
        category: $('prCat').value,
        title,
        body: $('prBodyText').value,
        table: prEditTable,
        images: prEditImages,
        linkedTaskId: $('prTask').value || null,
        linkedPlanId: $('prPlan') ? ($('prPlan').value || null) : null,
        achievement: $('prAch') ? ($('prAch').value || null) : (e ? e.achievement || null : null),
        weekStart: e ? e.weekStart : prMonday()
      };
      (async () => {
        const r = await api(e ? '/api/plan-results/' + e.id : '/api/plan-results', { method: e ? 'PUT' : 'POST', body: payload });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(j.error || '저장 실패', 'err'); return; }
        closeModal();
        invalidateCaches();
        loadPr();
        loadMonthly(prRollupMode === 'quarter');
        showToast('저장했습니다.', 'ok');
      })();
      return false;
    };
    $('prFile').addEventListener('change', async ev => {
      for (const f of ev.target.files) await prUploadFile(f);
      ev.target.value = '';
    });
    $('prBodyText').addEventListener('paste', async ev => {
      const items = [...((ev.clipboardData || {}).items || [])].filter(i => i.type.startsWith('image/'));
      if (items.length) {
        ev.preventDefault();
        for (const i of items) await prUploadFile(i.getAsFile());
      }
    });
  }

  function openResultFromPlan(planId) {
    const plan = prCache ? prCache.entries.find(x => x.id === planId) : null;
    if (!plan) { showToast('연결할 계획을 찾을 수 없습니다.', 'err'); return; }
    openPrEditor(null, 'result', {
      category: plan.category,
      title: plan.title,
      linkedTaskId: plan.linkedTaskId || '',
      linkedPlanId: plan.id
    });
  }

  async function deletePrEntry(id) {
    if (!confirm('이 항목을 삭제할까요?')) return;
    const r = await api('/api/plan-results/' + id, { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '삭제 실패', 'err'); return; }
    invalidateCaches();
    loadPr();
    loadMonthly(prRollupMode === 'quarter');
    showToast('삭제했습니다.', 'ok');
  }

  // ===== 설정 화면 =====
  function settings() {
    const memberManageHtml = isPL() ? `<div class="table-wrap"><table><thead><tr><th>이름</th><th>구분</th><th>작업</th></tr></thead><tbody>
      <tr><td><b>${esc(adminName())}</b></td><td>PL (관리자)</td><td>-</td></tr>
      ${data.members.map(n => `<tr><td><b>${esc(n)}</b></td><td>파트원</td><td><div class="row-actions">
        <button class="btn secondary xs" onclick="renameMemberPrompt('${esc(n)}')">이름 변경</button>
        <button class="btn danger xs" onclick="removeMemberPrompt('${esc(n)}')">제외</button>
      </div></td></tr>`).join('')}
    </tbody></table></div>
    <div class="toolbar" style="margin-top:12px">
      <input id="newMemberName" class="field" style="max-width:200px" placeholder="새 파트원 (예: 김 선임)">
      <button class="btn small" onclick="addMemberAction()">＋ 파트원 추가</button>
    </div>`
      : `<div class="table-wrap"><table><thead><tr><th>이름</th><th>역할</th></tr></thead><tbody>${data.members.map(n => `<tr><td><b>${esc(n)}</b></td><td>파트원</td></tr>`).join('')}</tbody></table></div>`;

    return pageHead('SETTINGS', '관리 설정', '파트원 명단, 계정, 백업 및 개인 데이터를 관리합니다.') +
      `<div class="grid two-col">
        <div class="card"><h3 class="section-title">파트원 관리</h3>${memberManageHtml}
          <div class="note">이름을 변경하면 기존 업무·일일 실적·성과·역량평가 기록이 새 이름으로 자동 연동됩니다.</div>
        </div>
        <div class="card"><h3 class="section-title">업무 유형</h3>${core.CATEGORIES.map(c => `<div class="issue"><i class="dot" style="background:var(--blue)"></i><div><strong>${esc(c)}</strong></div></div>`).join('')}
          <div class="note">성과 분석과 업무 분류에 공통으로 사용됩니다.</div>
        </div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">내 데이터 가져가기</h3><p class="sub">데이터는 PL PC 서버에 저장됩니다. 본인이 작성한 업무·실적·성과·평가를 JSON 파일로 내려받을 수 있습니다.</p>
        <div class="toolbar" style="margin-top:14px"><button class="btn" onclick="exportMine()">내 데이터 가져가기(JSON)</button></div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="section-title">계정 / 백업 및 복원</h3>
        <div class="toolbar" style="margin-top:6px">
          <button class="btn secondary" onclick="openChangePasswordModal()">비밀번호 변경</button>
          ${isPL() ? '<button class="btn secondary" onclick="exportData()">전체 백업 다운로드(JSON)</button><button class="btn light" onclick="triggerRestoreFile()">백업 파일 복원(JSON)</button><input type="file" id="restoreFileInput" accept="application/json,.json" class="hidden" onchange="handleRestoreFile(this)">' : ''}
        </div>
        ${isPL() ? `<h4 style="margin:16px 0 8px">파트원 계정 관리 (PL)</h4><div id="accountList" class="sub">불러오는 중…</div>
          <div class="toolbar" style="margin-top:10px">
            <select id="acctName" class="field" style="max-width:200px">${loginPeople.map(n => `<option>${esc(n)}</option>`).join('')}</select>
            <input id="acctPw" type="password" class="field" style="max-width:220px" placeholder="초기 비밀번호 (4자 이상)">
            <button class="btn" onclick="setAccount()">계정 생성 / 비밀번호 초기화</button>
          </div>
          <div class="note">초기 비밀번호를 정해 파트원에게 알려 주세요. 파트원은 로그인 후 설정에서 비밀번호를 바꿀 수 있습니다.</div>
          <h4 style="margin:18px 0 8px">일별 자동 백업 현황 (최근 보관)</h4><div id="dailyBackupList" class="sub">불러오는 중…</div>` : ''}
        <div class="notice">⚠️ 이 시스템은 회사 내부망 전용입니다. 서버 PC가 켜져 있어야 접속할 수 있습니다.</div>
      </div>`;
  }

  // ===== 모달 & CRUD 액션 =====
  function openModal(title, body, saveFn) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = body;
    modalAction = saveFn;
    $('modalBack').classList.add('show');
  }

  function closeModal() {
    $('modalBack').classList.remove('show');
    modalAction = null;
  }

  function openTask(taskId) {
    const existing = taskId ? data.tasks.find(t => t.id === taskId) : null;
    if (taskId && !existing) { showToast('업무를 찾을 수 없습니다.', 'err'); return; }
    const owners = isPL() ? competencyPeople() : [currentUser];
    const ownerDefault = existing ? existing.owner : (isPL() && teamTab !== 'all' ? teamTab : owners[0]);

    openModal(existing ? '업무 수정' : '주간 업무계획 등록', `<div class="form-grid">
      <div class="form-item full"><label>업무명 *</label><input class="field" id="fTitle" value="${existing ? esc(existing.title) : ''}" placeholder="예: AP4 DL Filtering 개선"></div>
      <div class="form-item"><label>담당자</label><select id="fOwner" ${!isPL() ? 'disabled' : ''}>${owners.map(n => `<option ${ownerDefault === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="form-item"><label>업무 유형</label><select id="fCategory">${core.CATEGORIES.map(c => `<option ${existing && existing.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="form-item"><label>중요도</label><select id="fPriority">${core.PRIORITIES.map(p => `<option ${(existing ? existing.priority : '중') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
      <div class="form-item"><label>목표 완료일</label><input class="field" id="fDue" type="date" value="${existing ? esc(existing.due || '') : core.datePlus(4)}"></div>
      ${existing ? `<div class="form-item"><label>상태</label><select id="fStatus">${core.TASK_STATUSES.map(s => `<option ${existing.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>` : ''}
      <div class="form-item full"><label>목표 및 완료 기준</label><textarea id="fGoal" placeholder="이번 주 달성하려는 결과를 간단히 입력">${existing ? esc(existing.goal || '') : ''}</textarea></div>
    </div>`, () => {
      const title = $('fTitle').value.trim();
      if (!title) { showToast('업무명을 입력해 주세요.', 'warn'); return false; }
      const nowIso = new Date().toISOString();
      if (existing) {
        existing.title = title;
        existing.owner = $('fOwner').value;
        existing.category = $('fCategory').value;
        existing.priority = $('fPriority').value;
        existing.due = $('fDue').value;
        existing.goal = $('fGoal').value;
        const nextStatus = $('fStatus').value;
        if (nextStatus === '완료' && existing.status !== '완료') existing.completedAt = core.todayISO();
        else if (nextStatus !== '완료') delete existing.completedAt;
        existing.status = nextStatus;
        existing.updatedAt = nowIso;
        showToast('업무를 수정했습니다.', 'ok');
      } else {
        data.tasks.push({
          id: core.randomHex(5),
          owner: $('fOwner').value,
          title,
          category: $('fCategory').value,
          priority: $('fPriority').value,
          due: $('fDue').value,
          goal: $('fGoal').value,
          status: '진행',
          created: core.todayISO(),
          updatedAt: nowIso
        });
        showToast('업무를 등록했습니다.', 'ok');
      }
      save();
      render();
      return true;
    });
  }

  function changeTaskStatus(taskId, nextStatus) {
    const t = data.tasks.find(x => x.id === taskId);
    if (!t || !canModifyRecord(t.owner)) return;
    t.status = nextStatus;
    t.updatedAt = new Date().toISOString();
    if (nextStatus === '완료') t.completedAt = core.todayISO();
    else delete t.completedAt;
    save();
    render();
    showToast(`상태를 '${nextStatus}'(으)로 변경했습니다.`, 'ok');
  }

  function deleteTask(taskId) {
    const idx = data.tasks.findIndex(t => t.id === taskId);
    if (idx < 0) return;
    const t = data.tasks[idx];
    if (!canModifyRecord(t.owner)) return;
    if (!confirm(`'${t.title}' 업무를 삭제할까요? (연결된 일일 실적은 삭제되지 않습니다)`)) return;
    data.tasks.splice(idx, 1);
    pendingDeletes.tasks.push(taskId);
    save();
    render();
    showToast('업무를 삭제했습니다.', 'ok');
  }

  function openLog(taskId, logId) {
    const existing = logId ? data.logs.find(l => l.id === logId) : null;
    if (logId && !existing) { showToast('실적 기록을 찾을 수 없습니다.', 'err'); return; }
    const opts = data.tasks.filter(t => isPL() || t.owner === currentUser);
    if (!opts.length && !existing) { showToast('먼저 주간 업무계획을 등록해 주세요.', 'warn'); return; }

    const selectedTaskId = existing ? existing.taskId : taskId;
    openModal(existing ? '일일 업무실적 수정' : '일일 업무실적 입력', `<div class="form-grid">
      <div class="form-item full"><label>수행 업무 *</label><select id="lTask">${opts.map(t => `<option value="${esc(t.id)}" ${t.id === selectedTaskId ? 'selected' : ''}>${esc(t.owner)} · ${esc(t.title)}</option>`).join('')}</select></div>
      <div class="form-item"><label>작성 날짜</label><input class="field" id="lDate" type="date" value="${existing ? esc(existing.date) : core.todayISO()}"></div>
      <div class="form-item"><label>진행 상태</label><select id="lStatus">${['진행', '완료', '보류'].map(st => `<option ${(existing ? existing.status : '진행') === st ? 'selected' : ''}>${st}</option>`).join('')}</select></div>
      <div class="form-item full"><label>수행한 내용 *</label><textarea id="lDetail" placeholder="오늘 실제로 수행한 내용을 한두 문장으로 입력">${existing ? esc(existing.detail || '') : ''}</textarea></div>
      <div class="form-item full"><label>이슈 / 지원 요청 (선택)</label><textarea id="lIssue" placeholder="문제 또는 PL 지원이 필요한 내용이 있을 때만 입력">${existing ? esc(existing.issue || '') : ''}</textarea></div>
    </div>`, () => {
      const detail = $('lDetail').value.trim();
      if (!detail) { showToast('수행한 내용을 입력해 주세요.', 'warn'); return false; }
      const task = data.tasks.find(t => t.id === $('lTask').value);
      const owner = task ? task.owner : (existing ? existing.owner : currentUser);
      const date = $('lDate').value || core.todayISO();
      const status = $('lStatus').value;
      const issue = $('lIssue').value;
      const nowIso = new Date().toISOString();

      if (existing) {
        existing.taskId = $('lTask').value;
        existing.owner = owner;
        existing.date = date;
        existing.status = status;
        existing.detail = detail;
        existing.issue = issue;
        existing.updatedAt = nowIso;
        showToast('일일 실적을 수정했습니다.', 'ok');
      } else {
        data.logs.push({
          id: core.randomHex(5),
          taskId: $('lTask').value,
          owner,
          date,
          status,
          detail,
          issue,
          updatedAt: nowIso
        });
        showToast('일일 실적을 등록했습니다.', 'ok');
      }
      if (task) {
        if (status === '완료') { task.status = '완료'; task.completedAt = date; }
        else if (status === '진행' && task.status === '완료') { task.status = '진행'; delete task.completedAt; }
      }
      save();
      render();
      return true;
    });
  }

  function deleteLog(logId) {
    const idx = data.logs.findIndex(l => l.id === logId);
    if (idx < 0) return;
    if (!canModifyRecord(data.logs[idx].owner)) return;
    if (!confirm('이 일일 실적을 삭제할까요?')) return;
    data.logs.splice(idx, 1);
    pendingDeletes.logs.push(logId);
    save();
    render();
    showToast('일일 실적을 삭제했습니다.', 'ok');
  }

  function openAchievement(achId) {
    const existing = achId ? data.achievements.find(a => a.id === achId) : null;
    if (achId && !existing) { showToast('성과 기록을 찾을 수 없습니다.', 'err'); return; }
    const owners = isPL() ? competencyPeople() : [currentUser];
    openModal(existing ? '주요 성과 수정' : '주요 성과 등록', `<div class="form-grid">
      <div class="form-item"><label>담당자</label><select id="aOwner" ${!isPL() ? 'disabled' : ''}>${owners.map(n => `<option ${(existing ? existing.owner : owners[0]) === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="form-item"><label>성과 유형</label><select id="aCategory">${core.CATEGORIES.map(c => `<option ${existing && existing.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="form-item"><label>등록일</label><input class="field" id="aDate" type="date" value="${existing ? esc(existing.date) : core.todayISO()}"></div>
      <div class="form-item full"><label>성과명 *</label><input class="field" id="aTitle" value="${existing ? esc(existing.title) : ''}" placeholder="예: 검사 자동판정 적용 확대"></div>
      <div class="form-item full"><label>성과 내용</label><textarea id="aDetail" placeholder="무엇을 개선했고 어떤 결과가 있었는지 입력">${existing ? esc(existing.detail || '') : ''}</textarea></div>
      <div class="form-item full"><label>정량 효과 / 수치 (선택)</label><input class="field" id="aImpact" value="${existing ? esc(existing.impact || '') : ''}" placeholder="예: 자동화율 70% → 85%, 검사시간 20% 단축"></div>
    </div>`, () => {
      const title = $('aTitle').value.trim();
      if (!title) { showToast('성과명을 입력해 주세요.', 'warn'); return false; }
      const nowIso = new Date().toISOString();
      if (existing) {
        existing.owner = $('aOwner').value;
        existing.category = $('aCategory').value;
        existing.date = $('aDate').value || core.todayISO();
        existing.title = title;
        existing.detail = $('aDetail').value;
        existing.impact = $('aImpact').value;
        existing.updatedAt = nowIso;
        showToast('주요 성과를 수정했습니다.', 'ok');
      } else {
        data.achievements.push({
          id: core.randomHex(5),
          owner: $('aOwner').value,
          category: $('aCategory').value,
          title,
          detail: $('aDetail').value,
          impact: $('aImpact').value,
          date: $('aDate').value || core.todayISO(),
          updatedAt: nowIso
        });
        showToast('주요 성과를 등록했습니다.', 'ok');
      }
      save();
      render();
      return true;
    });
  }

  function deleteAchievement(achId) {
    const idx = data.achievements.findIndex(a => a.id === achId);
    if (idx < 0) return;
    if (!canModifyRecord(data.achievements[idx].owner)) return;
    if (!confirm('이 주요 성과를 삭제할까요?')) return;
    data.achievements.splice(idx, 1);
    pendingDeletes.achievements.push(achId);
    save();
    render();
    showToast('주요 성과를 삭제했습니다.', 'ok');
  }

  function openFeedback(fbId) {
    if (!isPL()) { showToast('PL 계정에서만 피드백을 관리할 수 있습니다.', 'warn'); return; }
    const existing = fbId ? data.feedbacks.find(f => f.id === fbId) : null;
    if (fbId && !existing) { showToast('피드백을 찾을 수 없습니다.', 'err'); return; }
    openModal(existing ? 'PL 피드백 수정' : 'PL 피드백 등록', `<div class="form-grid">
      <div class="form-item"><label>대상 파트원</label><select id="pOwner">${data.members.map(n => `<option ${existing && existing.owner === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="form-item"><label>피드백 유형</label><select id="pType">${core.FEEDBACK_TYPES.map(t => `<option ${existing && existing.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="form-item full"><label>피드백 내용 *</label><textarea id="pText" placeholder="구체적인 성과, 개선점 또는 지원 내용을 입력">${existing ? esc(existing.text || '') : ''}</textarea></div>
    </div>`, () => {
      const text = $('pText').value.trim();
      if (!text) { showToast('피드백 내용을 입력해 주세요.', 'warn'); return false; }
      const nowIso = new Date().toISOString();
      if (existing) {
        existing.owner = $('pOwner').value;
        existing.type = $('pType').value;
        existing.text = text;
        existing.updatedAt = nowIso;
        showToast('피드백을 수정했습니다.', 'ok');
      } else {
        data.feedbacks.push({
          id: core.randomHex(5),
          owner: $('pOwner').value,
          type: $('pType').value,
          text,
          reply: true,
          date: core.todayISO(),
          updatedAt: nowIso
        });
        showToast('피드백을 등록했습니다.', 'ok');
      }
      save();
      render();
      return true;
    });
  }

  function deleteFeedback(fbId) {
    if (!isPL()) return;
    const idx = data.feedbacks.findIndex(f => f.id === fbId);
    if (idx < 0) return;
    if (!confirm('이 피드백을 삭제할까요?')) return;
    data.feedbacks.splice(idx, 1);
    save();
    render();
    showToast('피드백을 삭제했습니다.', 'ok');
  }

  function openProfileEditor(personName) {
    if (!isPL() && personName !== competencyPerson()) return;
    const cur = data.profiles[personName] || core.createDefaultProfile();
    openModal(`인력 프로필 편집 · ${personName}`, `<div class="form-grid">
      <div class="form-item"><label>역할 / 구분</label><input class="field" id="pfRole" value="${esc(cur.role || '파트원')}"></div>
      <div class="form-item"><label>상태 메모</label><input class="field" id="pfStatus" value="${esc(cur.status || '')}"></div>
      <div class="form-item"><label>AX Level</label><input class="field" id="pfAx" value="${esc(cur.official?.ax || '확인 필요')}"></div>
      <div class="form-item"><label>MAS</label><input class="field" id="pfMas" value="${esc(cur.official?.mas || '확인 필요')}"></div>
      <div class="form-item full"><label>기타 자격 / 인증 (쉼표로 구분)</label><input class="field" id="pfCerts" value="${esc((cur.certs || []).join(', '))}" placeholder="예: 6시그마 GB, Spotfire Expert"></div>
      ${core.SKILL_NAMES.map((skill, idx) => `<div class="form-item full"><label>${esc(skill)} 메모</label><input class="field" id="pfNote${idx}" value="${esc(cur.notes?.[skill] || '')}"></div>`).join('')}
    </div>`, () => {
      const notes = {};
      core.SKILL_NAMES.forEach((skill, idx) => {
        notes[skill] = $('pfNote' + idx).value.trim() || '확인 필요';
      });
      data.profiles[personName] = {
        role: $('pfRole').value.trim() || '파트원',
        status: $('pfStatus').value.trim(),
        official: {
          ax: $('pfAx').value.trim() || '확인 필요',
          mas: $('pfMas').value.trim() || '확인 필요'
        },
        certs: $('pfCerts').value.split(',').map(s => s.trim()).filter(Boolean),
        notes
      };
      save();
      render();
      showToast(`${personName} 프로필을 저장했습니다.`, 'ok');
      return true;
    });
  }

  function openChangePasswordModal() {
    openModal('비밀번호 변경', `<div class="form-grid">
      <div class="form-item full"><label>현재 비밀번호</label><input class="field" type="password" id="cpCurrent" autocomplete="current-password"></div>
      <div class="form-item full"><label>새 비밀번호 (4자 이상)</label><input class="field" type="password" id="cpNext" autocomplete="new-password"></div>
      <div class="form-item full"><label>새 비밀번호 확인</label><input class="field" type="password" id="cpConfirm" autocomplete="new-password"></div>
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
        if (j.token && !demoMode) {
          authToken = j.token;
          sessionStorage.setItem(STORAGE_TOKEN_KEY, authToken);
        }
        closeModal();
        showToast('비밀번호를 변경했습니다.', 'ok');
      })();
      return false;
    };
  }

  // ===== 파트원 관리 & 백업 복원 (PL 전용) =====
  async function loadAccounts() {
    const box = $('accountList');
    if (!box) return;
    const r = await api('/api/accounts');
    if (!r.ok) { box.textContent = '계정 목록을 불러오지 못했습니다.'; return; }
    const j = await r.json();
    box.innerHTML = j.accounts.map(a => esc(a.name) + ' : ' + (a.hasAccount ? '계정 있음' : '<b style="color:var(--red)">계정 없음</b>')).join('<br>');
  }

  async function setAccount() {
    const name = $('acctName').value;
    const pw = $('acctPw').value;
    if (pw.length < 4) { showToast('초기 비밀번호는 4자 이상이어야 합니다.', 'warn'); return; }
    const r = await api('/api/accounts', { method: 'POST', body: { name, password: pw } });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      showToast(name + ' 계정을 설정했습니다.', 'ok');
      $('acctPw').value = '';
      loadAccounts();
    } else {
      showToast(j.error || '설정 실패', 'err');
    }
  }

  async function addMemberAction() {
    const inp = $('newMemberName');
    const name = inp ? inp.value.trim() : '';
    if (!name) { showToast('추가할 파트원 이름을 입력해 주세요.', 'warn'); return; }
    const r = await api('/api/members', { method: 'POST', body: { name } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '파트원 추가 실패', 'err'); return; }
    await loadData();
    invalidateCaches();
    refreshDemoSwitcher();
    render();
    showToast(`${name} 님을 파트원으로 추가했습니다.`, 'ok');
  }

  async function renameMemberPrompt(oldName) {
    const newName = prompt(`'${oldName}' 님의 새 표기를 입력하세요 (예: 김 책임)`, oldName);
    if (!newName || newName.trim() === oldName) return;
    const r = await api('/api/members', { method: 'PUT', body: { oldName, newName: newName.trim() } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '이름 변경 실패', 'err'); return; }
    await loadData();
    invalidateCaches();
    refreshDemoSwitcher();
    render();
    showToast(`이름을 '${newName.trim()}'(으)로 변경했습니다.`, 'ok');
  }

  async function removeMemberPrompt(name) {
    if (!confirm(`'${name}' 님을 현재 파트원 명단에서 제외할까요? (기존 업무·실적·평가 데이터는 보존됩니다)`)) return;
    const removeAccount = confirm(`'${name}' 님의 로그인 계정도 함께 삭제할까요? (확인=계정 삭제, 취소=명단에서만 제외)`);
    const r = await api('/api/members', { method: 'DELETE', body: { name, removeAccount } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(j.error || '제외 실패', 'err'); return; }
    await loadData();
    invalidateCaches();
    refreshDemoSwitcher();
    render();
    showToast(`${name} 님을 명단에서 제외했습니다.`, 'ok');
  }

  function triggerRestoreFile() {
    if ($('restoreFileInput')) $('restoreFileInput').click();
  }

  async function handleRestoreFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (!confirm(`'${file.name}' 백업 파일로 현재 데이터를 복원할까요?\n서버에는 복원 직전 상태가 자동 백업됩니다.`)) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const r = await api('/api/restore', { method: 'POST', body: parsed });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || '복원 실패', 'err'); return; }
      data = core.ensureAppShape(j.data);
      loginPeople = core.getPeople(data);
      invalidateCaches();
      refreshDemoSwitcher();
      render();
      showToast('백업 파일로부터 데이터를 복원했습니다.', 'ok');
    } catch (e) {
      showToast('올바른 JSON 백업 파일이 아닙니다.', 'err');
    }
  }

  // ===== 다운로드 & 로그인/렌더 =====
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

  async function loadDailyBackups() {
    const box = $('dailyBackupList');
    if (!box) return;
    try {
      const r = await api('/api/backups');
      if (!r.ok) { box.textContent = '백업 목록을 불러오지 못했습니다.'; return; }
      const j = await r.json();
      const list = j.backups || [];
      if (!list.length) {
        box.textContent = j.demo ? '테스트 모드에서는 일별 파일 백업을 생성하지 않습니다.' : '아직 생성된 일별 백업이 없습니다.';
        return;
      }
      box.innerHTML = `<div class="backup-list">${list.slice(0, 10).map(b => `<div class="backup-item">
        <span><b>${esc(b.date)}</b> · ${esc(b.file)} (${Math.max(1, Math.round(b.size / 1024))} KB)</span>
        <button class="btn secondary xs" onclick="downloadDailyBackup('${esc(b.file)}')">내려받기</button>
      </div>`).join('')}</div>`;
    } catch (e) {
      box.textContent = '백업 목록 조회 중 오류가 발생했습니다.';
    }
  }

  function downloadDailyBackup(file) {
    downloadFrom('/api/backups/' + encodeURIComponent(file), file);
  }

  function exportMine() { downloadFrom('/api/my-data', 'smartwork-my-data.json'); }
  function exportData() { downloadFrom('/api/backup', 'smart-work-backup.json'); }

  function render() {
    initUser();
    if (page === 'settings' && isPL()) {
      loadAccounts();
      loadDailyBackups();
    }
    const crumbs = {
      dashboard: 'Dashboard',
      mywork: 'My Work',
      team: 'Team Work',
      performance: 'Performance',
      competency: '기술역량 관리',
      weekly: '주간 보고',
      planresult: '주간 계획/결과',
      settings: 'Settings'
    };
    const pages = { dashboard, mywork, team, performance, competency, weekly, planresult, settings };
    $('crumb').textContent = crumbs[page] || 'Dashboard';
    $('appContent').innerHTML = (pages[page] || dashboard)();
  }

  function refreshDemoSwitcher() {
    if (!demoMode) return;
    const sw = $('demoSwitch');
    if (!sw) return;
    const curName = competencyPerson();
    sw.innerHTML = loginPeople.map(n => `<option ${n === curName ? 'selected' : ''}>${esc(n)}</option>`).join('');
  }

  function enterDemoLogin() {
    demoMode = true;
    needsSetup = false;
    api('/api/status').then(r => r.json()).then(st => {
      if (st && Array.isArray(st.people)) {
        loginPeople = st.people;
        $('loginName').innerHTML = loginPeople.map(n => `<option>${esc(n)}</option>`).join('');
      }
    }).catch(() => {});
    $('loginDemoBadge').classList.remove('hidden');
    $('demoResetBtn').classList.remove('hidden');
    $('loginSub').textContent = '검사기술팀 검사운영 파트 업무관리 · 이름만 고르고 바로 테스트하세요';
    $('loginNote').textContent = '비밀번호가 필요 없습니다. 입력한 내용은 이 브라우저(localStorage)에만 저장되고, 실제 회사 서버 데이터와는 연결되지 않아요.';
    refreshLoginForm();
  }

  function refreshLoginForm() {
    if (demoMode) {
      $('loginPwWrap').classList.add('hidden');
      $('loginSetWrap').classList.add('hidden');
      $('loginBtn').textContent = '테스트 모드로 시작 (비밀번호 없음)';
      $('loginErr').textContent = '';
      return;
    }
    $('loginPwWrap').classList.toggle('hidden', needsSetup);
    $('loginSetWrap').classList.toggle('hidden', !needsSetup);
    $('loginBtn').textContent = needsSetup ? '관리자 비밀번호 설정하고 시작' : '로그인';
    $('loginErr').textContent = '';
  }

  function enterApp(name) {
    currentUser = name === adminName() ? 'PL' : name;
    $('loginBack').style.display = 'none';
    page = 'dashboard';
    if (demoMode) {
      $('demoBadge').classList.remove('hidden');
      $('demoSwitch').classList.remove('hidden');
      refreshDemoSwitcher();
    }
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === 'dashboard'));
    render();
  }

  async function initLogin() {
    $('loginName').innerHTML = loginPeople.map(n => `<option>${esc(n)}</option>`).join('');
    $('loginName').addEventListener('change', refreshLoginForm);
    ['loginPw', 'loginPwNew', 'loginPwConfirm'].forEach(id =>
      $(id).addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); })
    );

    let status = null;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), STATUS_TIMEOUT_MS);
      const r = await fetch('/api/status', { signal: ctl.signal });
      clearTimeout(timer);
      if (r.ok) status = await r.json();
    } catch (e) { /* 오프라인 / GitHub Pages */ }

    if (!status || typeof status.needsSetup !== 'boolean') {
      enterDemoLogin();
      return;
    }

    if (Array.isArray(status.people) && status.people.length) {
      loginPeople = status.people;
      $('loginName').innerHTML = loginPeople.map(n => `<option>${esc(n)}</option>`).join('');
    }
    needsSetup = status.needsSetup;
    if (needsSetup) {
      $('loginName').value = status.admin || core.DEFAULT_ADMIN;
      $('loginName').disabled = true;
    }
    if (authToken && !needsSetup) {
      try {
        const r = await api('/api/data', { skipAuthRedirect: true });
        if (r.ok) {
          const j = await r.json();
          data = core.ensureAppShape(j.data);
          loginPeople = core.getPeople(data);
          enterApp(j.name);
          return;
        }
      } catch (e) { /* 로그인 폼 표시 */ }
    }
    refreshLoginForm();
  }

  async function doLogin() {
    try {
      if (demoMode) {
        const name = $('loginName').value;
        demo.setCurrentUser(name);
        authToken = 'demo';
        await loadData();
        enterApp(name);
        return;
      }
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
        await loadData();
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
      await loadData();
      enterApp(j.name);
    } catch (e) {
      $('loginErr').textContent = '서버에 연결할 수 없습니다. PL PC 서버가 켜져 있는지 확인하세요.';
    }
  }

  async function logout() {
    await flushSave();
    try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* 무시 */ }
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    location.reload();
  }

  async function switchDemoUser(name) {
    await flushSave();
    demo.setCurrentUser(name);
    prOwnerFilter = '';
    invalidateCaches();
    await loadData();
    enterApp(name);
  }

  function resetDemoData() {
    if (!confirm('테스트 데이터를 처음 상태로 초기화할까요? 이 브라우저에 저장된 테스트 입력이 모두 지워집니다.')) return;
    demo.resetStore();
    location.reload();
  }

  // ===== 이벤트 바인딩 & 전역 노출 (HTML 인라인 핸들러 호환) =====
  document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => setPage(b.dataset.page)));
  $('modalClose').onclick = $('modalCancel').onclick = closeModal;
  $('modalSave').onclick = () => { if (modalAction && modalAction()) closeModal(); };
  $('modalBack').addEventListener('click', e => { if (e.target === $('modalBack')) closeModal(); });
  $('lightbox').addEventListener('click', e => { if (e.target === $('lightbox') || e.target.id === 'lightboxClose') closeLightbox(); });
  document.addEventListener('click', e => {
    const img = e.target.closest && e.target.closest('img.js-zoom-img');
    if (img) {
      openLightbox(img.getAttribute('data-auth-file'), img.getAttribute('data-auth-name') || '');
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if ($('lightbox') && $('lightbox').classList.contains('show')) closeLightbox();
      else if ($('modalBack') && $('modalBack').classList.contains('show')) closeModal();
    }
  });

  Object.assign(window, {
    setPage,
    render,
    setTeamTab: t => { teamTab = t; render(); },
    setPeriod: p => { selectedPeriod = p; render(); },
    moveWeek: n => { weekOffset += n; render(); },
    goThisWeek: () => { weekOffset = 0; render(); },
    movePrWeek: n => { prWeekOffset += n; prCache = null; render(); },
    goPrThisWeek: () => { prWeekOffset = 0; prCache = null; render(); },
    setPrOwnerFilter: val => { prOwnerFilter = val; prCache = null; loadPr(); },
    onPrSearchInput: val => { prSearch = val; refreshPrBodyOnly(); },
    setPrCatFilter: val => { prCatFilter = val; refreshPrBodyOnly(); },
    resetPrFilters: () => { prSearch = ''; prCatFilter = ''; render(); },
    setPrMonth: val => { prMonth = val; loadMonthly(false); },
    setTaskStatusFilter: val => { taskStatusFilter = val; refreshTaskTable(); },
    setTaskCategoryFilter: val => { taskCategoryFilter = val; refreshTaskTable(); },
    onEvalSliderInput: (i, val) => { const el = $('evalVal' + i); if (el) el.textContent = val; },
    setAchievement,
    quickAddPlan,
    carryOverPlans,
    loadMonthly,
    copyMonthlyText,
    copyWeeklyText,
    openPrEditor,
    openResultFromPlan,
    deletePrEntry,
    refreshPrBodyOnly,
    exportMonthlyCsv,
    exportTasksCsv,
    exportAchievementsCsv,
    exportCompetencyCsv,
    printCurrentPage,
    onTaskFilterInput,
    refreshTaskTable,
    resetTaskFilters,
    onAchSearchInput,
    downloadDailyBackup,
    prInitTable: () => { prEditTable = [['항목', '내용'], ['', '']]; refreshPrEditorParts(); },
    prEditCell: (i, j, val) => { if (prEditTable && prEditTable[i]) prEditTable[i][j] = val; },
    prAddRow: () => { if (prEditTable) { prEditTable.push(Array(prEditTable[0].length).fill('')); refreshPrEditorParts(); } },
    prDelRow: i => { if (prEditTable) { prEditTable.splice(i, 1); if (!prEditTable.length) prEditTable = null; refreshPrEditorParts(); } },
    prAddCol: () => { if (prEditTable) { prEditTable.forEach(r => r.push('')); refreshPrEditorParts(); } },
    prClearTable: () => { prEditTable = null; refreshPrEditorParts(); },
    prDelImg: i => { prEditImages.splice(i, 1); refreshPrEditorParts(); },
    openLightbox,
    closeLightbox,
    openTask,
    changeTaskStatus,
    deleteTask,
    openLog,
    deleteLog,
    openAchievement,
    deleteAchievement,
    openFeedback,
    deleteFeedback,
    openProfileEditor,
    toggleEvalTarget,
    syncEvalSliders,
    saveCompetency,
    openChangePasswordModal,
    setAccount,
    addMemberAction,
    renameMemberPrompt,
    removeMemberPrompt,
    triggerRestoreFile,
    handleRestoreFile,
    exportMine,
    exportData,
    doLogin,
    logout,
    switchDemoUser,
    resetDemoData
  });

  initLogin();
}());
