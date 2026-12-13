'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const core = require('../assets/core');

test('test_날짜유틸리티_새벽시간대로컬날짜_정확한YYYYMMDD반환', () => {
  const localMorning = new Date(2026, 11, 13, 0, 30, 0);
  assert.equal(core.todayISO(localMorning), '2026-12-13');
  assert.equal(core.datePlus(2, localMorning), '2026-12-15');
  assert.equal(core.mondayOf('', localMorning), '2026-12-07');
  assert.equal(core.addDaysISO('2026-12-07', 6), '2026-12-13');
});

test('test_시계열버킷_일주월단위생성_정확한기간버킷반환', () => {
  const dayBuckets = core.buildTimeBuckets('day', '2026-12-13', 2026);
  assert.equal(dayBuckets.length, 7);
  assert.equal(dayBuckets[0].key, '2026-12-07');
  assert.equal(dayBuckets[6].key, '2026-12-13');

  const weekBuckets = core.buildTimeBuckets('week', '2026-12-13', 2026);
  assert.equal(weekBuckets.length, 6);
  assert.equal(weekBuckets[5].key, '2026-12-07');

  const monthBuckets = core.buildTimeBuckets('month', '2026-12-13', 2026);
  assert.equal(monthBuckets.length, 12);
  assert.equal(monthBuckets[0].key, '2026-01');
  assert.equal(monthBuckets[11].end, '2026-12-31');
});

test('test_대시보드집계_개인별업무량과시간건수비교_정확한집계반환', () => {
  const now = new Date(2026, 11, 13, 9, 0, 0);
  const snap = core.buildSeedSnapshot(now);
  const res = core.computeDashboardAnalytics(snap, {
    granularity: 'day',
    anchorDate: '2026-12-13',
    year: 2027,
    now
  });

  assert.equal(res.summary.goalCount, 3);
  assert.equal(res.summary.taskCount, 12);
  assert.equal(res.summary.totalHeadcountSaving, 140);
  assert.ok(res.summary.periodHours > 0);
  assert.ok(res.summary.totalWorkHours > 0);
  assert.equal(res.memberComparison.length, 6);

  const park = res.memberComparison.find(m => m.name === '박정수');
  const lee = res.memberComparison.find(m => m.name === '이정식');
  assert.ok(park.periodHours > 0);
  assert.ok(park.periodWorkHours > 0);
  assert.ok(Array.isArray(park.periodLogs) && park.periodLogs.length >= 2);
  assert.ok(lee.totalHours > 0);
  assert.equal(park.buckets.length, 7);
  assert.equal(typeof park.buckets[0].workHours, 'number');
  assert.equal(typeof park.utilizationPct, 'number');
  assert.ok(['under', 'optimal', 'over'].includes(park.utilizationBand));
  assert.ok(park.periodWorkMD > 0 && typeof park.periodLogMD === 'number');
  assert.equal(res.sparklines.workHours.length, 7);
  assert.ok(res.goalProgress[0].estimatedMD > 0);
  assert.ok(Array.isArray(res.riskTasks));
});

test('test_과제연결망_노드엣지협업매트릭스_정확한계산반환', () => {
  const snap = core.buildSeedSnapshot(new Date(2026, 11, 13));
  const gAll = core.computeGraphData(snap, {});
  assert.equal(gAll.metrics.totalGoals, 3);
  assert.equal(gAll.metrics.totalTasks, 12);
  assert.equal(gAll.metrics.totalLinks, 7);
  assert.equal(gAll.metrics.crossMemberLinks, 7);
  assert.equal(gAll.metrics.crossRatioPct, 100);

  // 박정수(t6) <-> 이정식(t4) 연결 확인
  assert.equal(gAll.metrics.pairMatrix.counts['박정수']['이정식'], 1);
  assert.equal(gAll.metrics.pairMatrix.counts['이정식']['박정수'], 1);

  // 허브 과제 t1 / t4 / t7 상위 포함 확인
  const topIds = gAll.metrics.topHubs.map(h => h.rawId);
  assert.ok(topIds.includes('t1') && topIds.includes('t4'));
});

test('test_역량조회_동료평가3명미만일때_타인점수마스킹및본인평가유지', () => {
  const snap = core.buildSeedSnapshot(new Date(2026, 11, 13));
  snap.competencyPeer.push(
    { evaluator: '박정수', target: '최은혁', scores: [4, 4, 4, 4, 4, 4], evalDate: '2026-12-13', isSeed: false },
    { evaluator: '이정식', target: '최은혁', scores: [5, 5, 5, 5, 5, 5], evalDate: '2026-12-13', isSeed: false }
  );

  const maskedForChoi = core.maskPeerVotes(snap.competencyPeer, '최은혁').filter(v => v.target === '최은혁');
  assert.equal(maskedForChoi.length, 2);
  assert.ok(maskedForChoi.every(v => v.hidden === true && v.scores === undefined));

  const viewForPark = core.maskPeerVotes(snap.competencyPeer, '박정수').filter(v => v.target === '최은혁');
  const parkVote = viewForPark.find(v => v.evaluator === '박정수');
  assert.deepEqual(parkVote.scores, [4, 4, 4, 4, 4, 4]);

  snap.competencyPeer.push({ evaluator: '이지민', target: '최은혁', scores: [3, 3, 3, 3, 3, 3], evalDate: '2026-12-13', isSeed: false });
  const disclosed = core.maskPeerVotes(snap.competencyPeer, '최은혁').filter(v => v.target === '최은혁');
  assert.equal(disclosed.length, 3);
  assert.ok(disclosed.every(v => v.evaluator === '익명' && Array.isArray(v.scores)));
});

test('test_CSV생성_한글BOM과특수문자이스케이프_정확한형식반환', () => {
  const csv = core.toCsv(
    ['제목', '비고'],
    [
      ['일반, 쉼표포함', '줄바꿈\n포함'],
      ['따옴표"테스트"', '한글정상']
    ]
  );
  assert.ok(csv.startsWith('\uFEFF제목,비고\r\n'));
  assert.ok(csv.includes('"일반, 쉼표포함","줄바꿈\n포함"\r\n'));
  assert.ok(csv.includes('"따옴표""테스트""",한글정상'));
});

test('test_이름마이그레이션및백업검증_정상치환및잘못된백업거부', () => {
  const targetHash = crypto.createHash('sha256').update('옛이름테스트', 'utf8').digest('hex');
  const sample = {
    accounts: { 옛이름테스트: { role: 'member' } },
    tasks: [{ id: 't1', owner: '옛이름테스트', title: '테스트' }]
  };
  const changed = core.migrateNames(sample, s => (crypto.createHash('sha256').update(s, 'utf8').digest('hex') === targetHash ? '김 선임' : null));
  assert.equal(changed, true);
  assert.ok(sample.accounts['김 선임']);
  assert.equal(sample.accounts['옛이름테스트'], undefined);
  assert.equal(sample.tasks[0].owner, '김 선임');

  const badBackup = core.validateV3BackupPayload({ foo: 'bar' });
  assert.ok(badBackup.error);

  const okBackup = core.validateV3BackupPayload({ data: { members: [], tasks: [], logs: [] } });
  assert.equal(okBackup.error, undefined);
});

test('test_근무계획집계_주간월간매트릭스및유형별합계_정확한계산반환', () => {
  const now = new Date('2026-04-15T09:00:00+09:00');
  const snap = core.buildSeedSnapshot(now);
  assert.ok(Array.isArray(snap.schedules) && snap.schedules.length >= 10);

  snap.schedules = [
    { memberName: core.DEFAULT_ADMIN, workDate: '2026-04-13', workType: '출근', startTime: '08:30', endTime: '17:30', note: '' },
    { memberName: core.DEFAULT_ADMIN, workDate: '2026-04-14', workType: 'FT', startTime: '08:00', endTime: '16:00', note: '유연근무' },
    { memberName: core.DEFAULT_ADMIN, workDate: '2026-04-15', workType: '휴가', note: '연차' },
    { memberName: '박정수', workDate: '2026-04-15', workType: 'FT', startTime: '09:00', endTime: '19:00', note: '오전 FT' },
    { memberName: '이정식', workDate: '2026-04-15', workType: '출근', note: '' }
  ];

  const week = core.computeScheduleMatrix(snap, { mode: 'week', anchorDate: '2026-04-15', now });
  assert.equal(week.days.length, 7);
  assert.equal(week.days[0].date, '2026-04-13');
  assert.equal(week.today, '2026-04-15');

  const adminRow = week.rows.find(r => r.name === core.DEFAULT_ADMIN);
  assert.equal(adminRow.summary['출근'], 1);
  assert.equal(adminRow.summary['FT'], 1);
  assert.equal(adminRow.summary['휴가'], 1);
  assert.equal(adminRow.totalWorkHours, 15);
  assert.equal(week.todayScheduleSummary['휴가'], 1);
  assert.equal(week.todayScheduleSummary['FT'], 1);
  assert.equal(week.todayScheduleSummary['출근'], 1);

  const month = core.computeScheduleMatrix(snap, { mode: 'month', monthStr: '2026-04', now });
  assert.equal(month.days.length, 30);

  const dash = core.computeDashboardAnalytics(snap, { granularity: 'week', now });
  assert.ok(Array.isArray(dash.todaySchedules));
  assert.equal(dash.todayScheduleSummary['FT'], 1);
});

test('test_실운영빈스냅샷_구성원명단유지및예시데이터없음_정확한구조반환', () => {
  const empty = core.buildEmptySnapshot(new Date('2026-04-15T09:00:00+09:00'));
  assert.equal(empty.members.length, 6);
  assert.equal(empty.members[0].name, core.DEFAULT_ADMIN);
  assert.equal(empty.members[0].isAdmin, true);
  assert.equal(empty.goals.length, 0);
  assert.equal(empty.tasks.length, 0);
  assert.equal(empty.logs.length, 0);
  assert.equal(empty.links.length, 0);
  assert.equal(empty.schedules.length, 0);
  assert.equal(empty.competencyPeer.length, 0);
  assert.deepEqual(empty.competencySelf, {});
  assert.equal(empty.profiles['박정수'].certs.length, 0);
});

test('test_근무시간계산_출근기본8시간점심제외및FT휴가반차_정확한시간반환', () => {
  assert.equal(core.calcWorkHours('출근', '08:30', '17:30'), 8);
  assert.equal(core.calcWorkHours('출근', '', ''), 8);
  assert.equal(core.calcWorkHours('FT', '08:00', '16:00'), 7);
  assert.equal(core.calcWorkHours('FT', '09:00', '19:00'), 9);
  assert.equal(core.calcWorkHours('반차', '13:00', '17:00'), 4);
  assert.equal(core.calcWorkHours('휴가', '08:30', '17:30'), 0);
});

test('test_자격인증정규화_드롭박스옵션매핑및6시그마추출_정확한값반환', () => {
  const n1 = core.normalizeCertificationValues(
    { ax: 'AX Level 2 (추정 · 확인 필요)', mas: 'MAS 익스퍼트' },
    ['6시그마 MBB', 'Spotfire Expert']
  );
  assert.equal(n1.ax, 'AX Level 2');
  assert.equal(n1.mas, 'MAS Expert');
  assert.equal(n1.sixSigma, '6 Sigma MBB');
  assert.deepEqual(n1.otherCerts, ['Spotfire Expert']);

  const n2 = core.normalizeCertificationValues(
    { ax: '확인 필요', mas: '베이직', sixSigma: '6시그마 BB' },
    ['6시그마 BB']
  );
  assert.equal(n2.ax, '미취득');
  assert.equal(n2.mas, 'MAS Basic');
  assert.equal(n2.sixSigma, '6 Sigma BB');
  assert.deepEqual(n2.otherCerts, []);
});

test('test_2027년공휴일및대체공휴일_설날추석크리스마스반영및기대근무시간제외_정확한계산반환', () => {
  assert.equal(core.getHolidayName('2027-02-07'), '설날');
  assert.equal(core.getHolidayName('2027-02-09'), '대체공휴일(설날)');
  assert.equal(core.getHolidayName('2027-05-13'), '부처님오신날');
  assert.equal(core.getHolidayName('2027-09-15'), '추석');
  assert.equal(core.getHolidayName('2027-12-25'), '크리스마스');
  assert.equal(core.getHolidayName('2027-12-27'), '대체공휴일(크리스마스)');

  const empty = core.buildEmptySnapshot('2027-02-08');
  // 2027-02-08(월)~2027-02-14(일) 주간은 설날 연휴(월) + 대체공휴일(화) 2일 공휴일 → 평일 3일 = 24h 기대근무
  const seolWeek = core.computeScheduleMatrix(empty, { mode: 'week', anchorDate: '2027-02-08', now: '2027-02-08' });
  assert.equal(seolWeek.days.find(d => d.date === '2027-02-09').isHoliday, true);
  assert.equal(seolWeek.rows[0].expectedWorkHours, 24);
  // 월~금 5일 중 2일이 공휴일이므로 미입력 카운트는 3일
  assert.equal(seolWeek.rows[0].summary.unrecorded, 3);
});

test('test_주간업무계획집계_일자별계획및완료건수달성률_정확한계산반환', () => {
  const snap = core.buildEmptySnapshot('2026-12-10');
  snap.weeklyPlans = [
    { id: 'w1', memberName: '서종학', planDate: '2026-12-07', title: '항목 1', isDone: true },
    { id: 'w2', memberName: '서종학', planDate: '2026-12-07', title: '항목 2', isDone: false },
    { id: 'w3', memberName: '서종학', planDate: '2026-12-08', title: '항목 3', isDone: true },
    { id: 'w4', memberName: '박정수', planDate: '2026-12-07', title: '항목 4', isDone: true }
  ];

  const wp = core.computeWeeklyPlanMatrix(snap, { mode: 'week', anchorDate: '2026-12-10', now: '2026-12-10' });
  const seo = wp.rows.find(r => r.name === '서종학');
  assert.equal(seo.totalCount, 3);
  assert.equal(seo.doneCount, 2);
  assert.equal(seo.pendingCount, 1);
  assert.equal(seo.completionPct, 67);
  assert.equal(seo.cells[0].total, 2);
  assert.equal(seo.cells[0].done, 1);
  assert.equal(wp.summary.totalCount, 4);
  assert.equal(wp.summary.doneCount, 3);
  assert.equal(wp.summary.completionPct, 75);

  const dash = core.computeDashboardAnalytics(snap, { granularity: 'day', anchorDate: '2026-12-10', year: 2026, now: '2026-12-10' });
  assert.equal(dash.summary.periodPlanTotal, 4);
  assert.equal(dash.summary.periodPlanDone, 3);
  assert.equal(dash.summary.periodPlanPending, 1);
  assert.equal(dash.summary.periodPlanPct, 75);
});

test('test_리치HTML정화_표와이미지유지및스크립트XSS차단_정확한정화반환', () => {
  const dirty = [
    '<h3>검증 계획</h3>',
    '<table><thead><tr><th>항목</th><th>값</th></tr></thead><tbody><tr><td>AP4</td><td>OK</td></tr></tbody></table>',
    '<img src="/uploads/wp_12345_abcdef012345.png" class="wp-img" onerror="alert(1)">',
    '<script>alert("xss")</script>',
    '<a href="javascript:alert(2)" onclick="steal()">링크</a>',
    '<img src="https://evil.example.com/track.png">'
  ].join('');
  const clean = core.sanitizeRichHtml(dirty);
  assert.ok(clean.includes('<table><thead><tr><th>항목</th>'));
  assert.ok(clean.includes('/uploads/wp_12345_abcdef012345.png'));
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('onerror='), false);
  assert.equal(clean.includes('onclick='), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.equal(clean.includes('https://evil.example.com'), false);
});
