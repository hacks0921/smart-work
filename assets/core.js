(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SmartWorkCore = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ===== 공통 상수 =====
  const DEFAULT_ADMIN = '서종학';
  const DEFAULT_MEMBERS = ['박정수', '이정식', '이지민', '정영석', '최은혁'];
  const CATEGORIES = ['기술개발', '검사자동화', 'AI/DL 모델 개발', 'Recipe 개선', '운영 및 품질 대응', '기타'];
  const TASK_STATUSES = ['계획', '진행', '완료', '지연'];
  const GOAL_STATUSES = ['진행', '완료', '보류'];
  const PRIORITIES = ['상', '중', '하'];
  const LINK_RELATIONS = ['협업', '선행', '데이터공유', '기술지원'];
  const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const GRANULARITIES = ['day', 'week', 'month'];
  const DEFAULT_WORK_START = '08:30';
  const DEFAULT_WORK_END = '17:30';
  const LUNCH_START_MIN = 12 * 60;
  const LUNCH_END_MIN = 13 * 60;
  const STANDARD_DAILY_HOURS = 8;
  const SCHEDULE_TYPES = ['출근', 'FT', '휴가', '반차', '재택', '출장/교육'];
  const SCHEDULE_META = {
    '출근': { cls: 'sch-work', color: '#169b72', bg: '#e8f7f1', short: '출근', defaultStart: '08:30', defaultEnd: '17:30', defaultHours: 8 },
    'FT': { cls: 'sch-ft', color: '#3867e8', bg: '#edf2ff', short: 'FT', defaultStart: '08:30', defaultEnd: '17:30', defaultHours: 8 },
    '휴가': { cls: 'sch-vac', color: '#d64d58', bg: '#ffebed', short: '휴가', defaultStart: '', defaultEnd: '', defaultHours: 0 },
    '반차': { cls: 'sch-half', color: '#d88a18', bg: '#fff4df', short: '반차', defaultStart: '13:00', defaultEnd: '17:00', defaultHours: 4 },
    '재택': { cls: 'sch-home', color: '#8b5cf6', bg: '#f3edff', short: '재택', defaultStart: '08:30', defaultEnd: '17:30', defaultHours: 8 },
    '출장/교육': { cls: 'sch-trip', color: '#0891b2', bg: '#e6f7fa', short: '출장', defaultStart: '08:30', defaultEnd: '17:30', defaultHours: 8 }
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

  // 대한민국 법정공휴일 및 대체공휴일 (2026~2027년, 2027년은 우주항공청 월력요항 기준)
  const KOREA_HOLIDAYS = {
    '2026-01-01': '신정',
    '2026-02-16': '설날 연휴',
    '2026-02-17': '설날',
    '2026-02-18': '설날 연휴',
    '2026-03-01': '삼일절',
    '2026-03-02': '대체공휴일(삼일절)',
    '2026-05-01': '노동절',
    '2026-05-05': '어린이날',
    '2026-05-24': '부처님오신날',
    '2026-05-25': '대체공휴일(부처님오신날)',
    '2026-06-03': '지방선거일',
    '2026-06-06': '현충일',
    '2026-08-15': '광복절',
    '2026-08-17': '대체공휴일(광복절)',
    '2026-09-24': '추석 연휴',
    '2026-09-25': '추석',
    '2026-09-26': '추석 연휴',
    '2026-10-03': '개천절',
    '2026-10-05': '대체공휴일(개천절)',
    '2026-10-09': '한글날',
    '2026-12-25': '크리스마스',
    '2027-01-01': '신정',
    '2027-02-06': '설날 연휴',
    '2027-02-07': '설날',
    '2027-02-08': '설날 연휴',
    '2027-02-09': '대체공휴일(설날)',
    '2027-03-01': '삼일절',
    '2027-05-01': '노동절',
    '2027-05-03': '대체공휴일(노동절)',
    '2027-05-05': '어린이날',
    '2027-05-13': '부처님오신날',
    '2027-06-06': '현충일',
    '2027-07-17': '제헌절',
    '2027-07-19': '대체공휴일(제헌절)',
    '2027-08-15': '광복절',
    '2027-08-16': '대체공휴일(광복절)',
    '2027-09-14': '추석 연휴',
    '2027-09-15': '추석',
    '2027-09-16': '추석 연휴',
    '2027-10-03': '개천절',
    '2027-10-04': '대체공휴일(개천절)',
    '2027-10-09': '한글날',
    '2027-10-11': '대체공휴일(한글날)',
    '2027-12-25': '크리스마스',
    '2027-12-27': '대체공휴일(크리스마스)'
  };

  function getHolidayName(iso) {
    return KOREA_HOLIDAYS[String(iso || '')] || '';
  }

  function isHolidayISO(iso) {
    return Boolean(getHolidayName(iso));
  }

  const AX_LEVEL_OPTIONS = ['미취득', 'AX Level 1', 'AX Level 2', 'AX Level 3'];
  const MAS_LEVEL_OPTIONS = ['미취득', 'MAS Basic', 'MAS Expert'];
  const SIX_SIGMA_OPTIONS = ['미취득', '6 Sigma GB', '6 Sigma BB', '6 Sigma MBB'];

  const SKILL_NAMES = [
    '검사 공정 · 품질',
    '검사 설비 · 광학',
    '알고리즘 · AI/DL',
    '검사 시스템',
    '데이터 분석 · 활용',
    'S/W 개발 · 자동화'
  ];

  const SKILL_GUIDES = [
    {
      name: '검사 공정 · 품질',
      desc: '단위 공정 흐름, 불량 메커니즘(Killer/Non-killer), 수율·품질 판정 기준을 이해하고 검사 현상을 공정·제품 맥락에서 해석·대응하는 역량입니다.',
      examples: '공정 흐름 및 검사 목적 설명, Killer/Non-killer 불량 구분, 품질 이슈 원인 분석 및 대응'
    },
    {
      name: '검사 설비 · 광학',
      desc: '검사기 기구·광학계(조명·카메라·렌즈·Stage·제어부)의 동작 원리를 이해하고 설비 편차 점검 및 트러블슈팅을 수행하는 역량입니다.',
      examples: '광학·조명·영상 취득 조건 최적화, 호기별 편차 Calibration, 설비 이상 진단 및 조치'
    },
    {
      name: '알고리즘 · AI/DL',
      desc: '영상처리(Rule-based), Recipe 조건 튜닝, DL Filtering·자동판정 모델을 개발·검증하여 오검·미검을 획기적으로 개선하는 역량입니다.',
      examples: 'Rule-based 영상처리·Recipe 최적화, DL 학습 데이터 정제 및 임계치 튜닝, 양산 검증'
    },
    {
      name: '검사 시스템',
      desc: 'ADJ·자동판정 인프라, MES/RMS/설비 인터페이스 및 시스템 아키텍처와 데이터 흐름을 이해하고 안정적으로 운영하는 역량입니다.',
      examples: '자동판정 인프라 운영, Recipe·모델 배포 및 변경관리, 시스템 로그·알람 분석 및 장애 대응'
    },
    {
      name: '데이터 분석 · 활용',
      desc: 'SQL·Spotfire·통계(6 Sigma) 기반으로 불량 패턴과 수율 상관관계를 분석하고 품질 모니터링 대시보드로 시각화하는 역량입니다.',
      examples: 'SQL 데이터 추출·정제, Spotfire 실시간 품질 대시보드 구축, 통계적 이상 패턴·Pareto 분석'
    },
    {
      name: 'S/W 개발 · 자동화',
      desc: 'Python·C# 등 프로그래밍 역량을 바탕으로 리포트·반복 업무 자동화 도구와 AX 툴을 실무에 설계·구현하는 역량입니다.',
      examples: 'Python/C# 스크립트·인터페이스 구현, 주간 리포트·로그 파서 자동화, AX 툴 실무 적용'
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
    '서종학': {
      role: 'PL',
      certs: ['Spotfire Expert'],
      official: { ax: 'AX Level 2', mas: 'MAS Expert', sixSigma: '6 Sigma MBB' },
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
    '박정수': {
      role: '파트원',
      certs: [],
      official: { ax: 'AX Level 2', mas: 'MAS Basic', sixSigma: '6 Sigma GB' },
      notes: {
        '검사 도메인 지식': '평가 필요',
        '설비 이해도': '설비 이해도 높은 편',
        '검사 시스템 이해도': '시스템 이해도 중급',
        '데이터 분석·활용': '평가 필요',
        '프로그래밍·자동화': '평가 필요',
        'AI / AX 역량': 'AI 활용·모델 적용 실무 수준 평가 필요'
      },
      status: '초기 정보 입력 · 6 Sigma 등급 확인 필요'
    },
    '이정식': {
      role: '파트원',
      certs: [],
      official: { ax: 'AX Level 1', mas: '미취득', sixSigma: '미취득' },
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
    '이지민': {
      role: '파트원',
      certs: [],
      official: { ax: 'AX Level 1', mas: 'MAS Basic', sixSigma: '6 Sigma GB' },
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
    '정영석': {
      role: '파트원',
      certs: [],
      official: { ax: 'AX Level 1', mas: '미취득', sixSigma: '미취득' },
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
    '최은혁': {
      role: '신규 전입',
      certs: [],
      official: { ax: '미취득', mas: '미취득', sixSigma: '미취득' },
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
    '박정수': { self: [4.5, 4.7, 4.5, 4.1, 4.0, 4.2], peer: [4.4, 4.6, 4.4, 4.0, 3.9, 4.1], pl: [4.6, 4.8, 4.6, 4.2, 4.1, 4.3] },
    '서종학': { self: [4.3, 4.3, 4.2, 3.9, 3.6, 4.0], peer: [4.2, 4.3, 4.1, 3.8, 3.5, 3.9], pl: [4.3, 4.4, 4.2, 3.9, 3.7, 4.0] },
    '이정식': { self: [3.8, 3.9, 3.7, 3.0, 4.6, 3.4], peer: [3.7, 3.8, 3.6, 2.9, 4.5, 3.3], pl: [3.9, 4.0, 3.8, 3.0, 4.7, 3.5] },
    '이지민': { self: [3.5, 3.4, 3.5, 4.0, 3.2, 3.4], peer: [3.5, 3.4, 3.6, 3.9, 3.2, 3.4], pl: [3.6, 3.5, 3.7, 4.0, 3.3, 3.5] },
    '정영석': { self: [2.9, 2.8, 2.7, 2.8, 2.6, 2.7], peer: [2.8, 2.7, 2.7, 2.7, 2.5, 2.6], pl: [3.0, 2.9, 2.8, 2.9, 2.7, 2.8] }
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

  /**
   * 날짜(또는 현재 시각)를 'YYYY-QN' 형식 분기 문자열로 변환한다. (예: 2026-Q4)
   * @param {Date|string} [now]
   * @returns {string}
   */
  function getQuarterStr(now) {
    const iso = (typeof now === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(now)) ? now : todayISO(now);
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    const q = Math.min(4, Math.max(1, Math.ceil(m / 3)));
    return `${y}-Q${q}`;
  }

  function isValidQuarterStr(q) {
    return /^\d{4}-Q[1-4]$/.test(String(q || '').trim());
  }

  function prevQuarterStr(qStr) {
    if (!isValidQuarterStr(qStr)) return '';
    const y = Number(String(qStr).slice(0, 4));
    const q = Number(String(qStr).slice(6, 7));
    return q === 1 ? `${y - 1}-Q4` : `${y}-Q${q - 1}`;
  }

  /**
   * 현재 분기 기준으로 선택 가능한 분기 목록(직전 분기 ~ 차년도 Q4)을 생성한다.
   * @param {Date} [now]
   * @param {string[]} [extraQuarters]
   * @returns {string[]}
   */
  function listQuarterOptions(now, extraQuarters) {
    const curQ = getQuarterStr(now);
    const curYr = Number(curQ.slice(0, 4));
    const set = new Set([curQ, prevQuarterStr(curQ)]);
    [curYr, curYr + 1].forEach(y => {
      [1, 2, 3, 4].forEach(q => set.add(`${y}-Q${q}`));
    });
    (extraQuarters || []).forEach(q => {
      if (isValidQuarterStr(q)) set.add(String(q).trim());
    });
    return Array.from(set).filter(Boolean).sort();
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

  function normalizeCertificationValues(official, certs) {
    const off = official && typeof official === 'object' ? official : {};
    const axRaw = String(off.ax || '').trim();
    const masRaw = String(off.mas || '').trim();
    const sixRaw = String(off.sixSigma || '').trim();
    const list = Array.isArray(certs) ? certs.map(c => String(c || '').trim()).filter(Boolean) : [];

    let ax = '미취득';
    if (/3/.test(axRaw)) ax = 'AX Level 3';
    else if (/2/.test(axRaw)) ax = 'AX Level 2';
    else if (/1/.test(axRaw)) ax = 'AX Level 1';

    let mas = '미취득';
    if (/익스퍼트|expert/i.test(masRaw)) mas = 'MAS Expert';
    else if (/베이직|basic/i.test(masRaw)) mas = 'MAS Basic';

    const extractSix = s => {
      if (/mbb/i.test(s)) return '6 Sigma MBB';
      if (/\bbb\b|(?:6시그마|6\s*sigma)\s*bb/i.test(s)) return '6 Sigma BB';
      if (/\bgb\b|(?:6시그마|6\s*sigma)\s*gb/i.test(s)) return '6 Sigma GB';
      return '';
    };

    let sixSigma = '미취득';
    if (sixRaw && SIX_SIGMA_OPTIONS.includes(sixRaw)) {
      sixSigma = sixRaw;
    } else if (sixRaw) {
      sixSigma = extractSix(sixRaw) || '미취득';
    }

    const otherCerts = [];
    for (const c of list) {
      const matched = extractSix(c);
      if (matched && /6\s*sigma|6시그마|six\s*sigma|\bgb\b|\bbb\b|\bmbb\b/i.test(c)) {
        if (sixSigma === '미취득') sixSigma = matched;
      } else {
        otherCerts.push(c);
      }
    }

    return { ax, mas, sixSigma, otherCerts };
  }

  function createDefaultProfile(role) {
    const notes = {};
    for (const s of SKILL_NAMES) notes[s] = '파악 필요';
    return {
      role: role || '파트원',
      certs: [],
      official: { ax: '미취득', mas: '미취득', sixSigma: '미취득' },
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

  function parseTimeMinutes(hhmm) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  /**
   * 근무유형과 출퇴근 시각(HH:MM)을 바탕으로 점심시간(12:00~13:00) 겹침을 제외한 실근무시간(h)을 계산한다.
   * 출근 기본 08:30~17:30 → 9시간 - 점심 1시간 = 8시간.
   * @param {string} workType
   * @param {string} [startTime]
   * @param {string} [endTime]
   */
  function calcWorkHours(workType, startTime, endTime) {
    if (!workType || workType === '휴가') return 0;
    const meta = SCHEDULE_META[workType];
    if (!meta) return 0;
    const sMin = parseTimeMinutes(startTime);
    const eMin = parseTimeMinutes(endTime);
    if (sMin !== null && eMin !== null && eMin > sMin) {
      const lunchOverlap = Math.max(0, Math.min(eMin, LUNCH_END_MIN) - Math.max(sMin, LUNCH_START_MIN));
      return roundHours(Math.max(0, eMin - sMin - lunchOverlap) / 60);
    }
    return meta.defaultHours;
  }

  function normalizeScheduleEntry(s) {
    if (!s || !SCHEDULE_TYPES.includes(s.workType)) return null;
    const meta = SCHEDULE_META[s.workType];
    const startTime = s.workType === '휴가'
      ? ''
      : (parseTimeMinutes(s.startTime) !== null ? String(s.startTime).trim() : meta.defaultStart);
    const endTime = s.workType === '휴가'
      ? ''
      : (parseTimeMinutes(s.endTime) !== null ? String(s.endTime).trim() : meta.defaultEnd);
    const hasValidHours = s.workHours !== undefined && s.workHours !== null && s.workHours !== '' && Number.isFinite(Number(s.workHours))
      && (s.workType === '휴가' || Number(s.workHours) > 0);
    const workHours = (parseTimeMinutes(s.startTime) !== null && parseTimeMinutes(s.endTime) !== null)
      ? calcWorkHours(s.workType, startTime, endTime)
      : (hasValidHours ? roundHours(s.workHours) : calcWorkHours(s.workType, startTime, endTime));
    return {
      workType: s.workType,
      startTime,
      endTime,
      workHours,
      note: s.note || ''
    };
  }

  function countWeekdaysInRange(startIso, endIso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startIso || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endIso || ''))) return 0;
    let cur = new Date(startIso + 'T00:00:00');
    const end = new Date(endIso + 'T00:00:00');
    let count = 0;
    while (cur <= end) {
      const wd = cur.getDay();
      const curIso = isoOf(cur);
      if (wd >= 1 && wd <= 5 && !isHolidayISO(curIso)) count += 1;
      cur.setDate(cur.getDate() + 1);
    }
    return count;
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
    const schedules = snapshot.schedules || [];
    const weeklyPlans = snapshot.weeklyPlans || [];
    const expectedWorkHours = countWeekdaysInRange(rangeStart, rangeEnd) * STANDARD_DAILY_HOURS;

    const schByKey = {};
    for (const rawS of schedules) {
      if (!rawS || !rawS.memberName || !rawS.workDate) continue;
      const norm = normalizeScheduleEntry(rawS);
      if (!norm) continue;
      schByKey[`${rawS.memberName}|${rawS.workDate}`] = {
        memberName: rawS.memberName,
        workDate: rawS.workDate,
        ...norm
      };
    }
    const allNormalizedSchedules = Object.values(schByKey);

    const taskById = {};
    tasks.forEach(t => { taskById[t.id] = t; });

    const emptySchCounter = () => {
      const c = {};
      SCHEDULE_TYPES.forEach(t => { c[t] = 0; });
      return c;
    };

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

      const periodLogsDetailed = myPeriodLogs
        .slice()
        .sort((a, b) => String(b.logDate || '').localeCompare(String(a.logDate || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .map(l => {
          const tObj = taskById[l.taskId];
          return {
            id: l.id,
            taskId: l.taskId,
            taskTitle: tObj ? tObj.title : '(연결 과제 없음)',
            logDate: l.logDate,
            hours: roundHours(l.hours),
            note: l.note || '',
            statusSnapshot: l.statusSnapshot || (tObj ? tObj.status : '진행')
          };
        });

      const myPeriodSchedules = allNormalizedSchedules.filter(s => s.memberName === name && inRange(s.workDate, rangeStart, rangeEnd));
      const myPeriodPlans = weeklyPlans.filter(p => p && p.memberName === name && inRange(p.planDate, rangeStart, rangeEnd));
      const periodPlanTotal = myPeriodPlans.length;
      const periodPlanDone = myPeriodPlans.filter(p => !!p.isDone).length;
      const periodPlanPending = Math.max(0, periodPlanTotal - periodPlanDone);
      const periodPlanPct = periodPlanTotal ? Math.round(periodPlanDone / periodPlanTotal * 100) : 0;
      const scheduleSummary = emptySchCounter();
      myPeriodSchedules.forEach(s => {
        if (scheduleSummary[s.workType] !== undefined) scheduleSummary[s.workType] += 1;
      });
      const periodWorkHours = roundHours(myPeriodSchedules.reduce((sum, s) => sum + s.workHours, 0));
      const workHoursDelta = roundHours(periodWorkHours - expectedWorkHours);
      const periodWorkMD = roundHours(periodWorkHours / STANDARD_DAILY_HOURS);
      const periodLogMD = roundHours(periodHours / STANDARD_DAILY_HOURS);
      const utilizationPct = periodWorkHours > 0
        ? Math.round(periodHours / periodWorkHours * 100)
        : (periodHours > 0 ? 100 : 0);
      const utilizationBand = utilizationPct > 100 ? 'over' : (utilizationPct >= 70 ? 'optimal' : 'under');
      const estimatedHours = roundHours(myTasks.reduce((sum, t) => sum + (Number(t.estimatedHours) || 0), 0));
      const estimatedMD = roundHours(estimatedHours / STANDARD_DAILY_HOURS);
      const activeTasks = myTasks
        .filter(t => t.status !== '완료')
        .map(t => ({ id: t.id, title: t.title, status: t.status, dueDate: t.dueDate || '' }));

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
        const isDayBucket = b.start === b.end;
        const bDate = new Date(b.start + 'T00:00:00');
        const wd = bDate.getDay();
        const isWeekend = isDayBucket ? (wd === 0 || wd === 6) : false;
        const isToday = isDayBucket ? (b.start === today) : inRange(today, b.start, b.end);

        const bSchList = isDayBucket
          ? (schByKey[`${name}|${b.start}`] ? [schByKey[`${name}|${b.start}`]] : [])
          : myPeriodSchedules.filter(s => inRange(s.workDate, b.start, b.end));
        const bWorkHours = roundHours(bSchList.reduce((sum, s) => sum + s.workHours, 0));
        const daySch = isDayBucket ? (bSchList[0] || null) : null;

        return {
          key: b.key,
          start: b.start,
          end: b.end,
          label: b.label,
          shortLabel: b.shortLabel,
          isWeekend,
          isToday,
          logCount: bLogs.length,
          taskCount: bTaskSet.size,
          hours: roundHours(bLogs.reduce((s, l) => s + (Number(l.hours) || 0), 0)),
          workHours: bWorkHours,
          workType: daySch ? daySch.workType : '',
          startTime: daySch ? daySch.startTime : '',
          endTime: daySch ? daySch.endTime : '',
          schNote: daySch ? daySch.note : '',
          ftDays: bSchList.filter(s => s.workType === 'FT').length,
          vacDays: bSchList.filter(s => s.workType === '휴가').length,
          halfDays: bSchList.filter(s => s.workType === '반차').length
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
        periodPlanTotal,
        periodPlanDone,
        periodPlanPending,
        periodPlanPct,
        periodWorkHours,
        periodWorkMD,
        periodLogMD,
        utilizationPct,
        utilizationBand,
        estimatedHours,
        estimatedMD,
        activeTasks,
        expectedWorkHours,
        workHoursDelta,
        scheduleSummary,
        periodLogs: periodLogsDetailed,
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
      const estimatedHours = roundHours(gTasks.reduce((s, t) => s + (Number(t.estimatedHours) || 0), 0));
      const estimatedMD = roundHours(estimatedHours / STANDARD_DAILY_HOURS);
      const actualMD = roundHours(gHours / STANDARD_DAILY_HOURS);
      const effortPct = estimatedHours > 0 ? Math.round(gHours / estimatedHours * 100) : 0;
      const taskHeadcountSaving = roundHours(gTasks.reduce((s, t) => s + (Number(t.headcountSaving) || 0), 0));
      const headcountSaving = taskHeadcountSaving > 0 ? taskHeadcountSaving : roundHours(Number(g.headcountSaving) || 0);
      return {
        id: g.id,
        year: g.year,
        title: g.title,
        category: g.category || '기타',
        status: g.status || '진행',
        targetMetric: g.targetMetric || '',
        headcountSaving,
        color: g.color || GOAL_COLORS[idx % GOAL_COLORS.length],
        totalTasks: gTasks.length,
        doneTasks: done,
        delayedTasks: delayed,
        inProgressTasks: Math.max(0, gTasks.length - done - delayed),
        completionPct: gTasks.length ? Math.round(done / gTasks.length * 100) : 0,
        hours: gHours,
        estimatedHours,
        estimatedMD,
        actualMD,
        effortPct
      };
    });

    const riskTasks = tasks
      .filter(t => t.status === '지연' || (t.status !== '완료' && t.dueDate && t.dueDate < today))
      .slice()
      .sort((a, b) => String(a.dueDate || '9999-99-99').localeCompare(String(b.dueDate || '9999-99-99')))
      .slice(0, 6)
      .map(t => ({
        id: t.id,
        title: t.title,
        owner: t.owner,
        dueDate: t.dueDate || '',
        status: t.status
      }));

    const sparklines = {
      workHours: buckets.map((_, idx) => roundHours(memberComparison.reduce((sum, m) => sum + ((m.buckets[idx] && m.buckets[idx].workHours) || 0), 0))),
      logHours: buckets.map((_, idx) => roundHours(memberComparison.reduce((sum, m) => sum + ((m.buckets[idx] && m.buckets[idx].hours) || 0), 0))),
      logCount: buckets.map((_, idx) => memberComparison.reduce((sum, m) => sum + ((m.buckets[idx] && m.buckets[idx].logCount) || 0), 0)),
      ftVacDays: buckets.map((_, idx) => memberComparison.reduce((sum, m) => {
        const b = m.buckets[idx];
        return sum + (b ? (b.ftDays + b.vacDays + b.halfDays) : 0);
      }, 0))
    };

    const allDone = tasks.filter(t => t.status === '완료').length;
    const allDelayed = tasks.filter(t => t.status === '지연' || (t.status !== '완료' && t.dueDate && t.dueDate < today)).length;
    const periodLogsAll = logs.filter(l => inRange(l.logDate, rangeStart, rangeEnd));
    const periodHoursAll = roundHours(periodLogsAll.reduce((s, l) => s + (Number(l.hours) || 0), 0));
    const crossLinksAll = links.filter(l => {
      const s = taskById[l.sourceTaskId];
      const t = taskById[l.targetTaskId];
      return s && t && s.owner !== t.owner;
    }).length;
    const schState = computeScheduleMatrix(snapshot, { mode: 'week', anchorDate: today, now: o.now });
    const totalWorkHours = roundHours(memberComparison.reduce((s, m) => s + m.periodWorkHours, 0));
    const avgWorkHours = memberComparison.length ? roundHours(totalWorkHours / memberComparison.length) : 0;
    const totalFtDays = memberComparison.reduce((s, m) => s + (m.scheduleSummary['FT'] || 0), 0);
    const totalVacDays = memberComparison.reduce((s, m) => s + (m.scheduleSummary['휴가'] || 0), 0);
    const totalHalfDays = memberComparison.reduce((s, m) => s + (m.scheduleSummary['반차'] || 0), 0);
    const totalWorkMD = roundHours(totalWorkHours / STANDARD_DAILY_HOURS);
    const periodLogMD = roundHours(periodHoursAll / STANDARD_DAILY_HOURS);
    const avgUtilizationPct = totalWorkHours > 0 ? Math.round(periodHoursAll / totalWorkHours * 100) : 0;
    const overloadCount = memberComparison.filter(m => m.utilizationBand === 'over').length;
    const periodPlanTotalAll = memberComparison.reduce((s, m) => s + (m.periodPlanTotal || 0), 0);
    const periodPlanDoneAll = memberComparison.reduce((s, m) => s + (m.periodPlanDone || 0), 0);
    const periodPlanPendingAll = Math.max(0, periodPlanTotalAll - periodPlanDoneAll);
    const periodPlanPctAll = periodPlanTotalAll ? Math.round(periodPlanDoneAll / periodPlanTotalAll * 100) : 0;
    const goalIdSet = new Set(goals.map(g => g.id));
    const orphanHeadcountSaving = roundHours(
      tasks.filter(t => !t.goalId || !goalIdSet.has(t.goalId)).reduce((s, t) => s + (Number(t.headcountSaving) || 0), 0)
    );
    const totalHeadcountSaving = roundHours(
      goalProgress.reduce((s, g) => s + (Number(g.headcountSaving) || 0), 0) + orphanHeadcountSaving
    );
    const achievedHeadcountSaving = roundHours(
      tasks.filter(t => t.status === '완료').reduce((s, t) => s + (Number(t.headcountSaving) || 0), 0)
    );
    const planTrend = buckets.map(b => {
      const bPlans = weeklyPlans.filter(p => p && inRange(p.planDate, b.start, b.end));
      const total = bPlans.length;
      const done = bPlans.filter(p => !!p.isDone).length;
      return {
        key: b.key,
        label: b.label,
        start: b.start,
        end: b.end,
        planTotal: total,
        planDone: done,
        pct: total ? Math.round(done / total * 100) : 0
      };
    });

    // 일간/주간/월간 완료 건수 요약 + GitHub 스타일 53주(1년) 잔디 히트맵 데이터
    const todayMon = mondayOf(today);
    const todaySun = addDaysISO(todayMon, 6);
    const todayMonth = today.slice(0, 7);
    const todayDateObj = new Date(today + 'T00:00:00');
    const endDow = todayDateObj.getDay(); // 0(일)~6(토)
    const heatStart = addDaysISO(today, -(52 * 7 + endDow)); // 53주 전 일요일

    const planByDate = {};
    const planByMemberDate = {};
    weeklyPlans.forEach(p => {
      if (!p || !p.planDate) return;
      if (!planByDate[p.planDate]) planByDate[p.planDate] = { total: 0, done: 0 };
      planByDate[p.planDate].total += 1;
      if (p.memberName) {
        const mk = `${p.memberName}|${p.planDate}`;
        if (!planByMemberDate[mk]) planByMemberDate[mk] = { total: 0, done: 0 };
        planByMemberDate[mk].total += 1;
      }
      if (p.isDone) {
        const doneDate = p.completedDate || p.planDate;
        if (!planByDate[doneDate]) planByDate[doneDate] = { total: 0, done: 0 };
        planByDate[doneDate].done += 1;
        if (p.memberName) {
          const mkDone = `${p.memberName}|${doneDate}`;
          if (!planByMemberDate[mkDone]) planByMemberDate[mkDone] = { total: 0, done: 0 };
          planByMemberDate[mkDone].done += 1;
        }
      }
    });

    const heatmapDateList = [];
    for (let d = heatStart; d <= today; d = addDaysISO(d, 1)) heatmapDateList.push(d);

    const heatmapDays = [];
    let yearlyDone = 0;
    let yearlyTotal = 0;
    for (const d of heatmapDateList) {
      const rec = planByDate[d] || { total: 0, done: 0 };
      yearlyDone += rec.done;
      yearlyTotal += rec.total;
      const level = rec.done <= 0 ? 0 : (rec.done === 1 ? 1 : (rec.done <= 3 ? 2 : (rec.done <= 5 ? 3 : 4)));
      heatmapDays.push({ date: d, done: rec.done, total: rec.total, level });
    }

    const heatmapByMember = allPeopleNames.map(name => {
      let mYearlyDone = 0;
      let mYearlyTotal = 0;
      let mWeeklyDone = 0;
      let mMonthlyDone = 0;
      const mDays = heatmapDateList.map(d => {
        const rec = planByMemberDate[`${name}|${d}`] || { total: 0, done: 0 };
        mYearlyDone += rec.done;
        mYearlyTotal += rec.total;
        if (inRange(d, todayMon, todaySun)) mWeeklyDone += rec.done;
        if (d.slice(0, 7) === todayMonth) mMonthlyDone += rec.done;
        const level = rec.done <= 0 ? 0 : (rec.done === 1 ? 1 : (rec.done === 2 ? 2 : (rec.done === 3 ? 3 : 4)));
        return { date: d, done: rec.done, total: rec.total, level };
      });
      const mDailyRec = planByMemberDate[`${name}|${today}`] || { total: 0, done: 0 };
      return {
        name,
        dailyDone: mDailyRec.done,
        weeklyDone: mWeeklyDone,
        monthlyDone: mMonthlyDone,
        totalDone: mYearlyDone,
        totalPlans: mYearlyTotal,
        days: mDays
      };
    });

    const dailyRec = planByDate[today] || { total: 0, done: 0 };
    let weeklyDone = 0;
    let weeklyTotal = 0;
    let monthlyDone = 0;
    let monthlyTotal = 0;
    weeklyPlans.forEach(p => {
      if (!p || !p.planDate) return;
      if (inRange(p.planDate, todayMon, todaySun)) {
        weeklyTotal += 1;
        if (p.isDone) weeklyDone += 1;
      }
      if (String(p.planDate).slice(0, 7) === todayMonth) {
        monthlyTotal += 1;
        if (p.isDone) monthlyDone += 1;
      }
    });

    const completionSummary = {
      dailyDone: dailyRec.done,
      dailyTotal: dailyRec.total,
      weeklyDone,
      weeklyTotal,
      monthlyDone,
      monthlyTotal,
      yearlyDone,
      yearlyTotal
    };

    // 이번 주(월~금) 기준 미입력 자동 점검 (PL 관리 편의)
    const thisWeekFri = addDaysISO(todayMon, 4);
    const noPlanMembers = allPeopleNames.filter(name =>
      !weeklyPlans.some(p => p && p.memberName === name && inRange(p.planDate, todayMon, todaySun))
    );
    const noScheduleMembers = allPeopleNames.filter(name =>
      !allNormalizedSchedules.some(s => s && s.memberName === name && inRange(s.workDate, todayMon, thisWeekFri) && s.workType)
    );

    return {
      granularity,
      anchorDate,
      year,
      today,
      todayHolidayName: getHolidayName(today),
      rangeStart,
      rangeEnd,
      people: allPeopleNames,
      buckets,
      planTrend,
      completionSummary,
      missingCheck: {
        weekStart: todayMon,
        weekEnd: thisWeekFri,
        noPlanMembers,
        noScheduleMembers
      },
      contributionHeatmap: {
        startDate: heatStart,
        endDate: today,
        totalDone: yearlyDone,
        totalPlans: yearlyTotal,
        days: heatmapDays,
        byMember: heatmapByMember
      },
      memberComparison,
      goalProgress,
      riskTasks,
      sparklines,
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
        periodHours: periodHoursAll,
        periodLogMD,
        totalHours: roundHours(logs.reduce((s, l) => s + (Number(l.hours) || 0), 0)),
        totalWorkHours,
        totalWorkMD,
        avgWorkHours,
        avgUtilizationPct,
        overloadCount,
        expectedWorkHours,
        totalFtDays,
        totalVacDays,
        totalHalfDays,
        totalLinks: links.length,
        crossMemberLinks: crossLinksAll,
        periodPlanTotal: periodPlanTotalAll,
        periodPlanDone: periodPlanDoneAll,
        periodPlanPending: periodPlanPendingAll,
        periodPlanPct: periodPlanPctAll,
        totalHeadcountSaving,
        achievedHeadcountSaving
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
      const holidayName = getHolidayName(d);
      const isHoliday = Boolean(holidayName);
      const isWeekend = wdIdx >= 5;
      return {
        date: d,
        weekday: WEEKDAYS[wdIdx],
        dayNum: day,
        isToday: d === today,
        isWeekend,
        isHoliday,
        holidayName,
        isOffDay: isWeekend || isHoliday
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
      const norm = normalizeScheduleEntry(s);
      if (!norm) continue;
      schMap[`${s.memberName}|${s.workDate}`] = norm;
    }

    const emptyCounter = () => {
      const c = { unrecorded: 0 };
      SCHEDULE_TYPES.forEach(t => { c[t] = 0; });
      return c;
    };

    const dailySummary = {};
    days.forEach(d => { dailySummary[d.date] = emptyCounter(); });
    const expectedWorkHours = days.filter(d => !d.isOffDay).length * STANDARD_DAILY_HOURS;

    const rows = members.map(m => {
      const summary = emptyCounter();
      let totalWorkHours = 0;
      const cells = days.map(d => {
        const found = schMap[`${m.name}|${d.date}`];
        const workType = found ? found.workType : '';
        const startTime = found ? found.startTime : '';
        const endTime = found ? found.endTime : '';
        const workHours = found ? found.workHours : 0;
        const note = found ? found.note : '';
        if (workType) {
          summary[workType] += 1;
          dailySummary[d.date][workType] += 1;
          totalWorkHours += workHours;
        } else if (!d.isOffDay) {
          summary.unrecorded += 1;
          dailySummary[d.date].unrecorded += 1;
        }
        return { date: d.date, workType, startTime, endTime, workHours, note };
      });
      const roundedTotal = roundHours(totalWorkHours);
      return {
        name: m.name,
        color: memberColor(m.name, allPeopleNames),
        isAdmin: !!m.isAdmin,
        cells,
        summary,
        totalWorkHours: roundedTotal,
        expectedWorkHours,
        workHoursDelta: roundHours(roundedTotal - expectedWorkHours)
      };
    });

    const todaySummary = emptyCounter();
    const todaySchedules = members.map(m => {
      const found = schMap[`${m.name}|${today}`];
      const workType = found ? found.workType : '';
      const startTime = found ? found.startTime : '';
      const endTime = found ? found.endTime : '';
      const workHours = found ? found.workHours : 0;
      const note = found ? found.note : '';
      if (workType) todaySummary[workType] += 1;
      else todaySummary.unrecorded += 1;
      return {
        name: m.name,
        color: memberColor(m.name, allPeopleNames),
        isAdmin: !!m.isAdmin,
        workType,
        startTime,
        endTime,
        workHours,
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
   * 구성원별 주간/월간 업무계획(일별 계획 건수·완료 건수·세부 항목) 매트릭스를 계산한다.
   * @param {object} snapshot
   * @param {object} [opts]
   */
  function computeWeeklyPlanMatrix(snapshot, opts) {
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

    const planMap = {};
    const completedMap = {};
    for (const p of (snap.weeklyPlans || [])) {
      if (!p || !p.memberName || !p.planDate) continue;
      const doneDate = p.isDone ? (p.completedDate || p.planDate) : '';
      const itemObj = {
        id: p.id,
        memberName: p.memberName,
        planDate: p.planDate,
        completedDate: doneDate,
        title: p.title || '',
        goalId: p.goalId || null,
        isDone: !!p.isDone,
        resultNote: p.resultNote || '',
        planHtml: p.planHtml || '',
        resultHtml: p.resultHtml || '',
        assignedBy: p.assignedBy || '',
        requestNote: p.requestNote || '',
        createdAt: p.createdAt || '',
        updatedAt: p.updatedAt || ''
      };
      const key = `${p.memberName}|${p.planDate}`;
      if (!planMap[key]) planMap[key] = [];
      planMap[key].push(itemObj);
      if (itemObj.isDone && doneDate) {
        const cKey = `${p.memberName}|${doneDate}`;
        if (!completedMap[cKey]) completedMap[cKey] = [];
        completedMap[cKey].push(itemObj);
      }
    }

    const dailySummary = {};
    days.forEach(d => { dailySummary[d.date] = { total: 0, done: 0, pending: 0, completedOnDay: 0 }; });

    let totalAll = 0;
    let doneAll = 0;
    const weekMonday = days.length ? days[0].date : anchorDate;
    const rows = members.map(m => {
      let rowTotal = 0;
      let rowDone = 0;
      let rowAssignedPending = 0;
      const periodItems = [];
      const cells = days.map(d => {
        const items = (planMap[`${m.name}|${d.date}`] || []).slice();
        const completedItems = (completedMap[`${m.name}|${d.date}`] || []).slice();
        const total = items.length;
        const done = items.filter(x => x.isDone).length;
        const pending = Math.max(0, total - done);
        const assignedPending = items.filter(x => x.assignedBy && !x.isDone).length;
        const completedOnDay = completedItems.length;
        rowTotal += total;
        rowDone += done;
        rowAssignedPending += assignedPending;
        items.forEach(it => periodItems.push(it));
        dailySummary[d.date].total += total;
        dailySummary[d.date].done += done;
        dailySummary[d.date].pending += pending;
        dailySummary[d.date].completedOnDay += completedOnDay;
        return { date: d.date, total, done, pending, assignedPending, completedOnDay, completedItems, items };
      });
      totalAll += rowTotal;
      doneAll += rowDone;
      const rowPending = Math.max(0, rowTotal - rowDone);
      return {
        name: m.name,
        color: memberColor(m.name, allPeopleNames),
        isAdmin: !!m.isAdmin,
        weekMonday,
        periodItems,
        assignedPendingTotal: rowAssignedPending,
        cells,
        totalCount: rowTotal,
        doneCount: rowDone,
        pendingCount: rowPending,
        completionPct: rowTotal ? Math.round(rowDone / rowTotal * 100) : 0
      };
    });

    return {
      mode,
      anchorDate,
      monthStr,
      today,
      days,
      rows,
      dailySummary,
      summary: {
        totalCount: totalAll,
        doneCount: doneAll,
        pendingCount: Math.max(0, totalAll - doneAll),
        completionPct: totalAll ? Math.round(doneAll / totalAll * 100) : 0
      }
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
        role: name === '최은혁' ? '신규 전입' : '파트원',
        sortOrder: idx + 1,
        isAdmin: false,
        active: 1
      }))
    ];

    const weekMon = mondayOf(today);
    const prevMon = addDaysISO(weekMon, -7);
    const dAt = offset => addDaysISO(weekMon, offset);
    const pAt = offset => addDaysISO(prevMon, offset);

    const goalYear = 2027;
    const goals = [
      {
        id: 'g1',
        year: goalYear,
        title: 'AI/DL 기반 검사 오검·미검 획기적 개선',
        category: 'AI/DL 모델 개발',
        owner: DEFAULT_ADMIN,
        description: 'AP4 DL Filtering 고도화 및 비결함(Non-killer) 판정 자동화로 재검률 축소',
        targetMetric: '재검률 30% 이상 절감',
        headcountSaving: 60,
        status: '진행',
        color: GOAL_COLORS[0],
        sortOrder: 1
      },
      {
        id: 'g2',
        year: goalYear,
        title: '검사 설비·Recipe 자동판정 표준화 및 확산',
        category: '검사자동화',
        owner: DEFAULT_ADMIN,
        description: 'PI 돌출 검사 자동판정 및 ADJ Recipe 최적화로 운영 공수 절감',
        targetMetric: '자동판정 적용율 85% 달성',
        headcountSaving: 55,
        status: '진행',
        color: GOAL_COLORS[1],
        sortOrder: 2
      },
      {
        id: 'g3',
        year: goalYear,
        title: '품질 이슈 조기 경보 및 데이터 기반 운영 고도화',
        category: '운영 및 품질 대응',
        owner: DEFAULT_ADMIN,
        description: 'Spotfire 실시간 품질 모니터링 대시보드 구축 및 신규 인력 온보딩',
        targetMetric: '이슈 대응 리드타임 40% 단축',
        headcountSaving: 25,
        status: '진행',
        color: GOAL_COLORS[2],
        sortOrder: 3
      }
    ];

    const tasks = [
      { id: 't1', goalId: 'g1', owner: '박정수', title: 'AP4 DL Filtering 조건 개선', category: 'AI/DL 모델 개발', priority: '상', status: '계획', startDate: '2027-01-04', dueDate: '2027-05-31', completedAt: null, estimatedHours: 24, headcountSaving: 25, memo: 'Non-killer 불량 재분류 조건 튜닝 및 양산 검증' },
      { id: 't2', goalId: 'g1', owner: '최은혁', title: '신규 DL 모델 테스트 데이터셋 정제', category: 'AI/DL 모델 개발', priority: '중', status: '계획', startDate: '2027-02-01', dueDate: '2027-06-30', completedAt: null, estimatedHours: 16, headcountSaving: 12, memo: '라벨링 정합성 검수 및 성능 벤치마크' },
      { id: 't3', goalId: 'g1', owner: '서종학', title: '연간 AI 과제 양산 적용 기준 수립', category: 'AI/DL 모델 개발', priority: '상', status: '계획', startDate: '2027-01-04', dueDate: '2027-03-31', completedAt: null, estimatedHours: 10, headcountSaving: 8, memo: '평가 지표 및 롤백 가이드 수립' },
      { id: 't4', goalId: 'g2', owner: '이정식', title: 'PI 돌출 검사 자동판정 로직 개발', category: '검사자동화', priority: '상', status: '계획', startDate: '2027-03-01', dueDate: '2027-08-31', completedAt: null, estimatedHours: 28, headcountSaving: 22, memo: 'C# 설비 인터페이스 연동 및 예외 처리' },
      { id: 't5', goalId: 'g2', owner: '이지민', title: 'ADJ Recipe 고정좌표 최적화', category: 'Recipe 개선', priority: '중', status: '계획', startDate: '2027-01-15', dueDate: '2027-04-30', completedAt: null, estimatedHours: 14, headcountSaving: 14, memo: 'Recipe 조건 개선 후 수율 확인' },
      { id: 't6', goalId: 'g2', owner: '박정수', title: '자동판정 설비 광학계 편차 점검', category: '설비 이해도', priority: '중', status: '계획', startDate: '2027-06-01', dueDate: '2027-09-30', completedAt: null, estimatedHours: 12, headcountSaving: 10, memo: '설비 간 조명 편차 캘리브레이션' },
      { id: 't7', goalId: 'g3', owner: '정영석', title: '반복 불량 패턴 Spotfire 대시보드', category: '운영 및 품질 대응', priority: '상', status: '계획', startDate: '2027-04-01', dueDate: '2027-08-31', completedAt: null, estimatedHours: 18, headcountSaving: 10, memo: '공정별 이상 알림 시각화 구축' },
      { id: 't8', goalId: 'g3', owner: '이지민', title: '자동판정 결과 Spotfire 연동 검증', category: '데이터 분석·활용', priority: '중', status: '계획', startDate: '2027-05-01', dueDate: '2027-10-31', completedAt: null, estimatedHours: 12, headcountSaving: 7, memo: '데이터 정합성 점검' },
      { id: 't9', goalId: 'g3', owner: '이정식', title: '설비 알람 로그 자동 파서 구현', category: '기술개발', priority: '하', status: '계획', startDate: '2027-07-01', dueDate: '2027-11-30', completedAt: null, estimatedHours: 10, headcountSaving: 5, memo: '예외 포맷 자동 파싱 및 알람 분류' },
      { id: 't10', goalId: 'g3', owner: '서종학', title: '분기별 파트 기술역량·업무 로드 밸런싱', category: '운영 및 품질 대응', priority: '중', status: '계획', startDate: '2027-01-01', dueDate: '2027-12-31', completedAt: null, estimatedHours: 8, headcountSaving: 3, memo: '주간 FT/휴가 반영한 과제 배분 조율' },
      { id: 't11', goalId: 'g2', owner: '정영석', title: '주간 공정 품질 리포트 자동 생성 스크립트', category: '검사자동화', priority: '중', status: '계획', startDate: '2027-08-01', dueDate: '2027-12-20', completedAt: null, estimatedHours: 14, headcountSaving: 9, memo: 'Excel/Spotfire 집계 시간 단축' },
      { id: 't12', goalId: 'g1', owner: '최은혁', title: '검사 광학계 결함 이미지 전처리 파이프라인', category: '기술개발', priority: '중', status: '계획', startDate: '2027-09-01', dueDate: '2027-12-31', completedAt: null, estimatedHours: 12, headcountSaving: 15, memo: '노이즈 제거 필터 비교 테스트' }
    ];

    const logs = [
      // 서종학 (이번 주 3건 + 지난 주 2건)
      { id: 'l1', taskId: 't3', owner: '서종학', logDate: pAt(2), hours: 3.5, note: '양산 적용 승인 지표 1차 검토', statusSnapshot: '진행' },
      { id: 'l2', taskId: 't3', owner: '서종학', logDate: pAt(4), hours: 4.0, note: '최종 가이드 문서화 및 완료 배포', statusSnapshot: '완료' },
      { id: 'l3', taskId: 't10', owner: '서종학', logDate: dAt(0), hours: 2.5, note: '주간 파트 과제 우선순위 및 리소스 점검', statusSnapshot: '진행' },
      { id: 'l4', taskId: 't10', owner: '서종학', logDate: dAt(2), hours: 3.0, note: 'FT/휴가 일정 반영해 대시보드 일정 조정', statusSnapshot: '진행' },
      { id: 'l5', taskId: 't10', owner: '서종학', logDate: dAt(4), hours: 2.0, note: '신규 전입 인력 온보딩 과제 중간 리뷰', statusSnapshot: '진행' },
      // 박정수 (이번 주 3건 + 지난 주 2건)
      { id: 'l6', taskId: 't1', owner: '박정수', logDate: pAt(1), hours: 4.5, note: 'Non-killer 후보군 데이터 추출 및 분포 확인', statusSnapshot: '진행' },
      { id: 'l7', taskId: 't1', owner: '박정수', logDate: pAt(4), hours: 5.0, note: '임계치 파라미터 3종 비교 검증', statusSnapshot: '진행' },
      { id: 'l8', taskId: 't1', owner: '박정수', logDate: dAt(0), hours: 5.5, note: 'AP4 DL 모델 오검 케이스 42건 원인 분류', statusSnapshot: '진행' },
      { id: 'l9', taskId: 't1', owner: '박정수', logDate: dAt(2), hours: 4.0, note: '재검률 28% 절감 조건 검증 완료', statusSnapshot: '진행' },
      { id: 'l10', taskId: 't6', owner: '박정수', logDate: dAt(3), hours: 3.5, note: 'A호기/B호기 조명 휘도 편차 측정', statusSnapshot: '계획' },
      // 이정식 (이번 주 3건 + 지난 주 2건)
      { id: 'l11', taskId: 't4', owner: '이정식', logDate: pAt(2), hours: 6.0, note: '설비 DLL 인터페이스 연동 테스트', statusSnapshot: '진행' },
      { id: 'l12', taskId: 't9', owner: '이정식', logDate: pAt(4), hours: 3.5, note: '비정상 알람 포맷 3종 예외 처리 보완', statusSnapshot: '지연' },
      { id: 'l13', taskId: 't4', owner: '이정식', logDate: dAt(0), hours: 5.0, note: '실 설비 시뮬레이터 응답 시간 튜닝', statusSnapshot: '진행' },
      { id: 'l14', taskId: 't4', owner: '이정식', logDate: dAt(1), hours: 4.5, note: 'PI 돌출 임계 판정 스레드 안정화', statusSnapshot: '진행' },
      { id: 'l15', taskId: 't9', owner: '이정식', logDate: dAt(4), hours: 3.0, note: '파서 정규식 오류 수정 및 로그 검증', statusSnapshot: '진행' },
      // 이지민 (이번 주 3건 + 지난 주 2건)
      { id: 'l16', taskId: 't5', owner: '이지민', logDate: pAt(1), hours: 4.0, note: '고정좌표 Recipe 조건 1차 반영', statusSnapshot: '진행' },
      { id: 'l17', taskId: 't5', owner: '이지민', logDate: pAt(4), hours: 3.5, note: '양산 라인 안정성 확인 후 완료 처리', statusSnapshot: '완료' },
      { id: 'l18', taskId: 't8', owner: '이지민', logDate: dAt(0), hours: 3.5, note: '자동판정 로그 DB 테이블과 Spotfire 조인 확인', statusSnapshot: '진행' },
      { id: 'l19', taskId: 't8', owner: '이지민', logDate: dAt(2), hours: 4.5, note: '오검/미검 추이 차트 계산식 검수', statusSnapshot: '진행' },
      { id: 'l20', taskId: 't8', owner: '이지민', logDate: dAt(4), hours: 3.0, note: 'Spotfire 자동 새로고침 주기 5분 설정 테스트', statusSnapshot: '진행' },
      // 정영석 (이번 주 3건 + 지난 주 1건)
      { id: 'l21', taskId: 't7', owner: '정영석', logDate: pAt(3), hours: 5.0, note: 'Spotfire Pareto 차트 및 알람 계산식 구성', statusSnapshot: '진행' },
      { id: 'l22', taskId: 't7', owner: '정영석', logDate: dAt(1), hours: 4.5, note: '공정 조건별 편차 테이블 연결', statusSnapshot: '진행' },
      { id: 'l23', taskId: 't11', owner: '정영석', logDate: dAt(3), hours: 4.0, note: '주간 불량 요약 Excel 자동 추출 구현', statusSnapshot: '진행' },
      { id: 'l24', taskId: 't7', owner: '정영석', logDate: dAt(4), hours: 3.5, note: '품질 이상 경보 메일 템플릿 연동', statusSnapshot: '진행' },
      // 최은혁 (이번 주 3건 + 지난 주 1건)
      { id: 'l25', taskId: 't2', owner: '최은혁', logDate: pAt(2), hours: 3.5, note: '오라벨 이미지 120건 재검수', statusSnapshot: '진행' },
      { id: 'l26', taskId: 't2', owner: '최은혁', logDate: dAt(0), hours: 4.0, note: '검증셋 F1-score 측정 및 혼동행렬 정리', statusSnapshot: '진행' },
      { id: 'l27', taskId: 't12', owner: '최은혁', logDate: dAt(2), hours: 3.5, note: '결함 이미지 조명 정규화 필터 비교', statusSnapshot: '계획' },
      { id: 'l28', taskId: 't2', owner: '최은혁', logDate: dAt(3), hours: 4.0, note: '신규 학습셋 450장 클래스 밸런싱 완료', statusSnapshot: '진행' }
    ];

    const links = [
      { id: 'lk1', sourceTaskId: 't2', targetTaskId: 't1', relation: '데이터공유', note: '정제된 테스트 데이터셋을 AP4 DL 검증에 직접 활용', createdBy: DEFAULT_ADMIN },
      { id: 'lk2', sourceTaskId: 't3', targetTaskId: 't1', relation: '선행', note: '수립된 양산 기준에 맞춰 필터링 임계치 검증', createdBy: DEFAULT_ADMIN },
      { id: 'lk3', sourceTaskId: 't6', targetTaskId: 't4', relation: '기술지원', note: '광학계 편차 보정 결과를 자동판정 임계치에 반영', createdBy: '박정수' },
      { id: 'lk4', sourceTaskId: 't4', targetTaskId: 't8', relation: '데이터공유', note: '자동판정 결과 로그를 Spotfire 대시보드로 연동', createdBy: '이정식' },
      { id: 'lk5', sourceTaskId: 't8', targetTaskId: 't7', relation: '협업', note: '자동판정 결과와 반복 불량 대시보드 통합', createdBy: '이지민' },
      { id: 'lk6', sourceTaskId: 't9', targetTaskId: 't7', relation: '협업', note: '설비 알람 파서 출력값을 품질 이슈 경보에 연계', createdBy: '이정식' },
      { id: 'lk7', sourceTaskId: 't11', targetTaskId: 't10', relation: '데이터공유', note: '주간 품질 리포트를 파트 운영 점검에 활용', createdBy: '정영석' }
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

    const schedules = [];
    const thisWeekPatterns = [
      [
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: 'FT', s: '08:00', e: '16:00', n: '조기 출근 FT' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '재택', s: '08:30', e: '17:30', n: '문서·기획 재택' }
      ],
      [
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: 'FT', s: '09:00', e: '19:00', n: '집중근무 9h' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: 'FT', s: '08:00', e: '16:00', n: '주말 전 단축 FT' }
      ],
      [
        { wt: 'FT', s: '07:30', e: '16:30', n: '오전 조기 출근 FT' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '반차', s: '13:00', e: '17:00', n: '오전 개인 용무 반차' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' }
      ],
      [
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '휴가', s: '', e: '', n: '연차 휴가' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: 'FT', s: '09:30', e: '18:30', n: '유연근무 FT' }
      ],
      [
        { wt: '재택', s: '08:30', e: '17:30', n: '대시보드 개발 재택' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: 'FT', s: '08:00', e: '17:30', n: '자동화 배포 FT 8.5h' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' }
      ],
      [
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '출장/교육', s: '08:30', e: '17:30', n: '신규 입사자 사내 교육' },
        { wt: '출장/교육', s: '08:30', e: '17:30', n: '신규 입사자 사내 교육' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' },
        { wt: '출근', s: '08:30', e: '17:30', n: '' }
      ]
    ];
    members.forEach((m, mIdx) => {
      const pat = thisWeekPatterns[mIdx % thisWeekPatterns.length];
      for (let d = 0; d < 5; d++) {
        // 지난 주 평일 기본 출근 기록 (1일 FT 포함)
        const prevWt = d === (mIdx % 5) ? 'FT' : '출근';
        const prevS = prevWt === 'FT' ? '08:00' : DEFAULT_WORK_START;
        const prevE = prevWt === 'FT' ? '17:00' : DEFAULT_WORK_END;
        schedules.push({
          memberName: m.name,
          workDate: pAt(d),
          workType: prevWt,
          startTime: prevS,
          endTime: prevE,
          workHours: calcWorkHours(prevWt, prevS, prevE),
          note: prevWt === 'FT' ? '유연근무(FT)' : ''
        });
        // 이번 주 평일 상세 기록
        const item = pat[d];
        schedules.push({
          memberName: m.name,
          workDate: dAt(d),
          workType: item.wt,
          startTime: item.s,
          endTime: item.e,
          workHours: calcWorkHours(item.wt, item.s, item.e),
          note: item.n
        });
      }
    });

    const weeklyPlans = [];
    const samplePlanTitles = [
      ['주간 파트 과제 진척 점검', 'AI 양산 적용 기준서 검토', '협력팀 품질 이슈 미팅'],
      ['AP4 DL Filtering 임계치 검증', '광학계 편차 점검 리포트', '신규 불량 샘플 라벨 확인'],
      ['PI 돌출 자동판정 로직 테스트', '설비 알람 파서 예외 처리', 'Recipe 변경 이력 정리'],
      ['ADJ Recipe 고정좌표 보정', 'Spotfire 자동판정 대시보드 검증', '현장 운영 QA 대응'],
      ['반복 불량 패턴 주간 리포트', '품질 이상 경보 메일 연동', '공정 편차 테이블 점검'],
      ['테스트 데이터셋 오라벨 검수', '조명 정규화 필터 파라미터 비교', '검증셋 혼동행렬 공유']
    ];
    let wpSeq = 1;
    members.forEach((m, mIdx) => {
      const titles = samplePlanTitles[mIdx % samplePlanTitles.length];
      for (let d = 0; d < 5; d++) {
        const dt = dAt(d);
        if (isHolidayISO(dt)) continue;
        const cnt = (d + mIdx) % 2 === 0 ? 3 : 2;
        for (let k = 0; k < cnt; k++) {
          const isDone = d < 3 || (d === 3 && k === 0);
          weeklyPlans.push({
            id: 'wp' + (wpSeq++),
            memberName: m.name,
            planDate: dt,
            title: titles[(d + k) % titles.length],
            goalId: ['g1', 'g2', 'g3'][(mIdx + k) % 3],
            isDone,
            resultNote: isDone ? '정상 완료' : '',
            createdAt: ts,
            updatedAt: ts
          });
        }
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
      weeklyPlans,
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
      weeklyPlans: [],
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

  const MAX_RICH_HTML_LEN = 200000;

  /**
   * 자유양식 주간업무 HTML에서 위험한 스크립트·이벤트 핸들러·비허용 이미지 URI를 제거한다.
   * 표(table) 및 로컬 업로드(/uploads/)·허용된 data:image 이미지는 유지한다.
   * @param {string} rawHtml
   */
  function sanitizeRichHtml(rawHtml) {
    let s = String(rawHtml == null ? '' : rawHtml);
    if (!s) return '';
    if (s.length > MAX_RICH_HTML_LEN) s = s.slice(0, MAX_RICH_HTML_LEN);
    // 위험한 태그(script, style, iframe, object, embed, form, svg)와 내부 본문 제거
    s = s.replace(/<\s*(script|style|iframe|object|embed|form|svg)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
    s = s.replace(/<\s*(script|style|iframe|object|embed|form|svg)\b[^>]*\/?>/gi, '');
    // 인라인 이벤트 속성(onclick, onerror 등) 제거
    s = s.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    // javascript:, vbscript:, data:text/html URI 제거
    s = s.replace(/(?:javascript|vbscript)\s*:/gi, '');
    s = s.replace(/data\s*:\s*text\s*\/\s*html/gi, '');
    // <img>의 src는 /uploads/ 또는 허용된 이미지 base64만 유지
    s = s.replace(/<img\b([^>]*)>/gi, (full, attrs) => {
      const m = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const src = m ? (m[1] || m[2] || m[3] || '').trim() : '';
      const allowed = /^\/uploads\/wp_[0-9]+_[a-f0-9]+\.(png|jpg|gif|webp)$/i.test(src) ||
        /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(src);
      if (!allowed) {
        return '<img' + attrs.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '') + '>';
      }
      return full;
    });
    return s;
  }

  /**
   * 리치 HTML 문자열에서 태그를 제거하고 요약용 평문 텍스트를 추출한다.
   * @param {string} html
   */
  function stripHtmlText(html) {
    return String(html == null ? '' : html)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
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
    DEFAULT_WORK_START,
    DEFAULT_WORK_END,
    STANDARD_DAILY_HOURS,
    SCHEDULE_TYPES,
    SCHEDULE_META,
    KOREA_HOLIDAYS,
    MEMBER_COLORS,
    GOAL_COLORS,
    MIN_PEER_DISCLOSURE_COUNT,
    SCORE_COUNT,
    MIN_SCORE,
    MAX_SCORE,
    MAX_TITLE_LEN,
    MAX_MEMO_LEN,
    AX_LEVEL_OPTIONS,
    MAS_LEVEL_OPTIONS,
    SIX_SIGMA_OPTIONS,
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
    getQuarterStr,
    isValidQuarterStr,
    prevQuarterStr,
    listQuarterOptions,
    getHolidayName,
    isHolidayISO,
    clone,
    randomHex,
    validScores,
    normalizeCertificationValues,
    createDefaultProfile,
    memberColor,
    roundHours,
    calcWorkHours,
    buildTimeBuckets,
    buildScheduleDays,
    computeScheduleMatrix,
    computeWeeklyPlanMatrix,
    computeDashboardAnalytics,
    computeGraphData,
    maskPeerVotes,
    buildSeedSnapshot,
    buildEmptySnapshot,
    migrateNames,
    validateV3BackupPayload,
    sanitizeRichHtml,
    stripHtmlText,
    escapeCsvCell,
    toCsv
  };
}));
