// 검사기술팀 검사운영 파트 업무관리 서버 (외부 패키지 없음, Node.js 내장 모듈만 사용)
// 실행: node server.js [포트]   (기본 3000)
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const core = require('./assets/core');

// ===== 상수 정의 =====
const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_SESSION_HOURS = 12;
const DEFAULT_MAX_UPLOAD_MB = 5;
const MIN_PASSWORD_LEN = 4;
const MAX_JSON_BODY_BYTES = 5 * 1024 * 1024;
const BASE64_OVERHEAD_FACTOR = 2.4;
const SESSION_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;
const BACKUP_ROTATION_COUNT = 3;
const DEFAULT_DAILY_BACKUP_DAYS = 30;
const DAILY_BACKUP_FILE_RE = /^data_(\d{4}-\d{2}-\d{2})\.json$/;
const RENAME_RETRY_DELAY_MS = 20;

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
  'app.js': 'application/javascript; charset=utf-8'
};

/**
 * .env 파일에서 환경변수를 파싱한다(외부 dotenv 미사용).
 * 이미 설정된 process.env 값은 덮어쓰지 않는다.
 * @param {string} envPath
 */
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
    // 로거 초기화 전이므로 표준 에러로만 알림
    process.stderr.write('[ENV WARNING] .env 파일을 읽지 못했습니다: ' + e.message + '\n');
  }
}

/**
 * 구조화된 서버 로거를 생성한다.
 * @param {string} name
 * @param {string} [minLevel]
 */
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

/**
 * 문자열의 SHA-256 hex 다이제스트를 반환한다.
 * @param {string} value
 * @returns {string}
 */
function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

/**
 * 로컬 선택 치환 테이블(rename-map.json)과 내장 해시 맵을 결합한 이름 변환 함수를 생성한다.
 * @param {string} baseDir
 * @param {object} logger
 */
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
    const h = sha256Hex(str);
    return HASH_RENAME_MAP[h] || null;
  };
}

/**
 * JSON 응답을 공통 보안 헤더와 함께 전송한다.
 * @param {http.ServerResponse} res
 * @param {number} code
 * @param {object} obj
 * @param {string} [downloadName]
 */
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

/**
 * 요청 본문(JSON)을 제한 크기 내에서 안전하게 파싱한다.
 * @param {http.IncomingMessage} req
 * @param {number} [limit]
 * @returns {Promise<object>}
 */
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

/**
 * 설정 기반 HTTP 서버 인스턴스와 제어 메서드를 생성한다.
 * @param {object} [options]
 */
function createAppServer(options) {
  const opts = options || {};
  const rootDir = opts.rootDir || __dirname;
  loadDotEnv(path.join(rootDir, '.env'));

  const dataDir = opts.dataDir || process.env.DATA_DIR || rootDir;
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.argv[2] || process.env.PORT || DEFAULT_PORT);
  const host = opts.host || process.env.HOST || DEFAULT_HOST;
  const sessionHours = Number(opts.sessionHours || process.env.SESSION_HOURS || DEFAULT_SESSION_HOURS);
  const sessionMs = (sessionHours > 0 ? sessionHours : DEFAULT_SESSION_HOURS) * 60 * 60 * 1000;
  const maxUploadMb = Number(opts.maxUploadMb || process.env.MAX_UPLOAD_MB || DEFAULT_MAX_UPLOAD_MB);
  const maxUploadBytes = (maxUploadMb > 0 ? maxUploadMb : DEFAULT_MAX_UPLOAD_MB) * 1024 * 1024;
  const dailyBackupDays = Number(opts.dailyBackupDays || process.env.DAILY_BACKUP_DAYS || DEFAULT_DAILY_BACKUP_DAYS);
  const keepDailyDays = dailyBackupDays > 0 ? Math.floor(dailyBackupDays) : DEFAULT_DAILY_BACKUP_DAYS;
  const logLevel = opts.logLevel || process.env.LOG_LEVEL || 'INFO';

  const logger = createLogger('server', logLevel);
  const DATA_FILE = path.join(dataDir, 'data.json');
  const UPLOAD_DIR = path.join(dataDir, 'uploads');
  const BACKUP_DIR = path.join(dataDir, 'backups');
  const INDEX_FILE = path.join(rootDir, 'index.html');
  const ASSETS_DIR = path.join(rootDir, 'assets');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const resolveLegacyName = createNameResolver(rootDir, logger);
  let store;

  /**
   * 임시 파일 기록 + .bak1~.bak3 회전 + 원자적 교체로 데이터를 저장한다.
   */
  function saveStore() {
    const tmp = DATA_FILE + '.tmp';
    const serialized = JSON.stringify(store, null, 2);
    fs.writeFileSync(tmp, serialized, 'utf8');

    for (let i = BACKUP_ROTATION_COUNT - 1; i >= 1; i--) {
      const src = `${DATA_FILE}.bak${i}`;
      const dst = `${DATA_FILE}.bak${i + 1}`;
      try {
        if (fs.existsSync(src)) fs.copyFileSync(src, dst);
      } catch (e) {
        logger.warning(`백업 회전 실패 (${src} -> ${dst})`, e);
      }
    }
    try {
      if (fs.existsSync(DATA_FILE)) fs.copyFileSync(DATA_FILE, `${DATA_FILE}.bak1`);
    } catch (e) {
      logger.warning('백업 파일(.bak1) 생성 실패', e);
    }

    try {
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) {
      // Windows 환경에서 파일 잠금(EPERM/EBUSY) 시 짧은 대기 후 copyFile 폴백
      if (e && (e.code === 'EPERM' || e.code === 'EBUSY')) {
        const until = Date.now() + RENAME_RETRY_DELAY_MS;
        while (Date.now() < until) { /* 짧은 동기 대기 */ }
        try {
          fs.renameSync(tmp, DATA_FILE);
        } catch (e2) {
          fs.copyFileSync(tmp, DATA_FILE);
          try { fs.unlinkSync(tmp); } catch (ignore) { /* 정리 무시 */ }
          logger.warning('renameSync 잠금으로 copyFile 폴백으로 저장 완료', e2);
        }
      } else {
        throw e;
      }
    }
    ensureDailyBackup();
  }

  /**
   * 당일 일별 백업 스냅샷(backups/data_YYYY-MM-DD.json)이 없으면 생성하고 보관 일수를 초과한 백업을 정리한다.
   */
  function ensureDailyBackup() {
    try {
      const todayFile = `data_${core.todayISO()}.json`;
      const todayPath = path.join(BACKUP_DIR, todayFile);
      if (!fs.existsSync(todayPath) && fs.existsSync(DATA_FILE)) {
        fs.copyFileSync(DATA_FILE, todayPath);
      }
      const files = fs.readdirSync(BACKUP_DIR)
        .filter(f => DAILY_BACKUP_FILE_RE.test(f))
        .sort();
      while (files.length > keepDailyDays) {
        const oldest = files.shift();
        try {
          fs.unlinkSync(path.join(BACKUP_DIR, oldest));
        } catch (delErr) {
          logger.warning(`오래된 일별 백업 삭제 실패: ${oldest}`, delErr);
        }
      }
    } catch (e) {
      logger.warning('일별 자동 백업 처리 실패', e);
    }
  }

  function loadStore() {
    try {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      store = JSON.parse(raw);
      if (!store || !store.accounts || !store.app) throw new Error('데이터 형식이 올바르지 않습니다.');
      store.app = core.ensureAppShape(store.app);
      if (core.migrateNames(store, resolveLegacyName)) {
        store.app.members = [...new Set(store.app.members)];
        saveStore();
        logger.info('기존 데이터의 이름 표기를 최신 형식으로 마이그레이션했습니다.');
      }
    } catch (e) {
      if (e.code !== 'ENOENT') {
        logger.warning('기존 data.json 로드 실패로 초기 시드 데이터로 시작합니다.', e);
      }
      store = { accounts: {}, app: core.buildSeedApp() };
      saveStore();
    }
  }
  loadStore();

  // ===== 비밀번호 / 세션 / 로그인 보호 =====
  function hashPassword(pw, salt) {
    return crypto.scryptSync(String(pw), salt, 64).toString('hex');
  }

  function setAccount(name, pw) {
    const admin = core.getAdmin(store.app);
    const salt = crypto.randomBytes(16).toString('hex');
    store.accounts[name] = { salt, hash: hashPassword(pw, salt), role: name === admin ? 'admin' : 'member' };
    saveStore();
  }

  function checkPassword(name, pw) {
    const a = store.accounts[name];
    if (!a) return false;
    const h = Buffer.from(hashPassword(pw, a.salt), 'hex');
    const orig = Buffer.from(a.hash, 'hex');
    return h.length === orig.length && crypto.timingSafeEqual(h, orig);
  }

  const sessions = new Map(); // token -> { name, exp }
  const uploadedOwners = new Map(); // file -> owner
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

  function cleanupImages(files) {
    const used = new Set();
    store.app.planResults.forEach(e => (e.images || []).forEach(im => used.add(im.file)));
    (files || []).forEach(f => {
      if (f && !used.has(f)) {
        uploadedOwners.delete(f);
        try {
          const fp = path.join(UPLOAD_DIR, f);
          if (fs.existsSync(fp)) fs.unlinkSync(fp);
        } catch (e) {
          logger.warning('사용하지 않는 이미지 정리 실패: ' + f, e);
        }
      }
    });
  }

  function canAccessImage(me, file) {
    const admin = core.getAdmin(store.app);
    if (me === admin) return true;
    if (uploadedOwners.get(file) === me) return true;
    return store.app.planResults.some(
      e => e.owner === me && Array.isArray(e.images) && e.images.some(im => im.file === file)
    );
  }

  // ===== HTTP 핸들러 =====
  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch (e) {
      logger.warning('잘못된 요청 URL 수신: ' + req.url, e);
      return sendJSON(res, 400, { error: '잘못된 요청 URL입니다.' });
    }

    const p = url.pathname;
    const admin = core.getAdmin(store.app);
    const people = core.getPeople(store.app);

    try {
      // 정적 진입점 및 허용된 에셋 서빙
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

      // 인증 전 상태/초기화/로그인 API
      if (p === '/api/status' && req.method === 'GET') {
        return sendJSON(res, 200, {
          needsSetup: !store.accounts[admin],
          admin,
          members: core.getMembers(store.app),
          people
        });
      }

      if (p === '/api/setup' && req.method === 'POST') {
        if (store.accounts[admin]) return sendJSON(res, 403, { error: '이미 초기 설정이 완료됐습니다.' });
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
        if (!people.includes(b.name) || !store.accounts[b.name]) {
          recordLoginFailure(req, b.name);
          return sendJSON(res, 401, { error: '아직 계정이 만들어지지 않았습니다. PL에게 계정 생성을 요청하세요.' });
        }
        if (!checkPassword(b.name, b.password || '')) {
          recordLoginFailure(req, b.name);
          return sendJSON(res, 401, { error: '비밀번호가 올바르지 않습니다.' });
        }
        clearLoginFailure(req, b.name);
        logger.info(`로그인 성공: ${b.name}`);
        return sendJSON(res, 200, { token: newSession(b.name), name: b.name, role: store.accounts[b.name].role });
      }

      // ===== 이하 로그인 인증 필수 =====
      const me = sessionUser(req);
      if (!me) return sendJSON(res, 401, { error: '로그인이 필요하거나 세션이 만료되었습니다.' });
      const currentToken = bearerToken(req);
      const isAdmin = me === admin;

      if (p === '/api/logout' && req.method === 'POST') {
        sessions.delete(currentToken);
        return sendJSON(res, 200, { ok: true });
      }

      if (p === '/api/data' && req.method === 'GET') {
        return sendJSON(res, 200, { name: me, data: core.viewFor(store.app, me) });
      }

      if (p === '/api/data' && req.method === 'POST') {
        const b = await readBody(req);
        const r = core.mergeSubmit(store.app, me, b.data, b.deletedIds);
        if (r.error) return sendJSON(res, 403, { error: r.error });
        store.app = r.data;
        saveStore();
        return sendJSON(res, 200, { ok: true });
      }

      if (p === '/api/weekly' && req.method === 'GET') {
        return sendJSON(res, 200, core.weeklyReport(store.app, me, url.searchParams.get('start') || ''));
      }

      if (p === '/api/plan-summary' && req.method === 'GET') {
        return sendJSON(res, 200, core.planSummary(store.app, me, url.searchParams.get('start') || ''));
      }

      if (p === '/api/plan-results/carry-over' && req.method === 'POST') {
        const b = await readBody(req);
        const result = core.carryOver(
          store.app,
          me,
          b.toWeekStart || b.start || '',
          () => crypto.randomBytes(8).toString('hex')
        );
        if (result.carried) saveStore();
        return sendJSON(res, 200, result);
      }

      if (p === '/api/plan-results' && req.method === 'GET') {
        const start = core.mondayOf(url.searchParams.get('start') || '');
        const entries = core.prVisible(store.app, me, url.searchParams.get('owner') || '')
          .filter(e => e.weekStart === start)
          .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
        return sendJSON(res, 200, {
          start,
          end: core.addDaysISO(start, 6),
          me,
          isAdmin,
          people,
          categories: core.PR_CATEGORIES,
          entries
        });
      }

      if (p === '/api/plan-results' && req.method === 'POST') {
        const b = await readBody(req);
        const r = core.sanitizeEntry(b, me, null, {
          idGen: () => crypto.randomBytes(8).toString('hex'),
          imageExists: file => fs.existsSync(path.join(UPLOAD_DIR, file))
        });
        if (r.error) return sendJSON(res, 400, { error: r.error });
        store.app.planResults.push(r.entry);
        saveStore();
        return sendJSON(res, 200, { ok: true, entry: r.entry });
      }

      const achMatch = /^\/api\/plan-results\/([a-z0-9]+)\/achievement$/.exec(p);
      if (achMatch && req.method === 'POST') {
        const entry = store.app.planResults.find(e => e.id === achMatch[1]);
        if (!entry) return sendJSON(res, 404, { error: '항목을 찾을 수 없습니다.' });
        if (entry.owner !== me) return sendJSON(res, 403, { error: '본인 계획만 달성 체크할 수 있습니다.' });
        if (entry.type !== 'plan') return sendJSON(res, 400, { error: '계획 항목만 달성 체크할 수 있습니다.' });
        const b = await readBody(req);
        if (b.achievement !== null && !core.ACH_STATES.includes(b.achievement)) {
          return sendJSON(res, 400, { error: '달성 상태가 올바르지 않습니다. (done/partial/missed/null)' });
        }
        entry.achievement = b.achievement;
        entry.updatedAt = new Date().toISOString();
        saveStore();
        const stats = core.planStats(store.app.planResults.filter(e => e.owner === me && e.weekStart === entry.weekStart));
        return sendJSON(res, 200, { ok: true, entry, stats });
      }

      const prMatch = /^\/api\/plan-results\/([a-z0-9]+)$/.exec(p);
      if (prMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
        const idx = store.app.planResults.findIndex(e => e.id === prMatch[1]);
        if (idx < 0) return sendJSON(res, 404, { error: '항목을 찾을 수 없습니다.' });
        const cur = store.app.planResults[idx];
        if (cur.owner !== me) return sendJSON(res, 403, { error: '본인이 작성한 항목만 수정/삭제할 수 있습니다.' });
        const oldFiles = (cur.images || []).map(im => im.file);
        if (req.method === 'DELETE') {
          store.app.planResults.splice(idx, 1);
          saveStore();
          cleanupImages(oldFiles);
          return sendJSON(res, 200, { ok: true });
        }
        const b = await readBody(req);
        const r = core.sanitizeEntry(b, me, cur, {
          imageExists: file => fs.existsSync(path.join(UPLOAD_DIR, file))
        });
        if (r.error) return sendJSON(res, 400, { error: r.error });
        store.app.planResults[idx] = r.entry;
        saveStore();
        cleanupImages(oldFiles);
        return sendJSON(res, 200, { ok: true, entry: r.entry });
      }

      if (p === '/api/upload' && req.method === 'POST') {
        const b = await readBody(req, Math.ceil(maxUploadBytes * BASE64_OVERHEAD_FACTOR));
        const ext = core.IMAGE_EXT_BY_MIME[String(b.mime || '')];
        if (!ext) return sendJSON(res, 400, { error: '이미지 파일만 첨부할 수 있습니다. (png/jpg/gif/webp/bmp)' });
        const buf = Buffer.from(String(b.dataBase64 || ''), 'base64');
        if (!buf.length) return sendJSON(res, 400, { error: '이미지 데이터가 비어 있습니다.' });
        if (buf.length > maxUploadBytes) {
          return sendJSON(res, 400, { error: `이미지는 ${maxUploadMb}MB 이하만 첨부할 수 있습니다.` });
        }
        const file = crypto.randomBytes(12).toString('hex') + '.' + ext;
        fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
        uploadedOwners.set(file, me);
        return sendJSON(res, 200, {
          ok: true,
          file,
          name: String(b.name || file).slice(0, core.MAX_FILE_NAME_LEN),
          url: '/uploads/' + file
        });
      }

      const upMatch = /^\/uploads\/([a-z0-9]+\.(png|jpg|jpeg|gif|webp|bmp))$/.exec(p);
      if (upMatch && req.method === 'GET') {
        const file = upMatch[1];
        if (!canAccessImage(me, file)) {
          return sendJSON(res, 403, { error: '해당 이미지를 볼 수 있는 권한이 없습니다.' });
        }
        const fp = path.join(UPLOAD_DIR, file);
        if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '이미지를 찾을 수 없습니다.' });
        res.writeHead(200, {
          'Content-Type': core.MIME_BY_EXT[upMatch[2]],
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(fs.readFileSync(fp));
      }

      if (p === '/api/monthly' && req.method === 'GET') {
        const r = core.monthlyRollup(store.app, me, url.searchParams.get('month') || '', url.searchParams.get('quarter') || '');
        if (r.error) return sendJSON(res, 400, { error: r.error });
        return sendJSON(res, 200, r);
      }

      if (p === '/api/my-data' && req.method === 'GET') {
        const fname = 'smartwork_' + me.replace(/[()]/g, '') + '_' + core.todayISO().replace(/-/g, '') + '.json';
        return sendJSON(res, 200, core.myData(store.app, me), encodeURIComponent(fname));
      }

      if (p === '/api/backup' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 전체 백업을 받을 수 있습니다.' });
        return sendJSON(
          res,
          200,
          { type: 'smartwork-backup', version: 2, exportedAt: new Date().toISOString(), data: store.app },
          'smart-work-backup-' + core.todayISO() + '.json'
        );
      }

      if (p === '/api/backups' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 일별 백업 목록을 조회할 수 있습니다.' });
        const list = fs.readdirSync(BACKUP_DIR)
          .map(f => {
            const m = DAILY_BACKUP_FILE_RE.exec(f);
            if (!m) return null;
            const st = fs.statSync(path.join(BACKUP_DIR, f));
            return { file: f, date: m[1], size: st.size };
          })
          .filter(Boolean)
          .sort((a, b) => b.date.localeCompare(a.date));
        return sendJSON(res, 200, { backups: list, keepDays: keepDailyDays });
      }

      const dailyBakMatch = /^\/api\/backups\/(data_\d{4}-\d{2}-\d{2}\.json)$/.exec(p);
      if (dailyBakMatch && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 일별 백업을 내려받을 수 있습니다.' });
        const fname = dailyBakMatch[1];
        const fp = path.join(BACKUP_DIR, fname);
        if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '해당 날짜의 백업 파일을 찾을 수 없습니다.' });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="' + fname + '"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(fs.readFileSync(fp));
      }

      if (p === '/api/restore' && req.method === 'POST') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 백업을 복원할 수 있습니다.' });
        const b = await readBody(req, 20 * 1024 * 1024);
        const validated = core.validateBackupPayload(b);
        if (validated.error) return sendJSON(res, 400, { error: validated.error });

        // 복원 전 현재 data.json 선백업 생성
        try {
          if (fs.existsSync(DATA_FILE)) {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            fs.copyFileSync(DATA_FILE, `${DATA_FILE}.pre-restore-${stamp}`);
          }
        } catch (e) {
          logger.warning('복원 전 안전 백업 생성 실패', e);
        }
        store.app = validated.app;
        saveStore();
        logger.info(`PL(${me})이 백업 파일로부터 데이터를 복원했습니다.`);
        return sendJSON(res, 200, { ok: true, data: core.viewFor(store.app, me) });
      }

      if (p === '/api/accounts' && req.method === 'GET') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 계정을 관리할 수 있습니다.' });
        return sendJSON(res, 200, { accounts: people.map(n => ({ name: n, hasAccount: !!store.accounts[n] })) });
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
        if (people.includes(name)) return sendJSON(res, 400, { error: '이미 등록된 이름입니다.' });
        store.app.members.push(name);
        if (!store.app.profiles[name]) {
          store.app.profiles[name] = core.createDefaultProfile(role);
        }
        saveStore();
        logger.info(`PL(${me})이 파트원을 추가했습니다: ${name}`);
        return sendJSON(res, 200, { ok: true, members: core.getMembers(store.app), people: core.getPeople(store.app) });
      }

      if (p === '/api/members' && req.method === 'PUT') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const b = await readBody(req);
        const oldName = String(b.oldName || '').trim();
        const newName = String(b.newName || '').trim().slice(0, 40);
        if (!oldName || !newName) return sendJSON(res, 400, { error: '기존 이름과 새 이름을 모두 입력해 주세요.' });
        if (oldName === admin) return sendJSON(res, 400, { error: '관리자(PL) 이름은 여기서 변경할 수 없습니다.' });
        if (!store.app.members.includes(oldName)) return sendJSON(res, 404, { error: '대상 파트원을 찾을 수 없습니다.' });
        if (oldName !== newName && people.includes(newName)) return sendJSON(res, 400, { error: '이미 사용 중인 이름입니다.' });

        core.renamePersonInStore(store, oldName, newName);
        for (const info of sessions.values()) {
          if (info.name === oldName) info.name = newName;
        }
        saveStore();
        logger.info(`PL(${me})이 파트원 이름을 변경했습니다: ${oldName} -> ${newName}`);
        return sendJSON(res, 200, { ok: true, members: core.getMembers(store.app), people: core.getPeople(store.app) });
      }

      if (p === '/api/members' && req.method === 'DELETE') {
        if (!isAdmin) return sendJSON(res, 403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const b = await readBody(req);
        const name = String(b.name || '').trim();
        if (!name || name === admin) return sendJSON(res, 400, { error: '제외할 수 없는 대상입니다.' });
        if (!store.app.members.includes(name)) return sendJSON(res, 404, { error: '명단에 없는 파트원입니다.' });
        store.app.members = store.app.members.filter(m => m !== name);
        if (b.removeAccount) {
          delete store.accounts[name];
          revokeUserSessions(name, null);
        }
        saveStore();
        logger.info(`PL(${me})이 파트원을 명단에서 제외했습니다: ${name}`);
        return sendJSON(res, 200, { ok: true, members: core.getMembers(store.app), people: core.getPeople(store.app) });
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
    return new Promise(resolve => server.close(resolve));
  }

  return {
    server,
    port,
    host,
    logger,
    dataDir,
    DATA_FILE,
    UPLOAD_DIR,
    BACKUP_DIR,
    close
  };
}

if (require.main === module) {
  const appServer = createAppServer();
  const { server, port, host, logger, dataDir, DATA_FILE } = appServer;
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
    logger.info(' 검사기술팀 검사운영 파트 업무관리 서버 실행 중');
    logger.info('==============================================');
    logger.info(' 내 PC에서 접속:      http://localhost:' + port);
    const nets = os.networkInterfaces();
    Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal)
      .forEach(n => logger.info(' 동료 PC에서 접속:    http://' + n.address + ':' + port));
    logger.info(' 종료하려면 이 창에서 Ctrl+C 를 누르세요.');
    logger.info(' 데이터 파일: ' + DATA_FILE);
  });

  function shutdown(signal) {
    logger.info(`${signal} 신호를 수신해 서버를 안전하게 종료합니다.`);
    removePidFile();
    appServer.close().then(() => process.exit(0));
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('exit', removePidFile);
}

module.exports = { createAppServer, loadDotEnv, createLogger };
