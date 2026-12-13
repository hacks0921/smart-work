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
  const PR_CATEGORIES = ['업무', '성과', '이슈', '기타'];
  const FEEDBACK_TYPES = ['성과 인정', '개선 요청', '기술 방향 제시', '지원 필요', '다음 단계 제안'];
  const PRIORITIES = ['상', '중', '하'];
  const TASK_STATUSES = ['진행', '완료', '보류', '지연'];
  const ACH_STATES = ['done', 'partial', 'missed'];
  const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const PERIOD_OPTIONS = ['이번 주', '이번 달', '이번 분기', '올해', '전체'];

  const MIN_PEER_DISCLOSURE_COUNT = 3;
  const SCORE_COUNT = 6;
  const MIN_SCORE = 0;
  const MAX_SCORE = 5;
  const MAX_TITLE_LEN = 200;
  const MAX_BODY_LEN = 20000;
  const MAX_TABLE_ROWS = 30;
  const MAX_TABLE_COLS = 12;
  const MAX_CELL_LEN = 500;
  const MAX_IMAGES_PER_ENTRY = 10;
  const MAX_FILE_NAME_LEN = 120;
  const MAX_ID_LEN = 64;
  const ROLLUP_WEEK_ANCHOR_OFFSET = 3; // 목요일 기준으로 해당 주의 귀속 월/분기 결정

  const IMAGE_EXT_BY_MIME = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/bmp': 'bmp'
  };
  const MIME_BY_EXT = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp'
  };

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
      examples: '공정 흐름과 검사 목적 설명, 주요 불량 유형·발생 특성 이해, 품질 판정 기준 해석, 불량과 공정 조건의 연관성 파악'
    },
    {
      name: '설비 이해도',
      desc: '검사 설비의 하드웨어 구성과 동작 원리를 이해하는 능력입니다. 광학계·조명·카메라·센서·Stage·모션·제어부 등 설비 요소의 역할과 상호작용, 설비 상태 및 성능에 영향을 주는 조건을 파악합니다.',
      examples: '설비 구성요소와 동작 원리 설명, 광학·조명·영상 취득 조건 이해, 설비 이상 및 성능 저하 원인 진단, 설비 조건 최적화와 개선'
    },
    {
      name: '검사 시스템 이해도',
      desc: '검사 시스템의 소프트웨어 구조와 데이터 흐름, Recipe·알고리즘·모델의 등록·배포·실행·모니터링 및 변경관리 절차를 이해하고 안정적으로 운영하는 능력입니다.',
      examples: '시스템 구성·인터페이스·데이터 흐름 설명, Recipe 생성·수정·배포, 프로그램 및 모델 실행·모니터링, 로그·알람 분석, 버전관리와 장애 대응'
    },
    {
      name: '데이터 분석·활용',
      desc: 'Spotfire 등 데이터 도구를 활용해 데이터를 연결·정리·시각화하고 통계적 분석으로 패턴·편차·이상 원인을 찾아 개선 효과를 검증하는 능력입니다.',
      examples: 'Spotfire 대시보드·계산식 구성, 데이터 정합성 확인, 추세·분포·상관·SPC 분석, 불량 Pareto 및 원인 분석, 분석 결과를 현장 의사결정과 개선에 활용'
    },
    {
      name: '프로그래밍·자동화',
      desc: 'Python·C#·C++ 등의 코드를 읽고 구조를 파악하며 수정·디버깅하고, 알고리즘·프로그램·자동화 도구를 설계·구현하는 능력입니다. AI 코딩 도구 사용 자체보다 코드 이해와 검증, 문제 해결 능력을 평가합니다.',
      examples: '기존 코드 구조 파악과 디버깅, 설비·시스템 인터페이스 구현, 검사 알고리즘 개발, 반복 업무 자동화, 코드 품질·성능 개선'
    },
    {
      name: 'AI / AX 역량',
      desc: 'AI·머신러닝·딥러닝의 기본 원리와 적용 한계를 이해하고 모델을 개발·학습·평가·운영하거나, AI를 활용해 검사 업무와 업무 프로세스 및 의사결정 방식을 혁신하는 능력입니다.',
      examples: 'AI 적용 과제 발굴, 학습 데이터 구성 및 품질 점검, 모델 학습·평가·오류 분석, 현장 적용·성능 모니터링, AI 기반 업무 프로세스 개선 및 성과 검증'
    }
  ];

  const SCORE_GUIDE = [
    ['1 · 입문', '용어와 기본 개념을 알고 있으며, 상세한 설명과 단계별 지시가 있어야 수행할 수 있음'],
    ['2 · 초급', '정형화된 작업을 가이드나 기존 사례를 참고해 수행하고, 단순한 문제를 해결할 수 있음'],
    ['3 · 중급', '일반적인 업무를 독립적으로 수행하며, 발생한 문제를 분석·해결하고 결과를 설명할 수 있음'],
    ['4 · 고급', '복잡하거나 새로운 문제를 주도적으로 해결하고, 개선·자동화·표준화된 방법을 만들어 성과를 낼 수 있음'],
    ['5 · 전문가', '핵심 기술의 방향과 표준을 제시하고, 어려운 문제를 해결하며 타인을 코칭·교육하고 조직 내 확산을 이끌 수 있음']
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
        '데이터 분석·활용': 'Spotfire Expert 자격 보유 · 데이터 분석 실무 수준은 확인 필요',
        '프로그래밍·자동화': '평가 필요',
        'AI / AX 역량': 'AI 모델 개발·검증 및 업무 적용 수준 평가 필요'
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
        '프로그래밍·자동화': 'C# 및 C++ 설비 프로그래밍 강점 · Python 수준 확인 필요',
        'AI / AX 역량': 'AX Level은 공식 인증으로 별도 관리 · AI 실무 적용 수준 평가 필요'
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
        '데이터 분석·활용': 'Spotfire 활용 능력 높은 편 · Expert 취득 여부 확인 필요',
        '프로그래밍·자동화': '평가 필요',
        'AI / AX 역량': 'AX Level 2 과제 진행 여부 및 AI 실무 적용 수준 확인 필요'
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
  /**
   * Date 객체를 로컬 시간 기준 YYYY-MM-DD 문자열로 변환한다.
   * @param {Date} d
   * @returns {string}
   */
  function isoOf(d) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }

  /**
   * 로컬 시간 기준 오늘 날짜(YYYY-MM-DD)를 반환한다.
   * @param {Date|string|number} [now]
   * @returns {string}
   */
  function todayISO(now) {
    return isoOf(now ? new Date(now) : new Date());
  }

  /**
   * 로컬 시간 기준 오늘로부터 n일 후 날짜(YYYY-MM-DD)를 반환한다.
   * @param {number} n
   * @param {Date|string|number} [now]
   * @returns {string}
   */
  function datePlus(n, now) {
    const d = now ? new Date(now) : new Date();
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + Number(n || 0));
    return isoOf(x);
  }

  /**
   * 기준 날짜가 속한 주(월~일)의 월요일 YYYY-MM-DD를 반환한다.
   * @param {string} [dateStr]
   * @param {Date|string|number} [now]
   * @returns {string}
   */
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

  /**
   * YYYY-MM-DD 문자열에 n일을 더한 로컬 날짜를 반환한다.
   * @param {string} iso
   * @param {number} n
   * @returns {string}
   */
  function addDaysISO(iso, n) {
    const d = new Date(String(iso) + 'T00:00:00');
    d.setDate(d.getDate() + Number(n || 0));
    return isoOf(d);
  }

  /**
   * 대상 날짜 문자열이 [start, end] 범위 안에 있는지 확인한다.
   * @param {string} iso
   * @param {string|null} start
   * @param {string|null} end
   * @returns {boolean}
   */
  function inRange(iso, start, end) {
    if (!iso) return false;
    if (start && iso < start) return false;
    if (end && iso > end) return false;
    return true;
  }

  /**
   * 기간 탭 이름에 해당하는 로컬 날짜 범위 { start, end, label }를 계산한다.
   * @param {string} period
   * @param {Date|string|number} [now]
   * @returns {{start: string|null, end: string|null, label: string}}
   */
  function periodRange(period, now) {
    const base = now ? new Date(now) : new Date();
    const y = base.getFullYear();
    const m = base.getMonth();
    if (period === '이번 주') {
      const start = mondayOf('', base);
      return { start, end: addDaysISO(start, 6), label: start + ' ~ ' + addDaysISO(start, 6) };
    }
    if (period === '이번 달') {
      const start = y + '-' + String(m + 1).padStart(2, '0') + '-01';
      const end = isoOf(new Date(y, m + 1, 0));
      return { start, end, label: start + ' ~ ' + end };
    }
    if (period === '이번 분기') {
      const q = Math.floor(m / 3) + 1;
      const start = y + '-' + String((q - 1) * 3 + 1).padStart(2, '0') + '-01';
      const end = isoOf(new Date(y, q * 3, 0));
      return { start, end, label: y + '년 ' + q + '분기 (' + start + ' ~ ' + end + ')' };
    }
    if (period === '올해') {
      const start = y + '-01-01';
      const end = y + '-12-31';
      return { start, end, label: y + '년 전체' };
    }
    return { start: null, end: null, label: '전체 누적' };
  }

  // ===== 공통/구성원 유틸리티 =====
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

  function getAdmin(app) {
    return (app && app.admin) || DEFAULT_ADMIN;
  }

  function getMembers(app) {
    return Array.isArray(app && app.members) ? app.members.slice() : DEFAULT_MEMBERS.slice();
  }

  function getPeople(app) {
    const admin = getAdmin(app);
    const list = [admin];
    for (const m of getMembers(app)) {
      if (m && !list.includes(m)) list.push(m);
    }
    return list;
  }

  function validScores(a) {
    return Array.isArray(a) && a.length === SCORE_COUNT &&
      a.every(x => typeof x === 'number' && !Number.isNaN(x) && x >= MIN_SCORE && x <= MAX_SCORE);
  }

  /**
   * app 객체의 누락 필드를 안전하게 보정한다.
   * @param {object} app
   * @returns {object}
   */
  function ensureAppShape(app) {
    if (!app || typeof app !== 'object') return buildSeedApp();
    if (!app.admin) app.admin = DEFAULT_ADMIN;
    if (!Array.isArray(app.members)) app.members = DEFAULT_MEMBERS.slice();
    if (!Array.isArray(app.tasks)) app.tasks = [];
    if (!Array.isArray(app.logs)) app.logs = [];
    if (!Array.isArray(app.achievements)) app.achievements = [];
    if (!Array.isArray(app.feedbacks)) app.feedbacks = [];
    if (!Array.isArray(app.planResults)) app.planResults = [];
    if (!app.profiles || typeof app.profiles !== 'object') app.profiles = {};
    if (!app.competency || typeof app.competency !== 'object') app.competency = { self: {}, selfMeta: {}, peer: [] };
    if (!app.competency.self || typeof app.competency.self !== 'object') app.competency.self = {};
    if (!app.competency.selfMeta || typeof app.competency.selfMeta !== 'object') app.competency.selfMeta = {};
    if (!Array.isArray(app.competency.peer)) app.competency.peer = [];
    return app;
  }

  /**
   * 신규/초기 상태의 기본 프로필 템플릿을 만든다.
   * @param {string} [role]
   * @returns {object}
   */
  function createDefaultProfile(role) {
    const notes = {};
    for (const skill of SKILL_NAMES) notes[skill] = '파악 필요';
    return {
      role: role || '파트원',
      certs: [],
      official: { ax: '확인 필요', mas: '확인 필요' },
      notes,
      status: '신규 등록 · 초기 정보 입력 필요'
    };
  }

  /**
   * 초기 시드 앱 데이터를 생성한다.
   * @param {Date|string|number} [now]
   * @returns {object}
   */
  function buildSeedApp(now) {
    const today = todayISO(now);
    const app = {
      admin: DEFAULT_ADMIN,
      members: DEFAULT_MEMBERS.slice(),
      tasks: [
        { id: 't1', owner: '박 책임', title: 'AP4 DL Filtering 개선', category: 'AI/DL 모델 개발', priority: '상', due: datePlus(3, now), goal: 'Non-killer Filtering 조건 개선 및 검증', status: '진행', created: today },
        { id: 't2', owner: '이 책임', title: 'PI 돌출 검사 자동판정', category: '검사자동화', priority: '상', due: datePlus(5, now), goal: '자동판정 적용 범위 확대', status: '진행', created: today },
        { id: 't3', owner: '이 선임', title: 'ADJ Recipe 최적화', category: 'Recipe 개선', priority: '중', due: datePlus(2, now), goal: '고정좌표 Recipe 조건 개선', status: '완료', created: today, completedAt: today },
        { id: 't4', owner: '정 선임', title: '검사 품질 이슈 분석', category: '운영 및 품질 대응', priority: '상', due: datePlus(1, now), goal: '반복 불량 원인 분석 및 대책', status: '진행', created: today },
        { id: 't5', owner: '최 선임', title: '신규 알고리즘 성능 검증', category: '기술개발', priority: '중', due: datePlus(6, now), goal: '테스트 데이터 기반 성능 확인', status: '진행', created: today }
      ],
      logs: [],
      achievements: [],
      feedbacks: [],
      planResults: [],
      profiles: clone(SEED_PROFILES),
      competency: { self: {}, selfMeta: {}, peer: [] }
    };
    Object.entries(INITIAL_ASSESSMENT_SEED).forEach(([person, v]) => {
      app.competency.self[person] = v.self.slice();
      ['초기 동료의견 A', '초기 동료의견 B', '초기 동료의견 C'].forEach((by, i) => {
        app.competency.peer.push({
          by,
          target: person,
          scores: v.peer.map(x => Number((x + [-0.1, 0, 0.1][i]).toFixed(1))),
          date: today,
          seed: true
        });
      });
      if (person !== DEFAULT_ADMIN) {
        app.competency.peer.push({
          by: DEFAULT_ADMIN,
          target: person,
          scores: v.pl.slice(),
          date: today,
          seed: true
        });
      }
    });
    return app;
  }

  /**
   * 객체/배열 트리를 순회하며 resolveName이 반환한 이름으로 키와 문자열 값을 교체한다.
   * @param {*} node
   * @param {(value: string) => (string|null|undefined)} resolveName
   * @returns {boolean} 변경 여부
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
   * store 전체(계정, 멤버 목록, 업무, 실적, 성과, 피드백, 계획/결과, 프로필, 역량평가)에서 구성원 이름을 일관되게 변경한다.
   * @param {object} store
   * @param {string} oldName
   * @param {string} newName
   * @returns {boolean}
   */
  function renamePersonInStore(store, oldName, newName) {
    if (!store || !oldName || !newName || oldName === newName) return false;
    const changed = migrateNames(store, s => (s === oldName ? newName : null));
    if (store.app && Array.isArray(store.app.members)) {
      store.app.members = [...new Set(store.app.members)];
    }
    return changed;
  }

  // ===== 권한 / 조회 / 동시성 병합 =====
  /**
   * 로그인 사용자 관점의 조회 데이터를 생성한다.
   * - 주간 계획/결과는 전용 API로 분리해 제거
   * - 동료평가가 3명 미만인 대상은 타인 평가의 점수를 서버/어댑터 단에서 마스킹해 노출을 차단
   * - 3명 이상이면 타인 평가의 작성자 이름만 '익명'으로 가림
   * @param {object} app
   * @param {string} me
   * @returns {object}
   */
  function viewFor(app, me) {
    const out = clone(ensureAppShape(app));
    delete out.planResults;

    const allPeer = out.competency.peer || [];
    const countByTarget = {};
    for (const v of allPeer) {
      if (v && v.target) countByTarget[v.target] = (countByTarget[v.target] || 0) + 1;
    }

    out.competency.peer = allPeer.map(v => {
      if (!v) return v;
      const isMyOwnVote = !v.seed && v.by === me;
      const ready = (countByTarget[v.target] || 0) >= MIN_PEER_DISCLOSURE_COUNT;
      if (!ready && !isMyOwnVote) {
        return {
          by: v.seed ? v.by : '익명',
          target: v.target,
          date: v.date || '',
          seed: !!v.seed,
          hidden: true
        };
      }
      if (!v.seed && v.by !== me) {
        return { ...v, by: '익명' };
      }
      return v;
    });
    return out;
  }

  /**
   * 제출된 데이터를 현재 서버 데이터에 권한 범위만큼 병합한다.
   * - 일반 파트원: 본인 소유 업무/실적/성과/프로필/자기평가/동료평가만 갱신
   * - PL(관리자): 기존 타인 기록 수정·명시적 삭제(deletedIds)와 타인 명의 신규 등록을 모두 지원하되,
   *   동시 접속 중인 다른 파트원이 방금 저장한 신규 기록은 지우지 않고 보존한다.
   * @param {object} cur
   * @param {string} me
   * @param {object} next
   * @param {object} [deletedIds]
   * @returns {{data?: object, error?: string}}
   */
  function mergeSubmit(cur, me, next, deletedIds) {
    const current = ensureAppShape(cur);
    const admin = getAdmin(current);
    const isAdmin = me === admin;
    const people = getPeople(current);

    if (!next || !Array.isArray(next.tasks) || !Array.isArray(next.logs) || !Array.isArray(next.achievements)) {
      return { error: '데이터 형식이 올바르지 않습니다.' };
    }

    const merged = clone(current);
    const delMap = deletedIds && typeof deletedIds === 'object' ? deletedIds : {};

    for (const k of ['tasks', 'logs', 'achievements']) {
      for (const rec of next[k]) {
        if (!rec || !rec.id || !rec.owner) return { error: '기록 형식이 올바르지 않습니다.' };
        if (!people.includes(rec.owner)) return { error: '유효하지 않은 담당자입니다: ' + rec.owner };
      }
      const delSet = new Set(Array.isArray(delMap[k]) ? delMap[k].map(String) : []);
      const submittedMine = next[k].filter(r => r.owner === me);

      if (!isAdmin) {
        const curOthers = current[k].filter(r => r.owner !== me);
        merged[k] = [...curOthers, ...clone(submittedMine)];
      } else {
        const submittedById = {};
        for (const r of next[k]) submittedById[r.id] = r;

        const curIds = new Set(current[k].map(r => r.id));
        const keptOthers = [];
        const keptIds = new Set();

        for (const r of current[k]) {
          if (r.owner === me) continue;
          if (delSet.has(r.id)) continue;
          const sub = submittedById[r.id];
          if (sub) {
            if (sub.owner !== me) {
              keptOthers.push(clone(sub));
              keptIds.add(sub.id);
            }
            // sub.owner === me 로 변경된 경우는 submittedMine에 포함되므로 여기서 건너뜀
          } else {
            keptOthers.push(clone(r));
            keptIds.add(r.id);
          }
        }

        // PL이 새로 추가한 타인 명의 항목 반영 (기존 cur에 없던 신규 id)
        const addedOthers = [];
        for (const r of next[k]) {
          if (r.owner !== me && !curIds.has(r.id) && !keptIds.has(r.id) && !delSet.has(r.id)) {
            addedOthers.push(clone(r));
            keptIds.add(r.id);
          }
        }

        merged[k] = [...keptOthers, ...addedOthers, ...clone(submittedMine)];
      }
    }

    // 피드백: PL만 추가/수정/삭제
    if (isAdmin && Array.isArray(next.feedbacks)) {
      for (const fb of next.feedbacks) {
        if (!fb || !fb.id || !fb.owner) return { error: '피드백 형식이 올바르지 않습니다.' };
      }
      merged.feedbacks = clone(next.feedbacks);
    }

    // 프로필: 본인 또는 PL만 변경 가능
    const nextProfiles = next.profiles || {};
    merged.profiles = merged.profiles || {};
    for (const name of Object.keys(nextProfiles)) {
      if ((isAdmin || name === me) && people.includes(name)) {
        merged.profiles[name] = clone(nextProfiles[name]);
      }
    }

    // 자기평가: 본인 점수만 검증 후 갱신
    merged.competency = merged.competency || { self: {}, selfMeta: {}, peer: [] };
    const nextSelf = (next.competency && next.competency.self) || {};
    if (nextSelf[me] !== undefined) {
      if (!validScores(nextSelf[me])) return { error: '자기평가 점수 형식이 올바르지 않습니다.' };
      merged.competency.self[me] = clone(nextSelf[me]);
      const meta = (next.competency && next.competency.selfMeta) || {};
      if (meta[me]) {
        merged.competency.selfMeta = merged.competency.selfMeta || {};
        merged.competency.selfMeta[me] = meta[me];
      }
    }

    // 동료평가: 본인이 입력한 비시드/비숨김 투표만 교체, 타인·시드 투표는 서버 원본 유지
    const nextPeer = (next.competency && next.competency.peer) || [];
    const myVotes = nextPeer.filter(v => v && v.by === me && !v.seed && !v.hidden);
    for (const v of myVotes) {
      if (!people.includes(v.target) || !validScores(v.scores)) {
        return { error: '동료평가 형식이 올바르지 않습니다.' };
      }
      if (v.target === me) {
        return { error: '본인은 동료평가 대상에서 제외됩니다.' };
      }
    }
    merged.competency.peer = [
      ...(current.competency.peer || []).filter(v => v && (v.by !== me || v.seed)),
      ...clone(myVotes)
    ];

    return { data: merged };
  }

  /**
   * 로그인 사용자의 개인 데이터 내보내기(JSON) 페이로드를 생성한다.
   * @param {object} app
   * @param {string} me
   * @returns {object}
   */
  function myData(app, me) {
    const cur = ensureAppShape(app);
    const admin = getAdmin(cur);
    return {
      type: 'smartwork-export',
      version: 2,
      exporter: me,
      exportedAt: new Date().toISOString(),
      tasks: cur.tasks.filter(t => t.owner === me),
      logs: cur.logs.filter(l => l.owner === me),
      achievements: cur.achievements.filter(a => a.owner === me),
      feedbacks: me === admin ? cur.feedbacks : cur.feedbacks.filter(f => f.owner === me),
      selfEval: cur.competency.self[me] ? { person: me, scores: cur.competency.self[me] } : null,
      peerEvals: cur.competency.peer.filter(v => v.by === me && !v.seed),
      planResults: cur.planResults.filter(e => e.owner === me),
      profile: cur.profiles[me] || null
    };
  }

  // ===== 주간 계획/결과 및 달성 통계 =====
  function prVisible(app, me, ownerFilter) {
    const cur = ensureAppShape(app);
    const admin = getAdmin(cur);
    const people = getPeople(cur);
    let list = cur.planResults;
    if (me !== admin) list = list.filter(e => e.owner === me);
    else if (ownerFilter && people.includes(ownerFilter)) list = list.filter(e => e.owner === ownerFilter);
    return list;
  }

  function planStats(entries) {
    const plans = (entries || []).filter(e => e.type === 'plan');
    const done = plans.filter(e => e.achievement === 'done').length;
    const partial = plans.filter(e => e.achievement === 'partial').length;
    const missed = plans.filter(e => e.achievement === 'missed').length;
    const unchecked = plans.length - done - partial - missed;
    // 완료 1점, 부분 달성 0.5점으로 달성률 산정
    const ratePct = plans.length ? Math.round((done + partial * 0.5) / plans.length * 100) : 0;
    return {
      total: plans.length,
      done,
      partial,
      missed,
      unchecked,
      ratePct,
      label: plans.length ? plans.length + '건 중 ' + done + '건 달성' : '계획 없음'
    };
  }

  function planSummary(app, me, startParam, now) {
    const cur = ensureAppShape(app);
    const admin = getAdmin(cur);
    const start = mondayOf(startParam, now);
    const end = addDaysISO(start, 6);
    const people = me === admin ? getPeople(cur) : [me];
    const entries = cur.planResults.filter(e => e.weekStart === start);
    const members = people.map(name => {
      const mine = entries.filter(e => e.owner === name);
      return {
        name,
        ...planStats(mine),
        plans: mine.filter(e => e.type === 'plan').map(e => ({
          id: e.id,
          title: e.title,
          category: e.category,
          achievement: e.achievement || null
        })),
        results: mine.filter(e => e.type === 'result').length
      };
    });
    const totals = planStats(entries.filter(e => people.includes(e.owner)));
    return { start, end, today: todayISO(now), scope: me === admin ? '전체' : '본인', members, totals };
  }

  function carryOver(app, me, toWeekParam, idGen, now) {
    const cur = ensureAppShape(app);
    const toWeek = mondayOf(toWeekParam || '', now);
    const fromWeek = addDaysISO(toWeek, -7);
    const all = cur.planResults;
    const existingTitles = new Set(
      all.filter(e => e.owner === me && e.weekStart === toWeek && e.type === 'plan').map(e => e.title)
    );
    const source = all.filter(
      e => e.owner === me && e.weekStart === fromWeek && e.type === 'plan' && e.achievement !== 'done'
    );
    const timestamp = (now ? new Date(now) : new Date()).toISOString();
    const makeId = typeof idGen === 'function' ? idGen : () => randomHex(8);
    let carried = 0;
    let skipped = 0;

    for (const e of source) {
      if (existingTitles.has(e.title)) {
        skipped++;
        continue;
      }
      all.push({
        ...clone(e),
        id: makeId(),
        weekStart: toWeek,
        achievement: null,
        carriedFrom: e.id,
        createdAt: timestamp,
        updatedAt: timestamp
      });
      existingTitles.add(e.title);
      carried++;
    }
    return { ok: true, fromWeek, toWeek, carried, skipped, candidates: source.length };
  }

  function sanitizeEntry(b, me, existing, options) {
    const opts = options || {};
    const type = b && b.type === 'result' ? 'result' : (b && b.type === 'plan' ? 'plan' : null);
    if (!type) return { error: '유형(plan/result)이 올바르지 않습니다.' };

    const title = String((b && b.title) || '').trim().slice(0, MAX_TITLE_LEN);
    if (!title) return { error: '제목을 입력해 주세요.' };

    let table = null;
    if (Array.isArray(b.table) && b.table.length) {
      table = b.table.slice(0, MAX_TABLE_ROWS).map(row =>
        (Array.isArray(row) ? row : [row]).slice(0, MAX_TABLE_COLS).map(c => String(c == null ? '' : c).slice(0, MAX_CELL_LEN))
      );
      if (table.every(row => row.every(c => !c.trim()))) table = null;
    }

    const images = [];
    if (Array.isArray(b.images)) {
      for (const im of b.images.slice(0, MAX_IMAGES_PER_ENTRY)) {
        const file = String((im && im.file) || '');
        if (!/^[a-z0-9]+\.(png|jpg|jpeg|gif|webp|bmp)$/.test(file)) {
          return { error: '이미지 파일명이 올바르지 않습니다.' };
        }
        if (typeof opts.imageExists === 'function' && !opts.imageExists(file)) {
          return { error: '업로드되지 않은 이미지입니다: ' + file };
        }
        images.push({ file, name: String((im && im.name) || file).slice(0, MAX_FILE_NAME_LEN) });
      }
    }

    const timestamp = (opts.now ? new Date(opts.now) : new Date()).toISOString();
    const makeId = typeof opts.idGen === 'function' ? opts.idGen : () => randomHex(8);

    return {
      entry: {
        id: existing ? existing.id : makeId(),
        owner: me,
        weekStart: mondayOf(b.weekStart || '', opts.now),
        type,
        category: PR_CATEGORIES.includes(b.category) ? b.category : '업무',
        title,
        body: String(b.body || '').slice(0, MAX_BODY_LEN),
        table,
        images,
        linkedTaskId: b.linkedTaskId ? String(b.linkedTaskId).slice(0, MAX_ID_LEN) : null,
        linkedPlanId: type === 'result' && b.linkedPlanId ? String(b.linkedPlanId).slice(0, MAX_ID_LEN) : null,
        achievement: type === 'plan' && ACH_STATES.includes(b.achievement)
          ? b.achievement
          : (type === 'plan' && existing ? (existing.achievement || null) : null),
        carriedFrom: existing ? (existing.carriedFrom || null) : (b.carriedFrom ? String(b.carriedFrom).slice(0, MAX_ID_LEN) : null),
        createdAt: existing ? existing.createdAt : timestamp,
        updatedAt: timestamp
      }
    };
  }

  // ===== 주간 보고 / 월간·분기 집계 =====
  function weeklyReport(app, me, startParam, now) {
    const cur = ensureAppShape(app);
    const admin = getAdmin(cur);
    const start = mondayOf(startParam, now);
    const end = addDaysISO(start, 6);
    const today = todayISO(now);

    let people;
    if (me === admin) {
      people = getMembers(cur);
      const adminHas = [...cur.tasks, ...cur.logs, ...cur.achievements].some(r => r.owner === admin);
      if (adminHas) people = [admin, ...people];
    } else {
      people = [me];
    }

    const members = people.map(name => {
      const tasks = cur.tasks.filter(t => t.owner === name);
      const logs = cur.logs.filter(l => l.owner === name && inRange(l.date, start, end))
        .sort((a, b) => a.date.localeCompare(b.date));
      const taskById = {};
      tasks.forEach(t => { taskById[t.id] = t; });

      const completedIds = new Set();
      logs.forEach(l => { if (l.status === '완료') completedIds.add(l.taskId); });

      const completed = tasks.filter(t =>
        t.status === '완료' &&
        (completedIds.has(t.id) || inRange(t.completedAt, start, end) || (!t.completedAt && inRange(t.created, start, end)))
      ).map(t => ({ id: t.id, title: t.title, category: t.category || '', due: t.due || '', goal: t.goal || '' }));

      const delayed = tasks.filter(t => t.status !== '완료' && t.due && t.due <= end && t.due < today)
        .map(t => ({ id: t.id, title: t.title, category: t.category || '', due: t.due, status: t.status }));
      const delayedIds = new Set(delayed.map(t => t.id));

      const inProgress = tasks.filter(t => t.status !== '완료' && !delayedIds.has(t.id) && (!t.created || t.created <= end))
        .map(t => ({ id: t.id, title: t.title, category: t.category || '', due: t.due || '', status: t.status, goal: t.goal || '' }));

      const achievements = cur.achievements.filter(a => a.owner === name && inRange(a.date, start, end))
        .map(a => ({ id: a.id, title: a.title, category: a.category || '', detail: a.detail || '', impact: a.impact || '', date: a.date }));

      const issues = logs.filter(l => l.issue && String(l.issue).trim())
        .map(l => ({ date: l.date, taskTitle: (taskById[l.taskId] || {}).title || '업무', issue: String(l.issue).trim() }));

      const logLines = logs.map(l => ({
        date: l.date,
        taskTitle: (taskById[l.taskId] || {}).title || '업무',
        detail: l.detail || '',
        status: l.status || ''
      }));

      const daily = WEEKDAYS.map((wd, i) => {
        const date = addDaysISO(start, i);
        const count = logs.filter(l => l.date === date).length;
        const state = count > 0 ? 'written' : (date > today ? 'future' : (date === today ? 'today' : 'missed'));
        return { date, weekday: wd, count, written: count > 0, isToday: date === today, state };
      });

      const writtenWeekdays = daily.slice(0, 5).filter(d => d.written).length;
      const elapsedWeekdays = daily.slice(0, 5).filter(d => d.date <= today).length;
      const writtenDays = daily.filter(d => d.written).length;
      const taskTotal = completed.length + inProgress.length + delayed.length;
      const planAchievement = planStats(cur.planResults.filter(e => e.owner === name && e.weekStart === start));

      return {
        name,
        completed,
        inProgress,
        delayed,
        achievements,
        issues,
        logs: logLines,
        daily,
        planAchievement,
        writtenDays,
        writtenWeekdays,
        elapsedWeekdays,
        progressPct: taskTotal ? Math.round(completed.length / taskTotal * 100) : 0,
        counts: {
          completed: completed.length,
          inProgress: inProgress.length,
          delayed: delayed.length,
          achievements: achievements.length,
          issues: issues.length,
          logs: logs.length,
          total: taskTotal
        }
      };
    });

    const totals = members.reduce((a, m) => {
      for (const k of Object.keys(a)) a[k] += m.counts[k] || 0;
      return a;
    }, { completed: 0, inProgress: 0, delayed: 0, achievements: 0, issues: 0, logs: 0, total: 0 });

    const days = WEEKDAYS.map((wd, i) => {
      const date = addDaysISO(start, i);
      return { date, weekday: wd, isToday: date === today, isFuture: date > today };
    });

    const report = { start, end, today, days, scope: me === admin ? '전체' : '본인', members, totals };
    report.text = weeklyReportText(report);
    return report;
  }

  function weeklyReportText(r) {
    const L = [];
    L.push('[주간 업무 보고] 검사기술팀 검사운영 파트');
    L.push('기간: ' + r.start + '(월) ~ ' + r.end + '(일)');
    L.push('');
    L.push('■ 파트 전체 요약');
    L.push('- 완료 업무 ' + r.totals.completed + '건 · 진행 중 ' + r.totals.inProgress + '건 · 지연 ' + r.totals.delayed + '건');
    L.push('- 주요 성과 ' + r.totals.achievements + '건 · 이슈/지원 요청 ' + r.totals.issues + '건 · 일일 실적 ' + r.totals.logs + '건');
    for (const m of r.members) {
      L.push('');
      L.push('■ ' + m.name);
      if (m.planAchievement && m.planAchievement.total) {
        L.push('[주간 계획 달성] ' + m.planAchievement.label + ' · 부분 ' + m.planAchievement.partial + '건 · 미달성 ' + m.planAchievement.missed + '건 · 달성률 ' + m.planAchievement.ratePct + '%');
      }
      if (m.daily) {
        const marks = m.daily.map(d => d.weekday + (d.written ? '✓' : (d.state === 'future' ? '·' : (d.state === 'today' ? '△' : '✗')))).join(' ');
        L.push('[일일 실적 작성] ' + marks + '  (평일 ' + m.writtenWeekdays + '/5일 작성)');
      }
      const sec = (title, items, fmt) => {
        L.push('[' + title + '] ' + items.length + '건');
        if (!items.length) L.push('- 없음');
        else items.forEach(it => L.push('- ' + fmt(it)));
      };
      sec('완료 업무', m.completed, t => t.title + (t.due ? ' (목표일 ' + t.due + ')' : ''));
      sec('진행 중 업무', m.inProgress, t => t.title + (t.due ? ' (목표일 ' + t.due + ')' : '') + (t.status && t.status !== '진행' ? ' [' + t.status + ']' : ''));
      sec('지연 업무', m.delayed, t => t.title + ' (목표일 ' + t.due + ' 지남)');
      sec('주요 성과', m.achievements, a => a.title + (a.impact ? ' — ' + a.impact : (a.detail ? ' — ' + a.detail : '')));
      sec('이슈 / 지원 요청', m.issues, i => i.date + ' ' + i.taskTitle + ': ' + i.issue);
    }
    return L.join('\n');
  }

  function monthlyRollup(app, me, monthParam, quarterParam, now) {
    const cur = ensureAppShape(app);
    const admin = getAdmin(cur);
    let start, end, label;
    const qm = /^(\d{4})-Q([1-4])$/.exec(quarterParam || '');
    const mm = /^(\d{4})-(\d{2})$/.exec(monthParam || '');

    if (qm) {
      const y = Number(qm[1]);
      const q = Number(qm[2]);
      start = y + '-' + String((q - 1) * 3 + 1).padStart(2, '0') + '-01';
      end = isoOf(new Date(y, q * 3, 0));
      label = y + '년 ' + q + '분기';
    } else {
      const base = now ? new Date(now) : new Date();
      const y = mm ? Number(mm[1]) : base.getFullYear();
      const mo = mm ? Number(mm[2]) : base.getMonth() + 1;
      if (mo < 1 || mo > 12) return { error: '월 형식이 올바르지 않습니다. (YYYY-MM)' };
      start = y + '-' + String(mo).padStart(2, '0') + '-01';
      end = isoOf(new Date(y, mo, 0));
      label = y + '년 ' + mo + '월';
    }

    // 주가 월/분기 경계에 걸칠 때 목요일 날짜가 속한 달/분기로 귀속시켜 인접 월 중복 집계를 방지한다.
    const entries = prVisible(cur, me).filter(e => {
      if (!e || !e.weekStart) return false;
      const anchor = addDaysISO(e.weekStart, ROLLUP_WEEK_ANCHOR_OFFSET);
      return anchor >= start && anchor <= end;
    }).sort((a, b) =>
      a.weekStart.localeCompare(b.weekStart) ||
      a.owner.localeCompare(b.owner) ||
      String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    );

    const byWeek = {};
    entries.forEach(e => {
      (byWeek[e.weekStart] = byWeek[e.weekStart] || []).push(e);
    });

    const weeks = Object.keys(byWeek).sort().map(ws => {
      const byMember = {};
      byWeek[ws].forEach(e => {
        (byMember[e.owner] = byMember[e.owner] || []).push(e);
      });
      return {
        weekStart: ws,
        weekEnd: addDaysISO(ws, 6),
        members: Object.keys(byMember).sort().map(name => ({ name, entries: byMember[name] }))
      };
    });

    const counts = { plan: 0, result: 0, byCategory: {} };
    PR_CATEGORIES.forEach(c => { counts.byCategory[c] = { plan: 0, result: 0 }; });
    entries.forEach(e => {
      if (e.type === 'plan' || e.type === 'result') counts[e.type]++;
      const cat = e.category || '기타';
      if (!counts.byCategory[cat]) counts.byCategory[cat] = { plan: 0, result: 0 };
      if (e.type === 'plan' || e.type === 'result') counts.byCategory[cat][e.type]++;
    });
    counts.achievement = planStats(entries);

    const r = { label, start, end, scope: me === admin ? '전체' : '본인', weeks, counts, total: entries.length };
    r.text = monthlyRollupText(r);
    return r;
  }

  function monthlyRollupText(r) {
    const L = [
      '[' + r.label + ' 실적 정리] 검사기술팀 검사운영 파트',
      '기간: ' + r.start + ' ~ ' + r.end,
      '계획 ' + r.counts.plan + '건 · 결과 ' + r.counts.result + '건' +
        (r.counts.achievement ? ' · 계획 달성 ' + r.counts.achievement.label + ' (달성률 ' + r.counts.achievement.ratePct + '%)' : '')
    ];
    for (const w of r.weeks) {
      L.push('', '■ ' + w.weekStart + '(월) ~ ' + w.weekEnd + '(일) 주');
      for (const m of w.members) {
        L.push('  [' + m.name + ']');
        for (const e of m.entries) {
          L.push('  - ' + (e.type === 'plan' ? '계획' : '결과') + ' · ' + e.category + ' · ' + e.title +
            (e.type === 'plan' && e.achievement ? ' [' + ({ done: '완료', partial: '부분 달성', missed: '미달성' })[e.achievement] + ']' : ''));
          if (e.body) e.body.split('\n').forEach(line => { if (line.trim()) L.push('      ' + line.trim()); });
          if (e.table) e.table.forEach(row => L.push('      | ' + row.join(' | ') + ' |'));
          if (e.images && e.images.length) L.push('      (이미지 ' + e.images.length + '장 첨부)');
        }
      }
    }
    if (!r.weeks.length) L.push('', '등록된 계획/결과가 없습니다.');
    return L.join('\n');
  }

  /**
   * 백업 JSON 복원 전 데이터 구조를 검증하고 정규화된 app 객체를 반환한다.
   * @param {object} payload
   * @returns {{app?: object, error?: string}}
   */
  function validateBackupPayload(payload) {
    if (!payload || typeof payload !== 'object') {
      return { error: '유효한 JSON 백업 파일이 아닙니다.' };
    }
    const candidate = payload.data && typeof payload.data === 'object' ? payload.data : payload;
    if (!Array.isArray(candidate.tasks) || !Array.isArray(candidate.logs) || !Array.isArray(candidate.achievements)) {
      return { error: '백업 파일에 업무/실적/성과 배열이 포함되어 있지 않습니다.' };
    }
    if (candidate.members !== undefined && !Array.isArray(candidate.members)) {
      return { error: '백업 파일의 파트원 목록 형식이 올바르지 않습니다.' };
    }
    return { app: ensureAppShape(clone(candidate)) };
  }

  /**
   * CSV 셀 값을 RFC-4180 규칙에 맞게 이스케이프한다.
   * @param {*} value
   * @returns {string}
   */
  function escapeCsvCell(value) {
    const s = String(value == null ? '' : value);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  /**
   * Excel 한글 호환용 UTF-8 BOM + CRLF 기반 CSV 문자열을 생성한다.
   * @param {string[]} headers
   * @param {Array<Array<*>>} rows
   * @returns {string}
   */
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
    PR_CATEGORIES,
    FEEDBACK_TYPES,
    PRIORITIES,
    TASK_STATUSES,
    ACH_STATES,
    WEEKDAYS,
    PERIOD_OPTIONS,
    MIN_PEER_DISCLOSURE_COUNT,
    SCORE_COUNT,
    MIN_SCORE,
    MAX_SCORE,
    MAX_TITLE_LEN,
    MAX_BODY_LEN,
    MAX_TABLE_ROWS,
    MAX_TABLE_COLS,
    MAX_CELL_LEN,
    MAX_IMAGES_PER_ENTRY,
    MAX_FILE_NAME_LEN,
    MAX_ID_LEN,
    IMAGE_EXT_BY_MIME,
    MIME_BY_EXT,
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
    periodRange,
    clone,
    randomHex,
    getAdmin,
    getMembers,
    getPeople,
    validScores,
    ensureAppShape,
    createDefaultProfile,
    buildSeedApp,
    migrateNames,
    renamePersonInStore,
    viewFor,
    mergeSubmit,
    myData,
    prVisible,
    planStats,
    planSummary,
    carryOver,
    sanitizeEntry,
    weeklyReport,
    weeklyReportText,
    monthlyRollup,
    monthlyRollupText,
    validateBackupPayload,
    escapeCsvCell,
    toCsv
  };
}));
