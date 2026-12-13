(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./core'));
  } else {
    root.SmartWorkDemo = factory(root.SmartWorkCore);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';

  const DEMO_KEY = 'smartwork_demo_v2';
  const MAX_DEMO_BASE64_LEN = 7 * 1024 * 1024;
  const MIN_PW_LEN = 4;

  function createDemoAdapter(storageProvider) {
    const storage = storageProvider || (typeof localStorage !== 'undefined' ? localStorage : null);
    let demoUser = null;
    let demoStore = null;

    function demoSeedStore() {
      const app = core.buildSeedApp();
      const mon = core.mondayOf('');
      const lastMon = core.addDaysISO(mon, -7);
      const now = new Date().toISOString();
      const admin = core.getAdmin(app);
      const pr = (id, owner, weekStart, type, title, achievement, body) => ({
        id,
        owner,
        weekStart,
        type,
        category: '업무',
        title,
        body: body || '',
        table: null,
        images: [],
        linkedTaskId: null,
        linkedPlanId: null,
        achievement: achievement || null,
        carriedFrom: null,
        createdAt: now,
        updatedAt: now
      });

      app.logs = [
        { id: 'demolog1', taskId: 't1', owner: '박 책임', date: core.todayISO(), status: '진행', detail: 'Filtering 조건 1차 검증 완료 (테스트 데이터)', issue: '', updatedAt: now },
        { id: 'demolog2', taskId: 't3', owner: '이 선임', date: core.todayISO(), status: '완료', detail: 'Recipe 조건 개선 적용 (테스트 데이터)', issue: '', updatedAt: now }
      ];
      app.planResults = [
        pr('demoplan1', admin, mon, 'plan', '주간 계획 달성 체크 운영 시작', 'done'),
        pr('demoplan2', admin, mon, 'plan', '검사 자동화 과제 현황 점검', 'partial'),
        pr('demoplan3', admin, mon, 'plan', '파트원 역량 평가 입력 안내', null),
        pr('demoresult1', admin, mon, 'result', '대시보드 단순화 반영', null, '주간 계획 달성률과 개인 역량 중심으로 정리했습니다. (테스트 데이터)'),
        pr('demoplan4', '박 책임', mon, 'plan', 'AP4 DL Filtering 조건 검증', 'done'),
        pr('demoplan5', '박 책임', mon, 'plan', '검증 결과 공유 자료 작성', null),
        pr('demoplan6', '이 선임', mon, 'plan', 'ADJ Recipe 최적화 적용', 'missed'),
        pr('demoplan7', admin, lastMon, 'plan', '지난주 미달성 이월 테스트 항목', 'missed')
      ];

      const accounts = {};
      core.getPeople(app).forEach(n => { accounts[n] = true; });
      return { app, accounts, images: {}, imageOwners: {} };
    }

    function loadStore() {
      if (demoStore) return demoStore;
      try {
        const raw = storage ? storage.getItem(DEMO_KEY) : null;
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.app && Array.isArray(parsed.app.tasks)) {
            demoStore = parsed;
            demoStore.app = core.ensureAppShape(demoStore.app);
            if (!demoStore.images) demoStore.images = {};
            if (!demoStore.imageOwners) demoStore.imageOwners = {};
            if (!demoStore.accounts) demoStore.accounts = {};
            return demoStore;
          }
        }
      } catch (e) { /* 시드 재생성 */ }
      demoStore = demoSeedStore();
      saveStore();
      return demoStore;
    }

    function saveStore() {
      try {
        if (storage) storage.setItem(DEMO_KEY, JSON.stringify(demoStore));
        return true;
      } catch (e) {
        return false;
      }
    }

    function resetStore() {
      demoStore = null;
      demoUser = null;
      try {
        if (storage) storage.removeItem(DEMO_KEY);
      } catch (e) { /* 무시 */ }
    }

    function setCurrentUser(name) {
      demoUser = name || null;
    }

    function getCurrentUser() {
      return demoUser;
    }

    function getImageDataUrl(file) {
      loadStore();
      return (demoStore.images && demoStore.images[file]) || null;
    }

    function jsonRes(status, obj, downloadName) {
      const body = JSON.stringify(obj);
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => JSON.parse(body),
        blob: async () => new Blob([body], { type: 'application/json' }),
        headers: {
          get: h => String(h).toLowerCase() === 'content-disposition' && downloadName
            ? 'attachment; filename="' + downloadName + '"'
            : null
        }
      };
    }

    function canAccessDemoImage(me, file) {
      const admin = core.getAdmin(demoStore.app);
      if (me === admin) return true;
      if (demoStore.imageOwners && demoStore.imageOwners[file] === me) return true;
      return demoStore.app.planResults.some(
        e => e.owner === me && Array.isArray(e.images) && e.images.some(im => im.file === file)
      );
    }

    async function api(reqPath, opts) {
      loadStore();
      const o = opts || {};
      const url = new URL(reqPath, 'http://demo.local');
      const p = url.pathname;
      const method = o.method || 'GET';
      const b = o.body || {};
      const admin = core.getAdmin(demoStore.app);
      const people = core.getPeople(demoStore.app);

      if (p === '/api/status' && method === 'GET') {
        return jsonRes(200, { needsSetup: false, admin, members: core.getMembers(demoStore.app), people, demo: true });
      }
      if (p === '/api/login' && method === 'POST') {
        if (!people.includes(b.name)) return jsonRes(401, { error: '명단에 없는 이름입니다.' });
        demoUser = b.name;
        return jsonRes(200, { token: 'demo', name: b.name, role: b.name === admin ? 'admin' : 'member' });
      }

      const me = demoUser;
      if (!me) return jsonRes(401, { error: '로그인이 필요합니다.' });
      const isAdmin = me === admin;

      if (p === '/api/logout' && method === 'POST') return jsonRes(200, { ok: true });
      if (p === '/api/data' && method === 'GET') return jsonRes(200, { name: me, data: core.viewFor(demoStore.app, me) });

      if (p === '/api/data' && method === 'POST') {
        const r = core.mergeSubmit(demoStore.app, me, b.data, b.deletedIds);
        if (r.error) return jsonRes(403, { error: r.error });
        demoStore.app = r.data;
        if (!saveStore()) return jsonRes(500, { error: '브라우저 저장 공간이 부족합니다.' });
        return jsonRes(200, { ok: true });
      }

      if (p === '/api/weekly' && method === 'GET') {
        return jsonRes(200, core.weeklyReport(demoStore.app, me, url.searchParams.get('start') || ''));
      }
      if (p === '/api/plan-summary' && method === 'GET') {
        return jsonRes(200, core.planSummary(demoStore.app, me, url.searchParams.get('start') || ''));
      }
      if (p === '/api/plan-results/carry-over' && method === 'POST') {
        const res = core.carryOver(demoStore.app, me, b.toWeekStart || b.start || '', () => 'demo' + core.randomHex(6));
        if (res.carried) saveStore();
        return jsonRes(200, res);
      }
      if (p === '/api/plan-results' && method === 'GET') {
        const start = core.mondayOf(url.searchParams.get('start') || '');
        const entries = core.prVisible(demoStore.app, me, url.searchParams.get('owner') || '')
          .filter(e => e.weekStart === start)
          .sort((a, b2) => String(a.createdAt || '').localeCompare(String(b2.createdAt || '')));
        return jsonRes(200, {
          start,
          end: core.addDaysISO(start, 6),
          me,
          isAdmin,
          people,
          categories: core.PR_CATEGORIES,
          entries: core.clone(entries)
        });
      }
      if (p === '/api/plan-results' && method === 'POST') {
        const r = core.sanitizeEntry(b, me, null, {
          idGen: () => 'demo' + core.randomHex(6),
          imageExists: file => !!demoStore.images[file]
        });
        if (r.error) return jsonRes(400, { error: r.error });
        demoStore.app.planResults.push(r.entry);
        saveStore();
        return jsonRes(200, { ok: true, entry: core.clone(r.entry) });
      }

      const achMatch = /^\/api\/plan-results\/([a-z0-9]+)\/achievement$/.exec(p);
      if (achMatch && method === 'POST') {
        const entry = demoStore.app.planResults.find(e => e.id === achMatch[1]);
        if (!entry) return jsonRes(404, { error: '항목을 찾을 수 없습니다.' });
        if (entry.owner !== me) return jsonRes(403, { error: '본인 계획만 달성 체크할 수 있습니다.' });
        if (entry.type !== 'plan') return jsonRes(400, { error: '계획 항목만 달성 체크할 수 있습니다.' });
        if (b.achievement !== null && !core.ACH_STATES.includes(b.achievement)) {
          return jsonRes(400, { error: '달성 상태가 올바르지 않습니다. (done/partial/missed/null)' });
        }
        entry.achievement = b.achievement;
        entry.updatedAt = new Date().toISOString();
        saveStore();
        const stats = core.planStats(demoStore.app.planResults.filter(e => e.owner === me && e.weekStart === entry.weekStart));
        return jsonRes(200, { ok: true, entry: core.clone(entry), stats });
      }

      const prMatch = /^\/api\/plan-results\/([a-z0-9]+)$/.exec(p);
      if (prMatch && (method === 'PUT' || method === 'DELETE')) {
        const idx = demoStore.app.planResults.findIndex(e => e.id === prMatch[1]);
        if (idx < 0) return jsonRes(404, { error: '항목을 찾을 수 없습니다.' });
        const cur = demoStore.app.planResults[idx];
        if (cur.owner !== me) return jsonRes(403, { error: '본인이 작성한 항목만 수정/삭제할 수 있습니다.' });
        if (method === 'DELETE') {
          demoStore.app.planResults.splice(idx, 1);
          saveStore();
          return jsonRes(200, { ok: true });
        }
        const r = core.sanitizeEntry(b, me, cur, { imageExists: file => !!demoStore.images[file] });
        if (r.error) return jsonRes(400, { error: r.error });
        demoStore.app.planResults[idx] = r.entry;
        saveStore();
        return jsonRes(200, { ok: true, entry: core.clone(r.entry) });
      }

      if (p === '/api/upload' && method === 'POST') {
        const ext = core.IMAGE_EXT_BY_MIME[String(b.mime || '')];
        if (!ext) return jsonRes(400, { error: '이미지 파일만 첨부할 수 있습니다. (png/jpg/gif/webp/bmp)' });
        if (!b.dataBase64) return jsonRes(400, { error: '이미지 데이터가 비어 있습니다.' });
        if (String(b.dataBase64).length > MAX_DEMO_BASE64_LEN) return jsonRes(400, { error: '이미지는 5MB 이하만 첨부할 수 있습니다.' });
        const file = 'demo' + core.randomHex(8) + '.' + ext;
        demoStore.images[file] = 'data:' + b.mime + ';base64,' + b.dataBase64;
        demoStore.imageOwners[file] = me;
        if (!saveStore()) {
          delete demoStore.images[file];
          delete demoStore.imageOwners[file];
          return jsonRes(500, { error: '브라우저 저장 공간이 부족해 이미지를 저장하지 못했습니다.' });
        }
        return jsonRes(200, { ok: true, file, name: String(b.name || file).slice(0, core.MAX_FILE_NAME_LEN), url: '/uploads/' + file });
      }

      const upMatch = /^\/uploads\/([a-z0-9]+\.(png|jpg|jpeg|gif|webp|bmp))$/.exec(p);
      if (upMatch && method === 'GET') {
        const file = upMatch[1];
        if (!canAccessDemoImage(me, file)) return jsonRes(403, { error: '해당 이미지를 볼 수 있는 권한이 없습니다.' });
        if (!demoStore.images[file]) return jsonRes(404, { error: '이미지를 찾을 수 없습니다.' });
        return {
          ok: true,
          status: 200,
          blob: async () => await (await fetch(demoStore.images[file])).blob(),
          json: async () => ({ url: demoStore.images[file] }),
          headers: { get: () => null }
        };
      }

      if (p === '/api/monthly' && method === 'GET') {
        const r = core.monthlyRollup(demoStore.app, me, url.searchParams.get('month') || '', url.searchParams.get('quarter') || '');
        if (r.error) return jsonRes(400, { error: r.error });
        return jsonRes(200, r);
      }

      if (p === '/api/my-data' && method === 'GET') {
        const fname = 'smartwork_' + me.replace(/[()]/g, '') + '_' + core.todayISO().replace(/-/g, '') + '.json';
        return jsonRes(200, core.myData(demoStore.app, me), encodeURIComponent(fname));
      }

      if (p === '/api/backup' && method === 'GET') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 전체 백업을 받을 수 있습니다.' });
        return jsonRes(200, { type: 'smartwork-backup', version: 2, exportedAt: new Date().toISOString(), data: demoStore.app }, 'smart-work-backup-' + core.todayISO() + '.json');
      }

      if (p === '/api/backups' && method === 'GET') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 일별 백업 목록을 조회할 수 있습니다.' });
        return jsonRes(200, { backups: [], keepDays: 30, demo: true });
      }

      if (p === '/api/restore' && method === 'POST') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 백업을 복원할 수 있습니다.' });
        const v = core.validateBackupPayload(b);
        if (v.error) return jsonRes(400, { error: v.error });
        demoStore.app = v.app;
        saveStore();
        return jsonRes(200, { ok: true, data: core.viewFor(demoStore.app, me) });
      }

      if (p === '/api/accounts' && method === 'GET') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 계정을 관리할 수 있습니다.' });
        return jsonRes(200, { accounts: people.map(n => ({ name: n, hasAccount: !!demoStore.accounts[n] })) });
      }

      if (p === '/api/accounts' && method === 'POST') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 계정을 관리할 수 있습니다.' });
        if (!people.includes(b.name)) return jsonRes(400, { error: '명단에 없는 이름입니다.' });
        if (!b.password || String(b.password).length < MIN_PW_LEN) return jsonRes(400, { error: `비밀번호는 ${MIN_PW_LEN}자 이상이어야 합니다.` });
        demoStore.accounts[b.name] = true;
        saveStore();
        return jsonRes(200, { ok: true });
      }

      if (p === '/api/members' && method === 'POST') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const name = String(b.name || '').trim().slice(0, 40);
        const role = String(b.role || '파트원').trim().slice(0, 30) || '파트원';
        if (!name) return jsonRes(400, { error: '파트원 이름을 입력해 주세요.' });
        if (people.includes(name)) return jsonRes(400, { error: '이미 등록된 이름입니다.' });
        demoStore.app.members.push(name);
        if (!demoStore.app.profiles[name]) demoStore.app.profiles[name] = core.createDefaultProfile(role);
        demoStore.accounts[name] = true;
        saveStore();
        return jsonRes(200, { ok: true, members: core.getMembers(demoStore.app), people: core.getPeople(demoStore.app) });
      }

      if (p === '/api/members' && method === 'PUT') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const oldName = String(b.oldName || '').trim();
        const newName = String(b.newName || '').trim().slice(0, 40);
        if (!oldName || !newName) return jsonRes(400, { error: '기존 이름과 새 이름을 모두 입력해 주세요.' });
        if (oldName === admin) return jsonRes(400, { error: '관리자(PL) 이름은 여기서 변경할 수 없습니다.' });
        if (!demoStore.app.members.includes(oldName)) return jsonRes(404, { error: '대상 파트원을 찾을 수 없습니다.' });
        if (oldName !== newName && people.includes(newName)) return jsonRes(400, { error: '이미 사용 중인 이름입니다.' });
        core.renamePersonInStore(demoStore.app ? demoStore : { app: demoStore.app }, oldName, newName);
        if (demoStore.accounts[oldName]) {
          demoStore.accounts[newName] = demoStore.accounts[oldName];
          delete demoStore.accounts[oldName];
        }
        saveStore();
        return jsonRes(200, { ok: true, members: core.getMembers(demoStore.app), people: core.getPeople(demoStore.app) });
      }

      if (p === '/api/members' && method === 'DELETE') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const name = String(b.name || '').trim();
        if (!name || name === admin) return jsonRes(400, { error: '제외할 수 없는 대상입니다.' });
        if (!demoStore.app.members.includes(name)) return jsonRes(404, { error: '명단에 없는 파트원입니다.' });
        demoStore.app.members = demoStore.app.members.filter(m => m !== name);
        if (b.removeAccount) delete demoStore.accounts[name];
        saveStore();
        return jsonRes(200, { ok: true, members: core.getMembers(demoStore.app), people: core.getPeople(demoStore.app) });
      }

      if (p === '/api/change-password' && method === 'POST') {
        if (!b.next || String(b.next).length < MIN_PW_LEN) return jsonRes(400, { error: `새 비밀번호는 ${MIN_PW_LEN}자 이상이어야 합니다.` });
        return jsonRes(200, { ok: true, token: 'demo' });
      }

      return jsonRes(404, { error: '없는 주소입니다.' });
    }

    return {
      DEMO_KEY,
      api,
      resetStore,
      setCurrentUser,
      getCurrentUser,
      getImageDataUrl
    };
  }

  return { createDemoAdapter };
}));
