'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const vm = require('vm');
const { createAppServer, findAvailablePort } = require('../server');
const core = require('../assets/core');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'smartwork-v3-test-'));
}

async function startTestServer(customDataDir, extraOpts) {
  const dataDir = customDataDir || makeTempDir();
  const appServer = createAppServer({
    rootDir: path.resolve(__dirname, '..'),
    dataDir,
    port: 0,
    host: '127.0.0.1',
    logLevel: 'ERROR',
    ...(extraOpts || {})
  });
  await new Promise(resolve => appServer.server.listen(0, '127.0.0.1', resolve));
  const addr = appServer.server.address();
  return { appServer, dataDir, baseUrl: `http://127.0.0.1:${addr.port}`, port: addr.port };
}

async function apiReq(baseUrl, reqPath, opts) {
  const o = opts || {};
  const headers = { ...(o.headers || {}) };
  if (o.token) headers.Authorization = 'Bearer ' + o.token;
  let body;
  if (o.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(o.body);
  }
  const res = await fetch(baseUrl + reqPath, { method: o.method || 'GET', headers, body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* non-json */ }
  return { status: res.status, headers: res.headers, text, json };
}

test('test_SQLiteDB초기화및이관_레거시dataJson존재시_자동이관및백업생성', async () => {
  const dataDir = makeTempDir();
  fs.writeFileSync(path.join(dataDir, 'data.json'), JSON.stringify({
    accounts: {},
    app: {
      admin: '서(PL)',
      members: ['박 책임'],
      tasks: [{ id: 'legacy_t1', owner: '박 책임', title: '레거시 이관 과제', category: '기술개발', priority: '상', due: '2026-12-20', status: '진행', created: '2026-12-10' }],
      logs: [{ id: 'legacy_l1', taskId: 'legacy_t1', owner: '박 책임', date: '2026-12-12', status: '진행', detail: '이관 테스트 실적', issue: '' }],
      profiles: core.SEED_PROFILES,
      competency: { self: {}, peer: [] }
    }
  }), 'utf8');

  const ctx = await startTestServer(dataDir);
  try {
    assert.ok(fs.existsSync(ctx.appServer.DB_FILE));
    const snap = ctx.appServer.dbRepo.getSnapshot();
    assert.ok(snap.tasks.some(t => t.id === 'legacy_t1' && t.title === '레거시 이관 과제'));
    assert.ok(snap.logs.some(l => l.id === 'legacy_l1' && l.hours === 2));
    const files = fs.readdirSync(dataDir);
    assert.ok(files.some(f => f.startsWith('data.json.migrated-')), '원본 data.json은 migrated 백업으로 보존되어야 함');
  } finally {
    await ctx.appServer.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('test_서버인증및보안_초기설정로그인실패차단과비정상URL방어_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const st0 = await apiReq(ctx.baseUrl, '/api/status');
    assert.equal(st0.status, 200);
    assert.equal(st0.json.needsSetup, true);
    assert.equal(st0.json.dbEngine, 'sqlite');

    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    assert.ok(setup.json.token);

    // 비정상 URL 요청 400 방어 및 생존 확인
    const rawResp = await new Promise((resolve, reject) => {
      const sock = net.connect(ctx.port, '127.0.0.1', () => {
        sock.write('GET http://[::1 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
      });
      let buf = '';
      sock.on('data', d => { buf += d.toString('utf8'); });
      sock.on('end', () => resolve(buf));
      sock.on('error', reject);
    });
    assert.ok(rawResp.includes('400') || rawResp.includes('Bad Request'));

    const stAlive = await apiReq(ctx.baseUrl, '/api/status');
    assert.equal(stAlive.status, 200);

    // 로그인 연속 실패 10회 후 429 차단
    for (let i = 0; i < 10; i++) {
      const fail = await apiReq(ctx.baseUrl, '/api/login', { method: 'POST', body: { name: '서종학', password: 'wrong' } });
      assert.equal(fail.status, 401);
    }
    const blocked = await apiReq(ctx.baseUrl, '/api/login', { method: 'POST', body: { name: '서종학', password: 'pass1234' } });
    assert.equal(blocked.status, 429);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_연간계획및세부과제와업무시간_권한제어및일주월대시보드집계_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    await apiReq(ctx.baseUrl, '/api/accounts', { method: 'POST', token: adminToken, body: { name: '박정수', password: 'park1234' } });
    const parkLogin = await apiReq(ctx.baseUrl, '/api/login', { method: 'POST', body: { name: '박정수', password: 'park1234' } });
    const parkToken = parkLogin.json.token;

    // 1. 일반 파트원은 1년 메인 계획 등록 403 차단, PL은 200 성공
    const deniedGoal = await apiReq(ctx.baseUrl, '/api/goals', { method: 'POST', token: parkToken, body: { year: 2026, title: '무단 목표' } });
    assert.equal(deniedGoal.status, 403);

    const createdGoal = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: 2026, title: '2026년 신규 메인 목표', category: 'AI/DL 모델 개발', targetMetric: '불량 20% 감소' }
    });
    assert.equal(createdGoal.status, 200);
    const goalId = createdGoal.json.goal.id;

    // 2. 박정수가 본인 하부 세부 과제 등록 + 업무 시간(3.5h) 기록
    const createdTask = await apiReq(ctx.baseUrl, '/api/tasks', {
      method: 'POST',
      token: parkToken,
      body: { goalId, title: '박정수 하부 세부 과제', category: 'AI/DL 모델 개발', estimatedHours: 12 }
    });
    assert.equal(createdTask.status, 200);
    const taskId = createdTask.json.task.id;

    const today = core.todayISO();
    const createdLog = await apiReq(ctx.baseUrl, '/api/logs', {
      method: 'POST',
      token: parkToken,
      body: { taskId, logDate: today, hours: 3.5, note: '세부 과제 데이터 분석 3.5시간', statusSnapshot: '진행' }
    });
    assert.equal(createdLog.status, 200);

    // 3. 대시보드 일/주/월 집계에 정확히 반영되었는지 확인
    const dashDay = await apiReq(ctx.baseUrl, `/api/dashboard?granularity=day&anchor=${today}`, { token: adminToken });
    assert.equal(dashDay.status, 200);
    const parkStat = dashDay.json.memberComparison.find(m => m.name === '박정수');
    assert.ok(parkStat.periodHours >= 3.5);
    assert.ok(dashDay.json.goalProgress.some(g => g.id === goalId && g.totalTasks === 1));
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_과제연결망API_연결생성중복방지자가연결방지및협업매트릭스_정상동작', async () => {
  const ctx = await startTestServer(undefined, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    // 깨끗한 DB에서 과제 2건 직접 생성
    const tPark = await apiReq(ctx.baseUrl, '/api/tasks', {
      method: 'POST',
      token: adminToken,
      body: { owner: '박정수', title: '박정수 과제' }
    });
    const tLee = await apiReq(ctx.baseUrl, '/api/tasks', {
      method: 'POST',
      token: adminToken,
      body: { owner: '이지민', title: '이지민 과제' }
    });
    const idPark = tPark.json.task.id;
    const idLee = tLee.json.task.id;

    // 동일 과제 연결(자가 연결) 거부 400
    const selfLink = await apiReq(ctx.baseUrl, '/api/links', {
      method: 'POST',
      token: adminToken,
      body: { sourceTaskId: idPark, targetTaskId: idPark, relation: '협업' }
    });
    assert.equal(selfLink.status, 400);

    // 새 연결 고리 생성(이지민 -> 박정수) 후 그래프 협업 매트릭스 반영 확인
    const newLink = await apiReq(ctx.baseUrl, '/api/links', {
      method: 'POST',
      token: adminToken,
      body: { sourceTaskId: idLee, targetTaskId: idPark, relation: '기술지원', note: '최적화 조건 전달' }
    });
    assert.equal(newLink.status, 200);

    // 중복 연결 거부 400
    const dupLink = await apiReq(ctx.baseUrl, '/api/links', {
      method: 'POST',
      token: adminToken,
      body: { sourceTaskId: idLee, targetTaskId: idPark, relation: '기술지원' }
    });
    assert.equal(dupLink.status, 400);

    const gRes = await apiReq(ctx.baseUrl, '/api/graph', { token: adminToken });
    assert.equal(gRes.status, 200);
    assert.equal(gRes.json.metrics.totalLinks, 1);
    assert.equal(gRes.json.metrics.pairMatrix.counts['이지민']['박정수'], 1);

    // 연결 해제 확인
    const delLink = await apiReq(ctx.baseUrl, `/api/links/${newLink.json.link.id}`, { method: 'DELETE', token: adminToken });
    assert.equal(delLink.status, 200);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_파트원관리및일별DB백업과JSON복원_CASCADE이름변경및권한_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    // 1. 파트원 추가 -> 과제 배정 -> 이름 변경 시 CASCADE 동기화 검증
    await apiReq(ctx.baseUrl, '/api/members', { method: 'POST', token: adminToken, body: { name: '김 선임' } });
    await apiReq(ctx.baseUrl, '/api/tasks', {
      method: 'POST',
      token: adminToken,
      body: { owner: '김 선임', title: '신규 인원 담당 과제' }
    });
    const ren = await apiReq(ctx.baseUrl, '/api/members', {
      method: 'PUT',
      token: adminToken,
      body: { oldName: '김 선임', newName: '김 책임' }
    });
    assert.equal(ren.status, 200);
    const tasksRes = await apiReq(ctx.baseUrl, '/api/tasks?owner=' + encodeURIComponent('김 책임'), { token: adminToken });
    assert.ok(tasksRes.json.tasks.some(t => t.title === '신규 인원 담당 과제'));

    // 2. 일별 SQLite .db 백업 생성·조회·다운로드 및 일반 파트원 403 검증
    const expectedDbFile = `smartwork_${core.todayISO()}.db`;
    assert.ok(fs.existsSync(path.join(ctx.appServer.BACKUP_DIR, expectedDbFile)));
    const bList = await apiReq(ctx.baseUrl, '/api/backups', { token: adminToken });
    assert.equal(bList.status, 200);
    assert.ok(bList.json.backups.some(b => b.file === expectedDbFile));

    const bDl = await apiReq(ctx.baseUrl, `/api/backups/${expectedDbFile}`, { token: adminToken });
    assert.equal(bDl.status, 200);

    // 3. JSON 백업 -> 멤버 제외 -> 복원 검증
    const fullBackup = await apiReq(ctx.baseUrl, '/api/backup', { token: adminToken });
    assert.equal(fullBackup.status, 200);
    await apiReq(ctx.baseUrl, '/api/members', { method: 'DELETE', token: adminToken, body: { name: '김 책임' } });
    const restoreRes = await apiReq(ctx.baseUrl, '/api/restore', { method: 'POST', token: adminToken, body: fullBackup.json });
    assert.equal(restoreRes.status, 200);
    const stAfter = await apiReq(ctx.baseUrl, '/api/status');
    assert.ok(stAfter.json.members.includes('김 책임'));
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_개인회원가입및세션영속화_미가입자자체가입및중복차단과서버재시작세션유지_정상동작', async () => {
  const dataDir = makeTempDir();
  let ctx = await startTestServer(dataDir);
  let parkToken = '';
  try {
    // 1. 미가입 상태의 기존 명단 인원(박정수)이 직접 개인 회원가입
    const regPark = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'mysecret1' }
    });
    assert.equal(regPark.status, 200);
    assert.ok(regPark.json.token);
    assert.equal(regPark.json.role, 'member');
    parkToken = regPark.json.token;

    // 2. 동일 이름으로 중복 회원가입 시 409 차단
    const dupReg = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'otherpass' }
    });
    assert.equal(dupReg.status, 409);

    // 3. 명단에 없던 신규 파트원(김민수) 직접 가입 -> members 및 status 반영 확인
    const regNew = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '김민수', role: '파트원', password: 'hanpass1' }
    });
    assert.equal(regNew.status, 200);
    const st = await apiReq(ctx.baseUrl, '/api/status');
    assert.ok(st.json.people.includes('김민수'));
    assert.ok(st.json.registeredNames.includes('박정수'));
    assert.ok(st.json.registeredNames.includes('김민수'));
  } finally {
    await ctx.appServer.close();
  }

  // 4. 서버 재시작 후에도 SQLite sessions 테이블 덕분에 기존 세션 토큰이 유지되는지 검증
  ctx = await startTestServer(dataDir);
  try {
    const dashAfterRestart = await apiReq(ctx.baseUrl, '/api/dashboard', { token: parkToken });
    assert.equal(dashAfterRestart.status, 200);
    assert.equal(dashAfterRestart.json.me, '박정수');
  } finally {
    await ctx.appServer.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('test_DB기록이력및DB상태조회_모든변경사항DB영구저장및다운로드_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    const regPark = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'park1234' }
    });
    const parkToken = regPark.json.token;

    // 1. 최초 실행 시 기본 샘플 데이터(12개 과제·28개 일지·근무계획 60건) 및 사내 URL 목록 확인
    const initInfo = await apiReq(ctx.baseUrl, '/api/db-info', { token: parkToken });
    assert.equal(initInfo.status, 200);
    assert.equal(initInfo.json.counts.goals, 3);
    assert.equal(initInfo.json.counts.tasks, 12);
    assert.equal(initInfo.json.counts.logs, 28);
    assert.ok(initInfo.json.counts.schedules >= 60);
    assert.ok(Array.isArray(initInfo.json.lanUrls));

    // 2. 과제 등록 및 업무 기록 남기기
    const tRes = await apiReq(ctx.baseUrl, '/api/tasks', {
      method: 'POST',
      token: parkToken,
      body: { title: 'DB 기록 테스트 과제' }
    });
    await apiReq(ctx.baseUrl, '/api/logs', {
      method: 'POST',
      token: parkToken,
      body: { taskId: tRes.json.task.id, logDate: core.todayISO(), hours: 2.5, note: 'DB 영구 기록 확인' }
    });

    // 3. /api/db-info 로 테이블 카운트 및 activityLogs 이력 검증
    const infoRes = await apiReq(ctx.baseUrl, '/api/db-info', { token: parkToken });
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.json.engine, 'sqlite');
    assert.equal(infoRes.json.counts.tasks, 13);
    assert.equal(infoRes.json.counts.logs, 29);
    assert.ok(infoRes.json.counts.activityLogs >= 4);
    assert.ok(infoRes.json.recentActivity.some(a => a.summary.includes('DB 기록 테스트 과제')));

    // 4. PL은 라이브 .db 파일 다운로드 200 (SQLite 포맷 헤더 확인), 일반 파트원은 403 차단
    const parkDl = await fetch(ctx.baseUrl + '/api/db-download', { headers: { Authorization: 'Bearer ' + parkToken } });
    assert.equal(parkDl.status, 403);

    const adminDl = await fetch(ctx.baseUrl + '/api/db-download', { headers: { Authorization: 'Bearer ' + adminToken } });
    assert.equal(adminDl.status, 200);
    const buf = Buffer.from(await adminDl.arrayBuffer());
    assert.ok(buf.subarray(0, 15).toString('utf8').startsWith('SQLite format 3'));

    // 5. 업무 데이터 초기화 + 샘플 데이터 재채우기 API 검증
    const forbidReset = await apiReq(ctx.baseUrl, '/api/admin/clear-business-data', { method: 'POST', token: parkToken, body: {} });
    assert.equal(forbidReset.status, 403);

    const okReset = await apiReq(ctx.baseUrl, '/api/admin/clear-business-data', { method: 'POST', token: adminToken, body: {} });
    assert.equal(okReset.status, 200);

    const afterReset = await apiReq(ctx.baseUrl, '/api/db-info', { token: adminToken });
    assert.equal(afterReset.json.counts.tasks, 0);
    assert.equal(afterReset.json.counts.logs, 0);
    assert.ok(afterReset.json.counts.members >= 6);
    assert.ok(afterReset.json.counts.accounts >= 2);

    const forbidSeed = await apiReq(ctx.baseUrl, '/api/admin/seed-sample-data', { method: 'POST', token: parkToken, body: {} });
    assert.equal(forbidSeed.status, 403);

    const okSeed = await apiReq(ctx.baseUrl, '/api/admin/seed-sample-data', { method: 'POST', token: adminToken, body: {} });
    assert.equal(okSeed.status, 200);

    const afterSeed = await apiReq(ctx.baseUrl, '/api/db-info', { token: adminToken });
    assert.equal(afterSeed.json.counts.tasks, 12);
    assert.equal(afterSeed.json.counts.logs, 28);
    assert.ok(afterSeed.json.counts.accounts >= 2);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_근무계획API_개인입력일괄입력권한제어및DB영구저장_정상동작', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartwork-sch-'));
  let ctx = await startTestServer(dataDir);
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    const regPark = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'park1234' }
    });
    const parkToken = regPark.json.token;

    const today = core.todayISO();
    const mon = core.mondayOf(today);
    const tue = core.addDaysISO(mon, 1);

    // 1. 일반 파트원이 본인의 근무계획(FT 08:00~16:00=7h, 휴가 0h) 일괄 입력 -> 200
    const saveSelf = await apiReq(ctx.baseUrl, '/api/schedules', {
      method: 'POST',
      token: parkToken,
      body: {
        entries: [
          { memberName: '박정수', workDate: mon, workType: 'FT', startTime: '08:00', endTime: '16:00', note: '유연근무 테스트' },
          { memberName: '박정수', workDate: tue, workType: '휴가', note: '연차 테스트' }
        ]
      }
    });
    assert.equal(saveSelf.status, 200);
    assert.equal(saveSelf.json.updated, 2);

    // 2. 일반 파트원이 타인 근무계획 수정 시도 시 403 차단
    const forbid = await apiReq(ctx.baseUrl, '/api/schedules', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '이정식', workDate: mon, workType: '휴가' }
    });
    assert.equal(forbid.status, 403);

    // 3. PL은 타인 근무계획도 입력 가능
    const plEdit = await apiReq(ctx.baseUrl, '/api/schedules', {
      method: 'POST',
      token: adminToken,
      body: { memberName: '이정식', workDate: mon, workType: '재택', note: 'PL 입력' }
    });
    assert.equal(plEdit.status, 200);

    // 4. 활동 로그 및 DB 건수 반영 확인
    const dbInfo = await apiReq(ctx.baseUrl, '/api/db-info', { token: parkToken });
    assert.ok(dbInfo.json.counts.schedules >= 2);
    assert.ok(dbInfo.json.recentActivity.some(a => a.targetType === 'work_schedule'));
  } finally {
    await ctx.appServer.close();
  }

  // 5. 서버 재시작 후에도 근무계획과 실근무시간이 SQLite DB에 유지되는지 검증
  ctx = await startTestServer(dataDir);
  try {
    const login = await apiReq(ctx.baseUrl, '/api/login', {
      method: 'POST',
      body: { name: '박정수', password: 'park1234' }
    });
    const today = core.todayISO();
    const mon = core.mondayOf(today);
    const tue = core.addDaysISO(mon, 1);

    const schRes = await apiReq(ctx.baseUrl, `/api/schedules?mode=week&anchor=${mon}`, { token: login.json.token });
    assert.equal(schRes.status, 200);
    const parkRow = schRes.json.rows.find(r => r.name === '박정수');
    const leeRow = schRes.json.rows.find(r => r.name === '이정식');
    const monCell = parkRow.cells.find(c => c.date === mon);
    assert.equal(monCell.workType, 'FT');
    assert.equal(monCell.workHours, 7);
    assert.equal(parkRow.cells.find(c => c.date === tue).workType, '휴가');
    assert.equal(parkRow.cells.find(c => c.date === tue).workHours, 0);
    assert.equal(leeRow.cells.find(c => c.date === mon).workType, '재택');
    assert.equal(leeRow.cells.find(c => c.date === mon).workHours, 8);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('test_포트충돌감지_점유된포트우회하여빈포트반환_정상동작', async () => {
  const blocker = net.createServer();
  await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
  const busyPort = blocker.address().port;
  try {
    const selected = await findAvailablePort(busyPort, '127.0.0.1', 10);
    assert.ok(selected > busyPort && selected <= busyPort + 10);
  } finally {
    await new Promise(resolve => blocker.close(resolve));
  }
});

test('test_클라이언트스크립트_실행초기화및전역핸들러노출_오류없음', async () => {
  const ctx = await startTestServer();
  try {
    const rootDir = path.resolve(__dirname, '..');
    const htmlCode = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const coreCode = fs.readFileSync(path.join(rootDir, 'assets', 'core.js'), 'utf8');
    const graphCode = fs.readFileSync(path.join(rootDir, 'assets', 'graph.js'), 'utf8');
    const appCode = fs.readFileSync(path.join(rootDir, 'assets', 'app.js'), 'utf8');

    const makeEl = (id, initialHidden) => {
      const classes = new Set(initialHidden ? ['hidden'] : []);
      return {
        id,
        value: '',
        disabled: false,
        innerHTML: '',
        textContent: '',
        dataset: {},
        style: {},
        children: [],
        classList: {
          add: (...cs) => cs.forEach(c => classes.add(c)),
          remove: (...cs) => cs.forEach(c => classes.delete(c)),
          contains: c => classes.has(c),
          toggle: (c, force) => {
            if (force === true) { classes.add(c); return true; }
            if (force === false) { classes.delete(c); return false; }
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c);
            return true;
          }
        },
        addEventListener: () => {},
        appendChild: child => child
      };
    };

    const hiddenIds = new Set([
      'serverOfflinePanel', 'loginUnregHint', 'loginSetWrap',
      'registerPanel', 'regNewWrap', 'regCodeWrap', 'evalTargetWrap'
    ]);
    const elements = {};
    const getEl = id => {
      if (!elements[id]) elements[id] = makeEl(id, hiddenIds.has(id));
      return elements[id];
    };
    hiddenIds.forEach(id => getEl(id));

    const storageMap = new Map();
    const sandbox = {
      console,
      Math,
      Date,
      JSON,
      Array,
      Object,
      Set,
      Map,
      Number,
      String,
      Boolean,
      RegExp,
      Error,
      Promise,
      AbortController,
      encodeURIComponent,
      decodeURIComponent,
      setTimeout,
      clearTimeout,
      sessionStorage: {
        getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: k => storageMap.delete(k)
      },
      location: { protocol: 'http:', href: ctx.baseUrl + '/', reload: () => {} },
      fetch: (reqPath, opts) => fetch(String(reqPath).startsWith('/') ? ctx.baseUrl + reqPath : reqPath, opts),
      alert: () => {},
      confirm: () => true,
      prompt: () => '',
      document: {
        getElementById: getEl,
        querySelectorAll: () => [],
        createElement: tag => makeEl(tag, false),
        addEventListener: () => {}
      }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;

    vm.createContext(sandbox);
    vm.runInContext(coreCode, sandbox, { filename: 'assets/core.js' });
    vm.runInContext(graphCode, sandbox, { filename: 'assets/graph.js' });
    vm.runInContext(appCode, sandbox, { filename: 'assets/app.js' });

    // 비동기 initLogin()이 /api/status를 받아 초기 설정 상태를 반영할 때까지 대기
    for (let i = 0; i < 40; i++) {
      if (getEl('loginName').disabled === true && !getEl('loginSetWrap').classList.contains('hidden')) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }

    assert.ok(getEl('loginName').innerHTML.includes('서종학'), '로그인 이름 선택 상자에 서종학 옵션이 렌더링되어야 함');
    assert.equal(getEl('loginSetWrap').classList.contains('hidden'), false, '초기 설정 시 관리자 비밀번호 입력 영역이 보여야 함');
    assert.equal(getEl('serverOfflinePanel').classList.contains('hidden'), true, '서버 연결 성공 시 오프라인 안내가 숨겨져야 함');

    // index.html 및 assets/app.js의 모든 인라인 핸들러 함수가 window에 등록되었는지 검증
    const fnNames = new Set();
    const re = /\son(?:click|change|input)="([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g;
    for (const src of [htmlCode, appCode]) {
      let m;
      while ((m = re.exec(src)) !== null) fnNames.add(m[1]);
    }
    assert.ok(fnNames.size >= 30);
    for (const fn of fnNames) {
      assert.equal(typeof sandbox.window[fn], 'function', `전역 핸들러 누락: ${fn}`);
    }
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_자격인증프로필API_드롭박스선택값저장및DB조회_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    const putRes = await apiReq(ctx.baseUrl, '/api/competency/profile', {
      method: 'PUT',
      token: adminToken,
      body: {
        name: '박정수',
        profile: {
          role: '파트원',
          status: '자격 갱신 완료',
          official: { ax: 'AX Level 3', mas: 'MAS Expert', sixSigma: '6 Sigma BB' },
          certs: ['빅데이터분석기사']
        }
      }
    });
    assert.equal(putRes.status, 200);

    const compRes = await apiReq(ctx.baseUrl, '/api/competency', { token: adminToken });
    assert.equal(compRes.status, 200);
    const prof = compRes.json.profiles['박정수'];
    assert.equal(prof.official.ax, 'AX Level 3');
    assert.equal(prof.official.mas, 'MAS Expert');
    assert.equal(prof.official.sixSigma, '6 Sigma BB');
    assert.deepEqual(prof.certs, ['빅데이터분석기사']);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_클라이언트_세부과제등록후필터동기화및즉시표시_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    const yr = Number(core.todayISO().slice(0, 4));
    const g1Res = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: yr, category: '기술개발', title: '메인 목표 1', status: '진행' }
    });
    const g2Res = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: yr, category: '검사자동화', title: '메인 목표 2', status: '진행' }
    });
    const g1Id = g1Res.json.goal.id;
    const g2Id = g2Res.json.goal.id;

    const rootDir = path.resolve(__dirname, '..');
    const coreCode = fs.readFileSync(path.join(rootDir, 'assets', 'core.js'), 'utf8');
    const graphCode = fs.readFileSync(path.join(rootDir, 'assets', 'graph.js'), 'utf8');
    const appCode = fs.readFileSync(path.join(rootDir, 'assets', 'app.js'), 'utf8');

    const elements = {};
    const makeEl = id => {
      const classes = new Set();
      return {
        id,
        value: '',
        disabled: false,
        innerHTML: '',
        textContent: '',
        dataset: {},
        style: {},
        children: [],
        classList: {
          add: (...cs) => cs.forEach(c => classes.add(c)),
          remove: (...cs) => cs.forEach(c => classes.delete(c)),
          contains: c => classes.has(c),
          toggle: (c, force) => {
            if (force === true) { classes.add(c); return true; }
            if (force === false) { classes.delete(c); return false; }
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c);
            return true;
          }
        },
        addEventListener: () => {},
        appendChild: child => child,
        remove: () => {}
      };
    };
    const getEl = id => {
      if (!elements[id]) elements[id] = makeEl(id);
      return elements[id];
    };

    const storageMap = new Map([['smartwork_token_v3', adminToken]]);
    const sandbox = {
      console, Math, Date, JSON, Array, Object, Set, Map, Number, String, Boolean,
      RegExp, Error, Promise, AbortController, encodeURIComponent, decodeURIComponent,
      setTimeout, clearTimeout,
      sessionStorage: {
        getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: k => storageMap.delete(k)
      },
      location: { protocol: 'http:', href: ctx.baseUrl + '/', reload: () => {} },
      fetch: (reqPath, opts) => fetch(String(reqPath).startsWith('/') ? ctx.baseUrl + reqPath : reqPath, opts),
      alert: () => {},
      confirm: () => true,
      prompt: () => '',
      document: {
        getElementById: getEl,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: tag => makeEl(tag),
        addEventListener: () => {}
      }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;

    vm.createContext(sandbox);
    vm.runInContext(coreCode, sandbox, { filename: 'assets/core.js' });
    vm.runInContext(graphCode, sandbox, { filename: 'assets/graph.js' });
    vm.runInContext(appCode, sandbox, { filename: 'assets/app.js' });

    // 자동 로그인 완료 대기
    for (let i = 0; i < 40; i++) {
      if (getEl('appContent').innerHTML.includes('dashBody')) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }

    sandbox.window.setPage('roadmap');
    for (let i = 0; i < 40; i++) {
      if (getEl('roadBody').innerHTML.includes('메인 목표 1')) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }

    assert.ok(getEl('roadGoalFilterSel').innerHTML.includes(g1Id), '메인 계획 필터 드롭다운에 서버 목표가 동기화되어야 함');
    assert.ok(getEl('roadGoalFilterSel').innerHTML.includes(g2Id), '메인 계획 필터 드롭다운에 두 번째 목표도 동기화되어야 함');

    // 다른 담당자·상태·목표로 필터가 걸려 있는 상태 재현
    sandbox.window.setRoadOwnerFilter('박정수');
    sandbox.window.setRoadStatusFilter('완료');
    sandbox.window.setRoadGoalFilter(g2Id);

    await sandbox.window.openTaskModal();
    getEl('tGoal').value = g1Id;
    getEl('tTitle').value = '새 세부과제 회귀테스트';
    getEl('tOwner').value = '서종학';
    getEl('tCat').value = '기술개발';
    getEl('tPrio').value = '상';
    getEl('tStatus').value = '진행';
    getEl('tDue').value = core.todayISO();
    getEl('tEst').value = '6';
    getEl('tMemo').value = '회귀 검증용 메모';

    getEl('modalSave').onclick();

    for (let i = 0; i < 60; i++) {
      if (getEl('roadBody').innerHTML.includes('새 세부과제 회귀테스트')) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }

    assert.ok(getEl('roadBody').innerHTML.includes('새 세부과제 회귀테스트'), '등록 직후 필터가 자동 보정되어 새 세부과제가 화면에 즉시 표시되어야 함');
    assert.ok(getEl('roadBody').innerHTML.includes('row-flash'), '방금 등록한 세부과제 행에 강조 표시(row-flash)가 적용되어야 함');
    assert.equal(getEl('roadOwnerFilterSel').value, '', '가려지던 담당자 필터가 초기화되어야 함');
    assert.equal(getEl('roadStatusFilterSel').value, '', '가려지던 상태 필터가 초기화되어야 함');
    assert.equal(getEl('roadGoalFilterSel').value, '', '가려지던 목표 필터가 초기화되어야 함');
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_동료평가저장시_가짜시드제거및본인입력즉시반영과익명보호_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: true });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    // 서종학(PL)이 박정수에게 실제 동료평가 저장
    const evalRes = await apiReq(ctx.baseUrl, '/api/competency/eval', {
      method: 'POST',
      token: adminToken,
      body: { type: 'peer', target: '박정수', scores: [5, 4, 5, 5, 5, 5] }
    });
    assert.equal(evalRes.status, 200);

    // 1. 박정수 대상 초기 시드(is_seed=1)가 정리되어 서종학 실제 평가 1건만 남아야 함
    const compForAdmin = await apiReq(ctx.baseUrl, '/api/competency', { token: adminToken });
    assert.equal(compForAdmin.status, 200);
    const parkVotesByAdmin = compForAdmin.json.peer.filter(v => v.target === '박정수');
    assert.equal(parkVotesByAdmin.length, 1, '가짜 시드 4건이 제거되고 실제 평가 1건만 남아야 함');
    assert.equal(parkVotesByAdmin[0].isSeed, false);
    assert.equal(parkVotesByAdmin[0].evaluator, '서종학');
    assert.deepEqual(parkVotesByAdmin[0].scores, [5, 4, 5, 5, 5, 5], '평가자 본인은 본인 입력 점수를 즉시 볼 수 있어야 함');

    // 2. 대상자 본인(박정수) 조회 시 3명 미만이면 hidden:true로 익명 보호가 유지되어야 함
    const regPark = await apiReq(ctx.baseUrl, '/api/register', { method: 'POST', body: { name: '박정수', password: 'park1234' } });
    assert.equal(regPark.status, 200);
    const compForPark = await apiReq(ctx.baseUrl, '/api/competency', { token: regPark.json.token });
    assert.equal(compForPark.status, 200);
    const parkVotesSelf = compForPark.json.peer.filter(v => v.target === '박정수');
    assert.equal(parkVotesSelf.length, 1);
    assert.equal(parkVotesSelf[0].hidden, true);
    assert.equal(parkVotesSelf[0].scores, undefined);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_클라이언트_전페이지렌더링스모크_오류없음', async () => {
  const ctx = await startTestServer(null, { seedSample: true });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    const rootDir = path.resolve(__dirname, '..');
    const coreCode = fs.readFileSync(path.join(rootDir, 'assets', 'core.js'), 'utf8');
    const graphCode = fs.readFileSync(path.join(rootDir, 'assets', 'graph.js'), 'utf8');
    const appCode = fs.readFileSync(path.join(rootDir, 'assets', 'app.js'), 'utf8');

    const elements = {};
    const makeEl = id => {
      const classes = new Set();
      return {
        id,
        value: '',
        disabled: false,
        innerHTML: '',
        textContent: '',
        dataset: {},
        style: {},
        children: [],
        classList: {
          add: (...cs) => cs.forEach(c => classes.add(c)),
          remove: (...cs) => cs.forEach(c => classes.delete(c)),
          contains: c => classes.has(c),
          toggle: (c, force) => {
            if (force === true) { classes.add(c); return true; }
            if (force === false) { classes.delete(c); return false; }
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c);
            return true;
          }
        },
        addEventListener: () => {},
        appendChild: child => child,
        remove: () => {}
      };
    };
    const getEl = id => {
      if (!elements[id]) elements[id] = makeEl(id);
      return elements[id];
    };

    const storageMap = new Map([['smartwork_token_v3', adminToken]]);
    const sandbox = {
      console, Math, Date, JSON, Array, Object, Set, Map, Number, String, Boolean,
      RegExp, Error, Promise, AbortController, encodeURIComponent, decodeURIComponent,
      setTimeout, clearTimeout,
      sessionStorage: {
        getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: k => storageMap.delete(k)
      },
      location: { protocol: 'http:', href: ctx.baseUrl + '/', reload: () => {} },
      fetch: (reqPath, opts) => fetch(String(reqPath).startsWith('/') ? ctx.baseUrl + reqPath : reqPath, opts),
      alert: () => {},
      confirm: () => true,
      prompt: () => '',
      document: {
        getElementById: getEl,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: tag => makeEl(tag),
        addEventListener: () => {}
      }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;

    vm.createContext(sandbox);
    vm.runInContext(coreCode, sandbox, { filename: 'assets/core.js' });
    vm.runInContext(graphCode, sandbox, { filename: 'assets/graph.js' });
    vm.runInContext(appCode, sandbox, { filename: 'assets/app.js' });

    const waitUntil = async (fn, desc) => {
      for (let i = 0; i < 60; i++) {
        if (fn()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.fail('시간 초과: ' + desc);
    };

    // 1. 대시보드 자동 로그인 후 렌더 검증
    await waitUntil(() => getEl('dashBody').innerHTML.length > 50 && !getEl('dashBody').innerHTML.includes('불러오는 중'), '대시보드 로드');
    assert.equal(getEl('dashBody').innerHTML.includes('불러오지 못했습니다'), false);
    assert.ok(getEl('dashBody').innerHTML.includes('dash-top'), '간결 대시보드 상단 요약(오늘 근무·주간업무·KPI)이 렌더링되어야 함');
    assert.ok(getEl('dashBody').innerHTML.includes('dash-main'), '간결 대시보드의 주간 업무계획·KPI 영역이 렌더링되어야 함');
    assert.ok(getEl('dashBody').innerHTML.includes('연간 업무 완료 현황'), '대시보드에 연간 업무 완료 현황(잔디)이 표시되어야 함');
    assert.equal(getEl('dashBody').innerHTML.includes('파트원 비교'), false, '대시보드에서 파트원 비교 문구는 제거되어야 함');
    assert.ok(getEl('dashBody').innerHTML.includes('gh-svg'), 'GitHub 스타일 잔디 히트맵이 렌더링되어야 함');

    // 2. 근무계획 페이지 렌더 검증
    sandbox.window.setPage('schedule');
    await waitUntil(() => getEl('schBody').innerHTML.includes('sch-table'), '근무계획 로드');
    assert.equal(getEl('schBody').innerHTML.includes('불러오지 못했습니다'), false);
    assert.ok(getEl('schBody').innerHTML.includes('서종학'), '근무계획표에 서종학이 표시되어야 함');
    assert.ok(getEl('schBody').innerHTML.includes('박정수'), '근무계획표에 박정수가 표시되어야 함');

    // 2-1. 주간업무 계획 페이지 렌더 검증
    sandbox.window.setPage('weekly');
    await waitUntil(() => getEl('wpBody').innerHTML.includes('wp-table'), '주간업무 계획 로드');
    assert.equal(getEl('wpBody').innerHTML.includes('불러오지 못했습니다'), false);
    assert.ok(getEl('wpBody').innerHTML.includes('서종학'), '주간업무 계획표에 서종학이 표시되어야 함');
    assert.ok(getEl('wpBody').innerHTML.includes('월간 업무실적') && getEl('wpBody').innerHTML.includes('sch-perf-svg'), '업무 계획/실적 하단에 월간 업무실적 3x2 개인별 막대 카드가 렌더링되어야 함');
    assert.ok(getEl('wpBody').innerHTML.includes('달성률'), '주간업무 계획표에 달성률 열이 표시되어야 함');

    // 3. KPI(연간 목표 · 세부 과제) 페이지 렌더 검증
    sandbox.window.setPage('roadmap');
    await waitUntil(() => getEl('roadBody').innerHTML.includes('goal-card'), 'KPI 로드');
    assert.equal(getEl('roadBody').innerHTML.includes('불러오지 못했습니다'), false);

    // 브라우저 자동완성 등으로 검색어가 남아 있어도 연간계획 재진입 시 목록이 바로 보여야 함
    sandbox.window.onRoadSearchInput('파트원');
    assert.ok(getEl('roadBody').innerHTML.includes('조건에 맞는 세부 과제가 없습니다'), '검색어가 걸리면 빈 목록이어야 함(재현)');
    sandbox.window.setPage('schedule');
    sandbox.window.setPage('roadmap');
    await waitUntil(() => !getEl('roadBody').innerHTML.includes('현재 필터가 적용 중입니다') && getEl('roadBody').innerHTML.includes('goal-card'), '연간계획 재진입 시 목록 즉시 표시');
    assert.ok(getEl('roadBody').innerHTML.includes('AP4 DL Filtering 조건 개선'), '재진입 시 세부과제 행이 바로 보여야 함');
    assert.equal(getEl('roadBody').innerHTML.includes('조건에 맞는 세부 과제가 없습니다'), false, '재진입 시 이전 검색 필터가 초기화되어야 함');

    // 4. 기술역량 페이지 렌더 검증
    sandbox.window.setPage('competency');
    await waitUntil(() => getEl('compBody').innerHTML.includes('comp-workspace'), '기술역량 로드');
    assert.ok(getEl('compBody').innerHTML.includes('radar-grid'), '3x2 레이더 그리드가 렌더링되어야 함');
    assert.equal(getEl('compBody').innerHTML.includes('불러오지 못했습니다'), false);

    // 5. 설정 페이지 렌더 검증
    sandbox.window.setPage('settings');
    await waitUntil(() => getEl('appContent').innerHTML.includes('파트원 관리'), '설정 페이지 로드');
    assert.ok(getEl('appContent').innerHTML.includes('DB'), '설정 페이지 DB 현황 영역이 렌더링되어야 함');

    // 설정 페이지가 비동기로 호출하는 요청이 서버 종료 이후로 남지 않도록 잠시 대기
    await new Promise(resolve => setTimeout(resolve, 400));
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_주간업무계획API_등록완료토글삭제권한제어및대시보드반영_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    const regPark = await apiReq(ctx.baseUrl, '/api/register', { method: 'POST', body: { name: '박정수', password: 'park1234' } });
    assert.equal(regPark.status, 200);
    const parkToken = regPark.json.token;

    const yr = Number(core.todayISO().slice(0, 4));
    const goalRes = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: yr, category: '기술개발', title: '연간 KPI 목표 1', status: '진행' }
    });
    const goalId = goalRes.json.goal.id;
    const today = core.todayISO();

    // 1. 일반 파트원이 타인 주간업무 등록 시도 시 403 거부
    const denyCreate = await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '서종학', planDate: today, title: '무단 등록' }
    });
    assert.equal(denyCreate.status, 403);

    // 2. 본인 주간업무 2건 등록 (1건 KPI 연결, 1건 일반)
    const p1 = await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '박정수', planDate: today, title: 'AP4 파라미터 검증', goalId }
    });
    assert.equal(p1.status, 200);
    const p2 = await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '박정수', planDate: today, title: '주간 보고서 정리' }
    });
    assert.equal(p2.status, 200);

    // 3. 1건 완료 체크 + 대시보드·주간업무 매트릭스 집계 확인
    const tog = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + p1.json.plan.id, {
      method: 'PUT',
      token: parkToken,
      body: { isDone: true, resultNote: '검증 완료' }
    });
    assert.equal(tog.status, 200);
    assert.equal(tog.json.plan.isDone, true);

    const wpRes = await apiReq(ctx.baseUrl, `/api/weekly-plans?mode=week&anchor=${today}`, { token: parkToken });
    assert.equal(wpRes.status, 200);
    const parkRow = wpRes.json.rows.find(r => r.name === '박정수');
    assert.equal(parkRow.totalCount, 2);
    assert.equal(parkRow.doneCount, 1);
    assert.equal(parkRow.completionPct, 50);

    const dashRes = await apiReq(ctx.baseUrl, `/api/dashboard?granularity=day&anchor=${today}&year=${yr}`, { token: adminToken });
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.json.summary.periodPlanTotal, 2);
    assert.equal(dashRes.json.summary.periodPlanDone, 1);
    assert.equal(dashRes.json.summary.periodPlanPct, 50);

    // 3-1. PL(서종학)이라도 타인(박정수)의 주간업무 계획을 등록·수정·삭제할 수 없음 검증 (본인 전용)
    const adminCreateOther = await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: adminToken,
      body: { memberName: '박정수', planDate: today, title: '타인 대리 작성 시도' }
    });
    assert.equal(adminCreateOther.status, 403);
    const adminEditOther = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + p1.json.plan.id, {
      method: 'PUT',
      token: adminToken,
      body: { isDone: false }
    });
    assert.equal(adminEditOther.status, 403);
    const adminDelOther = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + p1.json.plan.id, {
      method: 'DELETE',
      token: adminToken
    });
    assert.equal(adminDelOther.status, 403);

    // 3-2. 이미지 업로드 API 및 정적 서빙, 자유양식 HTML(표+이미지+XSS 차단) 저장·조회 검증
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const upRes = await apiReq(ctx.baseUrl, '/api/uploads/image', {
      method: 'POST',
      token: parkToken,
      body: { dataUrl: 'data:image/png;base64,' + pngBase64 }
    });
    assert.equal(upRes.status, 200);
    assert.match(upRes.json.url, /^\/uploads\/wp_[0-9]+_[a-f0-9]+\.png$/);

    const imgGet = await fetch(ctx.baseUrl + upRes.json.url);
    assert.equal(imgGet.status, 200);
    assert.equal(imgGet.headers.get('content-type'), 'image/png');
    const imgBuf = Buffer.from(await imgGet.arrayBuffer());
    assert.deepEqual(imgBuf, Buffer.from(pngBase64, 'base64'));

    const badUp = await apiReq(ctx.baseUrl, '/api/uploads/image', {
      method: 'POST',
      token: parkToken,
      body: { dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }
    });
    assert.equal(badUp.status, 400);

    const richUpdate = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + p1.json.plan.id, {
      method: 'PUT',
      token: parkToken,
      body: {
        planHtml: `<table><tr><th>항목</th></tr><tr><td>계획1</td></tr></table><script>alert(1)</script>`,
        resultHtml: `<p>완료</p><img src="${upRes.json.url}" class="wp-img" onerror="alert(2)">`
      }
    });
    assert.equal(richUpdate.status, 200);
    assert.ok(richUpdate.json.plan.planHtml.includes('<table>'));
    assert.equal(richUpdate.json.plan.planHtml.includes('<script'), false);
    assert.ok(richUpdate.json.plan.resultHtml.includes(upRes.json.url));
    assert.equal(richUpdate.json.plan.resultHtml.includes('onerror='), false);

    // 4. 일반 파트원이 타인 항목 수정/삭제 불가, 본인 항목 삭제 가능 확인
    const delRes = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + p2.json.plan.id, {
      method: 'DELETE',
      token: parkToken
    });
    assert.equal(delRes.status, 200);

    const wpAfter = await apiReq(ctx.baseUrl, `/api/weekly-plans?mode=week&anchor=${today}`, { token: parkToken });
    const parkAfter = wpAfter.json.rows.find(r => r.name === '박정수');
    assert.equal(parkAfter.totalCount, 1);
    assert.equal(parkAfter.doneCount, 1);
    assert.equal(parkAfter.completionPct, 100);
    assert.ok(parkAfter.cells.some(c => c.items.some(it => it.planHtml.includes('<table>') && it.resultHtml.includes(upRes.json.url))));
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_주간업무계획_지난주불러오기API_본인항목만조회및미완료우선정렬_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    const adminToken = setup.json.token;

    const regPark = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'pw-park' }
    });
    assert.equal(regPark.status, 200);
    const parkToken = regPark.json.token;

    const gRes = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: 2026, title: 'AP4 DL 고도화 KPI', category: 'AI/DL 모델 개발' }
    });
    assert.equal(gRes.status, 200);
    const goalId = gRes.json.goal.id;

    // 2026-12-14~2026-12-20 기준 지난주는 2026-12-07~2026-12-13
    await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '박정수', planDate: '2026-12-08', title: '지난주 완료 업무', isDone: true, planHtml: '<p>완료계획</p>' }
    });
    await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: parkToken,
      body: {
        memberName: '박정수',
        planDate: '2026-12-10',
        title: '지난주 진행중 업무',
        goalId,
        isDone: false,
        planHtml: '<table><tr><th>검증</th></tr></table>',
        resultHtml: '<p>1차 검증 완료</p>'
      }
    });
    await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '박정수', planDate: '2026-11-30', title: '2주 전 미완료 업무', isDone: false }
    });
    await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '박정수', planDate: '2026-12-01', title: '2주 전 완료 업무', isDone: true }
    });
    // 타인 항목은 조회 결과에 포함되지 않아야 한다
    await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: adminToken,
      body: { memberName: '서종학', planDate: '2026-12-10', title: '서종학 지난주 업무', isDone: false }
    });

    const prevRes = await apiReq(ctx.baseUrl, '/api/weekly-plans/previous?date=2026-12-16', { token: parkToken });
    assert.equal(prevRes.status, 200);
    assert.equal(prevRes.json.prevStart, '2026-12-07');
    assert.equal(prevRes.json.prevEnd, '2026-12-13');
    assert.equal(prevRes.json.items.length, 2);
    assert.equal(prevRes.json.items[0].title, '지난주 진행중 업무');
    assert.equal(prevRes.json.items[0].isDone, false);
    assert.equal(prevRes.json.items[0].goalTitle, 'AP4 DL 고도화 KPI');
    assert.ok(prevRes.json.items[0].planHtml.includes('<table>'));
    assert.ok(prevRes.json.items[0].resultHtml.includes('1차 검증 완료'));
    assert.equal(prevRes.json.items[1].title, '지난주 완료 업무');
    assert.equal(prevRes.json.olderPending.length, 1);
    assert.equal(prevRes.json.olderPending[0].title, '2주 전 미완료 업무');
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_주간업무계획_PL과제지정및작성요청_파트원작성완료와권한제어_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    const adminToken = setup.json.token;

    const regPark = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'pw-park' }
    });
    assert.equal(regPark.status, 200);
    const parkToken = regPark.json.token;

    const gRes = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: 2026, title: 'PL 지정 테스트 KPI', category: '기술개발' }
    });
    assert.equal(gRes.status, 200);
    const goalId = gRes.json.goal.id;
    const today = core.todayISO();

    // 1. 일반 파트원이 과제 지정 API 호출 시 403 거부
    const denyAssign = await apiReq(ctx.baseUrl, '/api/weekly-plans/assign', {
      method: 'POST',
      token: parkToken,
      body: { memberName: '이정식', planDate: today, title: '무단 지정' }
    });
    assert.equal(denyAssign.status, 403);

    // 2. PL이 박정수에게 2건 과제 지정·작성 요청
    const req1 = await apiReq(ctx.baseUrl, '/api/weekly-plans/assign', {
      method: 'POST',
      token: adminToken,
      body: {
        memberName: '박정수',
        planDate: today,
        title: 'PL 지정 오검 검증 과제',
        goalId,
        requestNote: '금요일까지 1차 결과 표로 정리해 주세요.'
      }
    });
    assert.equal(req1.status, 200);
    assert.equal(req1.json.plan.assignedBy, '서종학');
    assert.equal(req1.json.plan.requestNote, '금요일까지 1차 결과 표로 정리해 주세요.');
    assert.equal(req1.json.plan.isDone, false);

    const req2 = await apiReq(ctx.baseUrl, '/api/weekly-plans/assign', {
      method: 'POST',
      token: adminToken,
      body: { memberName: '박정수', planDate: today, title: 'PL 지정 취소용 과제' }
    });
    assert.equal(req2.status, 200);

    // 3. 박정수의 주간업무 조회 시 myAssignedRequests 및 셀 assignedPending 반영 확인
    const wpPark = await apiReq(ctx.baseUrl, `/api/weekly-plans?mode=week&anchor=${today}`, { token: parkToken });
    assert.equal(wpPark.status, 200);
    assert.equal(wpPark.json.myAssignedRequests.length, 2);
    assert.equal(wpPark.json.myAssignedRequests[0].goalTitle, 'PL 지정 테스트 KPI');
    const parkRow = wpPark.json.rows.find(r => r.name === '박정수');
    const todayCell = parkRow.cells.find(c => c.date === today);
    assert.equal(todayCell.assignedPending, 2);

    // 4. 박정수가 지정 과제 계획·결과 작성 후 완료 처리
    const writeRes = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + req1.json.plan.id, {
      method: 'PUT',
      token: parkToken,
      body: {
        planHtml: '<p>샘플 50장 검증 계획</p>',
        resultHtml: '<table><tr><th>결과</th></tr><tr><td>오검 2건 감소</td></tr></table>',
        isDone: true
      }
    });
    assert.equal(writeRes.status, 200);
    assert.equal(writeRes.json.plan.isDone, true);
    assert.equal(writeRes.json.plan.assignedBy, '서종학');

    // 5. 완료 후 myAssignedRequests에서 해소됨 확인
    const wpAfterWrite = await apiReq(ctx.baseUrl, `/api/weekly-plans?mode=week&anchor=${today}`, { token: parkToken });
    assert.equal(wpAfterWrite.json.myAssignedRequests.length, 1);

    // 6. 이미 작성·완료된 항목은 PL이라도 삭제 불가(403), 미착수 지정 요청은 PL 취소 가능(200)
    const denyDelStarted = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + req1.json.plan.id, {
      method: 'DELETE',
      token: adminToken
    });
    assert.equal(denyDelStarted.status, 403);

    const cancelReq2 = await apiReq(ctx.baseUrl, '/api/weekly-plans/' + req2.json.plan.id, {
      method: 'DELETE',
      token: adminToken
    });
    assert.equal(cancelReq2.status, 200);

    const wpFinal = await apiReq(ctx.baseUrl, `/api/weekly-plans?mode=week&anchor=${today}`, { token: parkToken });
    assert.equal(wpFinal.json.myAssignedRequests.length, 0);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_주간업무댓글및개인알림API_댓글등록과PL지정시알림생성및읽음처리_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    const adminToken = setup.json.token;

    const regPark = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'pw-park' }
    });
    assert.equal(regPark.status, 200);
    const parkToken = regPark.json.token;
    const today = core.todayISO();

    // 1. PL이 박정수에게 과제 지정 시 박정수에게 알림 1건 생성
    const assignRes = await apiReq(ctx.baseUrl, '/api/weekly-plans/assign', {
      method: 'POST',
      token: adminToken,
      body: { memberName: '박정수', planDate: today, title: 'AP4 DL 검증', requestNote: '오늘 중 계획 등록 부탁' }
    });
    assert.equal(assignRes.status, 200);
    const planId = assignRes.json.plan.id;

    const parkNotif1 = await apiReq(ctx.baseUrl, '/api/notifications', { token: parkToken });
    assert.equal(parkNotif1.status, 200);
    assert.equal(parkNotif1.json.unreadCount, 1);
    assert.equal(parkNotif1.json.items[0].kind, 'assign');
    assert.equal(parkNotif1.json.items[0].targetPlanId, planId);

    // 2. PL이 해당 주간업무 항목에 댓글 달면 박정수에게 comment 알림 1건 추가 (PL 본인에게는 미발송)
    const c1 = await apiReq(ctx.baseUrl, `/api/weekly-plans/${planId}/comments`, {
      method: 'POST',
      token: adminToken,
      body: { content: '재검률 기준 수치도 표로 같이 넣어주세요.' }
    });
    assert.equal(c1.status, 200);

    const adminNotifAfterC1 = await apiReq(ctx.baseUrl, '/api/notifications', { token: adminToken });
    assert.equal(adminNotifAfterC1.json.unreadCount, 0);

    const parkNotif2 = await apiReq(ctx.baseUrl, '/api/notifications', { token: parkToken });
    assert.equal(parkNotif2.json.unreadCount, 2);
    assert.equal(parkNotif2.json.items[0].kind, 'comment');
    assert.ok(parkNotif2.json.items[0].message.includes('재검률 기준 수치'));

    // 3. 박정수가 답글 달면 지정/이전 댓글 작성자인 PL(서종학)에게 알림 생성
    const c2 = await apiReq(ctx.baseUrl, `/api/weekly-plans/${planId}/comments`, {
      method: 'POST',
      token: parkToken,
      body: { content: '네 알겠습니다. 오후 중으로 반영하겠습니다.' }
    });
    assert.equal(c2.status, 200);

    const adminNotifAfterC2 = await apiReq(ctx.baseUrl, '/api/notifications', { token: adminToken });
    assert.equal(adminNotifAfterC2.json.unreadCount, 1);
    assert.equal(adminNotifAfterC2.json.items[0].kind, 'comment');

    // 4. 댓글 조회 및 삭제 권한 (타 일반인은 PL 댓글 삭제 불가, 작성자 본인 삭제 가능)
    const listC = await apiReq(ctx.baseUrl, `/api/weekly-plans/${planId}/comments`, { token: parkToken });
    assert.equal(listC.status, 200);
    assert.equal(listC.json.comments.length, 2);

    const denyDelPlComment = await apiReq(ctx.baseUrl, `/api/weekly-plans/comments/${c1.json.comment.id}`, {
      method: 'DELETE',
      token: parkToken
    });
    assert.equal(denyDelPlComment.status, 403);

    const delOwnComment = await apiReq(ctx.baseUrl, `/api/weekly-plans/comments/${c2.json.comment.id}`, {
      method: 'DELETE',
      token: parkToken
    });
    assert.equal(delOwnComment.status, 200);

    // 5. 단건 읽음 및 전체 읽음 처리 확인
    const readOne = await apiReq(ctx.baseUrl, `/api/notifications/${parkNotif2.json.items[0].id}/read`, {
      method: 'POST',
      token: parkToken
    });
    assert.equal(readOne.status, 200);
    assert.equal(readOne.json.unreadCount, 1);

    const readAll = await apiReq(ctx.baseUrl, '/api/notifications/read-all', {
      method: 'POST',
      token: parkToken
    });
    assert.equal(readAll.status, 200);
    assert.equal(readAll.json.unreadCount, 0);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_27년목표_인원효율화목표저장및대시보드Summary자동집계_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;
    const yr = Number(core.todayISO().slice(0, 4));

    const g1 = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: yr, title: '자동판정 고도화', category: '검사자동화', headcountSaving: 1.5 }
    });
    assert.equal(g1.status, 200);
    assert.equal(g1.json.goal.headcountSaving, 1.5);

    const g2 = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: yr, title: 'DL 필터링 확산', category: 'AI/DL 모델 개발', headcountSaving: 2.0 }
    });
    assert.equal(g2.status, 200);

    const dash = await apiReq(ctx.baseUrl, `/api/dashboard?granularity=week&year=${yr}`, { token: adminToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.json.summary.totalHeadcountSaving, 3.5);
    assert.equal(dash.json.goalProgress.length, 2);
    assert.equal(dash.json.goalProgress[0].headcountSaving, 1.5);

    // 세부 과제별 인원 효율화 입력 시 과제 합계가 목표·대시보드 Summary에 자동 집계되어야 함
    const t1 = await apiReq(ctx.baseUrl, '/api/tasks', {
      method: 'POST',
      token: adminToken,
      body: {
        goalId: g1.json.goal.id,
        owner: '서종학',
        title: 'AP4 DL 1차 효율화',
        startDate: `${yr}-01-10`,
        dueDate: `${yr}-05-30`,
        headcountSaving: 65
      }
    });
    assert.equal(t1.status, 200);
    assert.equal(t1.json.task.headcountSaving, 65);

    const t2 = await apiReq(ctx.baseUrl, '/api/tasks', {
      method: 'POST',
      token: adminToken,
      body: {
        goalId: g2.json.goal.id,
        owner: '서종학',
        title: '자동판정 2차 효율화',
        startDate: `${yr}-04-01`,
        dueDate: `${yr}-10-31`,
        headcountSaving: 75
      }
    });
    assert.equal(t2.status, 200);

    const dash2 = await apiReq(ctx.baseUrl, `/api/dashboard?granularity=week&year=${yr}`, { token: adminToken });
    assert.equal(dash2.status, 200);
    assert.equal(dash2.json.summary.totalHeadcountSaving, 140);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_기술역량분기별이력및마감잠금_누적저장과전분기비교및잠금차단_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    const adminToken = setup.json.token;

    // 1. 2026-Q4 자기평가 저장
    const rQ4 = await apiReq(ctx.baseUrl, '/api/competency/eval', {
      method: 'POST',
      token: adminToken,
      body: { type: 'self', quarter: '2026-Q4', scores: [3, 3, 3, 3, 3, 3] }
    });
    assert.equal(rQ4.status, 200);

    // 2. 2027-Q1 자기평가 저장 (성장)
    const rQ1 = await apiReq(ctx.baseUrl, '/api/competency/eval', {
      method: 'POST',
      token: adminToken,
      body: { type: 'self', quarter: '2027-Q1', scores: [4, 4, 4, 4, 4, 4] }
    });
    assert.equal(rQ1.status, 200);

    // 3. 2027-Q1 조회 시 현재·전분기(2026-Q4)·2개 분기 이력 모두 반환 확인
    const getQ1 = await apiReq(ctx.baseUrl, '/api/competency?quarter=2027-Q1', { token: adminToken });
    assert.equal(getQ1.status, 200);
    assert.equal(getQ1.json.quarter, '2027-Q1');
    assert.equal(getQ1.json.prevQuarter, '2026-Q4');
    assert.deepEqual(getQ1.json.self['서종학'], [4, 4, 4, 4, 4, 4]);
    assert.deepEqual(getQ1.json.prevSelf['서종학'], [3, 3, 3, 3, 3, 3]);
    const hist = getQ1.json.quarterHistory['서종학'];
    assert.ok(Array.isArray(hist) && hist.length >= 2);
    assert.equal(hist.find(h => h.quarter === '2026-Q4').combined, 3);
    assert.equal(hist.find(h => h.quarter === '2027-Q1').combined, 4);

    // 4. 2026-Q4 분기 마감(잠금) -> 수정 시도 시 403 차단
    const lockRes = await apiReq(ctx.baseUrl, '/api/competency/quarter-lock', {
      method: 'POST',
      token: adminToken,
      body: { quarter: '2026-Q4', locked: true }
    });
    assert.equal(lockRes.status, 200);
    assert.equal(lockRes.json.lock.isLocked, true);

    const blocked = await apiReq(ctx.baseUrl, '/api/competency/eval', {
      method: 'POST',
      token: adminToken,
      body: { type: 'self', quarter: '2026-Q4', scores: [5, 5, 5, 5, 5, 5] }
    });
    assert.equal(blocked.status, 403);

    // 5. 마감 해제 -> 다시 수정 가능
    const unlockRes = await apiReq(ctx.baseUrl, '/api/competency/quarter-lock', {
      method: 'POST',
      token: adminToken,
      body: { quarter: '2026-Q4', locked: false }
    });
    assert.equal(unlockRes.status, 200);
    assert.equal(unlockRes.json.lock.isLocked, false);

    const retryOk = await apiReq(ctx.baseUrl, '/api/competency/eval', {
      method: 'POST',
      token: adminToken,
      body: { type: 'self', quarter: '2026-Q4', scores: [3, 4, 3, 4, 3, 4] }
    });
    assert.equal(retryOk.status, 200);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_업무히스토리API_개인별과제별필터및시간순정렬_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: false });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    const adminToken = setup.json.token;

    const g1 = await apiReq(ctx.baseUrl, '/api/goals', {
      method: 'POST',
      token: adminToken,
      body: { year: 2027, title: '히스토리 목표 A', category: 'AI/DL 모델 개발', headcountSaving: 50 }
    });
    assert.equal(g1.status, 200);
    const goalId = g1.json.goal.id;

    await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: adminToken,
      body: { memberName: '서종학', planDate: '2026-12-08', title: '2차 검증', goalId, isDone: false, planHtml: '<p>2차 계획</p>' }
    });
    await apiReq(ctx.baseUrl, '/api/weekly-plans', {
      method: 'POST',
      token: adminToken,
      body: { memberName: '서종학', planDate: '2026-12-01', title: '1차 기준 수립', goalId, isDone: true, planHtml: '<p>1차 계획</p>', resultHtml: '<p>1차 완료</p>' }
    });

    const histAsc = await apiReq(ctx.baseUrl, `/api/weekly-plans/history?member=${encodeURIComponent('서종학')}&goalId=${encodeURIComponent(goalId)}&order=asc`, { token: adminToken });
    assert.equal(histAsc.status, 200);
    assert.equal(histAsc.json.totalCount, 2);
    assert.equal(histAsc.json.doneCount, 1);
    assert.equal(histAsc.json.items[0].planDate, '2026-12-01');
    assert.equal(histAsc.json.items[1].planDate, '2026-12-08');
    assert.equal(histAsc.json.items[0].goalTitle, '히스토리 목표 A');

    const histDone = await apiReq(ctx.baseUrl, `/api/weekly-plans/history?member=${encodeURIComponent('서종학')}&status=done`, { token: adminToken });
    assert.equal(histDone.status, 200);
    assert.equal(histDone.json.items.length, 1);
    assert.equal(histDone.json.items[0].title, '1차 기준 수립');
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_성과평가API_PL전용권한및가중치저장분기확정연간종합_정상동작', async () => {
  const ctx = await startTestServer(null, { seedSample: true });
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    const adminToken = setup.json.token;

    const regPark = await apiReq(ctx.baseUrl, '/api/register', {
      method: 'POST',
      body: { name: '박정수', password: 'pw-park' }
    });
    assert.equal(regPark.status, 200);
    const parkToken = regPark.json.token;

    // 1. 일반 파트원은 성과 평가 조회/저장 모두 403 차단
    const denyGet = await apiReq(ctx.baseUrl, '/api/performance?quarter=2026-Q4', { token: parkToken });
    assert.equal(denyGet.status, 403);
    const denyPost = await apiReq(ctx.baseUrl, '/api/performance/save', {
      method: 'POST',
      token: parkToken,
      body: { weights: { goal: 50, exec: 20, comp: 20, work: 10 } }
    });
    assert.equal(denyPost.status, 403);

    // 2. PL 분기 성과 조회
    const qRes = await apiReq(ctx.baseUrl, '/api/performance?quarter=2026-Q4', { token: adminToken });
    assert.equal(qRes.status, 200);
    assert.equal(qRes.json.isAnnual, false);
    assert.ok(Array.isArray(qRes.json.rows) && qRes.json.rows.length >= 6);
    assert.deepEqual(qRes.json.weights, { goal: 40, exec: 25, comp: 25, work: 10 });

    // 3. PL 가중치 변경 + 정성 조정 + 코멘트 + 분기 확정
    const entries = qRes.json.rows.map(r => ({
      memberName: r.memberName,
      plAdjust: r.memberName === '박정수' ? 5 : 0,
      plComment: r.memberName === '박정수' ? '핵심 과제 기여 우수' : ''
    }));
    const saveRes = await apiReq(ctx.baseUrl, '/api/performance/save', {
      method: 'POST',
      token: adminToken,
      body: {
        quarter: '2026-Q4',
        weights: { goal: 45, exec: 25, comp: 20, work: 10 },
        entries,
        finalize: true
      }
    });
    assert.equal(saveRes.status, 200);
    assert.deepEqual(saveRes.json.weights, { goal: 45, exec: 25, comp: 20, work: 10 });

    const qAfter = await apiReq(ctx.baseUrl, '/api/performance?quarter=2026-Q4', { token: adminToken });
    assert.equal(qAfter.status, 200);
    assert.equal(qAfter.json.isFinalized, true);
    const parkRow = qAfter.json.rows.find(r => r.memberName === '박정수');
    assert.equal(parkRow.plAdjust, 5);
    assert.equal(parkRow.plComment, '핵심 과제 기여 우수');
    assert.ok(['S', 'A', 'B', 'C'].includes(parkRow.grade));

    // 4. 연말 종합(YYYY-ALL) 롤업 조회 확인
    const annRes = await apiReq(ctx.baseUrl, '/api/performance?quarter=2026-ALL', { token: adminToken });
    assert.equal(annRes.status, 200);
    assert.equal(annRes.json.isAnnual, true);
    const parkAnn = annRes.json.rows.find(r => r.memberName === '박정수');
    assert.ok(parkAnn.countedQuarters >= 1);
    assert.equal(parkAnn.quarterScores.Q4, parkRow.finalScore);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});
