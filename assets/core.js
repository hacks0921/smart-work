(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SmartWorkCore = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ===== 공통 상수 =====
  const DEFAULT_ADMIN = '서(PL)';
  const DEFAULT_MEMBERS = ['박 책임', '이 책임', '이 선임', '정 선임', '최 선임'];
  const CATEGORIES = ['기술개발', '검사자동화', 'AI/DL 모델 개발', 'Recipe 개선', '운영 및 품질 대응', '기타'];
  const TASK_STATUSES = ['계획', '진행', '완료', '지연'];
  const GOAL_STATUSES = ['진행', '완료', '보류'];
  const PRIORITIES = ['상', '중', '하'];
  const LINK_RELATIONS = ['협업', '선행', '데이터공유', '기술지원'];
  const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const GRANULARITIES = ['day', 'week', 'month'];
  const SCHEDULE_TYPES = ['출근', 'FT', '휴가', '반차', '재택', '출장/교육'];
  const SCHEDULE_META = {
    '출근': { cls: 'sch-work', color: '#169b72', bg: '#e8f7f1', short: '출근' },
    'FT': { cls: 'sch-ft', color: '#3867e8', bg: '#edf2ff', short: 'FT' },
    '휴가': { cls: 'sch-vac', color: '#d64d58', bg: '#ffebed', short: '휴가' },
    '반차': { cls: 'sch-half', color: '#d88a18', bg: '#fff4df', short: '반차' },
    '재택': { cls: 'sch-home', color: '#8b5cf6', bg: '#f3edff', short: '재택' },
    '출장/교육': { cls: 'sch-trip', color: '#0891b2', bg: '#e6f7fa', short: '출장' }
  };

  const MEMBER_COLORS = ['#3867e8', '#169b72', '#d88a18', '#8b5cf6', '#d64d58', '#0891b2', '#db2777', '#65a30d'];
  const GOAL_COLORS = ['#3867e8', '#169b72', '#d88a18', '#8b5cf6', '#0891b2'];

  const MIN_PEER_DISCLOSURE_COUNT = 3;
  const SCORE_COUNT = 6;
  const MIN_SCORE = 0;
  const MAX_SCORE = 5;
  const MAX_TITLE_LEN = 200;
  const MAX_MEMO_LEN = 5000;
  const DEFAULT_RECENT_WEEKS = 6;

  const SKILL_NAMES = [
    '검사 도메인 지식',
    '설비 이해도',
    '검사 시스템 이해도',
    '데이터 분석·활용',
    '프로그래밍·자동화',
    'AI / AX 역량'
  ];

  const SKILL_GUIDES = [
    {
      name: '검사 도메인 지식',
      desc: 'Display 제품과 제조 공정의 특성, 검사 목적, 불량 유형 및 품질 판정 기준을 이해하고 검사 현상을 공정·제품 맥락에서 해석하는 능력입니다.',
      examples: '공정 흐름과 검사 목적 설명, 주요 불량 유형·발생 특성 이해, 품질 판정 기준 해석'
    },
    {
      name: '설비 이해도',
      desc: '검사 설비의 하드웨어 구성(광학계·조명·카메라·센서·Stage·제어부)과 동작 원리를 이해하고 이상 원인을 진단하는 능력입니다.',
      examples: '광학·조명·영상 취득 조건 이해, 설비 이상 및 성능 저하 원인 진단, 조건 최적화'
    },
    {
      name: '검사 시스템 이해도',
      desc: '검사 소프트웨어 구조와 데이터 흐름, Recipe·알고리즘·모델 등록/배포/변경관리 절차를 이해하고 운영하는 능력입니다.',
      examples: 'Recipe 생성·수정·배포, 모델 실행·모니터링, 로그·알람 분석 및 장애 대응'
    },
    {
      name: '데이터 분석·활용',
      desc: 'Spotfire 등 데이터 도구로 데이터를 정리·시각화하고 통계적 분석으로 패턴과 이상 원인을 찾아 개선 효과를 검증하는 능력입니다.',
      examples: 'Spotfire 대시보드 구성, 추세·분포·SPC 분석, 불량 Pareto 및 원인 분석'
    },
    {
      name: '프로그래밍·자동화',
      desc: 'Python·C#·C++ 등의 코드를 읽고 디버깅하며, 검사 알고리즘과 반복 업무 자동화 도구를 설계·구현하는 능력입니다.',
      examples: '기존 코드 구조 파악·디버깅, 설비·시스템 인터페이스 구현, 반복 업무 자동화'
    },
    {
      name: 'AI / AX 역량',
      desc: 'AI/DL 원리와 한계를 이해하고 모델을 개발·평가·운영하거나, AI로 업무 프로세스와 의사결정을 혁신하는 능력입니다.',
      examples: 'AI 적용 과제 발굴, 학습 데이터 품질 점검, 모델 오류 분석 및 현장 성능 모니터링'
    }
  ];

  const SCORE_GUIDE = [
    ['1 · 입문', '용어와 기본 개념을 알고 있으며, 상세한 지시가 있어야 수행 가능'],
    ['2 · 초급', '정형화된 작업을 기존 사례를 참고해 수행하고 단순 문제 해결 가능'],
    ['3 · 중급', '일반적인 업무를 독립적으로 수행하며 원인 분석·해결 가능'],
    ['4 · 고급', '복잡하거나 새로운 문제를 주도적으로 해결하고 표준화·자동화 성과 창출'],
    ['5 · 전문가', '핵심 기술 방향과 표준을 제시하며 타인을 코칭하고 조직 내 확산 주도']
  ];

  const SEED_PROFILES = {
    '서(PL)': {
      role: 'PL',
      certs: ['6시그마 MBB', 'Spotfire Expert'],
      official: { ax: 'AX Level 2 (추정 · 확인 필요)', mas: '확인 필요' },
      notes: {
        '검사 도메인 지식': 'Display 검사 업무·공정·불량 이해도 높은 편',
        '설비 이해도': '설비 이해도 높은 편',
        '검사 시스템 이해도': '시스템 이해도 높은 편',
        '데이터 분석·활용': 'Spotfire Expert 자격 보유 · 실무 수준 확인 필요',
        '프로그래밍·자동화': '평가 필요',
        'AI / AX 역량': 'AI 모델 검증 및 업무 적용 수준 평가 필요'
      },
      status: '초기 정보 입력 · 공식 인증 등급 확인 필요'
    },
    '박 책임': {
      role: '파트원',
      certs: ['6시그마 GB (추정 · 확인 필요)'],
      official: { ax: 'AX Level 2', mas: '확인 필요' },
      notes: {
        '검사 도메인 지식': '평가 필요',
        '설비 이해도': '설비 이해도 높은 편',
        '검사 시스템 이해도': '시스템 이해도 중급',
        '데이터 분석·활용': '평가 필요',
        '프로그래밍·자동화': '평가 필요',
        'AI / AX 역량': 'AI 활용·모델 적용 실무 수준 평가 필요'
      },
      status: '초기 정보 입력 · 6시그마 등급 확인 필요'
    },
    '이 책임': {
      role: '파트원',
      certs: [],
      official: { ax: 'AX Level 1', mas: '확인 필요' },
      notes: {
        '검사 도메인 지식': '평가 필요',
        '설비 이해도': '평가 필요',
        '검사 시스템 이해도': '평가 필요',
        '데이터 분석·활용': 'Spotfire 활용 수준은 낮은 편',
        '프로그래밍·자동화': 'C# 및 C++ 설비 프로그래밍 강점 · Python 확인 필요',
        'AI / AX 역량': 'AI 실무 적용 수준 평가 필요'
      },
      status: '초기 정보 입력 · 실제 수행 사례 확인 필요'
    },
    '이 선임': {
      role: '파트원',
      certs: [],
      official: { ax: 'AX Level 1', mas: '확인 필요' },
      notes: {
        '검사 도메인 지식': '평가 필요',
        '설비 이해도': '평가 필요',
        '검사 시스템 이해도': '평가 필요',
        '데이터 분석·활용': 'Spotfire 활용 능력 높은 편 · Expert 확인 필요',
        '프로그래밍·자동화': '평가 필요',
        'AI / AX 역량': 'AX Level 2 과제 진행 여부 확인 필요'
      },
      status: '초기 정보 입력 · 자격 및 과제 상태 확인 필요'
    },
    '정 선임': {
      role: '파트원',
      certs: [],
      official: { ax: 'AX Level 1', mas: '확인 필요' },
      notes: {
        '검사 도메인 지식': '평가 필요',
        '설비 이해도': '평가 필요',
        '검사 시스템 이해도': '평가 필요',
        '데이터 분석·활용': 'Spotfire Basic 수준 추정',
        '프로그래밍·자동화': '평가 필요',
        'AI / AX 역량': 'AI 활용·업무 적용 수준 평가 필요'
      },
      status: '초기 정보 입력 · Spotfire 등급 확인 필요'
    },
    '최 선임': {
      role: '신규 전입',
      certs: [],
      official: { ax: '확인 필요', mas: '확인 필요' },
      notes: {
        '검사 도메인 지식': '전입 초기 · 파악 필요',
        '설비 이해도': '파악 필요',
        '검사 시스템 이해도': '파악 필요',
        '데이터 분석·활용': '파악 필요',
        '프로그래밍·자동화': '파악 필요',
        'AI / AX 역량': '파악 필요'
      },
      status: '신규 전입 · 평가 보류'
    }
  };

  const INITIAL_ASSESSMENT_SEED = {
    '박 책임': { self: [4.5, 4.7, 4.5, 4.1, 4.0, 4.2], peer: [4.4, 4.6, 4.4, 4.0, 3.9, 4.1], pl: [4.6, 4.8, 4.6, 4.2, 4.1, 4.3] },
    '서(PL)': { self: [4.3, 4.3, 4.2, 3.9, 3.6, 4.0], peer: [4.2, 4.3, 4.1, 3.8, 3.5, 3.9], pl: [4.3, 4.4, 4.2, 3.9, 3.7, 4.0] },
    '이 책임': { self: [3.8, 3.9, 3.7, 3.0, 4.6, 3.4], peer: [3.7, 3.8, 3.6, 2.9, 4.5, 3.3], pl: [3.9, 4.0, 3.8, 3.0, 4.7, 3.5] },
    '이 선임': { self: [3.5, 3.4, 3.5, 4.0, 3.2, 3.4], peer: [3.5, 3.4, 3.6, 3.9, 3.2, 3.4], pl: [3.6, 3.5, 3.7, 4.0, 3.3, 3.5] },
    '정 선임': { self: [2.9, 2.8, 2.7, 2.8, 2.6, 2.7], peer: [2.8, 2.7, 2.7, 2.7, 2.5, 2.6], pl: [3.0, 2.9, 2.8, 2.9, 2.7, 2.8] }
  };

  // ===== 로컬 타임존 기준 날짜 유틸리티 =====
  function isoOf(d) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }

  function todayISO(now) {
    return isoOf(now ? new Date(now) : new Date());
  }

  function datePlus(n, now) {
    const d = now ? new Date(now) : new Date();
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + Number(n || 0));
    return isoOf(x);
  }

  function mondayOf(dateStr, now) {
    let d;
    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) {
      d = new Date(String(dateStr) + 'T00:00:00');
    } else {
      d = now ? new Date(now) : new Date();
    }
    if (isNaN(d.getTime())) d = now ? new Date(now) : new Date();
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = (x.getDay() + 6) % 7;
    x.setDate(x.getDate() - day);
    return isoOf(x);
  }

  function addDaysISO(iso, n) {
    const d = new Date(String(iso) + 'T00:00:00');
    d.setDate(d.getDate() + Number(n || 0));
    return isoOf(d);
  }

  function inRange(iso, start, end) {
    if (!iso) return false;
    if (start && iso < start) return false;
    if (end && iso > end) return false;
    return true;
  }

  // ===== 공통 헬퍼 =====
  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function randomHex(bytes) {
    let out = '';
    for (let i = 0; i < (bytes || 8); i++) {
      out += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
    }
    return out;
  }

  function validScores(a) {
    return Array.isArray(a) && a.length === SCORE_COUNT &&
      a.every(x => typeof x === 'number' && !Number.isNaN(x) && x >= MIN_SCORE && x <= MAX_SCORE);
  }

  function createDefaultProfile(role) {
    const notes = {};
    for (const s of SKILL_NAMES) notes[s] = '파악 필요';
    return {
      role: role || '파트원',
      certs: [],
      official: { ax: '확인 필요', mas: '확인 필요' },
      notes,
      status: '신규 등록 · 초기 정보 입력 필요'
    };
  }

  function memberColor(name, membersList) {
    const list = Array.isArray(membersList) ? membersList : [DEFAULT_ADMIN, ...DEFAULT_MEMBERS];
    const idx = list.indexOf(name);
    if (idx < 0) return MEMBER_COLORS[0];
    return MEMBER_COLORS[idx % MEMBER_COLORS.length];
  }

  function roundHours(n) {
    return Math.round((Number(n) || 0) * 10) / 10;
  }

  /**
   * 일 / 주 / 월 단위 시계열 버킷 배열을 생성한다.
   * @param {'day'|'week'|'month'} granularity
   * @param {string} [anchorDate]
   * @param {number|string} [year]
   * @param {Date|string|number} [now]
   */
  function buildTimeBuckets(granularity, anchorDate, year, now) {
    const baseIso = anchorDate && /^\d{4}-\d{2}-\d{2}$/.test(anchorDate) ? anchorDate : todayISO(now);
    const g = GRANULARITIES.includes(granularity) ? granularity : 'week';

    if (g === 'day') {
      const mon = mondayOf(baseIso, now);
      return WEEKDAYS.map((wd, i) => {
        const d = addDaysISO(mon, i);
        return { key: d, start: d, end: d, label: d.slice(5).replace('-', '/') + '(' + wd + ')', shortLabel: wd };
      });
    }

    if (g === 'month') {
      const yr = Number(year) || Number(baseIso.slice(0, 4)) || new Date().getFullYear();
      const out = [];
      for (let m = 1; m <= 12; m++) {
        const start = yr + '-' + String(m).padStart(2, '0') + '-01';
        const end = isoOf(new Date(yr, m, 0));
        out.push({ key: start.slice(0, 7), start, end, label: m + '월', shortLabel: m + '월' });
      }
      return out;
    }

    // week: 기준 주 포함 최근 6주
    const curMon = mondayOf(baseIso, now);
    const out = [];
    for (let w = -(DEFAULT_RECENT_WEEKS - 1); w <= 0; w++) {
      const ws = addDaysISO(curMon, w * 7);
      const we = addDaysISO(ws, 6);
      out.push({ key: ws, start: ws, end: we, label: ws.slice(5).replace('-', '/') + '주', shortLabel: ws.slice(5).replace('-', '/') });
    }
    return out;
  }

  /**
   * 스냅샷 데이터를 바탕으로 대시보드 사람 간 상호 비교 & 일/주/월 업무량 집계를 계산한다.
   * @param {object} snapshot
   * @param {object} [opts]
   */
  function computeDashboardAnalytics(snapshot, opts) {
    const o = opts || {};
    const granularity = GRANULARITIES.includes(o.granularity) ? o.granularity : 'week';
    const today = todayISO(o.now);
    const anchorDate = o.anchorDate || today;
    const year = Number(o.year) || Number(String(anchorDate).slice(0, 4)) || new Date().getFullYear();
    const buckets = buildTimeBuckets(granularity, anchorDate, year, o.now);
    const rangeStart = buckets[0].start;
    const rangeEnd = buckets[buckets.length - 1].end;

    const membersRaw = Array.isArray(snapshot.members) ? snapshot.members : [];
    const activeMembers = membersRaw.filter(m => m && m.active !== 0);
    const adminRow = activeMembers.find(m => m.isAdmin || m.name === DEFAULT_ADMIN);
    const adminName = adminRow ? adminRow.name : DEFAULT_ADMIN;
    const allPeopleNames = activeMembers.map(m => m.name);

    const goals = (snapshot.goals || []).filter(g => !o.year || Number(g.year) === year);
    const tasks = snapshot.tasks || [];
    const logs = snapshot.logs || [];
    const links = snapshot.links || [];

    const taskById = {};
    tasks.forEach(t => { taskById[t.id] = t; });

    const memberComparison = activeMembers.map((m, idx) => {
      const name = m.name;
      const myTasks = tasks.filter(t => t.owner === name);
      const doneTasks = myTasks.filter(t => t.status === '완료').length;
      const delayedTasks = myTasks.filter(t =>
        t.status === '지연' || (t.status !== '완료' && t.dueDate && t.dueDate < today)
      ).length;
      const plannedTasks = myTasks.filter(t => t.status === '계획' && !(t.dueDate && t.dueDate < today)).length;
      const inProgressTasks = Math.max(0, myTasks.length - doneTasks - delayedTasks - plannedTasks);
      const completionPct = myTasks.length ? Math.round(doneTasks / myTasks.length * 100) : 0;

      const myAllLogs = logs.filter(l => l.owner === name);
      const myPeriodLogs = myAllLogs.filter(l => inRange(l.logDate, rangeStart, rangeEnd));
      const periodHours = roundHours(myPeriodLogs.reduce((s, l) => s + (Number(l.hours) || 0), 0));
      const totalHours = roundHours(myAllLogs.reduce((s, l) => s + (Number(l.hours) || 0), 0));

      const periodTaskSet = new Set();
      myPeriodLogs.forEach(l => { if (l.taskId) periodTaskSet.add(l.taskId); });
      myTasks.forEach(t => {
        const d = t.completedAt || t.dueDate || t.createdAt?.slice(0, 10);
        if (inRange(d, rangeStart, rangeEnd)) periodTaskSet.add(t.id);
      });

      const myLinks = links.filter(l => {
        const s = taskById[l.sourceTaskId];
        const t = taskById[l.targetTaskId];
        return (s && s.owner === name) || (t && t.owner === name);
      });
      const crossMemberLinks = myLinks.filter(l => {
        const s = taskById[l.sourceTaskId];
        const t = taskById[l.targetTaskId];
        return s && t && s.owner !== t.owner;
      }).length;

      const bucketStats = buckets.map(b => {
        const bLogs = myAllLogs.filter(l => inRange(l.logDate, b.start, b.end));
        const bTaskSet = new Set(bLogs.map(l => l.taskId).filter(Boolean));
        return {
          key: b.key,
          label: b.label,
          shortLabel: b.shortLabel,
          logCount: bLogs.length,
          taskCount: bTaskSet.size,
          hours: roundHours(bLogs.reduce((s, l) => s + (Number(l.hours) || 0), 0))
        };
      });

      return {
        name,
        role: m.role || (m.isAdmin ? 'PL' : '파트원'),
        isAdmin: !!(m.isAdmin || name === adminName),
        color: MEMBER_COLORS[idx % MEMBER_COLORS.length],
        totalTasks: myTasks.length,
        doneTasks,
        inProgressTasks,
        delayedTasks,
        plannedTasks,
        completionPct,
        periodTaskCount: periodTaskSet.size,
        periodLogCount: myPeriodLogs.length,
        periodHours,
        totalHours,
        linkCount: myLinks.length,
        crossMemberLinks,
        buckets: bucketStats
      };
    });

    const goalProgress = goals.map((g, idx) => {
      const gTasks = tasks.filter(t => t.goalId === g.id);
      const done = gTasks.filter(t => t.status === '완료').length;
      const delayed = gTasks.filter(t => t.status === '지연' || (t.status !== '완료' && t.dueDate && t.dueDate < today)).length;
      const gTaskIds = new Set(gTasks.map(t => t.id));
      const gHours = roundHours(logs.filter(l => gTaskIds.has(l.taskId)).reduce((s, l) => s + (Number(l.hours) || 0), 0));
      return {
        id: g.id,
        year: g.year,
        title: g.title,
        category: g.category || '기타',
        status: g.status || '진행',
        targetMetric: g.targetMetric || '',
        color: g.color || GOAL_COLORS[idx % GOAL_COLORS.length],
        totalTasks: gTasks.length,
        doneTasks: done,
        delayedTasks: delayed,
        inProgressTasks: Math.max(0, gTasks.length - done - delayed),
        completionPct: gTasks.length ? Math.round(done / gTasks.length * 100) : 0,
        hours: gHours
      };
    });

    const allDone = tasks.filter(t => t.status === '완료').length;
    const allDelayed = tasks.filter(t => t.status === '지연' || (t.status !== '완료' && t.dueDate && t.dueDate < today)).length;
    const periodLogsAll = logs.filter(l => inRange(l.logDate, rangeStart, rangeEnd));
    const crossLinksAll = links.filter(l => {
      const s = taskById[l.sourceTaskId];
      const t = taskById[l.targetTaskId];
      return s && t && s.owner !== t.owner;
    }).length;
    const schState = computeScheduleMatrix(snapshot, { mode: 'week', anchorDate: today, now: o.now });

    return {
      granularity,
      anchorDate,
      year,
      today,
      rangeStart,
      rangeEnd,
      people: allPeopleNames,
      buckets,
      memberComparison,
      goalProgress,
      todaySchedules: schState.todaySchedules,
      todayScheduleSummary: schState.todayScheduleSummary,
      summary: {
        goalCount: goals.length,
        taskCount: tasks.length,
        doneCount: allDone,
        delayedCount: allDelayed,
        inProgressCount: Math.max(0, tasks.length - allDone - allDelayed),
        completionPct: tasks.length ? Math.round(allDone / tasks.length * 100) : 0,
        periodLogs: periodLogsAll.length,
        periodHours: roundHours(periodLogsAll.reduce((s, l) => s + (Number(l.hours) || 0), 0)),
        totalHours: roundHours(logs.reduce((s, l) => s + (Number(l.hours) || 0), 0)),
        totalLinks: links.length,
        crossMemberLinks: crossLinksAll
      }
    };
  }

  /**
   * 근무계획 매트릭스에 표시할 날짜 목록(주간 7일 또는 월간 전체 일자)을 생성한다.
   * @param {'week'|'month'} [mode]
   * @param {string} [anchorDate]
   * @param {string} [monthStr]
   * @param {Date|string|number} [now]
   */
  function buildScheduleDays(mode, anchorDate, monthStr, now) {
    const today = todayISO(now);
    const m = mode === 'month' ? 'month' : 'week';
    const dates = [];
    if (m === 'month') {
      const ym = /^\d{4}-\d{2}$/.test(String(monthStr || '')) ? String(monthStr) : today.slice(0, 7);
      const [y, mo] = ym.split('-').map(Number);
      const lastDay = new Date(y, mo, 0).getDate();
      for (let d = 1; d <= lastDay; d++) {
        dates.push(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
      }
    } else {
      const base = /^\d{4}-\d{2}-\d{2}$/.test(String(anchorDate || '')) ? String(anchorDate) : today;
      const mon = mondayOf(base);
      for (let i = 0; i < 7; i++) {
        dates.push(addDaysISO(mon, i));
      }
    }
    return dates.map(d => {
      const [y, mo, day] = d.split('-').map(Number);
      const wdIdx = (new Date(y, mo - 1, day).getDay() + 6) % 7;
      return {
        date: d,
        weekday: WEEKDAYS[wdIdx],
        dayNum: day,
        isToday: d === today,
        isWeekend: wdIdx >= 5
      };
    });
  }

  /**
   * 구성원별 주간/월간 근무계획 매트릭스 및 오늘 근무현황 요약을 계산한다.
   * @param {object} snapshot
   * @param {object} [opts]
   */
  function computeScheduleMatrix(snapshot, opts) {
    const snap = snapshot || {};
    const o = opts || {};
    const today = todayISO(o.now);
    const mode = o.mode === 'month' ? 'month' : 'week';
    const anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(String(o.anchorDate || '')) ? String(o.anchorDate) : today;
    const monthStr = /^\d{4}-\d{2}$/.test(String(o.monthStr || '')) ? String(o.monthStr) : anchorDate.slice(0, 7);
    const days = buildScheduleDays(mode, anchorDate, monthStr, o.now);

    const members = (snap.members || [])
      .filter(m => m && m.active !== 0)
      .slice()
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    const allPeopleNames = members.map(m => m.name);

    const schMap = {};
    for (const s of (snap.schedules || [])) {
      if (!s || !s.memberName || !s.workDate) continue;
      if (!SCHEDULE_TYPES.includes(s.workType)) continue;
      schMap[`${s.memberName}|${s.workDate}`] = {
        workType: s.workType,
        note: s.note || ''
      };
    }

    const emptyCounter = () => {
      const c = { unrecorded: 0 };
      SCHEDULE_TYPES.forEach(t => { c[t] = 0; });
      return c;
    };

    const dailySummary = {};
    days.forEach(d => { dailySummary[d.date] = emptyCounter(); });

    const rows = members.map(m => {
      const summary = emptyCounter();
      const cells = days.map(d => {
        const found = schMap[`${m.name}|${d.date}`];
        const workType = found ? found.workType : '';
        const note = found ? found.note : '';
        if (workType) {
          summary[workType] += 1;
          dailySummary[d.date][workType] += 1;
        } else if (!d.isWeekend) {
          summary.unrecorded += 1;
          dailySummary[d.date].unrecorded += 1;
        }
        return { date: d.date, workType, note };
      });
      return {
        name: m.name,
        color: memberColor(m.name, allPeopleNames),
        isAdmin: !!m.isAdmin,
        cells,
        summary
      };
    });

    const todaySummary = emptyCounter();
    const todaySchedules = members.map(m => {
      const found = schMap[`${m.name}|${today}`];
      const workType = found ? found.workType : '';
      const note = found ? found.note : '';
      if (workType) todaySummary[workType] += 1;
      else todaySummary.unrecorded += 1;
      return {
        name: m.name,
        color: memberColor(m.name, allPeopleNames),
        isAdmin: !!m.isAdmin,
        workType,
        note
      };
    });

    return {
      mode,
      anchorDate,
      monthStr,
      today,
      days,
      scheduleTypes: SCHEDULE_TYPES.slice(),
      rows,
      dailySummary,
      todaySchedules,
      todayScheduleSummary: todaySummary
    };
  }

  /**
   * 옵시디언 스타일 과제 연결망 그래프 데이터와 협업 매트릭스를 생성한다.
   * @param {object} snapshot
   * @param {object} [opts]
   */
  function computeGraphData(snapshot, opts) {
    const o = opts || {};
    const membersRaw = Array.isArray(snapshot.members) ? snapshot.members : [];
    const activeNames = membersRaw.filter(m => m && m.active !== 0).map(m => m.name);
    const goalsAll = snapshot.goals || [];
    const tasksAll = snapshot.tasks || [];
    const logsAll = snapshot.logs || [];
    const linksAll = snapshot.links || [];

    const goalById = {};
    goalsAll.forEach(g => { goalById[g.id] = g; });

    const hoursByTask = {};
    logsAll.forEach(l => {
      hoursByTask[l.taskId] = roundHours((hoursByTask[l.taskId] || 0) + (Number(l.hours) || 0));
    });

    // 1. 필터에 맞는 과제 추출
    const filteredTasks = tasksAll.filter(t => {
      if (o.year) {
        const g = t.goalId ? goalById[t.goalId] : null;
        if (g && Number(g.year) !== Number(o.year)) return false;
      }
      if (o.goalId && t.goalId !== o.goalId) return false;
      if (o.owner && t.owner !== o.owner) return false;
      return true;
    });

    const visibleTaskIds = new Set(filteredTasks.map(t => t.id));
    const taskByIdAll = {};
    tasksAll.forEach(t => { taskByIdAll[t.id] = t; });

    // 2. 연결 엣지 계산
    const linkEdges = [];
    const degree = {};
    const crossDegree = {};

    for (const l of linksAll) {
      if (!visibleTaskIds.has(l.sourceTaskId) || !visibleTaskIds.has(l.targetTaskId)) continue;
      const src = taskByIdAll[l.sourceTaskId];
      const tgt = taskByIdAll[l.targetTaskId];
      if (!src || !tgt) continue;
      const isCross = src.owner !== tgt.owner;
      if (o.crossOnly && !isCross) continue;
      linkEdges.push({
        id: l.id,
        kind: 'link',
        source: 'task:' + src.id,
        target: 'task:' + tgt.id,
        sourceTaskId: src.id,
        targetTaskId: tgt.id,
        relation: l.relation || '협업',
        note: l.note || '',
        isCrossMember: isCross
      });
      degree[src.id] = (degree[src.id] || 0) + 1;
      degree[tgt.id] = (degree[tgt.id] || 0) + 1;
      if (isCross) {
        crossDegree[src.id] = (crossDegree[src.id] || 0) + 1;
        crossDegree[tgt.id] = (crossDegree[tgt.id] || 0) + 1;
      }
    }

    // 3. 노드 구성 (메인 계획 + 세부 과제)
    const usedGoalIds = new Set();
    const taskNodes = filteredTasks.map(t => {
      if (t.goalId && goalById[t.goalId]) usedGoalIds.add(t.goalId);
      return {
        id: 'task:' + t.id,
        rawId: t.id,
        kind: 'task',
        goalId: t.goalId || null,
        goalTitle: t.goalId && goalById[t.goalId] ? goalById[t.goalId].title : '미분류',
        owner: t.owner,
        title: t.title,
        category: t.category || '기타',
        status: t.status || '진행',
        dueDate: t.dueDate || '',
        hours: hoursByTask[t.id] || 0,
        color: memberColor(t.owner, activeNames),
        degree: degree[t.id] || 0,
        crossDegree: crossDegree[t.id] || 0
      };
    });

    const goalNodes = goalsAll
      .filter(g => {
        if (o.year && Number(g.year) !== Number(o.year)) return false;
        if (o.goalId) return g.id === o.goalId;
        return usedGoalIds.has(g.id) || !o.owner;
      })
      .map((g, idx) => ({
        id: 'goal:' + g.id,
        rawId: g.id,
        kind: 'goal',
        year: g.year,
        title: g.title,
        category: g.category || '기타',
        status: g.status || '진행',
        color: g.color || GOAL_COLORS[idx % GOAL_COLORS.length],
        degree: filteredTasks.filter(t => t.goalId === g.id).length
      }));

    const goalNodeIdSet = new Set(goalNodes.map(g => g.id));
    const hierarchyEdges = [];
    if (!o.crossOnly) {
      for (const tn of taskNodes) {
        if (tn.goalId && goalNodeIdSet.has('goal:' + tn.goalId)) {
          hierarchyEdges.push({
            id: 'h:' + tn.rawId,
            kind: 'hierarchy',
            source: 'goal:' + tn.goalId,
            target: tn.id,
            relation: '세부과제',
            isCrossMember: false
          });
        }
      }
    }

    // 4. 협업 매트릭스 (대칭 행렬)
    const matrixCounts = {};
    activeNames.forEach(a => {
      matrixCounts[a] = {};
      activeNames.forEach(b => { matrixCounts[a][b] = 0; });
    });
    for (const e of linkEdges) {
      const s = taskByIdAll[e.sourceTaskId];
      const t = taskByIdAll[e.targetTaskId];
      if (!s || !t) continue;
      if (matrixCounts[s.owner] && matrixCounts[s.owner][t.owner] !== undefined) {
        matrixCounts[s.owner][t.owner] += 1;
      }
      if (s.owner !== t.owner && matrixCounts[t.owner] && matrixCounts[t.owner][s.owner] !== undefined) {
        matrixCounts[t.owner][s.owner] += 1;
      }
    }

    const crossCount = linkEdges.filter(e => e.isCrossMember).length;
    const topHubs = taskNodes.slice()
      .sort((a, b) => b.degree - a.degree || b.crossDegree - a.crossDegree)
      .slice(0, 5);

    return {
      nodes: [...goalNodes, ...taskNodes],
      edges: [...hierarchyEdges, ...linkEdges],
      metrics: {
        totalGoals: goalNodes.length,
        totalTasks: taskNodes.length,
        totalLinks: linkEdges.length,
        crossMemberLinks: crossCount,
        crossRatioPct: linkEdges.length ? Math.round(crossCount / linkEdges.length * 100) : 0,
        topHubs,
        pairMatrix: { people: activeNames, counts: matrixCounts }
      }
    };
  }

  /**
   * 동료평가가 3명 미만인 대상은 본인 입력분을 제외하고 타인 평가 점수를 서버 단에서 마스킹한다.
   * @param {Array<object>} peerList
   * @param {string} me
   */
  function maskPeerVotes(peerList, me) {
    const list = Array.isArray(peerList) ? peerList : [];
    const countByTarget = {};
    for (const v of list) {
      if (v && v.target) countByTarget[v.target] = (countByTarget[v.target] || 0) + 1;
    }
    return list.map(v => {
      if (!v) return v;
      const isMine = !v.isSeed && v.evaluator === me;
      const ready = (countByTarget[v.target] || 0) >= MIN_PEER_DISCLOSURE_COUNT;
      if (!ready && !isMine) {
        return {
          evaluator: v.isSeed ? v.evaluator : '익명',
          target: v.target,
          evalDate: v.evalDate || '',
          isSeed: !!v.isSeed,
          hidden: true
        };
      }
      if (!v.isSeed && v.evaluator !== me) {
        return { ...v, evaluator: '익명' };
      }
      return { ...v };
    });
  }

  /**
   * 초기 실행 시 사용할 v3 시드 스냅샷을 생성한다.
   * @param {Date|string|number} [now]
   */
  function buildSeedSnapshot(now) {
    const today = todayISO(now);
    const year = Number(today.slice(0, 4));
    const ts = (now ? new Date(now) : new Date()).toISOString();

    const members = [
      { name: DEFAULT_ADMIN, role: 'PL', sortOrder: 0, isAdmin: true, active: 1 },
      ...DEFAULT_MEMBERS.map((name, idx) => ({
        name,
        role: name === '최 선임' ? '신규 전입' : '파트원',
        sortOrder: idx + 1,
        isAdmin: false,
        active: 1
      }))
    ];

    const goals = [
      {
        id: 'g1',
        year,
        title: 'AI/DL 기반 검사 오검·미검 획기적 개선',
        category: 'AI/DL 모델 개발',
        owner: DEFAULT_ADMIN,
        description: 'AP4 DL Filtering 고도화 및 비결함(Non-killer) 판정 자동화로 재검률 축소',
        targetMetric: '재검률 30% 이상 절감',
        status: '진행',
        color: GOAL_COLORS[0],
        sortOrder: 1
      },
      {
        id: 'g2',
        year,
        title: '검사 설비·Recipe 자동판정 표준화 및 확산',
        category: '검사자동화',
        owner: DEFAULT_ADMIN,
        description: 'PI 돌출 검사 자동판정 및 ADJ Recipe 최적화로 운영 공수 절감',
        targetMetric: '자동판정 적용율 85% 달성',
        status: '진행',
        color: GOAL_COLORS[1],
        sortOrder: 2
      },
      {
        id: 'g3',
        year,
        title: '품질 이슈 조기 경보 및 데이터 기반 운영 고도화',
        category: '운영 및 품질 대응',
        owner: DEFAULT_ADMIN,
        description: 'Spotfire 실시간 품질 모니터링 대시보드 구축 및 신규 인력 온보딩',
        targetMetric: '이슈 대응 리드타임 40% 단축',
        status: '진행',
        color: GOAL_COLORS[2],
        sortOrder: 3
      }
    ];

    const tasks = [
      { id: 't1', goalId: 'g1', owner: '박 책임', title: 'AP4 DL Filtering 조건 개선', category: 'AI/DL 모델 개발', priority: '상', status: '진행', startDate: datePlus(-14, now), dueDate: datePlus(5, now), completedAt: null, estimatedHours: 24, memo: 'Non-killer 불량 재분류 조건 튜닝 및 양산 검증' },
      { id: 't2', goalId: 'g1', owner: '최 선임', title: '신규 DL 모델 테스트 데이터셋 정제', category: 'AI/DL 모델 개발', priority: '중', status: '진행', startDate: datePlus(-10, now), dueDate: datePlus(7, now), completedAt: null, estimatedHours: 16, memo: '라벨링 정합성 검수 및 성능 벤치마크' },
      { id: 't3', goalId: 'g1', owner: '서(PL)', title: '연간 AI 과제 양산 적용 기준 수립', category: 'AI/DL 모델 개발', priority: '상', status: '완료', startDate: datePlus(-21, now), dueDate: datePlus(-3, now), completedAt: datePlus(-4, now), estimatedHours: 10, memo: '평가 지표 및 롤백 가이드 배포' },
      { id: 't4', goalId: 'g2', owner: '이 책임', title: 'PI 돌출 검사 자동판정 로직 개발', category: '검사자동화', priority: '상', status: '진행', startDate: datePlus(-12, now), dueDate: datePlus(4, now), completedAt: null, estimatedHours: 28, memo: 'C# 설비 인터페이스 연동 및 예외 처리' },
      { id: 't5', goalId: 'g2', owner: '이 선임', title: 'ADJ Recipe 고정좌표 최적화', category: 'Recipe 개선', priority: '중', status: '완료', startDate: datePlus(-18, now), dueDate: datePlus(-2, now), completedAt: datePlus(-2, now), estimatedHours: 14, memo: 'Recipe 조건 개선 후 수율 확인 완료' },
      { id: 't6', goalId: 'g2', owner: '박 책임', title: '자동판정 설비 광학계 편차 점검', category: '설비 이해도', priority: '중', status: '계획', startDate: datePlus(0, now), dueDate: datePlus(10, now), completedAt: null, estimatedHours: 12, memo: '설비 간 조명 편차 캘리브레이션' },
      { id: 't7', goalId: 'g3', owner: '정 선임', title: '반복 불량 패턴 Spotfire 대시보드', category: '운영 및 품질 대응', priority: '상', status: '진행', startDate: datePlus(-9, now), dueDate: datePlus(3, now), completedAt: null, estimatedHours: 18, memo: '공정별 이상 알림 시각화 구축' },
      { id: 't8', goalId: 'g3', owner: '이 선임', title: '자동판정 결과 Spotfire 연동 검증', category: '데이터 분석·활용', priority: '중', status: '진행', startDate: datePlus(-6, now), dueDate: datePlus(6, now), completedAt: null, estimatedHours: 12, memo: '데이터 정합성 점검' },
      { id: 't9', goalId: 'g3', owner: '이 책임', title: '설비 알람 로그 자동 파서 구현', category: '기술개발', priority: '하', status: '지연', startDate: datePlus(-15, now), dueDate: datePlus(-1, now), completedAt: null, estimatedHours: 10, memo: '예외 포맷 보완 필요' }
    ];

    const logs = [
      { id: 'l1', taskId: 't1', owner: '박 책임', logDate: datePlus(-5, now), hours: 4.5, note: 'Non-killer 후보군 데이터 추출 및 분포 확인', statusSnapshot: '진행' },
      { id: 'l2', taskId: 't1', owner: '박 책임', logDate: datePlus(-1, now), hours: 5.0, note: '임계치 파라미터 3종 비교 검증', statusSnapshot: '진행' },
      { id: 'l3', taskId: 't2', owner: '최 선임', logDate: datePlus(-4, now), hours: 3.5, note: '오라벨 이미지 120건 재검수', statusSnapshot: '진행' },
      { id: 'l4', taskId: 't2', owner: '최 선임', logDate: today, hours: 3.0, note: '검증셋 F1-score 측정', statusSnapshot: '진행' },
      { id: 'l5', taskId: 't3', owner: '서(PL)', logDate: datePlus(-6, now), hours: 3.0, note: '현장 적용 승인 기준 초안 리뷰', statusSnapshot: '완료' },
      { id: 'l6', taskId: 't4', owner: '이 책임', logDate: datePlus(-3, now), hours: 6.0, note: '설비 DLL 인터페이스 연동 테스트', statusSnapshot: '진행' },
      { id: 'l7', taskId: 't4', owner: '이 책임', logDate: today, hours: 4.0, note: '실 설비 시뮬레이터 응답 시간 튜닝', statusSnapshot: '진행' },
      { id: 'l8', taskId: 't5', owner: '이 선임', logDate: datePlus(-7, now), hours: 4.0, note: '고정좌표 Recipe 조건 1차 반영', statusSnapshot: '진행' },
      { id: 'l9', taskId: 't5', owner: '이 선임', logDate: datePlus(-2, now), hours: 3.5, note: '양산 라인 안정성 확인 후 완료 처리', statusSnapshot: '완료' },
      { id: 'l10', taskId: 't7', owner: '정 선임', logDate: datePlus(-3, now), hours: 5.0, note: 'Spotfire Pareto 차트 및 알람 계산식 구성', statusSnapshot: '진행' },
      { id: 'l11', taskId: 't7', owner: '정 선임', logDate: datePlus(-1, now), hours: 4.5, note: '공정 조건별 편차 테이블 연결', statusSnapshot: '진행' },
      { id: 'l12', taskId: 't8', owner: '이 선임', logDate: today, hours: 2.5, note: '자동판정 로그 DB 테이블과 Spotfire 조인 확인', statusSnapshot: '진행' }
    ];

    const links = [
      { id: 'lk1', sourceTaskId: 't2', targetTaskId: 't1', relation: '데이터공유', note: '정제된 테스트 데이터셋을 AP4 DL 검증에 직접 활용', createdBy: DEFAULT_ADMIN },
      { id: 'lk2', sourceTaskId: 't3', targetTaskId: 't1', relation: '선행', note: '수립된 양산 기준에 맞춰 필터링 임계치 검증', createdBy: DEFAULT_ADMIN },
      { id: 'lk3', sourceTaskId: 't6', targetTaskId: 't4', relation: '기술지원', note: '광학계 편차 보정 결과를 자동판정 임계치에 반영', createdBy: '박 책임' },
      { id: 'lk4', sourceTaskId: 't4', targetTaskId: 't8', relation: '데이터공유', note: '자동판정 결과 로그를 Spotfire 대시보드로 연동', createdBy: '이 책임' },
      { id: 'lk5', sourceTaskId: 't8', targetTaskId: 't7', relation: '협업', note: '자동판정 결과와 반복 불량 대시보드 통합', createdBy: '이 선임' },
      { id: 'lk6', sourceTaskId: 't9', targetTaskId: 't7', relation: '협업', note: '설비 알람 파서 출력값을 품질 이슈 경보에 연계', createdBy: '이 책임' }
    ];

    const competencySelf = {};
    const competencyPeer = [];
    Object.entries(INITIAL_ASSESSMENT_SEED).forEach(([person, v]) => {
      competencySelf[person] = v.self.slice();
      ['초기 동료의견 A', '초기 동료의견 B', '초기 동료의견 C'].forEach((evaluator, i) => {
        competencyPeer.push({
          evaluator,
          target: person,
          scores: v.peer.map(x => Number((x + [-0.1, 0, 0.1][i]).toFixed(1))),
          evalDate: today,
          isSeed: true
        });
      });
      if (person !== DEFAULT_ADMIN) {
        competencyPeer.push({
          evaluator: DEFAULT_ADMIN,
          target: person,
          scores: v.pl.slice(),
          evalDate: today,
          isSeed: true
        });
      }
    });

    const weekMon = mondayOf(today);
    const schedules = [];
    const sampleSchedulePatterns = [
      ['출근', '출근', 'FT', '출근', '재택'],
      ['출근', 'FT', '출근', '출근', '출근'],
      ['FT', '출근', '출근', '반차', '출근'],
      ['출근', '출근', '휴가', '출근', '출근'],
      ['재택', '출근', '출근', 'FT', '출근'],
      ['출근', '출장/교육', '출장/교육', '출근', '출근']
    ];
    members.forEach((m, mIdx) => {
      const pat = sampleSchedulePatterns[mIdx % sampleSchedulePatterns.length];
      for (let d = 0; d < 5; d++) {
        const workDate = addDaysISO(weekMon, d);
        const wt = pat[d];
        schedules.push({
          memberName: m.name,
          workDate,
          workType: wt,
          note: wt === 'FT' ? '유연근무(FT)' : wt === '휴가' ? '연차 사용' : wt === '출장/교육' ? '사내 기술교육' : ''
        });
      }
    });

    return {
      version: 3,
      createdAt: ts,
      members,
      goals,
      tasks,
      logs,
      links,
      schedules,
      profiles: clone(SEED_PROFILES),
      competencySelf,
      competencyPeer
    };
  }

  /**
   * 실운영 시작 시 사용할 깨끗한 초기 스냅샷(구성원 명단과 기본 프로필만 포함, 샘플 과제·기록 없음)을 생성한다.
   * @param {Date|string|number} [now]
   */
  function buildEmptySnapshot(now) {
    const ts = (now ? new Date(now) : new Date()).toISOString();
    const members = [
      { name: DEFAULT_ADMIN, role: 'PL', sortOrder: 0, isAdmin: true, active: 1 },
      ...DEFAULT_MEMBERS.map((name, idx) => ({
        name,
        role: '파트원',
        sortOrder: idx + 1,
        isAdmin: false,
        active: 1
      }))
    ];
    const profiles = {};
    members.forEach(m => {
      profiles[m.name] = createDefaultProfile(m.role);
    });
    return {
      version: 3,
      createdAt: ts,
      members,
      goals: [],
      tasks: [],
      logs: [],
      links: [],
      schedules: [],
      profiles,
      competencySelf: {},
      competencyPeer: []
    };
  }

  /**
   * 객체/배열 트리를 순회하며 resolveName이 반환한 이름으로 키와 문자열 값을 교체한다.
   */
  function migrateNames(node, resolveName) {
    let changed = false;
    if (typeof resolveName !== 'function') return false;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        if (typeof node[i] === 'string') {
          const nextVal = resolveName(node[i]);
          if (nextVal && nextVal !== node[i]) {
            node[i] = nextVal;
            changed = true;
          }
        } else if (node[i] && typeof node[i] === 'object') {
          changed = migrateNames(node[i], resolveName) || changed;
        }
      }
    } else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        const nk = resolveName(k);
        if (nk && nk !== k) {
          if (!(nk in node)) node[nk] = node[k];
          delete node[k];
          changed = true;
          if (node[nk] && typeof node[nk] === 'object') {
            changed = migrateNames(node[nk], resolveName) || changed;
          }
        } else if (typeof node[k] === 'string') {
          const nv = resolveName(node[k]);
          if (nv && nv !== node[k]) {
            node[k] = nv;
            changed = true;
          }
        } else if (node[k] && typeof node[k] === 'object') {
          changed = migrateNames(node[k], resolveName) || changed;
        }
      }
    }
    return changed;
  }

  /**
   * v3 백업 JSON 페이로드의 유효성을 검증한다.
   * @param {object} payload
   * @returns {{snapshot?: object, error?: string}}
   */
  function validateV3BackupPayload(payload) {
    if (!payload || typeof payload !== 'object') {
      return { error: '유효한 JSON 백업 파일이 아닙니다.' };
    }
    const candidate = payload.data && typeof payload.data === 'object' ? payload.data : payload;
    if (!Array.isArray(candidate.members) || !Array.isArray(candidate.tasks) || !Array.isArray(candidate.logs)) {
      return { error: 'v3 백업 파일 형식(members, tasks, logs 배열)이 올바르지 않습니다.' };
    }
    return { snapshot: clone(candidate) };
  }

  function escapeCsvCell(value) {
    const s = String(value == null ? '' : value);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function toCsv(headers, rows) {
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const row of rows || []) {
      lines.push((row || []).map(escapeCsvCell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  return {
    DEFAULT_ADMIN,
    DEFAULT_MEMBERS,
    CATEGORIES,
    TASK_STATUSES,
    GOAL_STATUSES,
    PRIORITIES,
    LINK_RELATIONS,
    WEEKDAYS,
    GRANULARITIES,
    SCHEDULE_TYPES,
    SCHEDULE_META,
    MEMBER_COLORS,
    GOAL_COLORS,
    MIN_PEER_DISCLOSURE_COUNT,
    SCORE_COUNT,
    MIN_SCORE,
    MAX_SCORE,
    MAX_TITLE_LEN,
    MAX_MEMO_LEN,
    SKILL_NAMES,
    SKILL_GUIDES,
    SCORE_GUIDE,
    SEED_PROFILES,
    INITIAL_ASSESSMENT_SEED,
    isoOf,
    todayISO,
    datePlus,
    mondayOf,
    addDaysISO,
    inRange,
    clone,
    randomHex,
    validScores,
    createDefaultProfile,
    memberColor,
    roundHours,
    buildTimeBuckets,
    buildScheduleDays,
    computeScheduleMatrix,
    computeDashboardAnalytics,
    computeGraphData,
    maskPeerVotes,
    buildSeedSnapshot,
    buildEmptySnapshot,
    migrateNames,
    validateV3BackupPayload,
    escapeCsvCell,
    toCsv
  };
}));
