'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { createAppServer } = require('../server');
const { createDemoAdapter } = require('../assets/demo');
const core = require('../assets/core');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'smartwork-test-'));
}

async function startTestServer() {
  const dataDir = makeTempDir();
  const appServer = createAppServer({
    rootDir: path.resolve(__dirname, '..'),
    dataDir,
    port: 0,
    host: '127.0.0.1',
    logLevel: 'ERROR'
  });
  await new Promise(resolve => appServer.server.listen(0, '127.0.0.1', resolve));
  const addr = appServer.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { appServer, dataDir, baseUrl, port: addr.port };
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

test('test_서버인증및보안_초기설정로그인실패차단과비정상URL방어_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    // 1. 초기 상태 확인
    const st0 = await apiReq(ctx.baseUrl, '/api/status');
    assert.equal(st0.status, 200);
    assert.equal(st0.json.needsSetup, true);

    // 2. 초기 PL 계정 설정
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    assert.equal(setup.status, 200);
    assert.ok(setup.json.token);

    // 3. 비정상 URL 요청(raw socket) 시 400 반환 및 서버 생존 확인
    const rawResp = await new Promise((resolve, reject) => {
      const sock = net.connect(ctx.port, '127.0.0.1', () => {
        sock.write('GET http://[::1 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
      });
      let buf = '';
      sock.on('data', d => { buf += d.toString('utf8'); });
      sock.on('end', () => resolve(buf));
      sock.on('error', reject);
    });
    assert.ok(rawResp.includes('400') || rawResp.includes('Bad Request'), '비정상 URL은 400 응답이어야 함');

    // 서버가 살아 있는지 재확인
    const stAlive = await apiReq(ctx.baseUrl, '/api/status');
    assert.equal(stAlive.status, 200);

    // 4. 로그인 연속 실패 10회 후 11회차에 429 Rate Limit 확인
    for (let i = 0; i < 10; i++) {
      const fail = await apiReq(ctx.baseUrl, '/api/login', {
        method: 'POST',
        body: { name: '서(PL)', password: 'wrong' }
      });
      assert.equal(fail.status, 401);
    }
    const blocked = await apiReq(ctx.baseUrl, '/api/login', {
      method: 'POST',
      body: { name: '서(PL)', password: 'pass1234' }
    });
    assert.equal(blocked.status, 429);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_정적파일및권한_에셋서빙과비허용경로차단및이미지접근제어_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    // 정적 파일 서빙 및 민감 파일 차단
    const idx = await apiReq(ctx.baseUrl, '/');
    assert.equal(idx.status, 200);
    assert.ok(idx.text.includes('./assets/core.js'));

    const coreJs = await apiReq(ctx.baseUrl, '/assets/core.js');
    assert.equal(coreJs.status, 200);

    const blockedAnon = await apiReq(ctx.baseUrl, '/server.js');
    assert.equal(blockedAnon.status, 401);

    const blockedAuthed = await apiReq(ctx.baseUrl, '/server.js', { token: adminToken });
    assert.equal(blockedAuthed.status, 404);

    const blockedData = await apiReq(ctx.baseUrl, '/data.json', { token: adminToken });
    assert.equal(blockedData.status, 404);

    // 박 책임, 이 책임 계정 생성 및 로그인
    await apiReq(ctx.baseUrl, '/api/accounts', { method: 'POST', token: adminToken, body: { name: '박 책임', password: 'park1234' } });
    await apiReq(ctx.baseUrl, '/api/accounts', { method: 'POST', token: adminToken, body: { name: '이 책임', password: 'lee1234' } });
    const parkLogin = await apiReq(ctx.baseUrl, '/api/login', { method: 'POST', body: { name: '박 책임', password: 'park1234' } });
    const leeLogin = await apiReq(ctx.baseUrl, '/api/login', { method: 'POST', body: { name: '이 책임', password: 'lee1234' } });

    // 박 책임이 이미지 업로드 (1x1 PNG base64)
    const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const up = await apiReq(ctx.baseUrl, '/api/upload', {
      method: 'POST',
      token: parkLogin.json.token,
      body: { name: 'sample.png', mime: 'image/png', dataBase64: png1x1 }
    });
    assert.equal(up.status, 200);
    const imgPath = up.json.url;

    // 쿼리 ?token= 만으로는 인증되지 않아야 함
    const queryAuth = await apiReq(ctx.baseUrl, `${imgPath}?token=${parkLogin.json.token}`);
    assert.equal(queryAuth.status, 401);

    // 작성자(박 책임)와 PL은 이미지 조회 가능, 타인(이 책임)은 403 차단
    const parkGet = await apiReq(ctx.baseUrl, imgPath, { token: parkLogin.json.token });
    assert.equal(parkGet.status, 200);
    const adminGet = await apiReq(ctx.baseUrl, imgPath, { token: adminToken });
    assert.equal(adminGet.status, 200);
    const leeGet = await apiReq(ctx.baseUrl, imgPath, { token: leeLogin.json.token });
    assert.equal(leeGet.status, 403);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_데이터병합및파트원관리백업복원_전체흐름_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    // 1. 파트원 추가 및 이름 변경
    const addMem = await apiReq(ctx.baseUrl, '/api/members', { method: 'POST', token: adminToken, body: { name: '김 선임' } });
    assert.equal(addMem.status, 200);
    assert.ok(addMem.json.members.includes('김 선임'));

    // 2. PL이 새로 추가된 파트원 명의로 업무 등록
    const curDataRes = await apiReq(ctx.baseUrl, '/api/data', { token: adminToken });
    const nextData = curDataRes.json.data;
    nextData.tasks.push({
      id: 'task_kim_1',
      owner: '김 선임',
      title: '신규 파트원 과제',
      category: '기술개발',
      priority: '중',
      due: '2026-12-20',
      status: '진행',
      created: '2026-12-13'
    });
    const saveRes = await apiReq(ctx.baseUrl, '/api/data', { method: 'POST', token: adminToken, body: { data: nextData } });
    assert.equal(saveRes.status, 200);

    // 이름 변경 시 해당 업무의 owner도 함께 변경되어야 함
    const renameRes = await apiReq(ctx.baseUrl, '/api/members', {
      method: 'PUT',
      token: adminToken,
      body: { oldName: '김 선임', newName: '김 책임' }
    });
    assert.equal(renameRes.status, 200);

    const afterRename = await apiReq(ctx.baseUrl, '/api/data', { token: adminToken });
    const renamedTask = afterRename.json.data.tasks.find(t => t.id === 'task_kim_1');
    assert.equal(renamedTask.owner, '김 책임');

    // 3. 백업 다운로드 후 파트원 제외, 이어서 복원으로 원상 회복
    const backup = await apiReq(ctx.baseUrl, '/api/backup', { token: adminToken });
    assert.equal(backup.status, 200);

    const delMem = await apiReq(ctx.baseUrl, '/api/members', { method: 'DELETE', token: adminToken, body: { name: '김 책임' } });
    assert.equal(delMem.status, 200);
    assert.ok(!delMem.json.members.includes('김 책임'));

    const restore = await apiReq(ctx.baseUrl, '/api/restore', { method: 'POST', token: adminToken, body: backup.json });
    assert.equal(restore.status, 200);
    assert.ok(restore.json.data.members.includes('김 책임'));
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});

test('test_데모어댑터_로컬스토리지기반CRUD와파트원관리_정상동작', async () => {
  const memMap = new Map();
  const mockStorage = {
    getItem: k => (memMap.has(k) ? memMap.get(k) : null),
    setItem: (k, v) => memMap.set(k, String(v)),
    removeItem: k => memMap.delete(k)
  };
  const demo = createDemoAdapter(mockStorage);

  const st = await (await demo.api('/api/status')).json();
  assert.equal(st.demo, true);

  const login = await demo.api('/api/login', { method: 'POST', body: { name: '서(PL)' } });
  assert.equal(login.status, 200);

  const addPlan = await demo.api('/api/plan-results', {
    method: 'POST',
    body: { type: 'plan', category: '업무', title: '테스트 계획', weekStart: '2026-12-07' }
  });
  assert.equal(addPlan.status, 200);

  const addMem = await demo.api('/api/members', { method: 'POST', body: { name: '홍 선임' } });
  assert.equal(addMem.status, 200);
  const addMemJson = await addMem.json();
  assert.ok(addMemJson.members.includes('홍 선임'));
});

test('test_일별자동백업_저장시당일스냅샷생성과PL다운로드권한_정상동작', async () => {
  const ctx = await startTestServer();
  try {
    const setup = await apiReq(ctx.baseUrl, '/api/setup', { method: 'POST', body: { password: 'pass1234' } });
    const adminToken = setup.json.token;

    // 당일 일별 백업 파일이 backups/ 폴더에 자동 생성되었는지 확인
    const expectedFile = `data_${core.todayISO()}.json`;
    assert.ok(fs.existsSync(path.join(ctx.appServer.BACKUP_DIR, expectedFile)));

    // PL 목록 조회 및 파일 다운로드 200 확인
    const listRes = await apiReq(ctx.baseUrl, '/api/backups', { token: adminToken });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.backups.some(b => b.file === expectedFile));

    const dlRes = await apiReq(ctx.baseUrl, `/api/backups/${expectedFile}`, { token: adminToken });
    assert.equal(dlRes.status, 200);
    assert.ok(dlRes.json && dlRes.json.app && Array.isArray(dlRes.json.app.tasks));

    // 일반 파트원은 403으로 차단되어야 함
    await apiReq(ctx.baseUrl, '/api/accounts', { method: 'POST', token: adminToken, body: { name: '박 책임', password: 'park1234' } });
    const parkLogin = await apiReq(ctx.baseUrl, '/api/login', { method: 'POST', body: { name: '박 책임', password: 'park1234' } });

    const parkList = await apiReq(ctx.baseUrl, '/api/backups', { token: parkLogin.json.token });
    assert.equal(parkList.status, 403);
    const parkDl = await apiReq(ctx.baseUrl, `/api/backups/${expectedFile}`, { token: parkLogin.json.token });
    assert.equal(parkDl.status, 403);
  } finally {
    await ctx.appServer.close();
    fs.rmSync(ctx.dataDir, { recursive: true, force: true });
  }
});
