// 검사기술팀 검사운영 파트 업무관리 서버 v3.0 (Node.js 내장 모듈 + SQLite DB)
// 실행: node server.js [포트] [--open]   (기본 8787)
'use strict';

const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');
const core = require('./assets/core');
const { openDatabase, DEFAULT_DAILY_BACKUP_DAYS } = require('./db/database');

// ===== 상수 정의 =====
const DEFAULT_PORT = 8787;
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
  '874bd215af0340c2c090f1c24f79db38f60abef9c0b76a2c018bda218a8ae468': '박정수',
  'ee9a44ebd6ed944434ab614ba5daf8fde3cb0acb33998f0af66a02933e7e1a87': '이정식',
  '38f1e48b4bf9eb6d141b33d5a19da7238b18621b4860d02ab39c393a9769bfd5': '이지민',
  '1ad2c4875cc5cecc488ce6fc6e532574058252e1b29e9764314f6197fd099c0d': '정영석',
  '7c6bf6e90d654c261d088543e80a9c06e8609c91636cd672fc611e19703bbd82': '최은혁',
  '325f0265bb324b9def8b3c16f3e80a8af1cf40fd353c4b2d5c9f4defbade0c1796': '서종학',
  '746706a5e6d0bbc661bc6f284d92e7a9b62ac6768393e8dea8b8b08529f0d35e': '서종학'
};

const STATIC_ASSETS = {
  'app.css': 'text/css; charset=utf-8',
  'core.js': 'application/javascript; charset=utf-8',
  'graph.js': 'application/javascript; charset=utf-8',
  'app.js': 'application/javascript; charset=utf-8',
  'favicon.svg': 'image/svg+xml; charset=utf-8'
};

const UPLOAD_MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp'
};
const EXT_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp'
};
const MAX_UPLOAD_IMAGE_BYTES = 5 * 1024 * 1024;

function isValidImageSignature(buf, ext) {
  if (!buf || buf.length < 12) return false;
  if (ext === 'png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
  if (ext === 'jpg') return buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  if (ext === 'gif') return buf.slice(0, 4).toString('ascii') === 'GIF8';
  if (ext === 'webp') return buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  return false;
}

/**
 * 사내 동료 PC 접속 안내용 사설/내부 IPv4 URL 목록을 생성한다.
 * @param {number} activePort
 */
function getLanUrls(activePort) {
  const urls = [];
  try {
    const nets = os.networkInterfaces();
    Object.values(nets).flat().forEach(n => {
      if (n && n.family === 'IPv4' && !n.internal && n.address) {
        urls.push(`http://${n.address}:${activePort}`);
      }
    });
  } catch (e) { /* 네트워크 조회 실패 무시 */ }
  return urls;
}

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
  const cliPortArg = process.argv.slice(2).find(a => /^\d+$/.test(a));
  const port = opts.port !== undefined ? Number(opts.port) : Number(cliPortArg || process.env.PORT || DEFAULT_PORT);
  const host = opts.host || process.env.HOST || DEFAULT_HOST;
  const sessionHours = Number(opts.sessionHours || process.env.SESSION_HOURS || DEFAULT_SESSION_HOURS);
  const sessionMs = (sessionHours > 0 ? sessionHours : DEFAULT_SESSION_HOURS) * 60 * 60 * 1000;
  const dailyBackupDays = Number(opts.dailyBackupDays || process.env.DAILY_BACKUP_DAYS || DEFAULT_DAILY_BACKUP_DAYS);
  const signupCode = String(opts.signupCode !== undefined ? opts.signupCode : (process.env.SIGNUP_CODE || '')).trim();
  const logLevel = opts.logLevel || process.env.LOG_LEVEL || 'INFO';

  const logger = createLogger('server', logLevel);
  const INDEX_FILE = path.join(rootDir, 'index.html');
  const ASSETS_DIR = path.join(rootDir, 'assets');

  const dbRepo = openDatabase({
    dataDir,
    schemaPath: path.join(rootDir, 'db', 'schema.sql'),
    logger,
    resolveLegacyName: createNameResolver(rootDir, logger),
    dailyBackupDays,
    seedSample: opts.seedSample !== undefined ? opts.seedSample : (process.env.SEED_SAMPLE_DATA !== '0')
  });

  const UPLOADS_DIR = path.join(dataDir, 'uploads');
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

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

  const loginFailures = new Map(); // key -> { count, resetAt }

  function newSession(name) {
    const token = crypto.randomBytes(32).toString('hex');
    dbRepo.createSession(token, name, Date.now() + sessionMs);
    return token;
  }

  function revokeUserSessions(name, exceptToken) {
    dbRepo.revokeUserSessions(name, exceptToken);
  }

  function bearerToken(req) {
    const auth = req.headers.authorization || '';
    return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  }

  function sessionUser(req) {
    const token = bearerToken(req);
    if (!token) return null;
    const s = dbRepo.getSession(token);
    return s ? s.name : null;
  }

  function cleanupExpiredSessions() {
    dbRepo.cleanupExpiredSessions();
    const now = Date.now();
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

      if (req.method === 'GET' && p === '/favicon.ico') {
        const iconPath = path.join(ASSETS_DIR, 'favicon.svg');
        if (!fs.existsSync(iconPath)) return sendJSON(res, 404, { error: '파일을 찾을 수 없습니다.' });
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(fs.readFileSync(iconPath));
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

      const uploadMatch = /^\/uploads\/(wp_[0-9]+_[a-f0-9]+\.(png|jpg|gif|webp))$/.exec(p);
      if (req.method === 'GET' && uploadMatch) {
        const fp = path.join(UPLOADS_DIR, uploadMatch[1]);
        if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '첨부 이미지를 찾을 수 없습니다.' });
        res.writeHead(200, {
          'Content-Type': EXT_MIME[uploadMatch[2]] || 'application/octet-stream',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(fs.readFileSync(fp));
      }

      // 인증 전 상태/초기화/회원가입/로그인
      if (p === '/api/status' && req.method === 'GET') {
        const accountsList = dbRepo.getAccountsList();
        const registeredNames = accountsList.filter(a => a.hasAccount).map(a => a.name);
        const unregisteredNames = accountsList.filter(a => !a.hasAccount).map(a => a.name);
        return sendJSON(res, 200, {
          needsSetup: !dbRepo.getAccount(admin),
          admin,
          members: people.filter(n => n !== admin),
          people,
          registeredNames,
          unregisteredNames,
          requireSignupCode: !!signupCode,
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
        dbRepo.recordActivity(admin, 'SETUP', 'account', admin, `초기 관리자(${admin}) 계정 설정`);
        logger.info(`초기 관리자(${admin}) 계정이 설정되었습니다.`);
        return sendJSON(res, 200, { token: newSession(admin), name: admin, role: 'admin' });
      }

      if (p === '/api/register' && req.method === 'POST') {
        const b = await readBody(req);
        if (signupCode && String(b.signupCode || '').trim() !== signupCode) {
          return sendJSON(res, 403, { error: '파트 가입 코드가 올바르지 않습니다.' });
        }
        const name = String(b.name || '').trim().slice(0, 40);
        const roleLabel = String(b.role || '파트원').trim().slice(0, 30) || '파트원';
        const pw = String(b.password || '');
        if (!name) return sendJSON(res, 400, { error: '가입할 이름을 입력해 주세요.' });
        if (pw.length < MIN_PASSWORD_LEN) {
          return sendJSON(res, 400, { error: `비밀번호는 ${MIN_PASSWORD_LEN}자 이상이어야 합니다.` });
        }
        const salt = crypto.randomBytes(16).toString('hex');
        const assignedRole = dbRepo.registerAccount(name, salt, hashPassword(pw, salt), roleLabel);
        logger.info(`개인 회원가입 완료: ${name} (${assignedRole})`);
        return sendJSON(res, 200, { token: newSession(name), name, role: assignedRole });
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
          return sendJSON(res, 401, { error: '아직 가입되지 않은 계정입니다. 「개인 회원가입」 탭에서 직접 가입할 수 있습니다.' });
        }
        if (!checkPassword(b.name, b.password || '')) {
          recordLoginFailure(req, b.name);
          return sendJSON(res, 401, { error: '비밀번호가 올바르지 않습니다.' });
        }
        clearLoginFailure(req, b.name);
        dbRepo.recordActivity(b.name, 'LOGIN', 'session', '', `${b.name} 로그인`);
        logger.info(`로그인 성공: ${b.name}`);
        return sendJSON(res, 200, { token: newSession(b.name), name: b.name, role: acc.role });
      }

      // ===== 이하 인증 필수 =====
      const me = sessionUser(req);
      if (!me) return sendJSON(res, 401, { error: '로그인이 필요하거나 세션이 만료되었습니다.' });
      const currentToken = bearerToken(req);
      const isAdmin = me === admin;

      if (p === '/api/logout' && req.method === 'POST') {
        dbRepo.deleteSession(currentToken);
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
        dbRepo.deleteSession(currentToken);
        revokeUserSessions(me, null);
        const nextToken = newSession(me);
        dbRepo.recordActivity(me, 'UPDATE', 'account', me, `${me} 비밀번호 변경`);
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
        dbRepo.recordActivity(me, 'CREATE', 'goal', goal.id, `1년 메인 계획 등록: ${goal.title}`);
        return sendJSON(res, 200, { ok: true, goal });
      }

      const goalMatch = /^\/api\/goals\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (goalMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
        if (!isAdmin) return sendJSON(res, 403, { error: '1년 메인 계획은 PL만 수정/삭제할 수 있습니다.' });
        const id = goalMatch[1];
        if (req.method === 'DELETE') {
          if (!dbRepo.deleteGoal(id)) return sendJSON(res, 404, { error: '메인 계획을 찾을 수 없습니다.' });
          dbRepo.recordActivity(me, 'DELETE', 'goal', id, `1년 메인 계획 삭제 (${id})`);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        if (b.title !== undefined && !String(b.title).trim()) return sendJSON(res, 400, { error: '제목을 입력해 주세요.' });
        const goal = dbRepo.updateGoal(id, b);
        if (!goal) return sendJSON(res, 404, { error: '메인 계획을 찾을 수 없습니다.' });
        dbRepo.recordActivity(me, 'UPDATE', 'goal', id, `1년 메인 계획 수정: ${goal.title}`);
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
        dbRepo.recordActivity(me, 'CREATE', 'task', task.id, `세부 과제 등록: ${task.title} (${task.owner})`);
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
          dbRepo.recordActivity(me, 'DELETE', 'task', id, `세부 과제 삭제: ${cur.title}`);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        if (b.title !== undefined && !String(b.title).trim()) return sendJSON(res, 400, { error: '제목을 입력해 주세요.' });
        const nextOwner = isAdmin && b.owner && people.includes(b.owner) ? b.owner : cur.owner;
        const task = dbRepo.updateTask(id, { ...b, owner: nextOwner });
        dbRepo.recordActivity(me, 'UPDATE', 'task', id, `세부 과제 수정: ${task.title} [${task.status}]`);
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
        dbRepo.recordActivity(me, 'CREATE', 'work_log', log.id, `업무 기록(${log.logDate}, ${log.hours}h): ${task.title}`);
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
          dbRepo.recordActivity(me, 'DELETE', 'work_log', id, `업무 기록 삭제 (${cur.logDate}, ${cur.hours}h)`);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        const log = dbRepo.updateWorkLog(id, b);
        dbRepo.recordActivity(me, 'UPDATE', 'work_log', id, `업무 기록 수정 (${log.logDate}, ${log.hours}h)`);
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
          dbRepo.recordActivity(me, 'CREATE', 'task_link', link.id, `과제 연결 생성 (${link.relation}: ${link.sourceTaskId} -> ${link.targetTaskId})`);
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
        dbRepo.recordActivity(me, 'DELETE', 'task_link', id, `과제 연결 해제 (${cur.relation})`);
        return sendJSON(res, 200, { ok: true });
      }

      // 근무계획 (일일 출근/FT/휴가/반차/재택/출장·교육)
      if (p === '/api/schedules' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const mode = url.searchParams.get('mode') || 'week';
        const anchorDate = url.searchParams.get('anchor') || core.todayISO();
        const monthStr = url.searchParams.get('month') || '';
        const matrix = core.computeScheduleMatrix(snap, { mode, anchorDate, monthStr });
        const monthMatrix = mode === 'month'
          ? matrix
          : core.computeScheduleMatrix(snap, { mode: 'month', monthStr: matrix.monthStr });
        return sendJSON(res, 200, {
          me,
          admin,
          isAdmin,
          people,
          monthlyStats: {
            monthStr: monthMatrix.monthStr,
            days: monthMatrix.days,
            rows: monthMatrix.rows
          },
          ...matrix
        });
      }

      if (p === '/api/schedules' && req.method === 'POST') {
        const b = await readBody(req);
        const rawList = Array.isArray(b.entries) ? b.entries : [b];
        if (!rawList.length) return sendJSON(res, 400, { error: '저장할 근무계획 항목이 없습니다.' });
        const normalized = [];
        for (const item of rawList) {
          if (!item || typeof item !== 'object') continue;
          const memberName = String(item.memberName || me).trim();
          if (!isAdmin && memberName !== me) {
            return sendJSON(res, 403, { error: '본인의 근무계획만 수정할 수 있습니다.' });
          }
          normalized.push({
            memberName,
            workDate: String(item.workDate || '').trim(),
            workType: String(item.workType || '').trim(),
            startTime: String(item.startTime || '').trim(),
            endTime: String(item.endTime || '').trim(),
            note: String(item.note || '').trim()
          });
        }
        if (!normalized.length) return sendJSON(res, 400, { error: '유효한 근무계획 항목이 없습니다.' });
        try {
          const result = dbRepo.upsertSchedules(normalized);
          const first = normalized[0];
          const actSummary = normalized.length === 1
            ? `${first.memberName} ${first.workDate} 근무계획 → ${first.workType || '삭제'}`
            : `${normalized.length}건 근무계획 일괄 반영 (${first.memberName} 등)`;
          dbRepo.recordActivity(me, 'UPSERT', 'work_schedule', first.workDate, actSummary);
          return sendJSON(res, 200, { ok: true, updated: result.updated });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      // 첨부 이미지 업로드 (주간업무 자유양식용)
      if (p === '/api/uploads/image' && req.method === 'POST') {
        const b = await readBody(req, 8 * 1024 * 1024);
        const dataUrl = String((b && b.dataUrl) || '').trim();
        const m = /^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
        if (!m) return sendJSON(res, 400, { error: 'PNG, JPG, GIF, WEBP 이미지 형식만 첨부할 수 있습니다.' });
        const ext = UPLOAD_MIME_EXT[m[1].toLowerCase()];
        const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
        if (!buf.length || buf.length > MAX_UPLOAD_IMAGE_BYTES) {
          return sendJSON(res, 400, { error: '이미지 파일 크기는 5MB 이하만 업로드할 수 있습니다.' });
        }
        if (!isValidImageSignature(buf, ext)) {
          return sendJSON(res, 400, { error: '유효한 이미지 파일 데이터가 아닙니다.' });
        }
        const fname = `wp_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
        fs.writeFileSync(path.join(UPLOADS_DIR, fname), buf);
        return sendJSON(res, 200, { ok: true, url: '/uploads/' + fname });
      }

      // 주간업무 계획 (일별 계획 항목 등록·완료 체크·삭제 — 본인 전용 작성/수정)
      if (p === '/api/weekly-plans' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const matrix = core.computeWeeklyPlanMatrix(snap, {
          mode: url.searchParams.get('mode') || 'week',
          anchorDate: url.searchParams.get('anchor') || core.todayISO(),
          monthStr: url.searchParams.get('month') || ''
        });
        const goalTitleById = new Map((snap.goals || []).map(g => [g.id, g.title]));
        const myAssignedRequests = (snap.weeklyPlans || [])
          .filter(wp => wp.memberName === me && wp.assignedBy && !wp.isDone)
          .sort((a, b) => String(a.planDate || '').localeCompare(String(b.planDate || '')))
          .map(wp => ({
            ...wp,
            goalTitle: wp.goalId ? (goalTitleById.get(wp.goalId) || '') : ''
          }));
        const monthlyStats = matrix.mode === 'month'
          ? { monthStr: matrix.monthStr, days: matrix.days, rows: matrix.rows, summary: matrix.summary }
          : core.computeWeeklyPlanMatrix(snap, { mode: 'month', monthStr: matrix.monthStr });
        return sendJSON(res, 200, {
          me,
          admin,
          isAdmin,
          people,
          goals: snap.goals,
          myAssignedRequests,
          monthlyStats,
          ...matrix
        });
      }

      if (p === '/api/weekly-plans/previous' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const anchorDate = url.searchParams.get('date') || core.todayISO();
        const thisMon = core.mondayOf(anchorDate);
        const prevStart = core.addDaysISO(thisMon, -7);
        const prevEnd = core.addDaysISO(thisMon, -1);
        const goalTitleById = new Map((snap.goals || []).map(g => [g.id, g.title]));
        const mapPrevItem = item => ({
          ...item,
          goalTitle: item.goalId ? (goalTitleById.get(item.goalId) || '') : ''
        });
        const sortPrev = (a, b) => {
          if (Boolean(a.isDone) !== Boolean(b.isDone)) return a.isDone ? 1 : -1;
          if (a.planDate !== b.planDate) return b.planDate.localeCompare(a.planDate);
          return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
        };
        const mine = (snap.weeklyPlans || []).filter(wp => wp.memberName === me);
        const items = mine
          .filter(wp => wp.planDate >= prevStart && wp.planDate <= prevEnd)
          .sort(sortPrev)
          .map(mapPrevItem);
        const olderPending = mine
          .filter(wp => wp.planDate < prevStart && !wp.isDone)
          .sort(sortPrev)
          .slice(0, 10)
          .map(mapPrevItem);
        return sendJSON(res, 200, { ok: true, prevStart, prevEnd, items, olderPending });
      }

      if (p === '/api/weekly-plans/history' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const memberFilter = (url.searchParams.get('member') || '').trim();
        const goalFilter = (url.searchParams.get('goalId') || '').trim();
        const statusFilter = (url.searchParams.get('status') || '').trim();
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const order = url.searchParams.get('order') === 'desc' ? 'desc' : 'asc';
        const goalById = new Map((snap.goals || []).map(g => [g.id, g]));

        let list = (snap.weeklyPlans || []).filter(wp => {
          if (memberFilter && wp.memberName !== memberFilter) return false;
          if (goalFilter === '__none__' && wp.goalId) return false;
          if (goalFilter && goalFilter !== '__none__' && wp.goalId !== goalFilter) return false;
          if (statusFilter === 'done' && !wp.isDone) return false;
          if (statusFilter === 'pending' && wp.isDone) return false;
          if (q) {
            const gObj = wp.goalId ? goalById.get(wp.goalId) : null;
            const hay = [
              wp.title || '',
              wp.memberName || '',
              gObj ? gObj.title : '',
              core.stripHtmlText(wp.planHtml || ''),
              core.stripHtmlText(wp.resultHtml || ''),
              wp.resultNote || ''
            ].join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        list = list.slice().sort((a, b) => {
          const dA = a.isDone ? (a.completedDate || a.planDate || '') : (a.planDate || '');
          const dB = b.isDone ? (b.completedDate || b.planDate || '') : (b.planDate || '');
          const cmp = String(dA).localeCompare(String(dB));
          if (cmp !== 0) return order === 'desc' ? -cmp : cmp;
          const tCmp = String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
          return order === 'desc' ? -tCmp : tCmp;
        }).map(wp => {
          const gObj = wp.goalId ? goalById.get(wp.goalId) : null;
          return {
            ...wp,
            activityDate: wp.isDone ? (wp.completedDate || wp.planDate) : wp.planDate,
            goalTitle: gObj ? gObj.title : '',
            goalColor: gObj ? (gObj.color || '#3867e8') : '#94a3b8',
            goalYear: gObj ? gObj.year : ''
          };
        });

        return sendJSON(res, 200, {
          ok: true,
          me,
          people,
          goals: snap.goals || [],
          items: list,
          totalCount: list.length,
          doneCount: list.filter(x => !!x.isDone).length
        });
      }

      if (p === '/api/weekly-plans/assign' && req.method === 'POST') {
        if (!isAdmin) {
          return sendJSON(res, 403, { error: '과제 지정 및 작성 요청은 PL만 할 수 있습니다.' });
        }
        const b = await readBody(req);
        try {
          const plan = dbRepo.createWeeklyPlan({
            memberName: b.memberName,
            planDate: b.planDate,
            title: b.title,
            goalId: b.goalId || null,
            isDone: false,
            resultNote: '',
            planHtml: '',
            resultHtml: '',
            assignedBy: me,
            requestNote: String(b.requestNote || '').trim()
          });
          dbRepo.recordActivity(me, 'ASSIGN', 'weekly_plan', plan.id, `${me} -> ${plan.memberName} ${plan.planDate} 과제 지정 및 작성 요청: ${plan.title}`);
          if (plan.memberName !== me) {
            dbRepo.createNotification({
              recipient: plan.memberName,
              sender: me,
              kind: 'assign',
              title: `${me} PL이 주간 과제를 지정했습니다`,
              message: plan.requestNote ? `${plan.title} — ${plan.requestNote}` : plan.title,
              targetMember: plan.memberName,
              targetDate: plan.planDate,
              targetPlanId: plan.id
            });
          }
          return sendJSON(res, 200, { ok: true, plan });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      if (p === '/api/weekly-plans' && req.method === 'POST') {
        const b = await readBody(req);
        const memberName = String(b.memberName || me).trim();
        if (memberName !== me) {
          return sendJSON(res, 403, { error: '주간업무 계획은 본인 항목만 작성할 수 있습니다.' });
        }
        try {
          const plan = dbRepo.createWeeklyPlan({
            memberName,
            planDate: b.planDate,
            title: b.title,
            goalId: b.goalId || null,
            isDone: !!b.isDone,
            resultNote: b.resultNote,
            planHtml: b.planHtml || '',
            resultHtml: b.resultHtml || ''
          });
          dbRepo.recordActivity(me, 'CREATE', 'weekly_plan', plan.id, `${plan.memberName} ${plan.planDate} 주간업무 등록: ${plan.title}`);
          return sendJSON(res, 200, { ok: true, plan });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      const wpCommentDelMatch = /^\/api\/weekly-plans\/comments\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (wpCommentDelMatch && req.method === 'DELETE') {
        const cid = wpCommentDelMatch[1];
        const comment = dbRepo.getWeeklyPlanCommentById(cid);
        if (!comment) return sendJSON(res, 404, { error: '댓글을 찾을 수 없습니다.' });
        if (comment.author !== me && !isAdmin) {
          return sendJSON(res, 403, { error: '댓글은 작성자 본인 또는 PL만 삭제할 수 있습니다.' });
        }
        dbRepo.deleteWeeklyPlanComment(cid);
        dbRepo.recordActivity(me, 'DELETE', 'weekly_plan_comment', cid, `${me} 주간업무 댓글 삭제`);
        return sendJSON(res, 200, { ok: true });
      }

      const wpCommentsMatch = /^\/api\/weekly-plans\/([a-zA-Z0-9_-]+)\/comments$/.exec(p);
      if (wpCommentsMatch && (req.method === 'GET' || req.method === 'POST')) {
        const planId = wpCommentsMatch[1];
        const curPlan = dbRepo.getWeeklyPlanById(planId);
        if (!curPlan) return sendJSON(res, 404, { error: '주간업무 계획 항목을 찾을 수 없습니다.' });
        if (req.method === 'GET') {
          return sendJSON(res, 200, { ok: true, comments: dbRepo.listWeeklyPlanComments(planId) });
        }
        const b = await readBody(req);
        try {
          const existingComments = dbRepo.listWeeklyPlanComments(planId);
          const comment = dbRepo.createWeeklyPlanComment({ planId, author: me, content: b.content });
          dbRepo.recordActivity(me, 'CREATE', 'weekly_plan_comment', comment.id, `${me} -> ${curPlan.memberName} 주간업무 댓글 작성: ${curPlan.title}`);
          const recipients = new Set();
          if (curPlan.memberName && curPlan.memberName !== me) recipients.add(curPlan.memberName);
          if (curPlan.assignedBy && curPlan.assignedBy !== me) recipients.add(curPlan.assignedBy);
          existingComments.forEach(c => {
            if (c.author && c.author !== me) recipients.add(c.author);
          });
          recipients.forEach(rcp => {
            dbRepo.createNotification({
              recipient: rcp,
              sender: me,
              kind: 'comment',
              title: `${me}님이 주간업무에 글을 남겼습니다`,
              message: `[${curPlan.title}] ${comment.content}`,
              targetMember: curPlan.memberName,
              targetDate: curPlan.planDate,
              targetPlanId: curPlan.id
            });
          });
          return sendJSON(res, 200, { ok: true, comment, notifiedCount: recipients.size });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      if (p === '/api/notifications' && req.method === 'GET') {
        const list = dbRepo.listNotifications(me, 40);
        return sendJSON(res, 200, { ok: true, ...list });
      }

      if (p === '/api/notifications/read-all' && req.method === 'POST') {
        return sendJSON(res, 200, dbRepo.markAllNotificationsRead(me));
      }

      const notifReadMatch = /^\/api\/notifications\/([a-zA-Z0-9_-]+)\/read$/.exec(p);
      if (notifReadMatch && req.method === 'POST') {
        const result = dbRepo.markNotificationRead(notifReadMatch[1], me);
        return sendJSON(res, 200, { ok: true, ...result });
      }

      const wpMatch = /^\/api\/weekly-plans\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (wpMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
        const id = wpMatch[1];
        const cur = dbRepo.getWeeklyPlanById(id);
        if (!cur) return sendJSON(res, 404, { error: '주간업무 계획 항목을 찾을 수 없습니다.' });
        const canPlCancelUnstarted = req.method === 'DELETE' && isAdmin && cur.assignedBy === me &&
          !cur.isDone && !cur.planHtml && !cur.resultHtml && !cur.resultNote;
        if (cur.memberName !== me && !canPlCancelUnstarted) {
          return sendJSON(res, 403, { error: '주간업무 계획은 본인 항목만 수정/삭제할 수 있습니다.' });
        }
        if (req.method === 'DELETE') {
          dbRepo.deleteWeeklyPlan(id);
          const logMsg = cur.memberName !== me
            ? `${me} PL 지정 요청 취소 (${cur.memberName} ${cur.planDate}): ${cur.title}`
            : `${cur.memberName} ${cur.planDate} 주간업무 삭제: ${cur.title}`;
          dbRepo.recordActivity(me, 'DELETE', 'weekly_plan', id, logMsg);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        try {
          const plan = dbRepo.updateWeeklyPlan(id, b);
          dbRepo.recordActivity(me, 'UPDATE', 'weekly_plan', id, `${plan.memberName} ${plan.planDate} 주간업무 ${plan.isDone ? '완료' : '진행'}: ${plan.title}`);
          return sendJSON(res, 200, { ok: true, plan });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      // 기술역량 (분기별 이력 · 전분기 비교 · 분기 마감)
      if (p === '/api/competency' && req.method === 'GET') {
        const snap = dbRepo.getSnapshot();
        const reqQ = url.searchParams.get('quarter') || '';
        const quarter = core.isValidQuarterStr(reqQ) ? reqQ.trim() : core.getQuarterStr();
        const qData = dbRepo.getCompetencyQuarterData(quarter);
        const prevQuarter = core.prevQuarterStr(quarter);
        const prevData = dbRepo.getCompetencyQuarterData(prevQuarter);
        const storedQuarters = dbRepo.listStoredCompetencyQuarters();
        const quarters = core.listQuarterOptions(undefined, storedQuarters);

        // 저장된 모든 분기에 대한 개인별 종합 점수 추이 계산
        const calcAvg6 = arr => {
          const vals = (arr || []).map(Number).filter(v => v > 0);
          return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
        };
        const calcCombinedForQuarter = (qObj, personName) => {
          const sArr = (qObj.self && qObj.self[personName]) || [];
          const sMean = calcAvg6(sArr);
          const maskedPeers = core.maskPeerVotes(qObj.peer || [], me).filter(v => v.target === personName && !v.isMine);
          const pMeans = core.SKILL_NAMES.map((_, i) => {
            const vs = maskedPeers.map(x => Number((x.scores && x.scores[i]) || 0)).filter(v => v > 0);
            return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
          });
          const pMean = calcAvg6(pMeans);
          const combined = (sMean && pMean) ? (sMean + pMean) / 2 : (sMean || pMean || 0);
          return {
            combined: combined ? Math.round(combined * 100) / 100 : 0,
            selfAvg: sMean ? Math.round(sMean * 100) / 100 : 0,
            peerAvg: pMean ? Math.round(pMean * 100) / 100 : 0
          };
        };

        const historyQuarters = Array.from(new Set([...storedQuarters, quarter])).sort();
        const qCache = {};
        historyQuarters.forEach(hq => {
          qCache[hq] = hq === quarter ? qData : (hq === prevQuarter ? prevData : dbRepo.getCompetencyQuarterData(hq));
        });
        const quarterHistory = {};
        people.forEach(name => {
          quarterHistory[name] = historyQuarters.map(hq => ({
            quarter: hq,
            isLocked: !!(qCache[hq].lock && qCache[hq].lock.isLocked),
            ...calcCombinedForQuarter(qCache[hq], name)
          }));
        });

        return sendJSON(res, 200, {
          me,
          admin,
          isAdmin,
          people,
          quarter,
          prevQuarter,
          quarters,
          lock: qData.lock,
          profiles: snap.profiles,
          self: qData.self,
          peer: core.maskPeerVotes(qData.peer, me),
          prevSelf: prevData.self,
          prevPeer: core.maskPeerVotes(prevData.peer, me),
          quarterHistory
        });
      }

      if (p === '/api/competency/eval' && req.method === 'POST') {
        const b = await readBody(req);
        const quarter = core.isValidQuarterStr(b.quarter) ? String(b.quarter).trim() : core.getQuarterStr();
        const lockInfo = dbRepo.getCompetencyQuarterLock(quarter);
        if (lockInfo.isLocked) {
          return sendJSON(res, 403, { error: `${quarter} 분기는 마감(확정)되어 수정할 수 없습니다.` });
        }
        if (b.type === 'self') {
          try {
            dbRepo.saveSelfEval(me, b.scores, quarter);
            dbRepo.recordActivity(me, 'UPDATE', 'competency_self', me, `${me} ${quarter} 자기평가 저장`);
            return sendJSON(res, 200, { ok: true, quarter });
          } catch (err) {
            return sendJSON(res, 400, { error: err.message });
          }
        }
        if (b.type === 'peer') {
          if (!people.includes(b.target)) return sendJSON(res, 400, { error: '유효하지 않은 평가 대상입니다.' });
          try {
            dbRepo.savePeerEval(me, b.target, b.scores, quarter);
            dbRepo.recordActivity(me, 'UPDATE', 'competency_peer', b.target, `${me} → ${b.target} ${quarter} 동료평가 저장`);
            return sendJSON(res, 200, { ok: true, quarter });
          } catch (err) {
            return sendJSON(res, 400, { error: err.message });
          }
        }
        return sendJSON(res, 400, { error: '평가 유형이 올바르지 않습니다. (self/peer)' });
      }

      if (p === '/api/competency/quarter-lock' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: '분기 마감/해제는 PL만 실행할 수 있습니다.' });
        const b = await readBody(req);
        if (!core.isValidQuarterStr(b.quarter)) return sendJSON(res, 400, { error: '유효하지 않은 분기 형식입니다. (예: 2027-Q1)' });
        const lock = dbRepo.setCompetencyQuarterLock(b.quarter, !!b.locked, me);
        dbRepo.recordActivity(me, 'UPDATE', 'competency_quarters', lock.quarter, `${lock.quarter} 기술역량 평가 ${lock.isLocked ? '마감(확정)' : '마감 해제'}`);
        return sendJSON(res, 200, { ok: true, lock });
      }

      if (p === '/api/competency/profile' && req.method === 'PUT') {
        const b = await readBody(req);
        const targetName = String(b.name || me);
        if (!isAdmin && targetName !== me) return sendJSON(res, 403, { error: '본인 또는 PL만 프로필을 수정할 수 있습니다.' });
        if (!people.includes(targetName)) return sendJSON(res, 404, { error: '구성원을 찾을 수 없습니다.' });
        dbRepo.saveProfile(targetName, b.profile);
        dbRepo.recordActivity(me, 'UPDATE', 'profile', targetName, `${targetName} 역량 프로필 수정`);
        return sendJSON(res, 200, { ok: true });
      }

      // 성과 평가 (분기 · 연말 종합, PL 전용)
      if (p === '/api/performance' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: '성과 평가는 PL만 조회할 수 있습니다.' });
        const rawQ = String(url.searchParams.get('quarter') || core.getQuarterStr()).trim();
        const isAnnual = /^(\d{4})-ALL$/.test(rawQ);
        const targetQuarter = isAnnual || core.isValidQuarterStr(rawQ) ? rawQ : core.getQuarterStr();
        const weights = dbRepo.getPerformanceWeights();
        const snap = dbRepo.getSnapshot();
        const today = core.todayISO();
        const round1 = n => Math.round((Number(n) || 0) * 10) / 10;
        const avgNum = arr => {
          const vals = (arr || []).map(Number).filter(v => !Number.isNaN(v));
          return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
        };
        const gradeOf = score => (score >= 90 ? 'S' : score >= 80 ? 'A' : score >= 70 ? 'B' : 'C');

        const quarterRange = qStr => {
          const m = /^(\d{4})-Q([1-4])$/.exec(qStr);
          const yr = Number(m[1]);
          const qn = Number(m[2]);
          const sm = String((qn - 1) * 3 + 1).padStart(2, '0');
          const em = String(qn * 3).padStart(2, '0');
          const endDay = qn === 1 ? '31' : (qn === 2 ? '30' : (qn === 3 ? '30' : '31'));
          return { start: `${yr}-${sm}-01`, end: `${yr}-${em}-${endDay}`, year: yr };
        };

        const countExpectedWeekdays = (startIso, endIso) => {
          const capEnd = endIso < today ? endIso : today;
          if (capEnd < startIso) return 0;
          let cnt = 0;
          let cur = startIso;
          let guard = 0;
          while (cur <= capEnd && guard < 120) {
            const parts = cur.split('-').map(Number);
            const dow = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
            if (dow >= 1 && dow <= 5 && !core.getHolidayName(cur)) cnt += 1;
            cur = core.addDaysISO(cur, 1);
            guard += 1;
          }
          return cnt;
        };

        const computeSingleQuarter = qStr => {
          const range = quarterRange(qStr);
          const qComp = dbRepo.getCompetencyQuarterData(qStr);
          const reviews = dbRepo.listPerformanceReviews(qStr);
          const revMap = new Map(reviews.map(r => [r.memberName, r]));
          const expWeekdays = countExpectedWeekdays(range.start, range.end);
          const elapsedWeeks = expWeekdays > 0 ? Math.max(1, Math.min(13, Math.ceil(expWeekdays / 5))) : 13;
          const wSum = Math.max(1, weights.goal + weights.exec + weights.comp + weights.work);

          const rows = people.map(name => {
            // 1) 27년 목표 · A-Cost 기여
            const owned = (snap.tasks || []).filter(t => t.owner === name);
            const doneOwned = owned.filter(t => t.status === '완료');
            const targetHc = owned.reduce((s, t) => s + (Number(t.headcountTarget) || 0), 0);
            const doneHc = doneOwned.reduce((s, t) => s + (Number(t.headcountTarget) || 0), 0);
            let goalScore = 0;
            if (owned.length > 0) {
              const taskPct = (doneOwned.length / owned.length) * 100;
              if (targetHc > 0) {
                const hcPct = (doneHc / targetHc) * 100;
                goalScore = round1(taskPct * 0.6 + hcPct * 0.4);
              } else {
                goalScore = round1(taskPct);
              }
            }
            const goalDetail = owned.length
              ? `완료 ${doneOwned.length}/${owned.length}건 · 저감 ${round1(doneHc)}/${round1(targetHc)}명`
              : '담당 과제 없음';

            // 2) 주간 실행력
            const qPlans = (snap.weeklyPlans || []).filter(
              wp => wp.memberName === name && wp.planDate >= range.start && wp.planDate <= range.end
            );
            const donePlans = qPlans.filter(wp => wp.isDone).length;
            const writtenWeeks = new Set(qPlans.map(wp => core.mondayOf(wp.planDate))).size;
            let execScore = 0;
            if (qPlans.length > 0) {
              const doneRate = (donePlans / qPlans.length) * 100;
              const writeRate = Math.min(100, (writtenWeeks / elapsedWeeks) * 100);
              execScore = round1(doneRate * 0.7 + writeRate * 0.3);
            }
            const execDetail = qPlans.length
              ? `완료 ${donePlans}/${qPlans.length}건 (${Math.round(donePlans / qPlans.length * 100)}%) · ${writtenWeeks}주`
              : '주간 기록 없음';

            // 3) 분기 기술역량 · 자격
            const sArr = (qComp.self && qComp.self[name]) || [];
            const selfAvg = sArr.length ? avgNum(sArr) : 0;
            const peerVotes = (qComp.peer || []).filter(x => x.target === name);
            const peerAvg = peerVotes.length
              ? avgNum(core.SKILL_NAMES.map((_, i) => avgNum(peerVotes.map(v => v.scores[i]))))
              : 0;
            const combined = selfAvg && peerAvg ? (selfAvg + peerAvg) / 2 : (selfAvg || peerAvg || 0);
            const prof = (snap.profiles && snap.profiles[name]) || {};
            const off = (prof && prof.official) || {};
            const certCount = [off.ax, off.mas, off.sixSigma].filter(v => v && v !== '없음').length;
            const certBonus = Math.min(10, certCount * 3.5);
            const compScore = (combined > 0 || certCount > 0)
              ? round1(Math.min(100, (combined / 5) * 90 + certBonus))
              : 0;
            const compDetail = `역량 ${combined ? combined.toFixed(2) : '-'}/5 · 자격 ${certCount}건`;

            // 4) 근무 성실도
            const qSch = (snap.workSchedules || []).filter(
              sc => sc.memberName === name && sc.workDate >= range.start && sc.workDate <= range.end
            );
            const totalHours = qSch.reduce((s, sc) => s + (Number(sc.workHours) || 0), 0);
            const baseDays = expWeekdays > 0 ? expWeekdays : qSch.length;
            const workScore = qSch.length > 0
              ? round1(Math.min(100, (totalHours / Math.max(8, baseDays * 8)) * 100))
              : 0;
            const workDetail = qSch.length ? `${round1(totalHours)}h / ${qSch.length}일` : '근무 기록 없음';

            const autoScore = round1(
              (goalScore * weights.goal + execScore * weights.exec + compScore * weights.comp + workScore * weights.work) / wSum
            );
            const saved = revMap.get(name);
            const plAdjust = saved ? saved.plAdjust : 0;
            const plComment = saved ? saved.plComment : '';
            const isFinalized = saved ? saved.isFinalized : false;
            const finalScore = round1(Math.max(0, Math.min(100, autoScore + plAdjust)));

            return {
              memberName: name,
              goalScore,
              goalDetail,
              execScore,
              execDetail,
              compScore,
              compDetail,
              workScore,
              workDetail,
              autoScore,
              plAdjust,
              plComment,
              finalScore,
              grade: gradeOf(finalScore),
              isFinalized,
              hasData: qPlans.length > 0 || qSch.length > 0 || combined > 0 || isFinalized || plAdjust !== 0
            };
          });

          const isFinalized = rows.length > 0 && rows.every(r => r.isFinalized);
          return { rows, isFinalized };
        };

        const qSet = new Set(['2026-Q4', '2027-Q1', '2027-Q2', '2027-Q3', '2027-Q4', core.getQuarterStr()]);
        dbRepo.listPerformanceReviews().forEach(r => { if (core.isValidQuarterStr(r.quarter)) qSet.add(r.quarter); });
        const quarters = Array.from(qSet).filter(core.isValidQuarterStr).sort();
        const years = Array.from(new Set(quarters.map(q => q.slice(0, 4)))).sort();

        if (isAnnual) {
          const yr = targetQuarter.slice(0, 4);
          const qKeys = ['Q1', 'Q2', 'Q3', 'Q4'];
          const qResults = qKeys.map(qk => ({ key: qk, ...computeSingleQuarter(`${yr}-${qk}`) }));
          const rows = people.map(name => {
            const perQ = {};
            const activeScores = [];
            const activeAuto = [];
            qResults.forEach(qr => {
              const row = qr.rows.find(r => r.memberName === name);
              perQ[qr.key] = row && row.hasData ? row.finalScore : null;
              if (row && row.hasData) {
                activeScores.push(row.finalScore);
                activeAuto.push(row.autoScore);
              }
            });
            const finalScore = activeScores.length ? round1(avgNum(activeScores)) : 0;
            const autoScore = activeAuto.length ? round1(avgNum(activeAuto)) : 0;
            return {
              memberName: name,
              quarterScores: perQ,
              countedQuarters: activeScores.length,
              autoScore,
              finalScore,
              grade: activeScores.length ? gradeOf(finalScore) : '-'
            };
          });
          return sendJSON(res, 200, {
            quarter: targetQuarter,
            isAnnual: true,
            year: yr,
            quarters,
            years,
            weights,
            rows,
            isFinalized: false
          });
        }

        const single = computeSingleQuarter(targetQuarter);
        return sendJSON(res, 200, {
          quarter: targetQuarter,
          isAnnual: false,
          year: targetQuarter.slice(0, 4),
          quarters,
          years,
          weights,
          rows: single.rows,
          isFinalized: single.isFinalized
        });
      }

      if (p === '/api/performance/save' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: '성과 평가 저장은 PL만 실행할 수 있습니다.' });
        const b = await readBody(req);
        try {
          let nextWeights = dbRepo.getPerformanceWeights();
          if (b.weights && typeof b.weights === 'object') {
            nextWeights = dbRepo.savePerformanceWeights(b.weights);
          }
          if (b.quarter && core.isValidQuarterStr(b.quarter) && Array.isArray(b.entries)) {
            dbRepo.savePerformanceReviews(b.quarter, b.entries, b.finalize, me);
            const actionLabel = b.finalize === true ? '확정(마감)' : (b.finalize === false ? '확정 해제' : '임시 저장');
            dbRepo.recordActivity(me, 'UPDATE', 'performance', b.quarter, `${b.quarter} 성과 평가 ${actionLabel}`);
          } else if (b.weights) {
            dbRepo.recordActivity(me, 'UPDATE', 'performance_weights', 'weights', `성과 평가 가중치 변경 (${nextWeights.goal}/${nextWeights.exec}/${nextWeights.comp}/${nextWeights.work})`);
          }
          return sendJSON(res, 200, { ok: true, weights: nextWeights });
        } catch (err) {
          return sendJSON(res, 400, { error: err.message });
        }
      }

      // DB 저장 현황 및 최근 기록 이력 / 라이브 DB 내려받기 / 업무 데이터 초기화
      if (p === '/api/db-info' && req.method === 'GET') {
        const addr = server.address();
        const activePort = (addr && typeof addr === 'object' && addr.port) ? addr.port : port;
        return sendJSON(res, 200, {
          ...dbRepo.getDbStats(),
          localUrl: `http://127.0.0.1:${activePort}`,
          lanUrls: getLanUrls(activePort)
        });
      }

      if (p === '/api/admin/clear-business-data' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 업무 데이터를 초기화할 수 있습니다.' });
        dbRepo.clearBusinessData();
        dbRepo.recordActivity(me, 'RESET', 'workspace', 'all', 'PL이 업무 데이터 전체 초기화(구성원·계정 유지)');
        logger.info(`PL(${me})이 업무 데이터 전체를 초기화했습니다.`);
        return sendJSON(res, 200, { ok: true });
      }

      if (p === '/api/admin/seed-sample-data' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 예시 데이터를 생성할 수 있습니다.' });
        dbRepo.seedSampleData();
        dbRepo.recordActivity(me, 'SEED', 'workspace', 'all', 'PL이 기본 예시 데이터(6인·목표·과제·일지·근무계획) 채움');
        logger.info(`PL(${me})이 예시 데이터를 생성했습니다.`);
        return sendJSON(res, 200, { ok: true });
      }

      if (p === '/api/db-download' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 SQLite DB 파일을 내려받을 수 있습니다.' });
        const buf = dbRepo.exportLiveDbBuffer();
        const fname = `smartwork_${core.todayISO()}.db`;
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${fname}"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(buf);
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
        dbRepo.recordActivity(me, 'RESTORE', 'database', '', '백업 JSON으로부터 DB 복원');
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
        dbRepo.recordActivity(me, 'ADMIN_ACCOUNT', 'account', b.name, `PL이 계정(${b.name}) 비밀번호 설정/초기화`);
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
          dbRepo.recordActivity(me, 'CREATE', 'member', name, `파트원 추가: ${name}`);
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
          dbRepo.recordActivity(me, 'RENAME', 'member', newName, `파트원 이름 변경: ${oldName} -> ${newName}`);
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
          dbRepo.recordActivity(me, 'DEACTIVATE', 'member', name, `파트원 명단 제외: ${name}`);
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

function checkTcpBindFree(port, host, ignoreUnsupported) {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', err => {
      if (ignoreUnsupported && (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT' || err.code === 'EACCES')) {
        return resolve(true);
      }
      resolve(false);
    });
    probe.listen({ port, host, exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

async function isPortFreeOn(port, host) {
  const ipv4Ok = await checkTcpBindFree(port, host || DEFAULT_HOST, false);
  if (!ipv4Ok) return false;
  const ipv6Ok = await checkTcpBindFree(port, '::1', true);
  return ipv6Ok;
}

async function findAvailablePort(preferredPort, host, maxSteps) {
  const base = Number(preferredPort) > 0 ? Math.floor(Number(preferredPort)) : DEFAULT_PORT;
  const limit = Number(maxSteps) > 0 ? Math.floor(Number(maxSteps)) : 20;
  for (let offset = 0; offset <= limit; offset++) {
    const candidate = base + offset;
    if (await isPortFreeOn(candidate, host)) {
      return candidate;
    }
  }
  throw new Error(`${base} ~ ${base + limit} 범위의 포트를 모두 사용 중입니다.`);
}

function openBrowser(url, logger) {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch (e) {
    if (logger) logger.warning('브라우저 자동 열기 실패', e);
  }
}

if (require.main === module) {
  const appServer = createAppServer();
  const { server, port, host, logger, dataDir, DB_FILE } = appServer;
  const PID_FILE = path.join(dataDir, 'server.pid');
  const shouldOpenBrowser = process.argv.includes('--open');

  function removePidFile() {
    try {
      if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    } catch (e) { /* 정리 무시 */ }
  }

  server.on('error', err => {
    logger.error(`서버 시작 오류 (포트 ${port})`, err);
    removePidFile();
    process.exit(1);
  });

  function shutdown(signal) {
    logger.info(`${signal} 신호를 수신해 DB와 서버를 안전하게 종료합니다.`);
    removePidFile();
    appServer.close().then(() => process.exit(0));
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('exit', removePidFile);

  (async () => {
    const actualPort = await findAvailablePort(port, host, 20);
    if (actualPort !== port) {
      logger.warning(`포트 ${port}이(가) 다른 프로그램에서 사용 중이어서 ${actualPort} 포트로 자동 전환했습니다.`);
    }

    server.listen(actualPort, host, () => {
      try {
        fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
      } catch (e) {
        logger.warning('server.pid 기록 실패', e);
      }
      const localUrl = `http://127.0.0.1:${actualPort}`;
      logger.info('==============================================');
      logger.info(' 검사기술팀 검사운영 파트 업무관리 서버 실행 중 (SQLite DB)');
      logger.info('==============================================');
      logger.info(' 내 PC에서 접속:      ' + localUrl + ' (또는 http://localhost:' + actualPort + ')');
      const nets = os.networkInterfaces();
      Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal)
        .forEach(n => logger.info(' 동료 PC에서 접속:    http://' + n.address + ':' + actualPort));
      logger.info(' 종료하려면 stop.bat 또는 이 창에서 Ctrl+C 를 누르세요.');
      logger.info(' SQLite DB 파일: ' + DB_FILE);
      if (shouldOpenBrowser) openBrowser(localUrl, logger);
    });
  })().catch(err => {
    logger.error('사용 가능한 포트를 찾지 못해 서버를 시작할 수 없습니다.', err);
    process.exit(1);
  });
}

module.exports = { createAppServer, loadDotEnv, createLogger, findAvailablePort, isPortFreeOn };
