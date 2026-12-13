'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const core = require('../assets/core');

const DEFAULT_DAILY_BACKUP_DAYS = 30;
const DAILY_DB_BACKUP_RE = /^smartwork_(\d{4}-\d{2}-\d{2})\.db$/;
const DEFAULT_MIGRATED_LOG_HOURS = 2.0;

/**
 * SQLite 기반 저장소 인스턴스를 열고 스키마 초기화, 레거시 data.json 이관, 일별 백업을 관리한다.
 * @param {object} options
 */
function openDatabase(options) {
  const opts = options || {};
  const dataDir = opts.dataDir || process.cwd();
  const schemaPath = opts.schemaPath || path.join(__dirname, 'schema.sql');
  const logger = opts.logger || {
    debug: () => {},
    info: () => {},
    warning: () => {},
    error: () => {}
  };
  const resolveLegacyName = opts.resolveLegacyName || (() => null);
  const keepDailyDays = Number(opts.dailyBackupDays) > 0 ? Math.floor(Number(opts.dailyBackupDays)) : DEFAULT_DAILY_BACKUP_DAYS;
  const seedSample = opts.seedSample !== false;

  const DB_FILE = path.join(dataDir, 'smartwork.db');
  const LEGACY_JSON_FILE = path.join(dataDir, 'data.json');
  const BACKUP_DIR = path.join(dataDir, 'backups');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(fs.readFileSync(schemaPath, 'utf8'));

  // 기존 DB의 work_schedules 테이블에 출퇴근 시각·실근무시간 컬럼이 없으면 안전하게 추가 보정
  (function ensureWorkScheduleColumns() {
    try {
      const cols = new Set(db.prepare('PRAGMA table_info(work_schedules)').all().map(c => c.name));
      let added = false;
      if (!cols.has('start_time')) {
        db.exec("ALTER TABLE work_schedules ADD COLUMN start_time TEXT NOT NULL DEFAULT '';");
        added = true;
      }
      if (!cols.has('end_time')) {
        db.exec("ALTER TABLE work_schedules ADD COLUMN end_time TEXT NOT NULL DEFAULT '';");
        added = true;
      }
      if (!cols.has('work_hours')) {
        db.exec('ALTER TABLE work_schedules ADD COLUMN work_hours REAL NOT NULL DEFAULT 0;');
        added = true;
      }
      if (added || cols.has('work_hours')) {
        const rows = db.prepare('SELECT member_name, work_date, work_type, start_time, end_time, work_hours FROM work_schedules').all();
        const upd = db.prepare('UPDATE work_schedules SET start_time = ?, end_time = ?, work_hours = ? WHERE member_name = ? AND work_date = ?');
        for (const r of rows) {
          if (r.work_type === '휴가') continue;
          const meta = core.SCHEDULE_META[r.work_type];
          if (!meta) continue;
          const s = r.start_time || meta.defaultStart;
          const e = r.end_time || meta.defaultEnd;
          const h = (Number(r.work_hours) > 0 && r.start_time && r.end_time)
            ? Number(r.work_hours)
            : core.calcWorkHours(r.work_type, s, e);
          if (s !== r.start_time || e !== r.end_time || Number(r.work_hours) !== h) {
            upd.run(s, e, h, r.member_name, r.work_date);
          }
        }
      }
    } catch (e) {
      logger.warning('work_schedules 컬럼 자동 마이그레이션 점검 실패', e);
    }
  }());

  // 기존 DB의 profiles 테이블에 six_sigma_level 컬럼 추가 및 기존 자격 문자열 정규화
  (function ensureProfileColumns() {
    try {
      const cols = new Set(db.prepare('PRAGMA table_info(profiles)').all().map(c => c.name));
      if (!cols.has('six_sigma_level')) {
        db.exec("ALTER TABLE profiles ADD COLUMN six_sigma_level TEXT NOT NULL DEFAULT '미취득';");
      }
      const rows = db.prepare('SELECT name, ax_level, mas_level, six_sigma_level, certs_json FROM profiles').all();
      const upd = db.prepare('UPDATE profiles SET ax_level = ?, mas_level = ?, six_sigma_level = ?, certs_json = ? WHERE name = ?');
      for (const r of rows) {
        let certs = [];
        try { certs = JSON.parse(r.certs_json || '[]'); } catch (ignore) { certs = []; }
        const norm = core.normalizeCertificationValues(
          { ax: r.ax_level, mas: r.mas_level, sixSigma: r.six_sigma_level },
          certs
        );
        const nextCertsJson = JSON.stringify(norm.otherCerts);
        if (norm.ax !== r.ax_level || norm.mas !== r.mas_level || norm.sixSigma !== r.six_sigma_level || nextCertsJson !== r.certs_json) {
          upd.run(norm.ax, norm.mas, norm.sixSigma, nextCertsJson, r.name);
        }
      }
    } catch (e) {
      logger.warning('profiles 자격인증 컬럼 자동 마이그레이션 실패', e);
    }
  }());

  // 실제 동료평가(is_seed = 0)가 등록된 대상에 잔존하는 초기 시드(is_seed = 1)를 정리한다.
  (function cleanupStalePeerSeeds() {
    try {
      db.exec('DELETE FROM competency_peer WHERE is_seed = 1 AND target IN (SELECT DISTINCT target FROM competency_peer WHERE is_seed = 0);');
    } catch (e) {
      logger.warning('competency_peer 시드 정리 실패', e);
    }
  }());

  // 기존 DB의 weekly_plans 테이블에 자유양식 HTML 컬럼(plan_html, result_html)이 없으면 자동 추가
  (function ensureWeeklyPlanColumns() {
    try {
      const cols = new Set(db.prepare('PRAGMA table_info(weekly_plans)').all().map(c => c.name));
      if (!cols.has('plan_html')) {
        db.exec("ALTER TABLE weekly_plans ADD COLUMN plan_html TEXT NOT NULL DEFAULT '';");
      }
      if (!cols.has('result_html')) {
        db.exec("ALTER TABLE weekly_plans ADD COLUMN result_html TEXT NOT NULL DEFAULT '';");
      }
      if (!cols.has('assigned_by')) {
        db.exec("ALTER TABLE weekly_plans ADD COLUMN assigned_by TEXT NOT NULL DEFAULT '';");
      }
      if (!cols.has('request_note')) {
        db.exec("ALTER TABLE weekly_plans ADD COLUMN request_note TEXT NOT NULL DEFAULT '';");
      }
      if (!cols.has('completed_date')) {
        db.exec("ALTER TABLE weekly_plans ADD COLUMN completed_date TEXT NOT NULL DEFAULT '';");
        db.exec("UPDATE weekly_plans SET completed_date = plan_date WHERE is_done = 1 AND completed_date = '';");
      }
    } catch (e) {
      logger.warning('weekly_plans 자유양식 컬럼 자동 마이그레이션 실패', e);
    }
  }());

  // 분기별 기술역량 이력 및 마감(잠금) 테이블 자동 생성 + 기존 평가 데이터 현재 분기로 이관
  (function ensureCompetencyQuarterTables() {
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS competency_quarter_self (
          quarter TEXT NOT NULL,
          person TEXT NOT NULL,
          scores_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (quarter, person)
        );
        CREATE TABLE IF NOT EXISTS competency_quarter_peer (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          quarter TEXT NOT NULL,
          evaluator TEXT NOT NULL,
          target TEXT NOT NULL,
          scores_json TEXT NOT NULL,
          eval_date TEXT NOT NULL,
          is_seed INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_comp_q_peer_q_target ON competency_quarter_peer(quarter, target);
        CREATE TABLE IF NOT EXISTS competency_quarters (
          quarter TEXT PRIMARY KEY,
          is_locked INTEGER NOT NULL DEFAULT 0,
          locked_by TEXT NOT NULL DEFAULT '',
          locked_at TEXT NOT NULL DEFAULT ''
        );
      `);
      const curQ = core.getQuarterStr();
      const qSelfCnt = db.prepare('SELECT COUNT(*) AS c FROM competency_quarter_self').get().c;
      const legacySelfCnt = db.prepare('SELECT COUNT(*) AS c FROM competency_self').get().c;
      if (qSelfCnt === 0 && legacySelfCnt > 0) {
        const rows = db.prepare('SELECT person, scores_json, updated_at FROM competency_self').all();
        const ins = db.prepare('INSERT OR IGNORE INTO competency_quarter_self (quarter, person, scores_json, updated_at) VALUES (?, ?, ?, ?)');
        for (const r of rows) ins.run(curQ, r.person, r.scores_json, r.updated_at);
      }
      const qPeerCnt = db.prepare('SELECT COUNT(*) AS c FROM competency_quarter_peer').get().c;
      const legacyPeerCnt = db.prepare('SELECT COUNT(*) AS c FROM competency_peer').get().c;
      if (qPeerCnt === 0 && legacyPeerCnt > 0) {
        const rows = db.prepare('SELECT evaluator, target, scores_json, eval_date, is_seed, updated_at FROM competency_peer').all();
        const ins = db.prepare('INSERT INTO competency_quarter_peer (quarter, evaluator, target, scores_json, eval_date, is_seed, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const r of rows) ins.run(curQ, r.evaluator, r.target, r.scores_json, r.eval_date, r.is_seed, r.updated_at);
      }
    } catch (e) {
      logger.warning('분기별 기술역량 테이블 초기화 실패', e);
    }
  }());

  // PL 전용 분기/연말 성과 평가 저장 테이블 자동 생성
  (function ensurePerformanceTables() {
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS performance_reviews (
          quarter TEXT NOT NULL,
          member_name TEXT NOT NULL,
          pl_adjust REAL NOT NULL DEFAULT 0,
          pl_comment TEXT NOT NULL DEFAULT '',
          is_finalized INTEGER NOT NULL DEFAULT 0,
          finalized_by TEXT NOT NULL DEFAULT '',
          finalized_at TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL,
          PRIMARY KEY (quarter, member_name)
        );
      `);
    } catch (e) {
      logger.warning('성과 평가 테이블 초기화 실패', e);
    }
  }());

  // 기존 DB의 yearly_goals 및 tasks 테이블에 인원 효율화 목표(headcount_saving) 컬럼이 없으면 자동 추가
  (function ensureGoalColumns() {
    try {
      const gCols = new Set(db.prepare('PRAGMA table_info(yearly_goals)').all().map(c => c.name));
      if (!gCols.has('headcount_saving')) {
        db.exec('ALTER TABLE yearly_goals ADD COLUMN headcount_saving REAL NOT NULL DEFAULT 0;');
      }
      const tCols = new Set(db.prepare('PRAGMA table_info(tasks)').all().map(c => c.name));
      if (!tCols.has('headcount_saving')) {
        db.exec('ALTER TABLE tasks ADD COLUMN headcount_saving REAL NOT NULL DEFAULT 0;');
      }
    } catch (e) {
      logger.warning('인원 효율화 컬럼 자동 마이그레이션 실패', e);
    }
  }());

  let inTxDepth = 0;
  function runInTransaction(fn) {
    if (inTxDepth > 0) return fn();
    inTxDepth += 1;
    db.exec('BEGIN IMMEDIATE');
    try {
      const res = fn();
      db.exec('COMMIT');
      return res;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (ignore) { /* 롤백 무시 */ }
      throw e;
    } finally {
      inTxDepth -= 1;
    }
  }

  function newId(prefix) {
    return (prefix || '') + crypto.randomBytes(6).toString('hex');
  }

  function getMeta(key) {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? row.value : null;
  }

  function setMeta(key, value) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, String(value));
  }

  /**
   * 당일 일별 SQLite 백업(backups/smartwork_YYYY-MM-DD.db)이 없으면 VACUUM INTO로 생성하고 오래된 스냅샷을 정리한다.
   */
  function ensureDailyBackup() {
    try {
      const todayFile = `smartwork_${core.todayISO()}.db`;
      const todayPath = path.join(BACKUP_DIR, todayFile);
      if (!fs.existsSync(todayPath)) {
        const safeSqlPath = todayPath.replace(/'/g, "''");
        db.exec(`VACUUM INTO '${safeSqlPath}'`);
      }
      const files = fs.readdirSync(BACKUP_DIR)
        .filter(f => DAILY_DB_BACKUP_RE.test(f))
        .sort();
      while (files.length > keepDailyDays) {
        const oldest = files.shift();
        try {
          fs.unlinkSync(path.join(BACKUP_DIR, oldest));
        } catch (delErr) {
          logger.warning(`오래된 일별 DB 백업 삭제 실패: ${oldest}`, delErr);
        }
      }
    } catch (e) {
      logger.warning('일별 자동 DB 백업 처리 실패', e);
    }
  }

  function insertSnapshotInternal(snap, accountsMap) {
    const nowIso = new Date().toISOString();
    const adminRow = (snap.members || []).find(m => m.isAdmin || m.name === core.DEFAULT_ADMIN);
    const adminName = adminRow ? adminRow.name : core.DEFAULT_ADMIN;

    const insMember = db.prepare(
      'INSERT OR REPLACE INTO members (name, role, sort_order, is_admin, active, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const memberSet = new Set();
    (snap.members || []).forEach((m, idx) => {
      if (!m || !m.name || memberSet.has(m.name)) return;
      memberSet.add(m.name);
      insMember.run(
        m.name,
        m.role || (m.name === adminName ? 'PL' : '파트원'),
        m.sortOrder !== undefined ? m.sortOrder : idx,
        (m.isAdmin || m.name === adminName) ? 1 : 0,
        m.active === 0 ? 0 : 1,
        m.createdAt || nowIso
      );
    });

    // accountsMap에 있는 누락 구성원 보정
    if (accountsMap) {
      for (const accName of Object.keys(accountsMap)) {
        if (!memberSet.has(accName)) {
          memberSet.add(accName);
          insMember.run(accName, accName === adminName ? 'PL' : '파트원', memberSet.size, accName === adminName ? 1 : 0, 1, nowIso);
        }
      }
      const insAcc = db.prepare('INSERT OR REPLACE INTO accounts (name, salt, hash, role) VALUES (?, ?, ?, ?)');
      for (const [accName, acc] of Object.entries(accountsMap)) {
        if (acc && acc.salt && acc.hash) {
          insAcc.run(accName, acc.salt, acc.hash, acc.role || (accName === adminName ? 'admin' : 'member'));
        }
      }
    }

    const insGoal = db.prepare(
      `INSERT OR REPLACE INTO yearly_goals
       (id, year, title, category, owner, description, target_metric, headcount_saving, status, color, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const goalIds = new Set();
    (snap.goals || []).forEach((g, idx) => {
      if (!g || !g.id || !g.title) return;
      goalIds.add(g.id);
      const hc = Math.max(0, Math.round((Number(g.headcountSaving) || 0) * 10) / 10);
      insGoal.run(
        g.id,
        Number(g.year) || Number(core.todayISO().slice(0, 4)),
        g.title,
        g.category || '기타',
        g.owner || adminName,
        g.description || '',
        g.targetMetric || '',
        hc,
        g.status || '진행',
        g.color || core.GOAL_COLORS[idx % core.GOAL_COLORS.length],
        g.sortOrder !== undefined ? g.sortOrder : idx + 1,
        g.createdAt || nowIso,
        g.updatedAt || nowIso
      );
    });

    const insTask = db.prepare(
      `INSERT OR REPLACE INTO tasks
       (id, goal_id, owner, title, category, priority, status, start_date, due_date, completed_at, estimated_hours, headcount_saving, memo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const taskIds = new Set();
    (snap.tasks || []).forEach(t => {
      if (!t || !t.id || !t.title || !t.owner) return;
      if (!memberSet.has(t.owner)) {
        memberSet.add(t.owner);
        insMember.run(t.owner, '파트원', memberSet.size, 0, 1, nowIso);
      }
      taskIds.add(t.id);
      const validGoalId = t.goalId && goalIds.has(t.goalId) ? t.goalId : null;
      const taskHc = Math.max(0, Math.round((Number(t.headcountSaving) || 0) * 10) / 10);
      insTask.run(
        t.id,
        validGoalId,
        t.owner,
        t.title,
        t.category || '기타',
        t.priority || '중',
        t.status || '진행',
        t.startDate || null,
        t.dueDate || null,
        t.completedAt || null,
        Number(t.estimatedHours) || 0,
        taskHc,
        t.memo || '',
        t.createdAt || nowIso,
        t.updatedAt || nowIso
      );
    });

    const insLog = db.prepare(
      `INSERT OR REPLACE INTO work_logs
       (id, task_id, owner, log_date, hours, note, status_snapshot, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    (snap.logs || []).forEach(l => {
      if (!l || !l.id || !l.taskId || !taskIds.has(l.taskId)) return;
      if (!memberSet.has(l.owner)) return;
      insLog.run(
        l.id,
        l.taskId,
        l.owner,
        l.logDate || core.todayISO(),
        Number(l.hours) || 0,
        l.note || '',
        l.statusSnapshot || '진행',
        l.createdAt || nowIso,
        l.updatedAt || nowIso
      );
    });

    const insLink = db.prepare(
      `INSERT OR IGNORE INTO task_links
       (id, source_task_id, target_task_id, relation, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    (snap.links || []).forEach(lk => {
      if (!lk || !lk.id || !taskIds.has(lk.sourceTaskId) || !taskIds.has(lk.targetTaskId)) return;
      if (lk.sourceTaskId === lk.targetTaskId) return;
      insLink.run(
        lk.id,
        lk.sourceTaskId,
        lk.targetTaskId,
        lk.relation || '협업',
        lk.note || '',
        lk.createdBy || adminName,
        lk.createdAt || nowIso
      );
    });

    const insProfile = db.prepare(
      `INSERT OR REPLACE INTO profiles
       (name, role, ax_level, mas_level, six_sigma_level, certs_json, notes_json, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const [pName, prof] of Object.entries(snap.profiles || {})) {
      if (!memberSet.has(pName) || !prof) continue;
      const norm = core.normalizeCertificationValues(prof.official, prof.certs);
      insProfile.run(
        pName,
        prof.role || '파트원',
        norm.ax,
        norm.mas,
        norm.sixSigma,
        JSON.stringify(norm.otherCerts),
        JSON.stringify(prof.notes && typeof prof.notes === 'object' ? prof.notes : {}),
        prof.status || ''
      );
    }

    const insSelf = db.prepare('INSERT OR REPLACE INTO competency_self (person, scores_json, updated_at) VALUES (?, ?, ?)');
    for (const [person, scores] of Object.entries(snap.competencySelf || {})) {
      if (!memberSet.has(person) || !core.validScores(scores)) continue;
      insSelf.run(person, JSON.stringify(scores), nowIso);
    }

    const insPeer = db.prepare(
      `INSERT INTO competency_peer (evaluator, target, scores_json, eval_date, is_seed, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const v of snap.competencyPeer || []) {
      if (!v || !memberSet.has(v.target) || !core.validScores(v.scores)) continue;
      insPeer.run(
        v.evaluator || '익명',
        v.target,
        JSON.stringify(v.scores),
        v.evalDate || core.todayISO(),
        v.isSeed ? 1 : 0,
        v.updatedAt || nowIso
      );
    }

    const insSchedule = db.prepare(
      `INSERT OR REPLACE INTO work_schedules (member_name, work_date, work_type, start_time, end_time, work_hours, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of snap.schedules || []) {
      if (!s || !memberSet.has(s.memberName) || !/^\d{4}-\d{2}-\d{2}$/.test(String(s.workDate || ''))) continue;
      if (!core.SCHEDULE_TYPES.includes(s.workType)) continue;
      const meta = core.SCHEDULE_META[s.workType];
      const startTime = s.workType === '휴가' ? '' : String(s.startTime || (meta && meta.defaultStart) || '').trim();
      const endTime = s.workType === '휴가' ? '' : String(s.endTime || (meta && meta.defaultEnd) || '').trim();
      const workHours = core.calcWorkHours(s.workType, startTime, endTime);
      insSchedule.run(
        s.memberName,
        s.workDate,
        s.workType,
        startTime,
        endTime,
        workHours,
        String(s.note || '').slice(0, 200),
        s.updatedAt || nowIso
      );
    }

    const insWeekly = db.prepare(
      `INSERT OR REPLACE INTO weekly_plans (id, member_name, plan_date, title, goal_id, is_done, result_note, plan_html, result_html, assigned_by, request_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of snap.weeklyPlans || []) {
      if (!p || !p.id || !memberSet.has(p.memberName) || !/^\d{4}-\d{2}-\d{2}$/.test(String(p.planDate || ''))) continue;
      const title = String(p.title || '').trim().slice(0, core.MAX_TITLE_LEN);
      if (!title) continue;
      const planHtml = core.sanitizeRichHtml(p.planHtml || '');
      const resultHtml = core.sanitizeRichHtml(p.resultHtml || '');
      const note = String(p.resultNote || '').trim() || (resultHtml ? core.stripHtmlText(resultHtml).slice(0, 200) : '');
      insWeekly.run(
        p.id,
        p.memberName,
        p.planDate,
        title,
        p.goalId && goalIds.has(p.goalId) ? p.goalId : null,
        p.isDone ? 1 : 0,
        note.slice(0, 500),
        planHtml,
        resultHtml,
        String(p.assignedBy || '').trim().slice(0, 60),
        String(p.requestNote || '').trim().slice(0, 500),
        p.createdAt || nowIso,
        p.updatedAt || nowIso
      );
    }
  }

  function convertLegacyJsonToV3(legacy) {
    core.migrateNames(legacy, resolveLegacyName);
    const app = legacy.app || {};
    const nowIso = new Date().toISOString();
    const today = core.todayISO();
    const year = Number(today.slice(0, 4));
    const adminName = app.admin || core.DEFAULT_ADMIN;
    const memberNames = Array.isArray(app.members) ? [...new Set(app.members)] : core.DEFAULT_MEMBERS.slice();

    const members = [
      { name: adminName, role: 'PL', sortOrder: 0, isAdmin: true, active: 1 },
      ...memberNames.filter(n => n !== adminName).map((n, idx) => ({
        name: n,
        role: (app.profiles && app.profiles[n] && app.profiles[n].role) || '파트원',
        sortOrder: idx + 1,
        isAdmin: false,
        active: 1
      }))
    ];

    const defaultGoalId = 'g_migrated';
    const goals = [
      {
        id: defaultGoalId,
        year,
        title: `${year}년 기존 이관 업무 통합 목표`,
        category: '운영 및 품질 대응',
        owner: adminName,
        description: '기존 data.json에서 자동 이관된 업무 항목',
        targetMetric: '세부 과제별 목표 달성',
        status: '진행',
        color: core.GOAL_COLORS[0],
        sortOrder: 1
      }
    ];

    const tasks = (app.tasks || []).map(t => ({
      id: t.id,
      goalId: defaultGoalId,
      owner: t.owner,
      title: t.title,
      category: t.category || '기타',
      priority: t.priority || '중',
      status: core.TASK_STATUSES.includes(t.status) ? t.status : '진행',
      startDate: t.created || today,
      dueDate: t.due || null,
      completedAt: t.completedAt || null,
      estimatedHours: 0,
      memo: t.goal || '',
      createdAt: t.created ? t.created + 'T00:00:00Z' : nowIso,
      updatedAt: t.updatedAt || nowIso
    }));

    const logs = (app.logs || []).map(l => ({
      id: l.id,
      taskId: l.taskId,
      owner: l.owner,
      logDate: l.date || today,
      hours: DEFAULT_MIGRATED_LOG_HOURS,
      note: [l.detail || '', l.issue ? '[이슈] ' + l.issue : ''].filter(Boolean).join(' '),
      statusSnapshot: core.TASK_STATUSES.includes(l.status) ? l.status : '진행',
      createdAt: l.updatedAt || nowIso,
      updatedAt: l.updatedAt || nowIso
    }));

    const peer = ((app.competency && app.competency.peer) || []).map(v => ({
      evaluator: v.by || '익명',
      target: v.target,
      scores: v.scores,
      evalDate: v.date || today,
      isSeed: !!v.seed,
      updatedAt: v.updatedAt || nowIso
    }));

    return {
      snapshot: {
        version: 3,
        members,
        goals,
        tasks,
        logs,
        links: [],
        profiles: app.profiles || core.clone(core.SEED_PROFILES),
        competencySelf: (app.competency && app.competency.self) || {},
        competencyPeer: peer
      },
      accounts: legacy.accounts || {}
    };
  }

  function initializeIfNeeded() {
    if (getMeta('schema_initialized') === '1') return;

    runInTransaction(() => {
      if (getMeta('schema_initialized') === '1') return;
      if (fs.existsSync(LEGACY_JSON_FILE)) {
        try {
          const legacyRaw = JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, 'utf8'));
          const converted = convertLegacyJsonToV3(legacyRaw);
          insertSnapshotInternal(converted.snapshot, converted.accounts);
          setMeta('schema_initialized', '1');
          setMeta('schema_version', '3');
          const migratedName = `${LEGACY_JSON_FILE}.migrated-${new Date().toISOString().replace(/[:.]/g, '-')}`;
          fs.copyFileSync(LEGACY_JSON_FILE, migratedName);
          logger.info(`기존 data.json을 SQLite DB(smartwork.db)로 자동 이관했습니다. (원본 백업: ${path.basename(migratedName)})`);
          return;
        } catch (e) {
          logger.warning('기존 data.json 이관 실패로 기본 시드 데이터를 생성합니다.', e);
        }
      }
      const initialSnap = seedSample ? core.buildSeedSnapshot() : core.buildEmptySnapshot();
      insertSnapshotInternal(initialSnap, {});
      setMeta('schema_initialized', '1');
      setMeta('schema_version', '3');
      logger.info(seedSample
        ? '신규 SQLite DB(smartwork.db)에 샘플 시드 데이터를 생성했습니다.'
        : '신규 SQLite DB(smartwork.db)를 실사용 초기 상태(구성원 명단만 포함)로 생성했습니다.');
    });
    ensureDailyBackup();
  }

  /**
   * 이전 기본 직급형 명칭('서(PL)', '박 책임' 등)이 DB에 남아 있으면 실명 6인('서종학', '박정수' 등)으로 안전 이관한다.
   */
  function migrateLegacyDefaultMemberNames() {
    const renamePairs = [
      ['서(PL)', '서종학'],
      ['박 책임', '박정수'],
      ['이 책임', '이정식'],
      ['이 선임', '이지민'],
      ['정 선임', '정영석'],
      ['최 선임', '최은혁']
    ];
    let updatedCount = 0;
    runInTransaction(() => {
      const hasOld = db.prepare('SELECT 1 FROM members WHERE name = ?').get('서(PL)');
      const hasNew = db.prepare('SELECT 1 FROM members WHERE name = ?').get('서종학');
      if (!hasOld && hasNew) return;
      const updMember = db.prepare('UPDATE members SET name = ? WHERE name = ?');
      const updEval = db.prepare('UPDATE competency_peer SET evaluator = ? WHERE evaluator = ?');
      const updGoalOwner = db.prepare('UPDATE yearly_goals SET owner = ? WHERE owner = ?');
      const updLogActor = db.prepare('UPDATE activity_logs SET actor = ? WHERE actor = ?');
      const updLinkBy = db.prepare('UPDATE task_links SET created_by = ? WHERE created_by = ?');
      for (const [oldName, newName] of renamePairs) {
        const oldExists = db.prepare('SELECT 1 FROM members WHERE name = ?').get(oldName);
        const newExists = db.prepare('SELECT 1 FROM members WHERE name = ?').get(newName);
        if (oldExists && !newExists) {
          updMember.run(newName, oldName);
          updEval.run(newName, oldName);
          updGoalOwner.run(newName, oldName);
          updLogActor.run(newName, oldName);
          updLinkBy.run(newName, oldName);
          updatedCount += 1;
        }
      }
    });
    return updatedCount;
  }

  initializeIfNeeded();
  migrateLegacyDefaultMemberNames();

  // ===== 조회 / 스냅샷 =====
  function getMembers(includeInactive) {
    const sql = includeInactive
      ? 'SELECT name, role, sort_order, is_admin, active, created_at FROM members ORDER BY sort_order ASC, created_at ASC'
      : 'SELECT name, role, sort_order, is_admin, active, created_at FROM members WHERE active = 1 ORDER BY sort_order ASC, created_at ASC';
    return db.prepare(sql).all().map(r => ({
      name: r.name,
      role: r.role,
      sortOrder: r.sort_order,
      isAdmin: r.is_admin === 1,
      active: r.active,
      createdAt: r.created_at
    }));
  }

  function getAdminName() {
    const row = db.prepare('SELECT name FROM members WHERE is_admin = 1 ORDER BY sort_order ASC LIMIT 1').get();
    return row ? row.name : core.DEFAULT_ADMIN;
  }

  function getAccount(name) {
    return db.prepare('SELECT name, salt, hash, role FROM accounts WHERE name = ?').get(name) || null;
  }

  function getAccountsList() {
    const members = getMembers(false);
    const accRows = db.prepare('SELECT name FROM accounts').all();
    const accSet = new Set(accRows.map(a => a.name));
    return members.map(m => ({ name: m.name, role: m.role, isAdmin: m.isAdmin, hasAccount: accSet.has(m.name) }));
  }

  function getSnapshot() {
    const members = getMembers(false);
    const goals = db.prepare(
      'SELECT id, year, title, category, owner, description, target_metric, headcount_saving, status, color, sort_order, created_at, updated_at FROM yearly_goals ORDER BY year DESC, sort_order ASC, created_at ASC'
    ).all().map(g => ({
      id: g.id,
      year: g.year,
      title: g.title,
      category: g.category,
      owner: g.owner,
      description: g.description,
      targetMetric: g.target_metric,
      headcountSaving: Math.max(0, Math.round((Number(g.headcount_saving) || 0) * 10) / 10),
      status: g.status,
      color: g.color,
      sortOrder: g.sort_order,
      createdAt: g.created_at,
      updatedAt: g.updated_at
    }));

    const tasks = db.prepare(
      'SELECT id, goal_id, owner, title, category, priority, status, start_date, due_date, completed_at, estimated_hours, headcount_saving, memo, created_at, updated_at FROM tasks ORDER BY created_at DESC'
    ).all().map(t => ({
      id: t.id,
      goalId: t.goal_id,
      owner: t.owner,
      title: t.title,
      category: t.category,
      priority: t.priority,
      status: t.status,
      startDate: t.start_date,
      dueDate: t.due_date,
      completedAt: t.completed_at,
      estimatedHours: t.estimated_hours,
      headcountSaving: Math.max(0, Math.round((Number(t.headcount_saving) || 0) * 10) / 10),
      memo: t.memo,
      createdAt: t.created_at,
      updatedAt: t.updated_at
    }));

    const logs = db.prepare(
      'SELECT id, task_id, owner, log_date, hours, note, status_snapshot, created_at, updated_at FROM work_logs ORDER BY log_date DESC, created_at DESC'
    ).all().map(l => ({
      id: l.id,
      taskId: l.task_id,
      owner: l.owner,
      logDate: l.log_date,
      hours: l.hours,
      note: l.note,
      statusSnapshot: l.status_snapshot,
      createdAt: l.created_at,
      updatedAt: l.updated_at
    }));

    const links = db.prepare(
      'SELECT id, source_task_id, target_task_id, relation, note, created_by, created_at FROM task_links ORDER BY created_at DESC'
    ).all().map(lk => ({
      id: lk.id,
      sourceTaskId: lk.source_task_id,
      targetTaskId: lk.target_task_id,
      relation: lk.relation,
      note: lk.note,
      createdBy: lk.created_by,
      createdAt: lk.created_at
    }));

    const profiles = {};
    db.prepare('SELECT name, role, ax_level, mas_level, six_sigma_level, certs_json, notes_json, status FROM profiles').all().forEach(p => {
      profiles[p.name] = {
        role: p.role,
        official: { ax: p.ax_level || '미취득', mas: p.mas_level || '미취득', sixSigma: p.six_sigma_level || '미취득' },
        certs: JSON.parse(p.certs_json || '[]'),
        notes: JSON.parse(p.notes_json || '{}'),
        status: p.status
      };
    });

    const competencySelf = {};
    db.prepare('SELECT person, scores_json FROM competency_self').all().forEach(s => {
      competencySelf[s.person] = JSON.parse(s.scores_json || '[]');
    });

    const competencyPeer = db.prepare(
      'SELECT id, evaluator, target, scores_json, eval_date, is_seed, updated_at FROM competency_peer'
    ).all().map(v => ({
      id: v.id,
      evaluator: v.evaluator,
      target: v.target,
      scores: JSON.parse(v.scores_json || '[]'),
      evalDate: v.eval_date,
      isSeed: v.is_seed === 1,
      updatedAt: v.updated_at
    }));

    const schedules = db.prepare(
      'SELECT member_name, work_date, work_type, start_time, end_time, work_hours, note, updated_at FROM work_schedules ORDER BY work_date ASC, member_name ASC'
    ).all().map(s => ({
      memberName: s.member_name,
      workDate: s.work_date,
      workType: s.work_type,
      startTime: s.start_time || '',
      endTime: s.end_time || '',
      workHours: Number(s.work_hours) || 0,
      note: s.note,
      updatedAt: s.updated_at
    }));

    const weeklyPlans = db.prepare(
      'SELECT id, member_name, plan_date, title, goal_id, is_done, completed_date, result_note, plan_html, result_html, assigned_by, request_note, created_at, updated_at FROM weekly_plans ORDER BY plan_date ASC, created_at ASC'
    ).all().map(p => ({
      id: p.id,
      memberName: p.member_name,
      planDate: p.plan_date,
      title: p.title,
      goalId: p.goal_id,
      isDone: p.is_done === 1,
      completedDate: p.completed_date || (p.is_done === 1 ? p.plan_date : ''),
      resultNote: p.result_note || '',
      planHtml: p.plan_html || '',
      resultHtml: p.result_html || '',
      assignedBy: p.assigned_by || '',
      requestNote: p.request_note || '',
      createdAt: p.created_at,
      updatedAt: p.updated_at
    }));

    return {
      version: 3,
      members,
      goals,
      tasks,
      logs,
      links,
      schedules,
      weeklyPlans,
      profiles,
      competencySelf,
      competencyPeer
    };
  }

  // ===== 쓰기 연산 =====
  function recordActivity(actor, action, targetType, targetId, summary) {
    try {
      db.prepare(
        'INSERT INTO activity_logs (actor, action, target_type, target_id, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        String(actor || '시스템'),
        String(action || 'UPDATE'),
        String(targetType || 'system'),
        String(targetId || ''),
        String(summary || ''),
        new Date().toISOString()
      );
    } catch (e) {
      logger.warning('활동 이력 DB 기록 실패', e);
    }
  }

  function setAccount(name, salt, hash, role) {
    runInTransaction(() => {
      db.prepare('INSERT INTO accounts (name, salt, hash, role) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET salt=excluded.salt, hash=excluded.hash, role=excluded.role')
        .run(name, salt, hash, role);
    });
    ensureDailyBackup();
  }

  function registerAccount(name, salt, hash, roleLabel) {
    const nowIso = new Date().toISOString();
    let assignedRole = 'member';
    runInTransaction(() => {
      const existingAcc = db.prepare('SELECT name FROM accounts WHERE name = ?').get(name);
      if (existingAcc) {
        const err = new Error('이미 가입된 계정입니다. 로그인 탭을 이용해 주세요.');
        err.statusCode = 409;
        throw err;
      }
      const existingMember = db.prepare('SELECT name, is_admin, active FROM members WHERE name = ?').get(name);
      if (existingMember) {
        if (existingMember.active === 0) {
          db.prepare('UPDATE members SET active = 1 WHERE name = ?').run(name);
        }
        assignedRole = existingMember.is_admin === 1 ? 'admin' : 'member';
      } else {
        const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM members').get().m;
        const mRole = String(roleLabel || '파트원').trim().slice(0, 30) || '파트원';
        db.prepare('INSERT INTO members (name, role, sort_order, is_admin, active, created_at) VALUES (?, ?, ?, 0, 1, ?)')
          .run(name, mRole, maxSort + 1, nowIso);
        const def = core.createDefaultProfile(mRole);
        db.prepare('INSERT OR IGNORE INTO profiles (name, role, ax_level, mas_level, certs_json, notes_json, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(name, def.role, def.official.ax, def.official.mas, JSON.stringify(def.certs), JSON.stringify(def.notes), def.status);
      }
      db.prepare('INSERT INTO accounts (name, salt, hash, role) VALUES (?, ?, ?, ?)').run(name, salt, hash, assignedRole);
    });
    recordActivity(name, 'REGISTER', 'account', name, `${name} 개인 회원가입 완료`);
    ensureDailyBackup();
    return assignedRole;
  }

  function createSession(token, memberName, expiresAt) {
    db.prepare('INSERT OR REPLACE INTO sessions (token, member_name, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(token, memberName, expiresAt, new Date().toISOString());
  }

  function getSession(token) {
    if (!token) return null;
    const row = db.prepare('SELECT token, member_name, expires_at FROM sessions WHERE token = ?').get(token);
    if (!row) return null;
    if (Date.now() > row.expires_at) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
    return { name: row.member_name, exp: row.expires_at };
  }

  function deleteSession(token) {
    if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  function revokeUserSessions(memberName, exceptToken) {
    if (exceptToken) {
      db.prepare('DELETE FROM sessions WHERE member_name = ? AND token != ?').run(memberName, exceptToken);
    } else {
      db.prepare('DELETE FROM sessions WHERE member_name = ?').run(memberName);
    }
  }

  function cleanupExpiredSessions() {
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  }

  function addMember(name, role) {
    const nowIso = new Date().toISOString();
    runInTransaction(() => {
      const existing = db.prepare('SELECT name, active FROM members WHERE name = ?').get(name);
      if (existing && existing.active === 1) throw new Error('이미 등록된 이름입니다.');
      const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM members').get().m;
      if (existing) {
        db.prepare('UPDATE members SET active = 1, role = ?, sort_order = ? WHERE name = ?').run(role || '파트원', maxSort + 1, name);
      } else {
        db.prepare('INSERT INTO members (name, role, sort_order, is_admin, active, created_at) VALUES (?, ?, ?, 0, 1, ?)')
          .run(name, role || '파트원', maxSort + 1, nowIso);
      }
      const hasProfile = db.prepare('SELECT name FROM profiles WHERE name = ?').get(name);
      if (!hasProfile) {
        const def = core.createDefaultProfile(role || '파트원');
        db.prepare('INSERT INTO profiles (name, role, ax_level, mas_level, certs_json, notes_json, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(name, def.role, def.official.ax, def.official.mas, JSON.stringify(def.certs), JSON.stringify(def.notes), def.status);
      }
    });
    ensureDailyBackup();
  }

  function renameMember(oldName, newName) {
    runInTransaction(() => {
      const existsOld = db.prepare('SELECT name, is_admin FROM members WHERE name = ? AND active = 1').get(oldName);
      if (!existsOld) throw new Error('대상 파트원을 찾을 수 없습니다.');
      if (existsOld.is_admin === 1) throw new Error('관리자(PL) 이름은 변경할 수 없습니다.');
      const conflict = db.prepare('SELECT name FROM members WHERE name = ?').get(newName);
      if (conflict && oldName !== newName) throw new Error('이미 사용 중인 이름입니다.');

      // ON UPDATE CASCADE 가 accounts, tasks, work_logs, profiles, competency_self, competency_peer(target) 를 자동 갱신한다.
      db.prepare('UPDATE members SET name = ? WHERE name = ?').run(newName, oldName);
      db.prepare('UPDATE yearly_goals SET owner = ? WHERE owner = ?').run(newName, oldName);
      db.prepare('UPDATE task_links SET created_by = ? WHERE created_by = ?').run(newName, oldName);
      db.prepare('UPDATE competency_peer SET evaluator = ? WHERE evaluator = ?').run(newName, oldName);
      db.prepare('UPDATE competency_quarter_self SET person = ? WHERE person = ?').run(newName, oldName);
      db.prepare('UPDATE competency_quarter_peer SET target = ? WHERE target = ?').run(newName, oldName);
      db.prepare('UPDATE competency_quarter_peer SET evaluator = ? WHERE evaluator = ?').run(newName, oldName);
      db.prepare('UPDATE performance_reviews SET member_name = ? WHERE member_name = ?').run(newName, oldName);
    });
    ensureDailyBackup();
  }

  function deactivateMember(name, removeAccount) {
    runInTransaction(() => {
      const row = db.prepare('SELECT name, is_admin FROM members WHERE name = ? AND active = 1').get(name);
      if (!row) throw new Error('명단에 없는 파트원입니다.');
      if (row.is_admin === 1) throw new Error('관리자(PL)는 명단에서 제외할 수 없습니다.');
      db.prepare('UPDATE members SET active = 0 WHERE name = ?').run(name);
      if (removeAccount) {
        db.prepare('DELETE FROM accounts WHERE name = ?').run(name);
      }
    });
    ensureDailyBackup();
  }

  function createGoal(input, ownerName) {
    const id = newId('g_');
    const nowIso = new Date().toISOString();
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM yearly_goals').get().m;
    const goal = {
      id,
      year: Number(input.year) || Number(core.todayISO().slice(0, 4)),
      title: String(input.title || '').trim().slice(0, core.MAX_TITLE_LEN),
      category: core.CATEGORIES.includes(input.category) ? input.category : '기타',
      owner: ownerName,
      description: String(input.description || '').slice(0, core.MAX_MEMO_LEN),
      targetMetric: String(input.targetMetric || '').slice(0, 200),
      headcountSaving: Math.max(0, Math.round((Number(input.headcountSaving) || 0) * 10) / 10),
      status: core.GOAL_STATUSES.includes(input.status) ? input.status : '진행',
      color: input.color || core.GOAL_COLORS[maxSort % core.GOAL_COLORS.length],
      sortOrder: maxSort + 1,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    db.prepare(
      `INSERT INTO yearly_goals
       (id, year, title, category, owner, description, target_metric, headcount_saving, status, color, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(goal.id, goal.year, goal.title, goal.category, goal.owner, goal.description, goal.targetMetric, goal.headcountSaving, goal.status, goal.color, goal.sortOrder, goal.createdAt, goal.updatedAt);
    ensureDailyBackup();
    return goal;
  }

  function updateGoal(id, input) {
    const cur = db.prepare('SELECT * FROM yearly_goals WHERE id = ?').get(id);
    if (!cur) return null;
    const nowIso = new Date().toISOString();
    const next = {
      id,
      year: input.year !== undefined ? Number(input.year) : cur.year,
      title: input.title !== undefined ? String(input.title).trim().slice(0, core.MAX_TITLE_LEN) : cur.title,
      category: input.category && core.CATEGORIES.includes(input.category) ? input.category : cur.category,
      owner: cur.owner,
      description: input.description !== undefined ? String(input.description).slice(0, core.MAX_MEMO_LEN) : cur.description,
      targetMetric: input.targetMetric !== undefined ? String(input.targetMetric).slice(0, 200) : cur.target_metric,
      headcountSaving: input.headcountSaving !== undefined
        ? Math.max(0, Math.round((Number(input.headcountSaving) || 0) * 10) / 10)
        : Math.max(0, Math.round((Number(cur.headcount_saving) || 0) * 10) / 10),
      status: input.status && core.GOAL_STATUSES.includes(input.status) ? input.status : cur.status,
      color: input.color || cur.color,
      sortOrder: cur.sort_order,
      createdAt: cur.created_at,
      updatedAt: nowIso
    };
    db.prepare(
      `UPDATE yearly_goals
       SET year=?, title=?, category=?, description=?, target_metric=?, headcount_saving=?, status=?, color=?, updated_at=?
       WHERE id=?`
    ).run(next.year, next.title, next.category, next.description, next.targetMetric, next.headcountSaving, next.status, next.color, next.updatedAt, id);
    ensureDailyBackup();
    return next;
  }

  function deleteGoal(id) {
    const info = db.prepare('DELETE FROM yearly_goals WHERE id = ?').run(id);
    if (info.changes > 0) ensureDailyBackup();
    return info.changes > 0;
  }

  function getTaskById(id) {
    const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!t) return null;
    return {
      id: t.id,
      goalId: t.goal_id,
      owner: t.owner,
      title: t.title,
      category: t.category,
      priority: t.priority,
      status: t.status,
      startDate: t.start_date,
      dueDate: t.due_date,
      completedAt: t.completed_at,
      estimatedHours: t.estimated_hours,
      headcountSaving: Math.max(0, Math.round((Number(t.headcount_saving) || 0) * 10) / 10),
      memo: t.memo,
      createdAt: t.created_at,
      updatedAt: t.updated_at
    };
  }

  function createTask(input) {
    const id = newId('t_');
    const nowIso = new Date().toISOString();
    const today = core.todayISO();
    const status = core.TASK_STATUSES.includes(input.status) ? input.status : '진행';
    const task = {
      id,
      goalId: input.goalId || null,
      owner: input.owner,
      title: String(input.title || '').trim().slice(0, core.MAX_TITLE_LEN),
      category: core.CATEGORIES.includes(input.category) ? input.category : '기타',
      priority: core.PRIORITIES.includes(input.priority) ? input.priority : '중',
      status,
      startDate: input.startDate || today,
      dueDate: input.dueDate || null,
      completedAt: status === '완료' ? (input.completedAt || today) : null,
      estimatedHours: Math.max(0, Number(input.estimatedHours) || 0),
      headcountSaving: Math.max(0, Math.round((Number(input.headcountSaving) || 0) * 10) / 10),
      memo: String(input.memo || '').slice(0, core.MAX_MEMO_LEN),
      createdAt: nowIso,
      updatedAt: nowIso
    };
    db.prepare(
      `INSERT INTO tasks
       (id, goal_id, owner, title, category, priority, status, start_date, due_date, completed_at, estimated_hours, headcount_saving, memo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(task.id, task.goalId, task.owner, task.title, task.category, task.priority, task.status, task.startDate, task.dueDate, task.completedAt, task.estimatedHours, task.headcountSaving, task.memo, task.createdAt, task.updatedAt);
    ensureDailyBackup();
    return task;
  }

  function updateTask(id, input) {
    const cur = getTaskById(id);
    if (!cur) return null;
    const nowIso = new Date().toISOString();
    const nextStatus = input.status && core.TASK_STATUSES.includes(input.status) ? input.status : cur.status;
    let completedAt = cur.completedAt;
    if (nextStatus === '완료' && cur.status !== '완료') completedAt = core.todayISO();
    else if (nextStatus !== '완료') completedAt = null;

    const next = {
      id,
      goalId: input.goalId !== undefined ? (input.goalId || null) : cur.goalId,
      owner: input.owner || cur.owner,
      title: input.title !== undefined ? String(input.title).trim().slice(0, core.MAX_TITLE_LEN) : cur.title,
      category: input.category && core.CATEGORIES.includes(input.category) ? input.category : cur.category,
      priority: input.priority && core.PRIORITIES.includes(input.priority) ? input.priority : cur.priority,
      status: nextStatus,
      startDate: input.startDate !== undefined ? (input.startDate || null) : cur.startDate,
      dueDate: input.dueDate !== undefined ? (input.dueDate || null) : cur.dueDate,
      completedAt,
      estimatedHours: input.estimatedHours !== undefined ? Math.max(0, Number(input.estimatedHours) || 0) : cur.estimatedHours,
      headcountSaving: input.headcountSaving !== undefined
        ? Math.max(0, Math.round((Number(input.headcountSaving) || 0) * 10) / 10)
        : cur.headcountSaving,
      memo: input.memo !== undefined ? String(input.memo).slice(0, core.MAX_MEMO_LEN) : cur.memo,
      createdAt: cur.createdAt,
      updatedAt: nowIso
    };
    db.prepare(
      `UPDATE tasks
       SET goal_id=?, owner=?, title=?, category=?, priority=?, status=?, start_date=?, due_date=?, completed_at=?, estimated_hours=?, headcount_saving=?, memo=?, updated_at=?
       WHERE id=?`
    ).run(next.goalId, next.owner, next.title, next.category, next.priority, next.status, next.startDate, next.dueDate, next.completedAt, next.estimatedHours, next.headcountSaving, next.memo, next.updatedAt, id);
    ensureDailyBackup();
    return next;
  }

  function deleteTask(id) {
    const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    if (info.changes > 0) ensureDailyBackup();
    return info.changes > 0;
  }

  function getWorkLogById(id) {
    const l = db.prepare('SELECT * FROM work_logs WHERE id = ?').get(id);
    if (!l) return null;
    return {
      id: l.id,
      taskId: l.task_id,
      owner: l.owner,
      logDate: l.log_date,
      hours: l.hours,
      note: l.note,
      statusSnapshot: l.status_snapshot,
      createdAt: l.created_at,
      updatedAt: l.updated_at
    };
  }

  function createWorkLog(input) {
    const task = getTaskById(input.taskId);
    if (!task) throw new Error('대상 세부 과제를 찾을 수 없습니다.');
    const id = newId('l_');
    const nowIso = new Date().toISOString();
    const statusSnap = core.TASK_STATUSES.includes(input.statusSnapshot) ? input.statusSnapshot : task.status;
    const log = {
      id,
      taskId: task.id,
      owner: input.owner || task.owner,
      logDate: input.logDate || core.todayISO(),
      hours: Math.max(0, Math.min(24, Number(input.hours) || 0)),
      note: String(input.note || '').trim().slice(0, core.MAX_MEMO_LEN),
      statusSnapshot: statusSnap,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    runInTransaction(() => {
      db.prepare(
        `INSERT INTO work_logs (id, task_id, owner, log_date, hours, note, status_snapshot, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(log.id, log.taskId, log.owner, log.logDate, log.hours, log.note, log.statusSnapshot, log.createdAt, log.updatedAt);

      if (statusSnap === '완료' && task.status !== '완료') {
        db.prepare('UPDATE tasks SET status=?, completed_at=?, updated_at=? WHERE id=?').run('완료', log.logDate, nowIso, task.id);
      } else if (statusSnap === '진행' && task.status === '완료') {
        db.prepare('UPDATE tasks SET status=?, completed_at=NULL, updated_at=? WHERE id=?').run('진행', nowIso, task.id);
      }
    });
    ensureDailyBackup();
    return log;
  }

  function updateWorkLog(id, input) {
    const cur = getWorkLogById(id);
    if (!cur) return null;
    const nowIso = new Date().toISOString();
    const next = {
      id,
      taskId: input.taskId || cur.taskId,
      owner: cur.owner,
      logDate: input.logDate || cur.logDate,
      hours: input.hours !== undefined ? Math.max(0, Math.min(24, Number(input.hours) || 0)) : cur.hours,
      note: input.note !== undefined ? String(input.note).trim().slice(0, core.MAX_MEMO_LEN) : cur.note,
      statusSnapshot: input.statusSnapshot && core.TASK_STATUSES.includes(input.statusSnapshot) ? input.statusSnapshot : cur.statusSnapshot,
      createdAt: cur.createdAt,
      updatedAt: nowIso
    };
    db.prepare(
      'UPDATE work_logs SET task_id=?, log_date=?, hours=?, note=?, status_snapshot=?, updated_at=? WHERE id=?'
    ).run(next.taskId, next.logDate, next.hours, next.note, next.statusSnapshot, next.updatedAt, id);
    ensureDailyBackup();
    return next;
  }

  function deleteWorkLog(id) {
    const info = db.prepare('DELETE FROM work_logs WHERE id = ?').run(id);
    if (info.changes > 0) ensureDailyBackup();
    return info.changes > 0;
  }

  function createTaskLink(input, createdBy) {
    const src = getTaskById(input.sourceTaskId);
    const tgt = getTaskById(input.targetTaskId);
    if (!src || !tgt) throw new Error('연결할 과제를 찾을 수 없습니다.');
    if (src.id === tgt.id) throw new Error('같은 과제끼리는 연결할 수 없습니다.');
    const relation = core.LINK_RELATIONS.includes(input.relation) ? input.relation : '협업';
    const dup = db.prepare('SELECT id FROM task_links WHERE source_task_id = ? AND target_task_id = ? AND relation = ?')
      .get(src.id, tgt.id, relation);
    if (dup) throw new Error('이미 동일한 관계로 연결되어 있습니다.');

    const link = {
      id: newId('lk_'),
      sourceTaskId: src.id,
      targetTaskId: tgt.id,
      relation,
      note: String(input.note || '').trim().slice(0, 500),
      createdBy: createdBy || core.DEFAULT_ADMIN,
      createdAt: new Date().toISOString()
    };
    db.prepare(
      'INSERT INTO task_links (id, source_task_id, target_task_id, relation, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(link.id, link.sourceTaskId, link.targetTaskId, link.relation, link.note, link.createdBy, link.createdAt);
    ensureDailyBackup();
    return link;
  }

  function deleteTaskLink(id) {
    const info = db.prepare('DELETE FROM task_links WHERE id = ?').run(id);
    if (info.changes > 0) ensureDailyBackup();
    return info.changes > 0;
  }

  function getCompetencyQuarterLock(quarter) {
    const q = core.isValidQuarterStr(quarter) ? String(quarter).trim() : core.getQuarterStr();
    const row = db.prepare('SELECT quarter, is_locked, locked_by, locked_at FROM competency_quarters WHERE quarter = ?').get(q);
    return {
      quarter: q,
      isLocked: !!(row && row.is_locked === 1),
      lockedBy: (row && row.locked_by) || '',
      lockedAt: (row && row.locked_at) || ''
    };
  }

  function setCompetencyQuarterLock(quarter, locked, actor) {
    const q = core.isValidQuarterStr(quarter) ? String(quarter).trim() : core.getQuarterStr();
    const nowIso = new Date().toISOString();
    const flag = locked ? 1 : 0;
    db.prepare(
      `INSERT INTO competency_quarters (quarter, is_locked, locked_by, locked_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(quarter) DO UPDATE SET is_locked=excluded.is_locked, locked_by=excluded.locked_by, locked_at=excluded.locked_at`
    ).run(q, flag, flag ? (actor || '') : '', flag ? nowIso : '');
    ensureDailyBackup();
    return getCompetencyQuarterLock(q);
  }

  function getCompetencyQuarterData(quarter) {
    const q = core.isValidQuarterStr(quarter) ? String(quarter).trim() : core.getQuarterStr();
    const selfMap = {};
    db.prepare('SELECT person, scores_json FROM competency_quarter_self WHERE quarter = ?').all(q).forEach(s => {
      selfMap[s.person] = JSON.parse(s.scores_json || '[]');
    });
    const peerList = db.prepare(
      'SELECT id, evaluator, target, scores_json, eval_date, is_seed, updated_at FROM competency_quarter_peer WHERE quarter = ?'
    ).all(q).map(v => ({
      id: v.id,
      evaluator: v.evaluator,
      target: v.target,
      scores: JSON.parse(v.scores_json || '[]'),
      evalDate: v.eval_date,
      isSeed: v.is_seed === 1,
      updatedAt: v.updated_at
    }));
    // 현재 분기인데 분기 테이블이 비어 있고 레거시 테이블에만 데이터가 있으면 레거시 폴백
    if (q === core.getQuarterStr() && Object.keys(selfMap).length === 0 && peerList.length === 0) {
      db.prepare('SELECT person, scores_json FROM competency_self').all().forEach(s => {
        selfMap[s.person] = JSON.parse(s.scores_json || '[]');
      });
      db.prepare('SELECT id, evaluator, target, scores_json, eval_date, is_seed, updated_at FROM competency_peer').all().forEach(v => {
        peerList.push({
          id: v.id,
          evaluator: v.evaluator,
          target: v.target,
          scores: JSON.parse(v.scores_json || '[]'),
          evalDate: v.eval_date,
          isSeed: v.is_seed === 1,
          updatedAt: v.updated_at
        });
      });
    }
    return {
      quarter: q,
      self: selfMap,
      peer: peerList,
      lock: getCompetencyQuarterLock(q)
    };
  }

  function listStoredCompetencyQuarters() {
    const set = new Set();
    db.prepare('SELECT DISTINCT quarter FROM competency_quarter_self').all().forEach(r => set.add(r.quarter));
    db.prepare('SELECT DISTINCT quarter FROM competency_quarter_peer').all().forEach(r => set.add(r.quarter));
    db.prepare('SELECT quarter FROM competency_quarters').all().forEach(r => set.add(r.quarter));
    return Array.from(set).filter(core.isValidQuarterStr).sort();
  }

  function getPerformanceWeights() {
    const raw = getMeta('perf_weights', '');
    try {
      const p = JSON.parse(raw || '{}');
      const g = Number(p.goal), e = Number(p.exec), c = Number(p.comp), w = Number(p.work);
      if (g >= 0 && e >= 0 && c >= 0 && w >= 0 && (g + e + c + w) > 0) {
        return { goal: g, exec: e, comp: c, work: w };
      }
    } catch (ignore) { /* 기본값 */ }
    return { goal: 40, exec: 25, comp: 25, work: 10 };
  }

  function savePerformanceWeights(weights) {
    const g = Math.max(0, Math.min(100, Math.round(Number(weights && weights.goal) || 0)));
    const e = Math.max(0, Math.min(100, Math.round(Number(weights && weights.exec) || 0)));
    const c = Math.max(0, Math.min(100, Math.round(Number(weights && weights.comp) || 0)));
    const w = Math.max(0, Math.min(100, Math.round(Number(weights && weights.work) || 0)));
    if (g + e + c + w <= 0) throw new Error('가중치 합계는 0보다 커야 합니다.');
    const obj = { goal: g, exec: e, comp: c, work: w };
    setMeta('perf_weights', JSON.stringify(obj));
    ensureDailyBackup();
    return obj;
  }

  function listPerformanceReviews(quarter) {
    const rows = quarter
      ? db.prepare('SELECT * FROM performance_reviews WHERE quarter = ?').all(quarter)
      : db.prepare('SELECT * FROM performance_reviews ORDER BY quarter ASC, member_name ASC').all();
    return rows.map(r => ({
      quarter: r.quarter,
      memberName: r.member_name,
      plAdjust: Number(r.pl_adjust) || 0,
      plComment: r.pl_comment || '',
      isFinalized: r.is_finalized === 1,
      finalizedBy: r.finalized_by || '',
      finalizedAt: r.finalized_at || '',
      updatedAt: r.updated_at || ''
    }));
  }

  function savePerformanceReviews(quarter, entries, finalizeFlag, actor) {
    if (!core.isValidQuarterStr(quarter)) throw new Error('유효하지 않은 분기 형식입니다. (예: 2027-Q1)');
    const nowIso = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT INTO performance_reviews (quarter, member_name, pl_adjust, pl_comment, is_finalized, finalized_by, finalized_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(quarter, member_name) DO UPDATE SET
         pl_adjust=excluded.pl_adjust,
         pl_comment=excluded.pl_comment,
         is_finalized=excluded.is_finalized,
         finalized_by=excluded.finalized_by,
         finalized_at=excluded.finalized_at,
         updated_at=excluded.updated_at`
    );
    runInTransaction(() => {
      for (const item of (entries || [])) {
        const name = String((item && item.memberName) || '').trim();
        if (!name) continue;
        const adj = Math.max(-10, Math.min(10, Math.round((Number(item.plAdjust) || 0) * 10) / 10));
        const comment = String(item.plComment || '').trim().slice(0, 500);
        const fin = finalizeFlag === true ? 1 : (finalizeFlag === false ? 0 : (item.isFinalized ? 1 : 0));
        stmt.run(quarter, name, adj, comment, fin, fin ? (actor || '') : '', fin ? nowIso : '', nowIso);
      }
    });
    ensureDailyBackup();
    return listPerformanceReviews(quarter);
  }

  function saveSelfEval(person, scores, quarter) {
    if (!core.validScores(scores)) throw new Error('자기평가 점수 형식이 올바르지 않습니다.');
    const q = core.isValidQuarterStr(quarter) ? String(quarter).trim() : core.getQuarterStr();
    const nowIso = new Date().toISOString();
    const json = JSON.stringify(scores);
    runInTransaction(() => {
      db.prepare('INSERT INTO competency_quarter_self (quarter, person, scores_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(quarter, person) DO UPDATE SET scores_json=excluded.scores_json, updated_at=excluded.updated_at')
        .run(q, person, json, nowIso);
      if (q === core.getQuarterStr()) {
        db.prepare('INSERT INTO competency_self (person, scores_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(person) DO UPDATE SET scores_json=excluded.scores_json, updated_at=excluded.updated_at')
          .run(person, json, nowIso);
      }
    });
    ensureDailyBackup();
  }

  function savePeerEval(evaluator, target, scores, quarter) {
    if (evaluator === target) throw new Error('본인은 동료평가 대상에서 제외됩니다.');
    if (!core.validScores(scores)) throw new Error('동료평가 점수 형식이 올바르지 않습니다.');
    const q = core.isValidQuarterStr(quarter) ? String(quarter).trim() : core.getQuarterStr();
    const nowIso = new Date().toISOString();
    const today = core.todayISO();
    const json = JSON.stringify(scores);
    runInTransaction(() => {
      db.prepare('DELETE FROM competency_quarter_peer WHERE quarter = ? AND target = ? AND is_seed = 1').run(q, target);
      db.prepare('DELETE FROM competency_quarter_peer WHERE quarter = ? AND evaluator = ? AND target = ?').run(q, evaluator, target);
      db.prepare('INSERT INTO competency_quarter_peer (quarter, evaluator, target, scores_json, eval_date, is_seed, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
        .run(q, evaluator, target, json, today, nowIso);
      if (q === core.getQuarterStr()) {
        db.prepare('DELETE FROM competency_peer WHERE target = ? AND is_seed = 1').run(target);
        db.prepare('DELETE FROM competency_peer WHERE evaluator = ? AND target = ?').run(evaluator, target);
        db.prepare('INSERT INTO competency_peer (evaluator, target, scores_json, eval_date, is_seed, updated_at) VALUES (?, ?, ?, ?, 0, ?)')
          .run(evaluator, target, json, today, nowIso);
      }
    });
    ensureDailyBackup();
  }

  function saveProfile(name, profile) {
    const role = String((profile && profile.role) || '파트원').trim() || '파트원';
    const norm = core.normalizeCertificationValues(profile && profile.official, profile && profile.certs);
    const notes = profile && profile.notes && typeof profile.notes === 'object' ? profile.notes : {};
    const status = String((profile && profile.status) || '');
    db.prepare(
      `INSERT INTO profiles (name, role, ax_level, mas_level, six_sigma_level, certs_json, notes_json, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET role=excluded.role, ax_level=excluded.ax_level, mas_level=excluded.mas_level, six_sigma_level=excluded.six_sigma_level, certs_json=excluded.certs_json, notes_json=excluded.notes_json, status=excluded.status`
    ).run(name, role, norm.ax, norm.mas, norm.sixSigma, JSON.stringify(norm.otherCerts), JSON.stringify(notes), status);
    ensureDailyBackup();
  }

  /**
   * 구성원별 일일 근무계획(출근/FT/휴가/반차/재택/출장·교육 등)을 저장하거나 빈 유형일 때 삭제한다.
   * @param {Array<object>|object} entries
   */
  function upsertSchedules(entries) {
    const list = Array.isArray(entries) ? entries : [entries];
    if (!list.length) return { updated: 0 };
    const nowIso = new Date().toISOString();
    let changed = 0;

    runInTransaction(() => {
      const memberSet = new Set(db.prepare('SELECT name FROM members WHERE active = 1').all().map(r => r.name));
      const delStmt = db.prepare('DELETE FROM work_schedules WHERE member_name = ? AND work_date = ?');
      const upStmt = db.prepare(
        `INSERT INTO work_schedules (member_name, work_date, work_type, start_time, end_time, work_hours, note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(member_name, work_date) DO UPDATE SET
           work_type = excluded.work_type,
           start_time = excluded.start_time,
           end_time = excluded.end_time,
           work_hours = excluded.work_hours,
           note = excluded.note,
           updated_at = excluded.updated_at`
      );

      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const memberName = String(item.memberName || '').trim();
        const workDate = String(item.workDate || '').trim();
        const workType = String(item.workType || '').trim();
        const note = String(item.note || '').trim().slice(0, 200);
        if (!memberSet.has(memberName)) throw new Error(`유효하지 않은 구성원입니다: ${memberName}`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw new Error('날짜 형식이 올바르지 않습니다. (YYYY-MM-DD)');
        if (!workType) {
          delStmt.run(memberName, workDate);
          changed += 1;
        } else {
          if (!core.SCHEDULE_TYPES.includes(workType)) {
            throw new Error(`올바르지 않은 근무 유형입니다: ${workType}`);
          }
          const meta = core.SCHEDULE_META[workType];
          const startTime = workType === '휴가'
            ? ''
            : String(item.startTime || (meta && meta.defaultStart) || '').trim();
          const endTime = workType === '휴가'
            ? ''
            : String(item.endTime || (meta && meta.defaultEnd) || '').trim();
          const workHours = core.calcWorkHours(workType, startTime, endTime);
          upStmt.run(memberName, workDate, workType, startTime, endTime, workHours, note, nowIso);
          changed += 1;
        }
      }
    });

    if (changed > 0) ensureDailyBackup();
    return { updated: changed };
  }

  function exportPersonalData(me) {
    const snap = getSnapshot();
    const admin = getAdminName();
    return {
      type: 'smartwork-export',
      version: 3,
      exporter: me,
      exportedAt: new Date().toISOString(),
      goals: me === admin ? snap.goals : snap.goals.filter(g => snap.tasks.some(t => t.owner === me && t.goalId === g.id)),
      tasks: snap.tasks.filter(t => t.owner === me),
      logs: snap.logs.filter(l => l.owner === me),
      links: snap.links.filter(lk => {
        const s = snap.tasks.find(t => t.id === lk.sourceTaskId);
        const t = snap.tasks.find(x => x.id === lk.targetTaskId);
        return (s && s.owner === me) || (t && t.owner === me);
      }),
      selfEval: snap.competencySelf[me] ? { person: me, scores: snap.competencySelf[me] } : null,
      peerEvals: snap.competencyPeer.filter(v => v.evaluator === me && !v.isSeed),
      schedules: (snap.schedules || []).filter(s => s.memberName === me),
      weeklyPlans: (snap.weeklyPlans || []).filter(p => p.memberName === me),
      profile: snap.profiles[me] || null
    };
  }

  function restoreFromSnapshot(snapshot) {
    // 복원 전 안전 스냅샷 저장
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const prePath = path.join(BACKUP_DIR, `pre-restore-${stamp}.db`).replace(/'/g, "''");
      db.exec(`VACUUM INTO '${prePath}'`);
    } catch (e) {
      logger.warning('복원 전 안전 DB 백업 생성 실패', e);
    }

    runInTransaction(() => {
      const existingAccounts = {};
      db.prepare('SELECT name, salt, hash, role FROM accounts').all().forEach(a => {
        existingAccounts[a.name] = a;
      });
      const existingSessions = db.prepare('SELECT token, member_name, expires_at, created_at FROM sessions').all();
      db.exec('DELETE FROM notifications; DELETE FROM weekly_plan_comments; DELETE FROM competency_peer; DELETE FROM competency_self; DELETE FROM profiles; DELETE FROM task_links; DELETE FROM work_logs; DELETE FROM tasks; DELETE FROM weekly_plans; DELETE FROM yearly_goals; DELETE FROM work_schedules; DELETE FROM accounts; DELETE FROM members;');
      insertSnapshotInternal(snapshot, existingAccounts);
      const insSess = db.prepare('INSERT OR IGNORE INTO sessions (token, member_name, expires_at, created_at) VALUES (?, ?, ?, ?)');
      for (const s of existingSessions) {
        const hasMember = db.prepare('SELECT name FROM members WHERE name = ?').get(s.member_name);
        if (hasMember) insSess.run(s.token, s.member_name, s.expires_at, s.created_at);
      }
    });
    ensureDailyBackup();
  }

  /**
   * 구성원 명단·가입 계정·세션·활동이력은 유지한 채 모든 업무 데이터(목표·과제·기록·연결·근무계획·역량평가)를 초기화한다.
   */
  function clearBusinessData() {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const prePath = path.join(BACKUP_DIR, `pre-reset-${stamp}.db`).replace(/'/g, "''");
      db.exec(`VACUUM INTO '${prePath}'`);
    } catch (e) {
      logger.warning('업무 데이터 초기화 전 안전 DB 백업 생성 실패', e);
    }

    runInTransaction(() => {
      db.exec(
        'DELETE FROM notifications; ' +
        'DELETE FROM weekly_plan_comments; ' +
        'DELETE FROM competency_peer; ' +
        'DELETE FROM competency_self; ' +
        'DELETE FROM task_links; ' +
        'DELETE FROM work_logs; ' +
        'DELETE FROM tasks; ' +
        'DELETE FROM weekly_plans; ' +
        'DELETE FROM yearly_goals; ' +
        'DELETE FROM work_schedules;'
      );
    });
    ensureDailyBackup();
    return { ok: true };
  }

  /**
   * 기존 가입 계정과 세션은 유지한 채 풍부한 샘플 데이터(6인 목표·과제·업무일지·근무계획·연결망·역량평가)를 채운다.
   */
  function seedSampleData() {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const prePath = path.join(BACKUP_DIR, `pre-seed-${stamp}.db`).replace(/'/g, "''");
      db.exec(`VACUUM INTO '${prePath}'`);
    } catch (e) {
      logger.warning('샘플 데이터 생성 전 안전 DB 백업 실패', e);
    }

    runInTransaction(() => {
      const existingAccounts = {};
      db.prepare('SELECT name, salt, hash, role FROM accounts').all().forEach(a => {
        existingAccounts[a.name] = a;
      });
      const existingSessions = db.prepare('SELECT token, member_name, expires_at, created_at FROM sessions').all();
      db.exec(
        'DELETE FROM notifications; DELETE FROM weekly_plan_comments; ' +
        'DELETE FROM competency_peer; DELETE FROM competency_self; DELETE FROM profiles; ' +
        'DELETE FROM task_links; DELETE FROM work_logs; DELETE FROM tasks; DELETE FROM weekly_plans; ' +
        'DELETE FROM yearly_goals; DELETE FROM work_schedules; DELETE FROM accounts; DELETE FROM members;'
      );
      insertSnapshotInternal(core.buildSeedSnapshot(), existingAccounts);
      const insSess = db.prepare('INSERT OR IGNORE INTO sessions (token, member_name, expires_at, created_at) VALUES (?, ?, ?, ?)');
      for (const s of existingSessions) {
        const hasMember = db.prepare('SELECT name FROM members WHERE name = ?').get(s.member_name);
        if (hasMember) insSess.run(s.token, s.member_name, s.expires_at, s.created_at);
      }
    });
    ensureDailyBackup();
    return { ok: true };
  }

  function getDbStats() {
    try { db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch (e) { /* 무시 */ }
    const fileSize = fs.existsSync(DB_FILE) ? fs.statSync(DB_FILE).size : 0;
    const countOf = table => db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
    const recentLogs = db.prepare(
      'SELECT id, actor, action, target_type, target_id, summary, created_at FROM activity_logs ORDER BY id DESC LIMIT 20'
    ).all().map(r => ({
      id: r.id,
      actor: r.actor,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      summary: r.summary,
      createdAt: r.created_at
    }));

    return {
      engine: 'sqlite',
      dbFile: path.basename(DB_FILE),
      fileSize,
      counts: {
        members: db.prepare('SELECT COUNT(*) AS c FROM members WHERE active = 1').get().c,
        accounts: countOf('accounts'),
        goals: countOf('yearly_goals'),
        tasks: countOf('tasks'),
        logs: countOf('work_logs'),
        links: countOf('task_links'),
        schedules: countOf('work_schedules'),
        weeklyPlans: countOf('weekly_plans'),
        competencySelf: countOf('competency_self'),
        competencyPeer: countOf('competency_peer'),
        sessions: countOf('sessions'),
        activityLogs: countOf('activity_logs')
      },
      recentActivity: recentLogs
    };
  }

  function exportLiveDbBuffer() {
    const tmpDb = path.join(BACKUP_DIR, `tmp-export-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.db`);
    try {
      const safePath = tmpDb.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${safePath}'`);
      return fs.readFileSync(tmpDb);
    } finally {
      try { if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb); } catch (e) { /* 무시 */ }
    }
  }

  function listDailyBackups() {
    return fs.readdirSync(BACKUP_DIR)
      .map(f => {
        const m = DAILY_DB_BACKUP_RE.exec(f);
        if (!m) return null;
        const st = fs.statSync(path.join(BACKUP_DIR, f));
        return { file: f, date: m[1], size: st.size };
      })
      .filter(Boolean)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  function close() {
    try {
      db.close();
    } catch (e) { /* 이미 닫힘 */ }
  }

  function getWeeklyPlanById(id) {
    const p = db.prepare('SELECT * FROM weekly_plans WHERE id = ?').get(id);
    if (!p) return null;
    return {
      id: p.id,
      memberName: p.member_name,
      planDate: p.plan_date,
      title: p.title,
      goalId: p.goal_id,
      isDone: p.is_done === 1,
      completedDate: p.completed_date || (p.is_done === 1 ? p.plan_date : ''),
      resultNote: p.result_note || '',
      planHtml: p.plan_html || '',
      resultHtml: p.result_html || '',
      assignedBy: p.assigned_by || '',
      requestNote: p.request_note || '',
      createdAt: p.created_at,
      updatedAt: p.updated_at
    };
  }

  function createWeeklyPlan(input) {
    const memberName = String((input && input.memberName) || '').trim();
    const planDate = String((input && input.planDate) || '').trim();
    const title = String((input && input.title) || '').trim().slice(0, core.MAX_TITLE_LEN);
    if (!memberName) throw new Error('담당 구성원을 지정해 주세요.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(planDate)) throw new Error('날짜 형식이 올바르지 않습니다. (YYYY-MM-DD)');
    if (!title) throw new Error('주간 업무계획 내용을 입력해 주세요.');
    const member = db.prepare('SELECT name FROM members WHERE name = ? AND active = 1').get(memberName);
    if (!member) throw new Error(`등록되지 않은 구성원입니다: ${memberName}`);
    const goalId = input.goalId ? String(input.goalId).trim() : null;
    const validGoalId = goalId && db.prepare('SELECT id FROM yearly_goals WHERE id = ?').get(goalId) ? goalId : null;
    const id = newId('wp_');
    const nowIso = new Date().toISOString();
    const isDone = input.isDone ? 1 : 0;
    const rawCompDate = String((input && input.completedDate) || '').trim();
    const completedDate = isDone ? (/^\d{4}-\d{2}-\d{2}$/.test(rawCompDate) ? rawCompDate : planDate) : '';
    const planHtml = core.sanitizeRichHtml((input && input.planHtml) || '');
    const resultHtml = core.sanitizeRichHtml((input && input.resultHtml) || '');
    const rawNote = String((input && input.resultNote) || '').trim();
    const resultNote = (rawNote || (resultHtml ? core.stripHtmlText(resultHtml).slice(0, 200) : '')).slice(0, 500);
    const assignedBy = String((input && input.assignedBy) || '').trim().slice(0, 60);
    const requestNote = String((input && input.requestNote) || '').trim().slice(0, 500);
    db.prepare(
      `INSERT INTO weekly_plans (id, member_name, plan_date, title, goal_id, is_done, completed_date, result_note, plan_html, result_html, assigned_by, request_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, memberName, planDate, title, validGoalId, isDone, completedDate, resultNote, planHtml, resultHtml, assignedBy, requestNote, nowIso, nowIso);
    ensureDailyBackup();
    return getWeeklyPlanById(id);
  }

  function updateWeeklyPlan(id, input) {
    const cur = getWeeklyPlanById(id);
    if (!cur) return null;
    const nowIso = new Date().toISOString();
    const title = input.title !== undefined ? String(input.title).trim().slice(0, core.MAX_TITLE_LEN) : cur.title;
    if (!title) throw new Error('주간 업무계획 내용을 입력해 주세요.');
    const planDate = input.planDate !== undefined ? String(input.planDate).trim() : cur.planDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(planDate)) throw new Error('날짜 형식이 올바르지 않습니다. (YYYY-MM-DD)');
    let goalId = cur.goalId;
    if (input.goalId !== undefined) {
      const g = input.goalId ? String(input.goalId).trim() : null;
      goalId = g && db.prepare('SELECT id FROM yearly_goals WHERE id = ?').get(g) ? g : null;
    }
    const isDone = input.isDone !== undefined ? (input.isDone ? 1 : 0) : (cur.isDone ? 1 : 0);
    const rawCompDate = input.completedDate !== undefined ? String(input.completedDate || '').trim() : '';
    let completedDate = cur.completedDate || '';
    if (!isDone) {
      completedDate = '';
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawCompDate)) {
      completedDate = rawCompDate;
    } else if (!cur.isDone) {
      completedDate = core.todayISO();
    } else if (!completedDate) {
      completedDate = planDate;
    }
    const planHtml = input.planHtml !== undefined ? core.sanitizeRichHtml(input.planHtml) : cur.planHtml;
    const resultHtml = input.resultHtml !== undefined ? core.sanitizeRichHtml(input.resultHtml) : cur.resultHtml;
    let resultNote = cur.resultNote;
    if (input.resultNote !== undefined) {
      resultNote = String(input.resultNote || '').trim().slice(0, 500);
    } else if (input.resultHtml !== undefined) {
      resultNote = core.stripHtmlText(resultHtml).slice(0, 200);
    }
    db.prepare(
      `UPDATE weekly_plans SET plan_date = ?, title = ?, goal_id = ?, is_done = ?, completed_date = ?, result_note = ?, plan_html = ?, result_html = ?, updated_at = ? WHERE id = ?`
    ).run(planDate, title, goalId, isDone, completedDate, resultNote, planHtml, resultHtml, nowIso, id);
    ensureDailyBackup();
    return getWeeklyPlanById(id);
  }

  function deleteWeeklyPlan(id) {
    const info = db.prepare('DELETE FROM weekly_plans WHERE id = ?').run(id);
    if (info.changes > 0) ensureDailyBackup();
    return info.changes > 0;
  }

  function listWeeklyPlanComments(planId) {
    return db.prepare(
      'SELECT id, plan_id, author, content, created_at FROM weekly_plan_comments WHERE plan_id = ? ORDER BY created_at ASC'
    ).all(planId).map(c => ({
      id: c.id,
      planId: c.plan_id,
      author: c.author,
      content: c.content,
      createdAt: c.created_at
    }));
  }

  function getWeeklyPlanCommentById(id) {
    const c = db.prepare('SELECT id, plan_id, author, content, created_at FROM weekly_plan_comments WHERE id = ?').get(id);
    if (!c) return null;
    return {
      id: c.id,
      planId: c.plan_id,
      author: c.author,
      content: c.content,
      createdAt: c.created_at
    };
  }

  function createWeeklyPlanComment(input) {
    const planId = String((input && input.planId) || '').trim();
    const author = String((input && input.author) || '').trim();
    const content = String((input && input.content) || '').trim().slice(0, 1000);
    if (!planId || !getWeeklyPlanById(planId)) throw new Error('대상 주간업무 항목을 찾을 수 없습니다.');
    if (!author) throw new Error('작성자 정보가 없습니다.');
    if (!content) throw new Error('댓글 내용을 입력해 주세요.');
    const id = newId('wpc_');
    const nowIso = new Date().toISOString();
    db.prepare(
      'INSERT INTO weekly_plan_comments (id, plan_id, author, content, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, planId, author, content, nowIso);
    ensureDailyBackup();
    return getWeeklyPlanCommentById(id);
  }

  function deleteWeeklyPlanComment(id) {
    const info = db.prepare('DELETE FROM weekly_plan_comments WHERE id = ?').run(id);
    if (info.changes > 0) ensureDailyBackup();
    return info.changes > 0;
  }

  function createNotification(input) {
    const recipient = String((input && input.recipient) || '').trim();
    const sender = String((input && input.sender) || '').trim();
    if (!recipient || !sender) return null;
    const member = db.prepare('SELECT name FROM members WHERE name = ? AND active = 1').get(recipient);
    if (!member) return null;
    const id = newId('ntf_');
    const nowIso = new Date().toISOString();
    const kind = String((input && input.kind) || 'info').trim().slice(0, 30);
    const title = String((input && input.title) || '').trim().slice(0, 200);
    const message = String((input && input.message) || '').trim().slice(0, 500);
    const targetMember = String((input && input.targetMember) || '').trim().slice(0, 60);
    const targetDate = String((input && input.targetDate) || '').trim().slice(0, 20);
    const targetPlanId = String((input && input.targetPlanId) || '').trim().slice(0, 60);
    db.prepare(
      `INSERT INTO notifications (id, recipient, sender, kind, title, message, target_member, target_date, target_plan_id, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(id, recipient, sender, kind, title, message, targetMember, targetDate, targetPlanId, nowIso);
    return {
      id,
      recipient,
      sender,
      kind,
      title,
      message,
      targetMember,
      targetDate,
      targetPlanId,
      isRead: false,
      createdAt: nowIso
    };
  }

  function listNotifications(recipient, limit) {
    const maxRows = Math.min(100, Math.max(1, Number(limit) || 40));
    const rows = db.prepare(
      `SELECT id, recipient, sender, kind, title, message, target_member, target_date, target_plan_id, is_read, created_at
       FROM notifications WHERE recipient = ? ORDER BY is_read ASC, created_at DESC LIMIT ?`
    ).all(recipient, maxRows);
    const unreadRow = db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient = ? AND is_read = 0').get(recipient);
    return {
      items: rows.map(r => ({
        id: r.id,
        recipient: r.recipient,
        sender: r.sender,
        kind: r.kind,
        title: r.title,
        message: r.message,
        targetMember: r.target_member || '',
        targetDate: r.target_date || '',
        targetPlanId: r.target_plan_id || '',
        isRead: r.is_read === 1,
        createdAt: r.created_at
      })),
      unreadCount: (unreadRow && unreadRow.cnt) || 0
    };
  }

  function markNotificationRead(id, recipient) {
    const info = db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND recipient = ?').run(id, recipient);
    const unreadRow = db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient = ? AND is_read = 0').get(recipient);
    return { updated: info.changes > 0, unreadCount: (unreadRow && unreadRow.cnt) || 0 };
  }

  function markAllNotificationsRead(recipient) {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE recipient = ? AND is_read = 0').run(recipient);
    return { ok: true, unreadCount: 0 };
  }

  return {
    DB_FILE,
    BACKUP_DIR,
    DAILY_DB_BACKUP_RE,
    getAdminName,
    getMembers,
    getAccount,
    getAccountsList,
    getSnapshot,
    setAccount,
    registerAccount,
    createSession,
    getSession,
    deleteSession,
    revokeUserSessions,
    cleanupExpiredSessions,
    recordActivity,
    getDbStats,
    exportLiveDbBuffer,
    addMember,
    renameMember,
    deactivateMember,
    createGoal,
    updateGoal,
    deleteGoal,
    getTaskById,
    createTask,
    updateTask,
    deleteTask,
    getWorkLogById,
    createWorkLog,
    updateWorkLog,
    deleteWorkLog,
    createTaskLink,
    deleteTaskLink,
    saveSelfEval,
    savePeerEval,
    getCompetencyQuarterData,
    getCompetencyQuarterLock,
    setCompetencyQuarterLock,
    listStoredCompetencyQuarters,
    getPerformanceWeights,
    savePerformanceWeights,
    listPerformanceReviews,
    savePerformanceReviews,
    saveProfile,
    upsertSchedules,
    getWeeklyPlanById,
    createWeeklyPlan,
    updateWeeklyPlan,
    deleteWeeklyPlan,
    listWeeklyPlanComments,
    getWeeklyPlanCommentById,
    createWeeklyPlanComment,
    deleteWeeklyPlanComment,
    createNotification,
    listNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    exportPersonalData,
    restoreFromSnapshot,
    clearBusinessData,
    seedSampleData,
    migrateLegacyDefaultMemberNames,
    listDailyBackups,
    ensureDailyBackup,
    close
  };
}

module.exports = { openDatabase, DEFAULT_DAILY_BACKUP_DAYS, DAILY_DB_BACKUP_RE };
