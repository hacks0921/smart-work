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
    year: 2026,
    now
  });

  assert.equal(res.summary.goalCount, 3);
  assert.equal(res.summary.taskCount, 9);
  assert.ok(res.summary.periodHours > 0);
  assert.equal(res.memberComparison.length, 6);

  const park = res.memberComparison.find(m => m.name === '박 책임');
  const lee = res.memberComparison.find(m => m.name === '이 책임');
  assert.ok(park.periodHours > 0);
  assert.ok(lee.totalHours > 0);
  assert.equal(park.buckets.length, 7);
});

test('test_과제연결망_노드엣지협업매트릭스_정확한계산반환', () => {
  const snap = core.buildSeedSnapshot(new Date(2026, 11, 13));
  const gAll = core.computeGraphData(snap, {});
  assert.equal(gAll.metrics.totalGoals, 3);
  assert.equal(gAll.metrics.totalTasks, 9);
  assert.equal(gAll.metrics.totalLinks, 6);
  assert.equal(gAll.metrics.crossMemberLinks, 6);
  assert.equal(gAll.metrics.crossRatioPct, 100);

  // 박 책임(t6) <-> 이 책임(t4) 연결 확인
  assert.equal(gAll.metrics.pairMatrix.counts['박 책임']['이 책임'], 1);
  assert.equal(gAll.metrics.pairMatrix.counts['이 책임']['박 책임'], 1);

  // 허브 과제 t1 / t4 / t7 상위 포함 확인
  const topIds = gAll.metrics.topHubs.map(h => h.rawId);
  assert.ok(topIds.includes('t1') && topIds.includes('t4'));
});

test('test_역량조회_동료평가3명미만일때_타인점수마스킹및본인평가유지', () => {
  const snap = core.buildSeedSnapshot(new Date(2026, 11, 13));
  snap.competencyPeer.push(
    { evaluator: '박 책임', target: '최 선임', scores: [4, 4, 4, 4, 4, 4], evalDate: '2026-12-13', isSeed: false },
    { evaluator: '이 책임', target: '최 선임', scores: [5, 5, 5, 5, 5, 5], evalDate: '2026-12-13', isSeed: false }
  );

  const maskedForChoi = core.maskPeerVotes(snap.competencyPeer, '최 선임').filter(v => v.target === '최 선임');
  assert.equal(maskedForChoi.length, 2);
  assert.ok(maskedForChoi.every(v => v.hidden === true && v.scores === undefined));

  const viewForPark = core.maskPeerVotes(snap.competencyPeer, '박 책임').filter(v => v.target === '최 선임');
  const parkVote = viewForPark.find(v => v.evaluator === '박 책임');
  assert.deepEqual(parkVote.scores, [4, 4, 4, 4, 4, 4]);

  snap.competencyPeer.push({ evaluator: '이 선임', target: '최 선임', scores: [3, 3, 3, 3, 3, 3], evalDate: '2026-12-13', isSeed: false });
  const disclosed = core.maskPeerVotes(snap.competencyPeer, '최 선임').filter(v => v.target === '최 선임');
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
