// 검사기술팀 검사운영 파트 업무관리 서버 v3.0 (Node.js 내장 모듈 + SQLite DB)
// 실행: node server.js [포트]   (기본 3000)
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const core = require('./assets/core');
const { openDatabase, DEFAULT_DAILY_BACKUP_DAYS } = require('./db/database');

// ===== 상수 정의 =====
const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_SESSION_HOURS = 12;
const MIN_PASSWORD_LEN = 4;
const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;
const SESSION_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;

const LOG_LEVELS = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40, CRITICAL: 50 };

// 이전 버전 실명 데이터 자동 마이그레이션용 SHA-256 해시 매핑 (평문 실명 미포함)
const HASH_RENAME_MAP = {
  '874bd215af0340c2c090f1c24f79db38f60abef9c0b76a2c018bda218a8ae468': '박 책임',
  'ee9a44ebd6ed944434ab614ba5daf8fde3cb0acb33998f0af66a02933e7e1a87': '이 책임',
  '38f1e48b4bf9eb6d141b33d5a19da7238b18621b4860d02ab39c393a9769bfd5': '이 선임',
  '1ad2c4875cc5cecc488ce6fc6e532574058252e1b29e9764314f6197fd099c0d': '정 선임',
  '7c6bf6e90d654c261d088543e80a9c06e8609c91636cd672fc611e19703bbd82': '최 선임',
  '325f0265bb324b9def8b3c16f3e80a8af1cf40fd353c4b2d5c9f4defbade0c1796': '서(PL)',
  '746706a5e6d0bbc661bc6f284d92e7a9b62ac6768393e8dea8b8b08529f0d35e': '서(PL)'
};

const STATIC_ASSETS = {
  'app.css': 'text/css; charset=utf-8',
  'core.js': 'application/javascript; charset=utf-8',
  'demo.js': 'application/javascript; charset=utf-8',
  'graph.js': 'application/javascript; charset=utf-8',
  'app.js': 'application/javascript; charset=utf-8'
};

function loadDotEnv(envPath) {
  try {
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch (e) {
    process.stderr.write('[ENV WARNING] .env 파일을 읽지 못했습니다: ' + e.message + '\n');
  }
}

function createLogger(name, minLevel) {
  const threshold = LOG_LEVELS[String(minLevel || 'INFO').toUpperCase()] || LOG_LEVELS.INFO;
  function formatTime(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function log(level, message, err) {
    const score = LOG_LEVELS[level] || LOG_LEVELS.INFO;
    if (score < threshold) return;
    const ts = formatTime(new Date());
    let line = `[${ts}] ${level} - ${name} - ${message}`;
    if (err) {
      const errType = err.name || 'Error';
      line += ` | 유형=${errType} | 상세=${err.message || String(err)}`;
    }
    if (score >= LOG_LEVELS.ERROR) process.stderr.write(line + '\n');
    else process.stdout.write(line + '\n');
  }
  return {
    debug: (m, e) => log('DEBUG', m, e),
    info: (m, e) => log('INFO', m, e),
    warning: (m, e) => log('WARNING', m, e),
    error: (m, e) => log('ERROR', m, e),
    critical: (m, e) => log('CRITICAL', m, e)
  };
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function createNameResolver(baseDir, logger) {
  let plainMap = {};
  const mapPath = path.join(baseDir, 'rename-map.json');
  try {
    if (fs.existsSync(mapPath)) {
      const parsed = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
      if (parsed && typeof parsed === 'object') plainMap = parsed;
    }
  } catch (e) {
    logger.warning('rename-map.json 로드 실패(무시하고 계속 진행)', e);
  }
  return function resolveName(str) {
    if (plainMap[str]) return plainMap[str];
    return HASH_RENAME_MAP[sha256Hex(str)] || null;
  };
}

function sendJSON(res, code, obj, downloadName) {
  const body = JSON.stringify(obj, null, 2);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer'
  };
  if (downloadName) headers['Content-Disposition'] = 'attachment; filename="' + downloadName + '"';
  res.writeHead(code, headers);
  res.end(body);
}

function readBody(req, limit) {
  const maxBytes = limit || MAX_JSON_BODY_BYTES;
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on('data', c => {
      if (settled) return;
      size += c.length;
      if (size > maxBytes) {
        settled = true;
        const err = new Error('요청 크기가 허용 한도를 초과했습니다.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        const err = new Error('요청 JSON 형식이 올바르지 않습니다.');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', e => {
      if (!settled) {
        settled = true;
        reject(e);
      }
    });
  });
}

function createAppServer(options) {
  const opts = options || {};
  const rootDir = opts.rootDir || __dirname;
  loadDotEnv(path.join(rootDir, '.env'));

  const dataDir = opts.dataDir || process.env.DATA_DIR || rootDir;
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.argv[2] || process.env.PORT || DEFAULT_PORT);
  const host = opts.host || process.env.HOST || DEFAULT_HOST;
  const sessionHours = Number(opts.sessionHours || process.env.SESSION_HOURS || DEFAULT_SESSION_HOURS);
  const sessionMs = (sessionHours > 0 ? sessionHours : DEFAULT_SESSION_HOURS) * 60 * 60 * 1000;
  const dailyBackupDays = Number(opts.dailyBackupDays || process.env.DAILY_BACKUP_DAYS || DEFAULT_DAILY_BACKUP_DAYS);
  const logLevel = opts.logLevel || process.env.LOG_LEVEL || 'INFO';

  const logger = createLogger('server', logLevel);
  const INDEX_FILE = path.join(rootDir, 'index.html');
  const ASSETS_DIR = path.join(rootDir, 'assets');

  const dbRepo = openDatabase({
    dataDir,
    schemaPath: path.join(rootDir, 'db', 'schema.sql'),
    logger,
    resolveLegacyName: createNameResolver(rootDir, logger),
    dailyBackupDays
  });

  // ===== 비밀번호 / 세션 / 로그인 보호 =====
  function hashPassword(pw, salt) {
    return crypto.scryptSync(String(pw), salt, 64).toString('hex');
  }

  function setAccount(name, pw) {
    const admin = dbRepo.getAdminName();
    const salt = crypto.randomBytes(16).toString('hex');
    dbRepo.setAccount(name, salt, hashPassword(pw, salt), name === admin ? 'admin' : 'member');
  }

  function checkPassword(name, pw) {
    const a = dbRepo.getAccount(name);
    if (!a) return false;
    const h = Buffer.from(hashPassword(pw, a.salt), 'hex');
    const orig = Buffer.from(a.hash, 'hex');
    return h.length === orig.length && crypto.timingSafeEqual(h, orig);
  }

  const sessions = new Map(); // token -> { name, exp }
  const loginFailures = new Map(); // key -> { count, resetAt }

  function newSession(name) {
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { name, exp: Date.now() + sessionMs });
    return token;
  }

  function revokeUserSessions(name, exceptToken) {
    for (const [tk, info] of sessions.entries()) {
      if (info.name === name && tk !== exceptToken) sessions.delete(tk);
    }
  }

  function bearerToken(req) {
    const auth = req.headers.authorization || '';
    return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  }

  function sessionUser(req) {
    const token = bearerToken(req);
    if (!token) return null;
    const s = sessions.get(token);
    if (!s) return null;
    if (Date.now() > s.exp) {
      sessions.delete(token);
      return null;
    }
    return s.name;
  }

  function cleanupExpiredSessions() {
    const now = Date.now();
    for (const [tk, s] of sessions.entries()) {
      if (now > s.exp) sessions.delete(tk);
    }
    for (const [k, rec] of loginFailures.entries()) {
      if (now > rec.resetAt) loginFailures.delete(k);
    }
  }
  const cleanupTimer = setInterval(cleanupExpiredSessions, SESSION_CLEANUP_INTERVAL_MS);
  if (cleanupTimer.unref) cleanupTimer.unref();

  function clientIp(req) {
    return (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  function isLoginBlocked(req, name) {
    const key = `${clientIp(req)}|${name || ''}`;
    const rec = loginFailures.get(key);
    if (!rec) return false;
    if (Date.now() > rec.resetAt) {
      loginFailures.delete(key);
      return false;
    }
    return rec.count >= MAX_LOGIN_FAILURES;
  }

  function recordLoginFailure(req, name) {
    const key = `${clientIp(req)}|${name || ''}`;
    const now = Date.now();
    const rec = loginFailures.get(key);
    if (!rec || now > rec.resetAt) {
      loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
      rec.count += 1;
    }
  }

  function clearLoginFailure(req, name) {
    loginFailures.delete(`${clientIp(req)}|${name || ''}`);
  }

  // ===== HTTP 서버 =====
  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch (e) {
      logger.warning('잘못된 요청 URL 수신: ' + req.url, e);
      return sendJSON(res, 400, { error: '잘못된 요청 URL입니다.' });
    }

    const p = url.pathname;
    const admin = dbRepo.getAdminName();
    const membersList = dbRepo.getMembers(false);
    const people = membersList.map(m => m.name);

    try {
      // 정적 파일 서빙
      if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'SAMEORIGIN',
          'Referrer-Policy': 'no-referrer'
        });
        return res.end(fs.readFileSync(INDEX_FILE));
      }

      if (req.method === 'GET' && p.startsWith('/assets/')) {
        const assetName = p.slice('/assets/'.length);
        const mime = STATIC_ASSETS[assetName];
        if (!mime) return sendJSON(res, 404, { error: '없는 파일입니다.' });
        const fp = path.join(ASSETS_DIR, assetName);
        if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '파일을 찾을 수 없습니다.' });
        res.writeHead(200, {
          'Content-Type': mime,
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(fs.readFileSync(fp));
      }

      // 인증 전 상태/초기화/로그인
      if (p === '/api/status' && req.method === 'GET') {
        return sendJSON(res, 200, {
          needsSetup: !dbRepo.getAccount(admin),
          admin,
          members: people.filter(n => n !== admin),
          people,
          dbEngine: 'sqlite'
        });
      }

      if (p === '/api/setup' && req.method === 'POST') {
        if (dbRepo.getAccount(admin)) return sendJSON(res, 403, { error: '이미 초기 설정이 완료됐습니다.' });
        const b = await readBody(req);
        if (!b.password || String(b.password).length < MIN_PASSWORD_LEN) {
          return sendJSON(res, 400, { error: `비밀번호는 ${MIN_PASSWORD_LEN}자 이상이어야 합니다.` });
        }
        setAccount(admin, b.password);
        logger.info(`초기 관리자(${admin}) 계정이 설정되었습니다.`);
        return sendJSON(res, 200, { token: newSession(admin), name: admin, role: 'admin' });
      }

      if (p === '/api/login' && req.method === 'POST') {
        const b = await readBody(req);
        if (isLoginBlocked(req, b.name)) {
          logger.warning(`로그인 연속 실패로 임시 차단됨: ${b.name || '미지정'} (${clientIp(req)})`);
          return sendJSON(res, 429, { error: '로그인 시도가 너무 많습니다. 10분 뒤에 다시 시도해 주세요.' });
        }
        const acc = dbRepo.getAccount(b.name);
        if (!people.includes(b.name) || !acc) {
          recordLoginFailure(req, b.name);
          return sendJSON(res, 401, { error: '아직 계정이 만들어지지 않았습니다. PL에게 계정 생성을 요청하세요.' });
        }
        if (!checkPassword(b.name, b.password || '')) {
          recordLoginFailure(req, b.name);
          return sendJSON(res, 401, { error: '비밀번호가 올바르지 않습니다.' });
        }
        clearLoginFailure(req, b.name);
        logger.info(`로그인 성공: ${b.name}`);
        return sendJSON(res, 200, { token: newSession(b.name), name: b.name, role: acc.role });
      }

      // ===== 이하 인증 필수 =====
      const me = sessionUser(req);
      if (!me) return sendJSON(res, 401, { error: '로그인이 필요하거나 세션이 만료되었습니다.' });
      const currentToken = bearerToken(req);
      const isAdmin = me === admin;

      if (p === '/api/logout' && req.method === 'POST') {
        sessions.delete(currentToken);
        return sendJSON(res, 200, { ok: true });
      }

      if (p === '/api/change-password' && req.method === 'POST') {
        const b = await readBody(req);
        if (!checkPassword(me, b.current || '')) {
          return sendJSON(res, 401, { error: '현재 비밀번호가 올바르지 않습니다.' });
        }
        if (!b.next || String(b.next).length < MIN_PASSWORD_LEN) {
          return sendJSON(res, 400, { error: `새 비밀번호는 ${MIN_PASSWORD_LEN}자 이상이어야 합니다.` });
        }
        setAccount(me, b.next);
        sessions.delete(currentToken);
        revokeUserSessions(me, null);
        const nextToken = newSession(me);
        logger.info(`비밀번호 변경 및 기존 세션 만료 처리: ${me}`);
        return sendJSON(res, 200, { ok: true, token: nextToken });
      }

      // 대시보드 상호 비교 & 일/주/월 업무량
      if (p === '/api/dashboard' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const granularity = url.searchParams.get('granularity') || 'week';
        const anchorDate = url.searchParams.get('anchor') || core.todayISO();
        const year = url.searchParams.get('year') || Number(core.todayISO().slice(0, 4));
        const analytics = core.computeDashboardAnalytics(snap, { granularity, anchorDate, year, viewer: me });
        return sendJSON(res, 200, { me, admin, isAdmin, dbEngine: 'sqlite', ...analytics });
      }

      // 1년 메인 계획 (Goals)
      if (p === '/api/goals' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const yr = url.searchParams.get('year');
        const goals = yr ? snap.goals.filter(g => String(g.year) === String(yr)) : snap.goals;
        return sendJSON(res, 200, { goals, admin, isAdmin });
      }

      if (p === '/api/goals' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: '1년 메인 계획은 PL만 등록할 수 있습니다.' });
        const b = await readBody(req);
        if (!String(b.title || '').trim()) return sendJSON(res, 400, { error: '메인 계획 제목을 입력해 주세요.' });
        const goal = dbRepo.createGoal(b, me);
        return sendJSON(res, 200, { ok: true, goal });
      }

      const goalMatch = /^\/api\/goals\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (goalMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
        if (!isAdmin) return sendJSON(res, 403, { error: '1년 메인 계획은 PL만 수정/삭제할 수 있습니다.' });
        const id = goalMatch[1];
        if (req.method === 'DELETE') {
          if (!dbRepo.deleteGoal(id)) return sendJSON(res, 404, { error: '메인 계획을 찾을 수 없습니다.' });
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        if (b.title !== undefined && !String(b.title).trim()) return sendJSON(res, 400, { error: '제목을 입력해 주세요.' });
        const goal = dbRepo.updateGoal(id, b);
        if (!goal) return sendJSON(res, 404, { error: '메인 계획을 찾을 수 없습니다.' });
        return sendJSON(res, 200, { ok: true, goal });
      }

      // 하부 세부 과제 (Tasks)
      if (p === '/api/tasks' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const goalFilter = url.searchParams.get('goalId') || '';
        const ownerFilter = url.searchParams.get('owner') || '';
        let tasks = snap.tasks;
        if (goalFilter) tasks = tasks.filter(t => t.goalId === goalFilter);
        if (ownerFilter) tasks = tasks.filter(t => t.owner === ownerFilter);
        return sendJSON(res, 200, {
          me,
          admin,
          isAdmin,
          people,
          members: snap.members,
          goals: snap.goals,
          tasks,
          logs: snap.logs,
          links: snap.links
        });
      }

      if (p === '/api/tasks' && req.method === 'POST') {
        const b = await readBody(req);
        if (!String(b.title || '').trim()) return sendJSON(res, 400, { error: '세부 과제 제목을 입력해 주세요.' });
        const owner = isAdmin && b.owner && people.includes(b.owner) ? b.owner : me;
        const task = dbRepo.createTask({ ...b, owner });
        return sendJSON(res, 200, { ok: true, task });
      }

      const taskMatch = /^\/api\/tasks\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (taskMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
        const id = taskMatch[1];
        const cur = dbRepo.getTaskById(id);
        if (!cur) return sendJSON(res, 404, { error: '세부 과제를 찾을 수 없습니다.' });
        if (!isAdmin && cur.owner !== me) return sendJSON(res, 403, { error: '본인 과제만 수정/삭제할 수 있습니다.' });
        if (req.method === 'DELETE') {
          dbRepo.deleteTask(id);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        if (b.title !== undefined && !String(b.title).trim()) return sendJSON(res, 400, { error: '제목을 입력해 주세요.' });
        const nextOwner = isAdmin && b.owner && people.includes(b.owner) ? b.owner : cur.owner;
        const task = dbRepo.updateTask(id, { ...b, owner: nextOwner });
        return sendJSON(res, 200, { ok: true, task });
      }

      // 업무량/실적 기록 (Work Logs)
      if (p === '/api/logs' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const taskId = url.searchParams.get('taskId') || '';
        const ownerFilter = url.searchParams.get('owner') || '';
        let logs = snap.logs;
        if (taskId) logs = logs.filter(l => l.taskId === taskId);
        if (ownerFilter) logs = logs.filter(l => l.owner === ownerFilter);
        return sendJSON(res, 200, { logs });
      }

      if (p === '/api/logs' && req.method === 'POST') {
        const b = await readBody(req);
        const task = dbRepo.getTaskById(b.taskId);
        if (!task) return sendJSON(res, 404, { error: '대상 세부 과제를 찾을 수 없습니다.' });
        if (!isAdmin && task.owner !== me) return sendJSON(res, 403, { error: '본인 과제에만 업무 기록을 남길 수 있습니다.' });
        const log = dbRepo.createWorkLog({ ...b, owner: task.owner });
        return sendJSON(res, 200, { ok: true, log });
      }

      const logMatch = /^\/api\/logs\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (logMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
        const id = logMatch[1];
        const cur = dbRepo.getWorkLogById(id);
        if (!cur) return sendJSON(res, 404, { error: '업무 기록을 찾을 수 없습니다.' });
        if (!isAdmin && cur.owner !== me) return sendJSON(res, 403, { error: '본인 기록만 수정/삭제할 수 있습니다.' });
        if (req.method === 'DELETE') {
          dbRepo.deleteWorkLog(id);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        const log = dbRepo.updateWorkLog(id, b);
        return sendJSON(res, 200, { ok: true, log });
      }

      // 옵시디언 과제 연결망 (Graph & Links)
      if (p === '/api/graph' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const year = url.searchParams.get('year') || '';
        const goalId = url.searchParams.get('goalId') || '';
        const owner = url.searchParams.get('owner') || '';
        const crossOnly = url.searchParams.get('crossOnly') === '1';
        const graph = core.computeGraphData(snap, { year, goalId, owner, crossOnly });
        return sendJSON(res, 200, {
          me,
          admin,
          isAdmin,
          people,
          goals: snap.goals,
          tasks: snap.tasks,
          links: snap.links,
          ...graph
        });
      }

      if (p === '/api/links' && req.method === 'POST') {
        const b = await readBody(req);
        try {
          const link = dbRepo.createTaskLink(b, me);
          return sendJSON(res, 200, { ok: true, link });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      const linkMatch = /^\/api\/links\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (linkMatch && req.method === 'DELETE') {
        const id = linkMatch[1];
        const snap = dbRepo.getSnapshot();
        const cur = snap.links.find(lk => lk.id === id);
        if (!cur) return sendJSON(res, 404, { error: '연결 고리를 찾을 수 없습니다.' });
        const src = snap.tasks.find(t => t.id === cur.sourceTaskId);
        const tgt = snap.tasks.find(t => t.id === cur.targetTaskId);
        const canDel = isAdmin || cur.createdBy === me || (src && src.owner === me) || (tgt && tgt.owner === me);
        if (!canDel) return sendJSON(res, 403, { error: '연결된 과제의 담당자나 PL만 연결을 해제할 수 있습니다.' });
        dbRepo.deleteTaskLink(id);
        return sendJSON(res, 200, { ok: true });
      }

      // 기술역량 (슬림)
      if (p === '/api/competency' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        return sendJSON(res, 200, {
          me,
          admin,
          isAdmin,
          people,
          profiles: snap.profiles,
          self: snap.competencySelf,
          peer: core.maskPeerVotes(snap.competencyPeer, me)
        });
      }

      if (p === '/api/competency/eval' && req.method === 'POST') {
        const b = await readBody(req);
        if (b.type === 'self') {
          try {
            dbRepo.saveSelfEval(me, b.scores);
            return sendJSON(res, 200, { ok: true });
          } catch (err) {
            return sendJSON(res, 400, { error: err.message });
          }
        }
        if (b.type === 'peer') {
          if (!people.includes(b.target)) return sendJSON(res, 400, { error: '유효하지 않은 평가 대상입니다.' });
          try {
            dbRepo.savePeerEval(me, b.target, b.scores);
            return sendJSON(res, 200, { ok: true });
          } catch (err) {
            return sendJSON(res, 400, { error: err.message });
          }
        }
        return sendJSON(res, 400, { error: '평가 유형이 올바르지 않습니다. (self/peer)' });
      }

      if (p === '/api/competency/profile' && req.method === 'PUT') {
        const b = await readBody(req);
        const targetName = String(b.name || me);
        if (!isAdmin && targetName !== me) return sendJSON(res, 403, { error: '본인 또는 PL만 프로필을 수정할 수 있습니다.' });
        if (!people.includes(targetName)) return sendJSON(res, 404, { error: '구성원을 찾을 수 없습니다.' });
        dbRepo.saveProfile(targetName, b.profile);
        return sendJSON(res, 200, { ok: true });
      }

      // 내 데이터 / 전체 백업 / 복원 / 일별 .db 스냅샷
      if (p === '/api/my-data' && req.method === 'GET') {
        const fname = 'smartwork_' + me.replace(/[()]/g, '') + '_' + core.todayISO().replace(/-/g, '') + '.json';
        return sendJSON(res, 200, dbRepo.exportPersonalData(me), encodeURIComponent(fname));
      }

      if (p === '/api/backup' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 전체 백업을 받을 수 있습니다.' });
        return sendJSON(
          res,
          200,
          { type: 'smartwork-backup', version: 3, exportedAt: new Date().toISOString(), data: dbRepo.getSnapshot() },
          'smart-work-backup-' + core.todayISO() + '.json'
        );
      }

      if (p === '/api/restore' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 백업을 복원할 수 있습니다.' });
        const b = await readBody(req, 20 * 1024 * 1024);
        const validated = core.validateV3BackupPayload(b);
        if (validated.error) return sendJSON(res, 400, { error: validated.error });
        dbRepo.restoreFromSnapshot(validated.snapshot);
        logger.info(`PL(${me})이 백업 JSON으로 SQLite DB를 복원했습니다.`);
        return sendJSON(res, 200, { ok: true });
      }

      if (p === '/api/backups' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 일별 DB 백업 목록을 조회할 수 있습니다.' });
        return sendJSON(res, 200, { backups: dbRepo.listDailyBackups(), keepDays: dailyBackupDays, engine: 'sqlite' });
      }

      const dailyBakMatch = /^\/api\/backups\/(smartwork_\d{4}-\d{2}-\d{2}\.db)$/.exec(p);
      if (dailyBakMatch && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 일별 DB 백업을 내려받을 수 있습니다.' });
        const fname = dailyBakMatch[1];
        const fp = path.join(dbRepo.BACKUP_DIR, fname);
        if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '해당 날짜의 DB 백업 파일을 찾을 수 없습니다.' });
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="' + fname + '"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(fs.readFileSync(fp));
      }

      // 계정 / 파트원 관리 (PL 전용)
      if (p === '/api/accounts' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 계정을 관리할 수 있습니다.' });
        return sendJSON(res, 200, { accounts: dbRepo.getAccountsList() });
      }

      if (p === '/api/accounts' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 계정을 관리할 수 있습니다.' });
        const b = await readBody(req);
        if (!people.includes(b.name)) return sendJSON(res, 400, { error: '명단에 없는 이름입니다.' });
        if (!b.password || String(b.password).length < MIN_PASSWORD_LEN) {
          return sendJSON(res, 400, { error: `비밀번호는 ${MIN_PASSWORD_LEN}자 이상이어야 합니다.` });
        }
        setAccount(b.name, b.password);
        revokeUserSessions(b.name, b.name === me ? currentToken : null);
        logger.info(`PL(${me})이 계정(${b.name})의 비밀번호를 설정/초기화했습니다.`);
        return sendJSON(res, 200, { ok: true });
      }

      if (p === '/api/members' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const b = await readBody(req);
        const name = String(b.name || '').trim().slice(0, 40);
        const role = String(b.role || '파트원').trim().slice(0, 30) || '파트원';
        if (!name) return sendJSON(res, 400, { error: '파트원 이름을 입력해 주세요.' });
        try {
          dbRepo.addMember(name, role);
          const nextPeople = dbRepo.getMembers(false).map(m => m.name);
          logger.info(`PL(${me})이 파트원을 추가했습니다: ${name}`);
          return sendJSON(res, 200, { ok: true, members: nextPeople.filter(n => n !== admin), people: nextPeople });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      if (p === '/api/members' && req.method === 'PUT') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const b = await readBody(req);
        const oldName = String(b.oldName || '').trim();
        const newName = String(b.newName || '').trim().slice(0, 40);
        if (!oldName || !newName) return sendJSON(res, 400, { error: '기존 이름과 새 이름을 모두 입력해 주세요.' });
        try {
          dbRepo.renameMember(oldName, newName);
          for (const info of sessions.values()) {
            if (info.name === oldName) info.name = newName;
          }
          const nextPeople = dbRepo.getMembers(false).map(m => m.name);
          logger.info(`PL(${me})이 파트원 이름을 변경했습니다: ${oldName} -> ${newName}`);
          return sendJSON(res, 200, { ok: true, members: nextPeople.filter(n => n !== admin), people: nextPeople });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      if (p === '/api/members' && req.method === 'DELETE') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const b = await readBody(req);
        const name = String(b.name || '').trim();
        if (!name) return sendJSON(res, 400, { error: '대상 이름을 입력해 주세요.' });
        try {
          dbRepo.deactivateMember(name, !!b.removeAccount);
          if (b.removeAccount) revokeUserSessions(name, null);
          const nextPeople = dbRepo.getMembers(false).map(m => m.name);
          logger.info(`PL(${me})이 파트원을 명단에서 제외했습니다: ${name}`);
          return sendJSON(res, 200, { ok: true, members: nextPeople.filter(n => n !== admin), people: nextPeople });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      return sendJSON(res, 404, { error: '없는 주소입니다.' });
    } catch (e) {
      const code = e.statusCode || 500;
      if (code >= 500) logger.error(`요청 처리 오류 (${req.method} ${p})`, e);
      else logger.warning(`요청 거부 (${req.method} ${p})`, e);
      return sendJSON(res, code, { error: code >= 500 ? '서버 내부 오류가 발생했습니다. 서버 로그를 확인해 주세요.' : e.message });
    }
  });

  function close() {
    clearInterval(cleanupTimer);
    return new Promise(resolve => {
      server.close(() => {
        dbRepo.close();
        resolve();
      });
    });
  }

  return {
    server,
    port,
    host,
    logger,
    dataDir,
    dbRepo,
    DB_FILE: dbRepo.DB_FILE,
    BACKUP_DIR: dbRepo.BACKUP_DIR,
    close
  };
}

if (require.main === module) {
  const appServer = createAppServer();
  const { server, port, host, logger, dataDir, DB_FILE } = appServer;
  const PID_FILE = path.join(dataDir, 'server.pid');

  function removePidFile() {
    try {
      if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    } catch (e) { /* 정리 무시 */ }
  }

  server.listen(port, host, () => {
    try {
      fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
    } catch (e) {
      logger.warning('server.pid 기록 실패', e);
    }
    logger.info('==============================================');
    logger.info(' 검사기술팀 검사운영 파트 업무관리 서버 실행 중 (SQLite DB)');
    logger.info('==============================================');
    logger.info(' 내 PC에서 접속:      http://localhost:' + port);
    const nets = os.networkInterfaces();
    Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal)
      .forEach(n => logger.info(' 동료 PC에서 접속:    http://' + n.address + ':' + port));
    logger.info(' 종료하려면 stop.bat 또는 이 창에서 Ctrl+C 를 누르세요.');
    logger.info(' SQLite DB 파일: ' + DB_FILE);
  });

  function shutdown(signal) {
    logger.info(`${signal} 신호를 수신해 DB와 서버를 안전하게 종료합니다.`);
    removePidFile();
    appServer.close().then(() => process.exit(0));
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('exit', removePidFile);
}

module.exports = { createAppServer, loadDotEnv, createLogger };
