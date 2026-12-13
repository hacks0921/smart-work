'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const core = require('../assets/core');

test('test_날짜유틸리티_새벽시간대로컬날짜_정확한YYYYMMDD반환', () => {
  // KST 기준 08:30(UTC 전날 23:30)과 같은 새벽 시간대에도 로컬 날짜를 유지해야 한다.
  const localMorning = new Date(2026, 11, 13, 0, 30, 0);
  assert.equal(core.todayISO(localMorning), '2026-12-13');
  assert.equal(core.datePlus(2, localMorning), '2026-12-15');
  assert.equal(core.mondayOf('', localMorning), '2026-12-07');
  assert.equal(core.addDaysISO('2026-12-07', 6), '2026-12-13');
});

test('test_기간범위_주월분기연도_정확한시작종료일계산', () => {
  const sampleDate = new Date(2026, 10, 18, 9, 0, 0); // 2026-11-18 (수)
  assert.deepEqual(core.periodRange('이번 주', sampleDate), {
    start: '2026-11-16',
    end: '2026-11-22',
    label: '2026-11-16 ~ 2026-11-22'
  });
  assert.deepEqual(core.periodRange('이번 달', sampleDate), {
    start: '2026-11-01',
    end: '2026-11-30',
    label: '2026-11-01 ~ 2026-11-30'
  });
  assert.deepEqual(core.periodRange('이번 분기', sampleDate), {
    start: '2026-10-01',
    end: '2026-12-31',
    label: '2026년 4분기 (2026-10-01 ~ 2026-12-31)'
  });
  assert.deepEqual(core.periodRange('올해', sampleDate), {
    start: '2026-01-01',
    end: '2026-12-31',
    label: '2026년 전체'
  });
  assert.equal(core.periodRange('전체', sampleDate).start, null);
});

test('test_병합저장_PL타인명의신규등록과동시파트원기록_모두보존', () => {
  const cur = core.buildSeedApp(new Date(2026, 11, 13));
  // 상황: 다른 파트원이 서버에 새 업무 t_concurrent 를 이미 저장해 둔 상태
  cur.tasks.push({ id: 't_concurrent', owner: '이 책임', title: '동시 저장 업무', status: '진행', created: '2026-12-13' });

  // PL 화면 스냅샷에는 t_concurrent 가 없고, PL이 타인(박 책임) 신규 업무를 추가하고 t4 를 수정하며 t5 를 삭제
  const plSubmit = core.clone(cur);
  plSubmit.tasks = plSubmit.tasks.filter(t => t.id !== 't_concurrent' && t.id !== 't5');
  plSubmit.tasks.find(t => t.id === 't4').status = '완료';
  plSubmit.tasks.push({ id: 't_pl_new', owner: '박 책임', title: 'PL이 배정한 신규 업무', status: '진행', created: '2026-12-13' });

  const res = core.mergeSubmit(cur, '서(PL)', plSubmit, { tasks: ['t5'], logs: [], achievements: [] });
  assert.equal(res.error, undefined);

  const ids = res.data.tasks.map(t => t.id);
  assert.ok(ids.includes('t_concurrent'), '동시에 저장된 타인 업무가 보존되어야 함');
  assert.ok(ids.includes('t_pl_new'), 'PL이 타인 명의로 추가한 신규 업무가 저장되어야 함');
  assert.ok(!ids.includes('t5'), 'PL이 명시적으로 삭제한 업무는 제거되어야 함');
  assert.equal(res.data.tasks.find(t => t.id === 't4').status, '완료');
});

test('test_병합저장_일반파트원타인기록수정시도_타인기록원본유지', () => {
  const cur = core.buildSeedApp(new Date(2026, 11, 13));
  const next = core.clone(cur);
  // 박 책임이 이 책임(t2)의 제목을 변조하려 시도
  next.tasks.find(t => t.id === 't2').title = '변조된 제목';
  next.tasks.push({ id: 't_park', owner: '박 책임', title: '내 신규 업무', status: '진행', created: '2026-12-13' });

  const res = core.mergeSubmit(cur, '박 책임', next);
  assert.equal(res.error, undefined);
  assert.equal(res.data.tasks.find(t => t.id === 't2').title, 'PI 돌출 검사 자동판정');
  assert.ok(res.data.tasks.some(t => t.id === 't_park'));
});

test('test_역량조회_동료평가3명미만일때_타인점수마스킹및본인평가유지', () => {
  const app = core.buildSeedApp(new Date(2026, 11, 13));
  // 최 선임은 시드 동료평가가 0건인 상태. 박 책임과 이 책임 2명만 평가 입력
  app.competency.peer.push(
    { by: '박 책임', target: '최 선임', scores: [4, 4, 4, 4, 4, 4], date: '2026-12-13' },
    { by: '이 책임', target: '최 선임', scores: [5, 5, 5, 5, 5, 5], date: '2026-12-13' }
  );

  const viewByChoi = core.viewFor(app, '최 선임');
  const votesForChoi = viewByChoi.competency.peer.filter(v => v.target === '최 선임');
  assert.equal(votesForChoi.length, 2);
  assert.ok(votesForChoi.every(v => v.hidden === true && v.scores === undefined), '3명 미만이면 점수가 노출되지 않아야 함');

  // 본인이 입력한 항목은 본인이 수정할 수 있도록 점수가 유지되어야 함
  const viewByPark = core.viewFor(app, '박 책임');
  const parkVote = viewByPark.competency.peer.find(v => v.target === '최 선임' && v.by === '박 책임');
  assert.deepEqual(parkVote.scores, [4, 4, 4, 4, 4, 4]);

  // 3명째가 추가되면 점수가 공개되고 평가자 이름만 익명 처리
  app.competency.peer.push({ by: '이 선임', target: '최 선임', scores: [3, 3, 3, 3, 3, 3], date: '2026-12-13' });
  const disclosedView = core.viewFor(app, '최 선임');
  const disclosedVotes = disclosedView.competency.peer.filter(v => v.target === '최 선임');
  assert.equal(disclosedVotes.length, 3);
  assert.ok(disclosedVotes.every(v => v.by === '익명' && Array.isArray(v.scores)));
});

test('test_주간이월및월간집계_경계주중복방지및미등록카테고리방어', () => {
  const app = core.buildSeedApp(new Date(2026, 11, 13));
  // 2026-11-30(월) ~ 2026-12-06(일): 목요일이 2026-12-03 이므로 12월에만 귀속되어야 함
  app.planResults.push(
    { id: 'p1', owner: '박 책임', weekStart: '2026-11-30', type: 'plan', category: '업무', title: '미완료 계획', achievement: 'partial', createdAt: '2026-11-30T01:00:00Z' },
    { id: 'p2', owner: '박 책임', weekStart: '2026-11-30', type: 'plan', category: '과거분류', title: '완료 계획', achievement: 'done', createdAt: '2026-11-30T02:00:00Z' }
  );

  // 이월 실행
  const carryRes = core.carryOver(app, '박 책임', '2026-12-07', () => 'carried1');
  assert.equal(carryRes.carried, 1);
  assert.equal(carryRes.skipped, 0);

  // 중복 이월 방지
  const carryAgain = core.carryOver(app, '박 책임', '2026-12-07', () => 'carried2');
  assert.equal(carryAgain.carried, 0);
  assert.equal(carryAgain.skipped, 1);

  // 11월 집계에는 포함되지 않고 12월 집계에만 포함되며 미등록 카테고리도 예외 없이 집계되어야 함
  const nov = core.monthlyRollup(app, '서(PL)', '2026-11', '');
  const dec = core.monthlyRollup(app, '서(PL)', '2026-12', '');
  assert.equal(nov.total, 0);
  assert.equal(dec.total, 3);
  assert.equal(dec.counts.byCategory['과거분류'].plan, 1);
});

test('test_이름마이그레이션및백업검증_정상치환및잘못된백업거부', () => {
  const targetHash = crypto.createHash('sha256').update('옛이름테스트', 'utf8').digest('hex');
  const sample = {
    accounts: { 옛이름테스트: { role: 'member' } },
    app: {
      members: ['옛이름테스트'],
      tasks: [{ id: 't1', owner: '옛이름테스트', title: '테스트' }]
    }
  };
  const changed = core.migrateNames(sample, s => (crypto.createHash('sha256').update(s, 'utf8').digest('hex') === targetHash ? '김 선임' : null));
  assert.equal(changed, true);
  assert.ok(sample.accounts['김 선임']);
  assert.equal(sample.accounts['옛이름테스트'], undefined);
  assert.equal(sample.app.tasks[0].owner, '김 선임');

  const badBackup = core.validateBackupPayload({ foo: 'bar' });
  assert.ok(badBackup.error);

  const okBackup = core.validateBackupPayload({ data: { tasks: [], logs: [], achievements: [] } });
  assert.equal(okBackup.error, undefined);
  assert.ok(Array.isArray(okBackup.app.planResults));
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
