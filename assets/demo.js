(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./core'));
  } else {
    root.SmartWorkDemo = factory(root.SmartWorkCore);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';

  const DEMO_KEY = 'smartwork_demo_v3';
  const MIN_PW_LEN = 4;

  function createDemoAdapter(storageProvider) {
    const storage = storageProvider || (typeof localStorage !== 'undefined' ? localStorage : null);
    let demoUser = null;
    let demoStore = null;

    function buildInitialStore() {
      const snap = core.buildSeedSnapshot();
      const accounts = {};
      snap.members.forEach(m => { accounts[m.name] = true; });
      return { snap, accounts, activityLogs: [] };
    }

    function loadStore() {
      if (demoStore) return demoStore;
      try {
        const raw = storage ? storage.getItem(DEMO_KEY) : null;
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.snap && Array.isArray(parsed.snap.members) && Array.isArray(parsed.snap.tasks)) {
            demoStore = parsed;
            if (!demoStore.accounts) demoStore.accounts = {};
            if (!Array.isArray(demoStore.activityLogs)) demoStore.activityLogs = [];
            if (!Array.isArray(demoStore.snap.schedules)) demoStore.snap.schedules = [];
            return demoStore;
          }
        }
      } catch (e) { /* 시드 재생성 */ }
      demoStore = buildInitialStore();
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

    function setCurrentUser(name) { demoUser = name || null; }
    function getCurrentUser() { return demoUser; }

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

    function activePeople(snap) {
      return (snap.members || []).filter(m => m && m.active !== 0).map(m => m.name);
    }

    function adminNameOf(snap) {
      const a = (snap.members || []).find(m => m && m.isAdmin);
      return a ? a.name : core.DEFAULT_ADMIN;
    }

    async function api(reqPath, opts) {
      loadStore();
      const snap = demoStore.snap;
      const o = opts || {};
      const url = new URL(reqPath, 'http://demo.local');
      const p = url.pathname;
      const method = o.method || 'GET';
      const b = o.body || {};
      const admin = adminNameOf(snap);
      const people = activePeople(snap);

      if (p === '/api/status' && method === 'GET') {
        const registeredNames = people.filter(n => !!demoStore.accounts[n]);
        const unregisteredNames = people.filter(n => !demoStore.accounts[n]);
        return jsonRes(200, {
          needsSetup: false,
          admin,
          members: people.filter(n => n !== admin),
          people,
          registeredNames,
          unregisteredNames,
          requireSignupCode: false,
          dbEngine: 'demo-localStorage',
          demo: true
        });
      }

      if (p === '/api/register' && method === 'POST') {
        const name = String(b.name || '').trim().slice(0, 40);
        const pw = String(b.password || '');
        if (!name) return jsonRes(400, { error: '가입할 이름을 입력해 주세요.' });
        if (pw.length < MIN_PW_LEN) return jsonRes(400, { error: `비밀번호는 ${MIN_PW_LEN}자 이상이어야 합니다.` });
        if (demoStore.accounts[name]) return jsonRes(409, { error: '이미 가입된 계정입니다.' });
        if (!people.includes(name)) {
          snap.members.push({ name, role: b.role || '파트원', sortOrder: snap.members.length, isAdmin: false, active: 1 });
          snap.profiles[name] = core.createDefaultProfile(b.role || '파트원');
        }
        demoStore.accounts[name] = true;
        demoStore.activityLogs.unshift({ actor: name, action: 'REGISTER', targetType: 'account', summary: `${name} 개인 회원가입`, createdAt: new Date().toISOString() });
        demoUser = name;
        saveStore();
        return jsonRes(200, { token: 'demo', name, role: name === admin ? 'admin' : 'member' });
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
      if (p === '/api/change-password' && method === 'POST') {
        if (!b.next || String(b.next).length < MIN_PW_LEN) {
          return jsonRes(400, { error: `새 비밀번호는 ${MIN_PW_LEN}자 이상이어야 합니다.` });
        }
        return jsonRes(200, { ok: true, token: 'demo' });
      }

      if (p === '/api/dashboard' && method === 'GET') {
        const granularity = url.searchParams.get('granularity') || 'week';
        const anchorDate = url.searchParams.get('anchor') || core.todayISO();
        const year = url.searchParams.get('year') || Number(core.todayISO().slice(0, 4));
        const analytics = core.computeDashboardAnalytics(snap, { granularity, anchorDate, year, viewer: me });
        return jsonRes(200, { me, admin, isAdmin, dbEngine: 'demo-localStorage', ...analytics });
      }

      if (p === '/api/goals' && method === 'GET') {
        const yr = url.searchParams.get('year');
        const goals = yr ? snap.goals.filter(g => String(g.year) === String(yr)) : snap.goals;
        return jsonRes(200, { goals: core.clone(goals), admin, isAdmin });
      }
      if (p === '/api/goals' && method === 'POST') {
        if (!isAdmin) return jsonRes(403, { error: '1년 메인 계획은 PL만 등록할 수 있습니다.' });
        const title = String(b.title || '').trim().slice(0, core.MAX_TITLE_LEN);
        if (!title) return jsonRes(400, { error: '메인 계획 제목을 입력해 주세요.' });
        const nowIso = new Date().toISOString();
        const goal = {
          id: 'g_' + core.randomHex(5),
          year: Number(b.year) || Number(core.todayISO().slice(0, 4)),
          title,
          category: core.CATEGORIES.includes(b.category) ? b.category : '기타',
          owner: me,
          description: String(b.description || ''),
          targetMetric: String(b.targetMetric || ''),
          status: core.GOAL_STATUSES.includes(b.status) ? b.status : '진행',
          color: b.color || core.GOAL_COLORS[snap.goals.length % core.GOAL_COLORS.length],
          sortOrder: snap.goals.length + 1,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        snap.goals.push(goal);
        saveStore();
        return jsonRes(200, { ok: true, goal: core.clone(goal) });
      }
      const goalMatch = /^\/api\/goals\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (goalMatch && (method === 'PUT' || method === 'DELETE')) {
        if (!isAdmin) return jsonRes(403, { error: '1년 메인 계획은 PL만 수정/삭제할 수 있습니다.' });
        const idx = snap.goals.findIndex(g => g.id === goalMatch[1]);
        if (idx < 0) return jsonRes(404, { error: '메인 계획을 찾을 수 없습니다.' });
        if (method === 'DELETE') {
          const gid = snap.goals[idx].id;
          snap.goals.splice(idx, 1);
          snap.tasks.forEach(t => { if (t.goalId === gid) t.goalId = null; });
          saveStore();
          return jsonRes(200, { ok: true });
        }
        const cur = snap.goals[idx];
        if (b.title !== undefined && !String(b.title).trim()) return jsonRes(400, { error: '제목을 입력해 주세요.' });
        Object.assign(cur, {
          year: b.year !== undefined ? Number(b.year) : cur.year,
          title: b.title !== undefined ? String(b.title).trim().slice(0, core.MAX_TITLE_LEN) : cur.title,
          category: b.category && core.CATEGORIES.includes(b.category) ? b.category : cur.category,
          description: b.description !== undefined ? String(b.description) : cur.description,
          targetMetric: b.targetMetric !== undefined ? String(b.targetMetric) : cur.targetMetric,
          status: b.status && core.GOAL_STATUSES.includes(b.status) ? b.status : cur.status,
          color: b.color || cur.color,
          updatedAt: new Date().toISOString()
        });
        saveStore();
        return jsonRes(200, { ok: true, goal: core.clone(cur) });
      }

      if (p === '/api/tasks' && method === 'GET') {
        const goalFilter = url.searchParams.get('goalId') || '';
        const ownerFilter = url.searchParams.get('owner') || '';
        let tasks = snap.tasks;
        if (goalFilter) tasks = tasks.filter(t => t.goalId === goalFilter);
        if (ownerFilter) tasks = tasks.filter(t => t.owner === ownerFilter);
        return jsonRes(200, {
          me,
          admin,
          isAdmin,
          people,
          members: core.clone(snap.members),
          goals: core.clone(snap.goals),
          tasks: core.clone(tasks),
          logs: core.clone(snap.logs),
          links: core.clone(snap.links)
        });
      }
      if (p === '/api/tasks' && method === 'POST') {
        const title = String(b.title || '').trim().slice(0, core.MAX_TITLE_LEN);
        if (!title) return jsonRes(400, { error: '세부 과제 제목을 입력해 주세요.' });
        const owner = isAdmin && b.owner && people.includes(b.owner) ? b.owner : me;
        const status = core.TASK_STATUSES.includes(b.status) ? b.status : '진행';
        const today = core.todayISO();
        const nowIso = new Date().toISOString();
        const task = {
          id: 't_' + core.randomHex(5),
          goalId: b.goalId || null,
          owner,
          title,
          category: core.CATEGORIES.includes(b.category) ? b.category : '기타',
          priority: core.PRIORITIES.includes(b.priority) ? b.priority : '중',
          status,
          startDate: b.startDate || today,
          dueDate: b.dueDate || null,
          completedAt: status === '완료' ? today : null,
          estimatedHours: Math.max(0, Number(b.estimatedHours) || 0),
          memo: String(b.memo || ''),
          createdAt: nowIso,
          updatedAt: nowIso
        };
        snap.tasks.unshift(task);
        saveStore();
        return jsonRes(200, { ok: true, task: core.clone(task) });
      }
      const taskMatch = /^\/api\/tasks\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (taskMatch && (method === 'PUT' || method === 'DELETE')) {
        const idx = snap.tasks.findIndex(t => t.id === taskMatch[1]);
        if (idx < 0) return jsonRes(404, { error: '세부 과제를 찾을 수 없습니다.' });
        const cur = snap.tasks[idx];
        if (!isAdmin && cur.owner !== me) return jsonRes(403, { error: '본인 과제만 수정/삭제할 수 있습니다.' });
        if (method === 'DELETE') {
          const tid = cur.id;
          snap.tasks.splice(idx, 1);
          snap.logs = snap.logs.filter(l => l.taskId !== tid);
          snap.links = snap.links.filter(lk => lk.sourceTaskId !== tid && lk.targetTaskId !== tid);
          saveStore();
          return jsonRes(200, { ok: true });
        }
        if (b.title !== undefined && !String(b.title).trim()) return jsonRes(400, { error: '제목을 입력해 주세요.' });
        const nextStatus = b.status && core.TASK_STATUSES.includes(b.status) ? b.status : cur.status;
        if (nextStatus === '완료' && cur.status !== '완료') cur.completedAt = core.todayISO();
        else if (nextStatus !== '완료') cur.completedAt = null;
        Object.assign(cur, {
          goalId: b.goalId !== undefined ? (b.goalId || null) : cur.goalId,
          owner: isAdmin && b.owner && people.includes(b.owner) ? b.owner : cur.owner,
          title: b.title !== undefined ? String(b.title).trim().slice(0, core.MAX_TITLE_LEN) : cur.title,
          category: b.category && core.CATEGORIES.includes(b.category) ? b.category : cur.category,
          priority: b.priority && core.PRIORITIES.includes(b.priority) ? b.priority : cur.priority,
          status: nextStatus,
          startDate: b.startDate !== undefined ? (b.startDate || null) : cur.startDate,
          dueDate: b.dueDate !== undefined ? (b.dueDate || null) : cur.dueDate,
          estimatedHours: b.estimatedHours !== undefined ? Math.max(0, Number(b.estimatedHours) || 0) : cur.estimatedHours,
          memo: b.memo !== undefined ? String(b.memo) : cur.memo,
          updatedAt: new Date().toISOString()
        });
        saveStore();
        return jsonRes(200, { ok: true, task: core.clone(cur) });
      }

      if (p === '/api/logs' && method === 'GET') {
        const taskId = url.searchParams.get('taskId') || '';
        const ownerFilter = url.searchParams.get('owner') || '';
        let logs = snap.logs;
        if (taskId) logs = logs.filter(l => l.taskId === taskId);
        if (ownerFilter) logs = logs.filter(l => l.owner === ownerFilter);
        return jsonRes(200, { logs: core.clone(logs) });
      }
      if (p === '/api/logs' && method === 'POST') {
        const task = snap.tasks.find(t => t.id === b.taskId);
        if (!task) return jsonRes(404, { error: '대상 세부 과제를 찾을 수 없습니다.' });
        if (!isAdmin && task.owner !== me) return jsonRes(403, { error: '본인 과제에만 업무 기록을 남길 수 있습니다.' });
        const nowIso = new Date().toISOString();
        const statusSnap = core.TASK_STATUSES.includes(b.statusSnapshot) ? b.statusSnapshot : task.status;
        const log = {
          id: 'l_' + core.randomHex(5),
          taskId: task.id,
          owner: task.owner,
          logDate: b.logDate || core.todayISO(),
          hours: Math.max(0, Math.min(24, Number(b.hours) || 0)),
          note: String(b.note || '').trim(),
          statusSnapshot: statusSnap,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        snap.logs.unshift(log);
        if (statusSnap === '완료' && task.status !== '완료') { task.status = '완료'; task.completedAt = log.logDate; }
        else if (statusSnap === '진행' && task.status === '완료') { task.status = '진행'; task.completedAt = null; }
        saveStore();
        return jsonRes(200, { ok: true, log: core.clone(log) });
      }
      const logMatch = /^\/api\/logs\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (logMatch && (method === 'PUT' || method === 'DELETE')) {
        const idx = snap.logs.findIndex(l => l.id === logMatch[1]);
        if (idx < 0) return jsonRes(404, { error: '업무 기록을 찾을 수 없습니다.' });
        const cur = snap.logs[idx];
        if (!isAdmin && cur.owner !== me) return jsonRes(403, { error: '본인 기록만 수정/삭제할 수 있습니다.' });
        if (method === 'DELETE') {
          snap.logs.splice(idx, 1);
          saveStore();
          return jsonRes(200, { ok: true });
        }
        Object.assign(cur, {
          taskId: b.taskId || cur.taskId,
          logDate: b.logDate || cur.logDate,
          hours: b.hours !== undefined ? Math.max(0, Math.min(24, Number(b.hours) || 0)) : cur.hours,
          note: b.note !== undefined ? String(b.note).trim() : cur.note,
          statusSnapshot: b.statusSnapshot && core.TASK_STATUSES.includes(b.statusSnapshot) ? b.statusSnapshot : cur.statusSnapshot,
          updatedAt: new Date().toISOString()
        });
        saveStore();
        return jsonRes(200, { ok: true, log: core.clone(cur) });
      }

      if (p === '/api/graph' && method === 'GET') {
        const graph = core.computeGraphData(snap, {
          year: url.searchParams.get('year') || '',
          goalId: url.searchParams.get('goalId') || '',
          owner: url.searchParams.get('owner') || '',
          crossOnly: url.searchParams.get('crossOnly') === '1'
        });
        return jsonRes(200, {
          me,
          admin,
          isAdmin,
          people,
          goals: core.clone(snap.goals),
          tasks: core.clone(snap.tasks),
          links: core.clone(snap.links),
          ...graph
        });
      }
      if (p === '/api/links' && method === 'POST') {
        const src = snap.tasks.find(t => t.id === b.sourceTaskId);
        const tgt = snap.tasks.find(t => t.id === b.targetTaskId);
        if (!src || !tgt) return jsonRes(400, { error: '연결할 과제를 찾을 수 없습니다.' });
        if (src.id === tgt.id) return jsonRes(400, { error: '같은 과제끼리는 연결할 수 없습니다.' });
        const relation = core.LINK_RELATIONS.includes(b.relation) ? b.relation : '협업';
        if (snap.links.some(lk => lk.sourceTaskId === src.id && lk.targetTaskId === tgt.id && lk.relation === relation)) {
          return jsonRes(400, { error: '이미 동일한 관계로 연결되어 있습니다.' });
        }
        const link = {
          id: 'lk_' + core.randomHex(5),
          sourceTaskId: src.id,
          targetTaskId: tgt.id,
          relation,
          note: String(b.note || '').trim(),
          createdBy: me,
          createdAt: new Date().toISOString()
        };
        snap.links.unshift(link);
        saveStore();
        return jsonRes(200, { ok: true, link: core.clone(link) });
      }
      const linkMatch = /^\/api\/links\/([a-zA-Z0-9_-]+)$/.exec(p);
      if (linkMatch && method === 'DELETE') {
        const idx = snap.links.findIndex(lk => lk.id === linkMatch[1]);
        if (idx < 0) return jsonRes(404, { error: '연결 고리를 찾을 수 없습니다.' });
        const cur = snap.links[idx];
        const src = snap.tasks.find(t => t.id === cur.sourceTaskId);
        const tgt = snap.tasks.find(t => t.id === cur.targetTaskId);
        if (!isAdmin && cur.createdBy !== me && (!src || src.owner !== me) && (!tgt || tgt.owner !== me)) {
          return jsonRes(403, { error: '연결된 과제의 담당자나 PL만 연결을 해제할 수 있습니다.' });
        }
        snap.links.splice(idx, 1);
        saveStore();
        return jsonRes(200, { ok: true });
      }

      if (p === '/api/schedules' && method === 'GET') {
        const matrix = core.computeScheduleMatrix(snap, {
          mode: url.searchParams.get('mode') || 'week',
          anchorDate: url.searchParams.get('anchor') || core.todayISO(),
          monthStr: url.searchParams.get('month') || ''
        });
        return jsonRes(200, {
          me,
          admin,
          isAdmin,
          people,
          ...matrix
        });
      }

      if (p === '/api/schedules' && method === 'POST') {
        const rawList = Array.isArray(b.entries) ? b.entries : [b];
        if (!rawList.length) return jsonRes(400, { error: '저장할 근무계획 항목이 없습니다.' });
        if (!Array.isArray(snap.schedules)) snap.schedules = [];
        let updated = 0;
        for (const item of rawList) {
          if (!item || typeof item !== 'object') continue;
          const memberName = String(item.memberName || me).trim();
          const workDate = String(item.workDate || '').trim();
          const workType = String(item.workType || '').trim();
          const note = String(item.note || '').trim().slice(0, 200);
          if (!isAdmin && memberName !== me) {
            return jsonRes(403, { error: '본인의 근무계획만 수정할 수 있습니다.' });
          }
          if (!people.includes(memberName)) return jsonRes(400, { error: `유효하지 않은 구성원입니다: ${memberName}` });
          if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return jsonRes(400, { error: '날짜 형식이 올바르지 않습니다. (YYYY-MM-DD)' });
          snap.schedules = snap.schedules.filter(s => !(s.memberName === memberName && s.workDate === workDate));
          if (workType) {
            if (!core.SCHEDULE_TYPES.includes(workType)) {
              return jsonRes(400, { error: `올바르지 않은 근무 유형입니다: ${workType}` });
            }
            snap.schedules.push({ memberName, workDate, workType, note, updatedAt: new Date().toISOString() });
          }
          updated += 1;
        }
        saveStore();
        return jsonRes(200, { ok: true, updated });
      }

      if (p === '/api/competency' && method === 'GET') {
        return jsonRes(200, {
          me,
          admin,
          isAdmin,
          people,
          profiles: core.clone(snap.profiles),
          self: core.clone(snap.competencySelf),
          peer: core.maskPeerVotes(snap.competencyPeer, me)
        });
      }
      if (p === '/api/competency/eval' && method === 'POST') {
        if (!core.validScores(b.scores)) return jsonRes(400, { error: '점수 형식이 올바르지 않습니다.' });
        if (b.type === 'self') {
          snap.competencySelf[me] = b.scores.slice();
          saveStore();
          return jsonRes(200, { ok: true });
        }
        if (b.type === 'peer') {
          if (!people.includes(b.target) || b.target === me) return jsonRes(400, { error: '평가 대상이 올바르지 않습니다.' });
          snap.competencyPeer = snap.competencyPeer.filter(v => !(v && !v.isSeed && v.evaluator === me && v.target === b.target));
          snap.competencyPeer.push({ evaluator: me, target: b.target, scores: b.scores.slice(), evalDate: core.todayISO(), isSeed: false, updatedAt: new Date().toISOString() });
          saveStore();
          return jsonRes(200, { ok: true });
        }
        return jsonRes(400, { error: '평가 유형이 올바르지 않습니다.' });
      }
      if (p === '/api/competency/profile' && method === 'PUT') {
        const targetName = String(b.name || me);
        if (!isAdmin && targetName !== me) return jsonRes(403, { error: '본인 또는 PL만 프로필을 수정할 수 있습니다.' });
        if (!people.includes(targetName)) return jsonRes(404, { error: '구성원을 찾을 수 없습니다.' });
        snap.profiles[targetName] = core.clone(b.profile);
        saveStore();
        return jsonRes(200, { ok: true });
      }

      if (p === '/api/db-info' && method === 'GET') {
        return jsonRes(200, {
          engine: 'demo-localStorage',
          dbFile: DEMO_KEY,
          fileSize: JSON.stringify(demoStore).length,
          counts: {
            members: people.length,
            accounts: Object.keys(demoStore.accounts).length,
            goals: snap.goals.length,
            tasks: snap.tasks.length,
            logs: snap.logs.length,
            links: snap.links.length,
            schedules: (snap.schedules || []).length,
            competencySelf: Object.keys(snap.competencySelf || {}).length,
            competencyPeer: (snap.competencyPeer || []).length,
            sessions: 1,
            activityLogs: (demoStore.activityLogs || []).length
          },
          recentActivity: (demoStore.activityLogs || []).slice(0, 20)
        });
      }

      if (p === '/api/my-data' && method === 'GET') {
        const fname = 'smartwork_' + me.replace(/[()]/g, '') + '_' + core.todayISO().replace(/-/g, '') + '.json';
        return jsonRes(200, {
          type: 'smartwork-export',
          version: 3,
          exporter: me,
          exportedAt: new Date().toISOString(),
          tasks: snap.tasks.filter(t => t.owner === me),
          logs: snap.logs.filter(l => l.owner === me),
          schedules: (snap.schedules || []).filter(s => s.memberName === me),
          profile: snap.profiles[me] || null
        }, encodeURIComponent(fname));
      }
      if (p === '/api/backup' && method === 'GET') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 전체 백업을 받을 수 있습니다.' });
        return jsonRes(200, { type: 'smartwork-backup', version: 3, exportedAt: new Date().toISOString(), data: snap }, 'smart-work-backup-' + core.todayISO() + '.json');
      }
      if (p === '/api/restore' && method === 'POST') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 백업을 복원할 수 있습니다.' });
        const v = core.validateV3BackupPayload(b);
        if (v.error) return jsonRes(400, { error: v.error });
        demoStore.snap = v.snapshot;
        saveStore();
        return jsonRes(200, { ok: true });
      }
      if (p === '/api/backups' && method === 'GET') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 일별 DB 백업 목록을 조회할 수 있습니다.' });
        return jsonRes(200, { backups: [], keepDays: 30, demo: true });
      }

      if (p === '/api/accounts' && method === 'GET') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 계정을 관리할 수 있습니다.' });
        return jsonRes(200, { accounts: snap.members.filter(m => m.active !== 0).map(m => ({ name: m.name, role: m.role, isAdmin: m.isAdmin, hasAccount: !!demoStore.accounts[m.name] })) });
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
        if (!name) return jsonRes(400, { error: '파트원 이름을 입력해 주세요.' });
        if (people.includes(name)) return jsonRes(400, { error: '이미 등록된 이름입니다.' });
        snap.members.push({ name, role: b.role || '파트원', sortOrder: snap.members.length, isAdmin: false, active: 1 });
        snap.profiles[name] = core.createDefaultProfile(b.role || '파트원');
        demoStore.accounts[name] = true;
        saveStore();
        const nextP = activePeople(snap);
        return jsonRes(200, { ok: true, members: nextP.filter(n => n !== admin), people: nextP });
      }
      if (p === '/api/members' && method === 'PUT') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const oldName = String(b.oldName || '').trim();
        const newName = String(b.newName || '').trim().slice(0, 40);
        if (!oldName || !newName) return jsonRes(400, { error: '기존 이름과 새 이름을 모두 입력해 주세요.' });
        if (oldName === admin) return jsonRes(400, { error: '관리자(PL) 이름은 변경할 수 없습니다.' });
        if (!people.includes(oldName)) return jsonRes(404, { error: '대상 파트원을 찾을 수 없습니다.' });
        if (oldName !== newName && people.includes(newName)) return jsonRes(400, { error: '이미 사용 중인 이름입니다.' });
        core.migrateNames(demoStore, s => (s === oldName ? newName : null));
        saveStore();
        const nextP = activePeople(snap);
        return jsonRes(200, { ok: true, members: nextP.filter(n => n !== admin), people: nextP });
      }
      if (p === '/api/members' && method === 'DELETE') {
        if (!isAdmin) return jsonRes(403, { error: 'PL만 파트원을 관리할 수 있습니다.' });
        const name = String(b.name || '').trim();
        if (!name || name === admin) return jsonRes(400, { error: '제외할 수 없는 대상입니다.' });
        const m = snap.members.find(x => x.name === name && x.active !== 0);
        if (!m) return jsonRes(404, { error: '명단에 없는 파트원입니다.' });
        m.active = 0;
        if (b.removeAccount) delete demoStore.accounts[name];
        saveStore();
        const nextP = activePeople(snap);
        return jsonRes(200, { ok: true, members: nextP.filter(n => n !== admin), people: nextP });
      }

      return jsonRes(404, { error: '없는 주소입니다.' });
    }

    return { DEMO_KEY, api, resetStore, setCurrentUser, getCurrentUser };
  }

  return { createDemoAdapter };
}));
