// 검사기술팀 검사운영 파트 업무관리 서버 (외부 패키지 없음, Node.js 내장 모듈만 사용)
// 실행: node server.js [포트]   (기본 3000)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const DATA_FILE = path.join(__dirname, 'data.json');
const INDEX_FILE = path.join(__dirname, 'public', 'index.html');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const ADMIN = '서(PL)';
const MEMBERS = ['박 책임', '이 책임', '이 선임', '정 선임', '최 선임'];
const PEOPLE = [ADMIN, ...MEMBERS];
const SESSION_MS = 12 * 60 * 60 * 1000; // 12시간

const seedProfiles = {
 '서(PL)':{role:'PL',certs:['6시그마 MBB','Spotfire Expert'],official:{ax:'AX Level 2 (추정 · 확인 필요)',mas:'확인 필요'},notes:{'검사 도메인 지식':'Display 검사 업무·공정·불량 이해도 높은 편','설비 이해도':'설비 이해도 높은 편','검사 시스템 이해도':'시스템 이해도 높은 편','데이터 분석·활용':'Spotfire Expert 자격 보유 · 데이터 분석 실무 수준은 확인 필요','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AI 모델 개발·검증 및 업무 적용 수준 평가 필요'},status:'초기 정보 입력 · 공식 인증 등급 확인 필요'},
 '박 책임':{role:'파트원',certs:['6시그마 GB (추정 · 확인 필요)'],official:{ax:'AX Level 2',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'설비 이해도 높은 편','검사 시스템 이해도':'시스템 이해도 중급','데이터 분석·활용':'평가 필요','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AI 활용·모델 적용 실무 수준 평가 필요'},status:'초기 정보 입력 · 6시그마 등급 확인 필요'},
 '이 책임':{role:'파트원',certs:[],official:{ax:'AX Level 1',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'평가 필요','검사 시스템 이해도':'평가 필요','데이터 분석·활용':'Spotfire 활용 수준은 낮은 편','프로그래밍·자동화':'C# 및 C++ 설비 프로그래밍 강점 · Python 수준 확인 필요','AI / AX 역량':'AX Level은 공식 인증으로 별도 관리 · AI 실무 적용 수준 평가 필요'},status:'초기 정보 입력 · 실제 수행 사례 확인 필요'},
 '이 선임':{role:'파트원',certs:[],official:{ax:'AX Level 1',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'평가 필요','검사 시스템 이해도':'평가 필요','데이터 분석·활용':'Spotfire 활용 능력 높은 편 · Expert 취득 여부 확인 필요','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AX Level 2 과제 진행 여부 및 AI 실무 적용 수준 확인 필요'},status:'초기 정보 입력 · 자격 및 과제 상태 확인 필요'},
 '정 선임':{role:'파트원',certs:[],official:{ax:'AX Level 1',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'평가 필요','검사 시스템 이해도':'평가 필요','데이터 분석·활용':'Spotfire Basic 수준 추정','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AI 활용·업무 적용 수준 평가 필요'},status:'초기 정보 입력 · Spotfire 등급 확인 필요'},
 '최 선임':{role:'신규 전입',certs:[],official:{ax:'확인 필요',mas:'확인 필요'},notes:{'검사 도메인 지식':'전입 초기 · 파악 필요','설비 이해도':'파악 필요','검사 시스템 이해도':'파악 필요','데이터 분석·활용':'파악 필요','프로그래밍·자동화':'파악 필요','AI / AX 역량':'파악 필요'},status:'신규 전입 · 평가 보류'}
};
const initialAssessmentSeed = {
 '박 책임':{self:[4.5,4.7,4.5,4.1,4.0,4.2],peer:[4.4,4.6,4.4,4.0,3.9,4.1],pl:[4.6,4.8,4.6,4.2,4.1,4.3]},
 '서(PL)':{self:[4.3,4.3,4.2,3.9,3.6,4.0],peer:[4.2,4.3,4.1,3.8,3.5,3.9],pl:[4.3,4.4,4.2,3.9,3.7,4.0]},
 '이 책임':{self:[3.8,3.9,3.7,3.0,4.6,3.4],peer:[3.7,3.8,3.6,2.9,4.5,3.3],pl:[3.9,4.0,3.8,3.0,4.7,3.5]},
 '이 선임':{self:[3.5,3.4,3.5,4.0,3.2,3.4],peer:[3.5,3.4,3.6,3.9,3.2,3.4],pl:[3.6,3.5,3.7,4.0,3.3,3.5]},
 '정 선임':{self:[2.9,2.8,2.7,2.8,2.6,2.7],peer:[2.8,2.7,2.7,2.7,2.5,2.6],pl:[3.0,2.9,2.8,2.9,2.7,2.8]}
};

function todayISO() { return new Date().toISOString().slice(0, 10); }
function datePlus(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

function buildSeedApp() {
  const app = {
    members: MEMBERS.slice(),
    tasks: [
      { id: 't1', owner: '박 책임', title: 'AP4 DL Filtering 개선', category: 'AI/DL 모델 개발', priority: '상', due: datePlus(3), goal: 'Non-killer Filtering 조건 개선 및 검증', status: '진행', created: todayISO() },
      { id: 't2', owner: '이 책임', title: 'PI 돌출 검사 자동판정', category: '검사자동화', priority: '상', due: datePlus(5), goal: '자동판정 적용 범위 확대', status: '진행', created: todayISO() },
      { id: 't3', owner: '이 선임', title: 'ADJ Recipe 최적화', category: 'Recipe 개선', priority: '중', due: datePlus(2), goal: '고정좌표 Recipe 조건 개선', status: '완료', created: todayISO() },
      { id: 't4', owner: '정 선임', title: '검사 품질 이슈 분석', category: '운영 및 품질 대응', priority: '상', due: datePlus(1), goal: '반복 불량 원인 분석 및 대책', status: '진행', created: todayISO() },
      { id: 't5', owner: '최 선임', title: '신규 알고리즘 성능 검증', category: '기술개발', priority: '중', due: datePlus(6), goal: '테스트 데이터 기반 성능 확인', status: '진행', created: todayISO() }
    ],
    logs: [], achievements: [], feedbacks: [], planResults: [],
    profiles: JSON.parse(JSON.stringify(seedProfiles)),
    competency: { self: {}, selfMeta: {}, peer: [] }
  };
  Object.entries(initialAssessmentSeed).forEach(([person, v]) => {
    app.competency.self[person] = v.self.slice();
    ['초기 동료의견 A', '초기 동료의견 B', '초기 동료의견 C'].forEach((by, i) => {
      app.competency.peer.push({ by, target: person, scores: v.peer.map((x, j) => Number((x + ([-.1, 0, .1][i])).toFixed(1))), date: todayISO(), seed: true });
    });
    if (person !== ADMIN) app.competency.peer.push({ by: ADMIN, target: person, scores: v.pl.slice(), date: todayISO(), seed: true });
  });
  return app;
}

// ===== 이름 표기 변경 마이그레이션 =====
// 이전 버전 data.json에 실명으로 저장된 기록을 성+직급 표기로 바꾼다.
// (실명이 코드에 그대로 남지 않도록 옛 이름 키를 나눠서 적는다)
const NAME_RENAME = {
  ['박정' + '수 책임']: '박 책임',
  ['이정' + '식 책임']: '이 책임',
  ['이지' + '민 선임']: '이 선임',
  ['정영' + '석 선임']: '정 선임',
  ['최은' + '혁 선임']: '최 선임',
  ['서종' + '학(PL)']: '서(PL)',
  ['서종' + '학']: '서(PL)'
};
// 객체 키와 문자열 값 중 옛 이름과 정확히 일치하는 것만 새 표기로 교체한다.
// (계정·프로필·자기평가 키, 업무/실적/성과/계획의 owner, 동료평가 by/target 등 전부 포함)
function migrateNames(node) {
  let changed = false;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      if (typeof node[i] === 'string' && NAME_RENAME[node[i]]) { node[i] = NAME_RENAME[node[i]]; changed = true; }
      else if (node[i] && typeof node[i] === 'object') changed = migrateNames(node[i]) || changed;
    }
  } else if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) {
      const nk = NAME_RENAME[k];
      if (nk) {
        if (!(nk in node)) node[nk] = node[k]; // 새 표기 값이 이미 있으면 그쪽을 유지
        delete node[k];
        changed = true;
        if (node[nk] && typeof node[nk] === 'object') changed = migrateNames(node[nk]) || changed;
      } else if (typeof node[k] === 'string' && NAME_RENAME[node[k]]) {
        node[k] = NAME_RENAME[node[k]]; changed = true;
      } else if (node[k] && typeof node[k] === 'object') {
        changed = migrateNames(node[k]) || changed;
      }
    }
  }
  return changed;
}

let store;
function loadStore() {
  try {
    store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!store.accounts || !store.app) throw new Error('형식 오류');
    if (!Array.isArray(store.app.planResults)) store.app.planResults = [];
    if (migrateNames(store)) {
      if (Array.isArray(store.app.members)) store.app.members = [...new Set(store.app.members)];
      saveStore();
      console.log('[마이그레이션] 기존 데이터의 이름을 성+직급 표기로 변경했습니다.');
    }
  } catch (e) {
    store = { accounts: {}, app: buildSeedApp() };
    saveStore();
  }
}
function saveStore() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  // 백업 회전: 기존 파일을 .bak1~.bak3 으로 밀어 보관
  try {
    if (fs.existsSync(DATA_FILE + '.bak2')) fs.copyFileSync(DATA_FILE + '.bak2', DATA_FILE + '.bak3');
    if (fs.existsSync(DATA_FILE + '.bak1')) fs.copyFileSync(DATA_FILE + '.bak1', DATA_FILE + '.bak2');
    if (fs.existsSync(DATA_FILE)) fs.copyFileSync(DATA_FILE, DATA_FILE + '.bak1');
  } catch (e) { /* 백업 실패는 무시 */ }
  fs.renameSync(tmp, DATA_FILE);
}
loadStore();

// ===== 비밀번호 / 세션 =====
function hashPassword(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function setAccount(name, pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  store.accounts[name] = { salt, hash: hashPassword(pw, salt), role: name === ADMIN ? 'admin' : 'member' };
  saveStore();
}
function checkPassword(name, pw) {
  const a = store.accounts[name];
  if (!a) return false;
  const h = Buffer.from(hashPassword(pw, a.salt), 'hex');
  const orig = Buffer.from(a.hash, 'hex');
  return h.length === orig.length && crypto.timingSafeEqual(h, orig);
}
const sessions = new Map(); // token -> {name, exp}
function newSession(name) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { name, exp: Date.now() + SESSION_MS });
  return token;
}
function sessionUser(req, queryToken) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : (queryToken || '');
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() > s.exp) { sessions.delete(token); return null; }
  return s.name;
}

// ===== 권한/병합: 본인 권한 범위만 반영하고 동료평가 평가자는 익명 처리 =====
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function validScores(a) { return Array.isArray(a) && a.length === 6 && a.every(x => typeof x === 'number' && x >= 0 && x <= 5); }

// 조회용 데이터: 다른 사람이 한 동료평가는 평가자 이름을 가려서 보낸다 (평균·건수는 그대로)
function viewFor(me) {
  const app = clone(store.app);
  delete app.planResults; // 주간 계획/결과는 전용 API로만 조회 (권한 강제)
  app.competency.peer = (app.competency.peer || []).map(v =>
    (!v.seed && v.by !== me) ? { ...v, by: '익명' } : v);
  return app;
}

// 저장: 제출된 전체 데이터로 덮어쓰지 않고, 본인 권한 범위만 현재 데이터에 병합한다.
// 그래야 두 사람이 동시에 입력해도 먼저 저장한 사람 기록이 사라지거나 오류가 나지 않는다.
function mergeSubmit(me, next) {
  const cur = store.app;
  const isAdmin = me === ADMIN;
  if (!next || !Array.isArray(next.tasks) || !Array.isArray(next.logs) || !Array.isArray(next.achievements)) return { error: '데이터 형식이 올바르지 않습니다.' };
  const merged = clone(cur);
  // 업무/일일실적/성과: 본인 기록은 제출본으로 교체(삭제 포함), 타인 기록은 현재 서버 값 유지.
  // PL은 기존 타인 기록 수정은 가능하되, PL이 화면을 연 뒤 새로 생긴 타인 기록은 지우지 않는다.
  for (const k of ['tasks', 'logs', 'achievements']) {
    for (const rec of next[k]) {
      if (!rec || !rec.id || !rec.owner) return { error: '기록 형식이 올바르지 않습니다.' };
    }
    const curOthers = cur[k].filter(r => r.owner !== me);
    const submittedMine = next[k].filter(r => r.owner === me);
    if (!isAdmin) {
      merged[k] = [...curOthers, ...submittedMine];
    } else {
      const submittedById = {}; next[k].forEach(r => { submittedById[r.id] = r; });
      const kept = curOthers.map(r => submittedById[r.id] && submittedById[r.id].owner === r.owner ? submittedById[r.id] : r);
      merged[k] = [...kept, ...submittedMine];
    }
  }
  // 피드백: PL만 변경
  if (isAdmin && Array.isArray(next.feedbacks)) merged.feedbacks = clone(next.feedbacks);
  // 프로필: 본인 것만 (PL은 전체)
  const nextP = next.profiles || {};
  merged.profiles = merged.profiles || {};
  for (const name of Object.keys(nextP)) {
    if (isAdmin || name === me) merged.profiles[name] = clone(nextP[name]);
  }
  // 자기평가: 본인 것만
  merged.competency = merged.competency || { self: {}, selfMeta: {}, peer: [] };
  const nextSelf = (next.competency && next.competency.self) || {};
  if (nextSelf[me] !== undefined) {
    if (!validScores(nextSelf[me])) return { error: '자기평가 점수 형식이 올바르지 않습니다.' };
    merged.competency.self[me] = clone(nextSelf[me]);
    const meta = next.competency.selfMeta || {};
    if (meta[me]) { merged.competency.selfMeta = merged.competency.selfMeta || {}; merged.competency.selfMeta[me] = meta[me]; }
  }
  // 동료평가: 본인이 한 평가만 교체, 타인 평가는 현재 서버 값 유지 (익명 처리된 제출본은 무시)
  const nextPeer = (next.competency && next.competency.peer) || [];
  const myVotes = nextPeer.filter(v => v && v.by === me && !v.seed);
  for (const v of myVotes) {
    if (!PEOPLE.includes(v.target) || !validScores(v.scores)) return { error: '동료평가 형식이 올바르지 않습니다.' };
    if (v.target === me) return { error: '본인은 동료평가 대상에서 제외됩니다.' };
  }
  merged.competency.peer = [...(cur.competency.peer || []).filter(v => v.by !== me || v.seed), ...clone(myVotes)];
  return { data: merged };
}

function myData(me) {
  const app = store.app;
  return {
    type: 'smartwork-export', version: 2, exporter: me, exportedAt: new Date().toISOString(),
    tasks: app.tasks.filter(t => t.owner === me),
    logs: app.logs.filter(l => l.owner === me),
    achievements: app.achievements.filter(a => a.owner === me),
    feedbacks: me === ADMIN ? app.feedbacks : app.feedbacks.filter(f => f.owner === me),
    selfEval: app.competency.self[me] ? { person: me, scores: app.competency.self[me] } : null,
    peerEvals: app.competency.peer.filter(v => v.by === me && !v.seed),
    planResults: (app.planResults || []).filter(e => e.owner === me),
    profile: (app.profiles || {})[me] || null
  };
}


// ===== 주간 업무 보고 (월~일) =====
function isoOf(d){const x=new Date(d.getFullYear(),d.getMonth(),d.getDate());return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')}
function mondayOf(dateStr){
  let d=dateStr?new Date(dateStr+'T00:00:00'):new Date();
  if(isNaN(d)) d=new Date();
  const day=(d.getDay()+6)%7; d.setDate(d.getDate()-day); return isoOf(d);
}
function addDaysISO(iso,n){const d=new Date(iso+'T00:00:00');d.setDate(d.getDate()+n);return isoOf(d)}
function inRange(iso,start,end){return !!iso&&iso>=start&&iso<=end}
function weeklyReport(me,startParam){
  const start=mondayOf(startParam), end=addDaysISO(start,6), today=todayISO();
  const app=store.app;
  let people;
  if(me===ADMIN){
    people=MEMBERS.slice();
    const adminHas=[...(app.tasks||[]),...(app.logs||[]),...(app.achievements||[])].some(r=>r.owner===ADMIN);
    if(adminHas) people=[ADMIN,...people];
  } else people=[me];
  const members=people.map(name=>{
    const tasks=(app.tasks||[]).filter(t=>t.owner===name);
    const logs=(app.logs||[]).filter(l=>l.owner===name&&inRange(l.date,start,end))
      .sort((a,b)=>a.date.localeCompare(b.date));
    const taskById={}; tasks.forEach(t=>taskById[t.id]=t);
    const completedIds=new Set();
    logs.forEach(l=>{if(l.status==='완료')completedIds.add(l.taskId)});
    const completed=tasks.filter(t=>t.status==='완료'&&(completedIds.has(t.id)||inRange(t.completedAt,start,end)||(!t.completedAt&&inRange(t.created,start,end))))
      .map(t=>({id:t.id,title:t.title,category:t.category||'',due:t.due||'',goal:t.goal||''}));
    const doneIdSet=new Set(completed.map(t=>t.id));
    const delayed=tasks.filter(t=>t.status!=='완료'&&t.due&&t.due<=end&&t.due<today)
      .map(t=>({id:t.id,title:t.title,category:t.category||'',due:t.due,status:t.status}));
    const delayedIds=new Set(delayed.map(t=>t.id));
    const inProgress=tasks.filter(t=>t.status!=='완료'&&!delayedIds.has(t.id)&&(!t.created||t.created<=end))
      .map(t=>({id:t.id,title:t.title,category:t.category||'',due:t.due||'',status:t.status,goal:t.goal||''}));
    const achievements=(app.achievements||[]).filter(a=>a.owner===name&&inRange(a.date,start,end))
      .map(a=>({id:a.id,title:a.title,category:a.category||'',detail:a.detail||'',impact:a.impact||'',date:a.date}));
    const issues=logs.filter(l=>l.issue&&String(l.issue).trim())
      .map(l=>({date:l.date,taskTitle:(taskById[l.taskId]||{}).title||'업무',issue:String(l.issue).trim()}));
    const logLines=logs.map(l=>({date:l.date,taskTitle:(taskById[l.taskId]||{}).title||'업무',detail:l.detail||'',status:l.status||''}));
    // 요일별(월~일) 일일 실적 작성 현황 매트릭스
    const WEEKDAYS=['월','화','수','목','금','토','일'];
    const daily=WEEKDAYS.map((wd,i)=>{
      const date=addDaysISO(start,i);
      const count=logs.filter(l=>l.date===date).length;
      const state=count>0?'written':(date>today?'future':(date===today?'today':'missed'));
      return {date,weekday:wd,count,written:count>0,isToday:date===today,state};
    });
    const writtenWeekdays=daily.slice(0,5).filter(d=>d.written).length;
    const elapsedWeekdays=daily.slice(0,5).filter(d=>d.date<=today).length;
    const writtenDays=daily.filter(d=>d.written).length;
    const taskTotal=completed.length+inProgress.length+delayed.length;
    const planAchievement=planStats(prEntries().filter(e=>e.owner===name&&e.weekStart===start));
    return {name,completed,inProgress,delayed,achievements,issues,logs:logLines,daily,planAchievement,
      writtenDays,writtenWeekdays,elapsedWeekdays,
      progressPct:taskTotal?Math.round(completed.length/taskTotal*100):0,
      counts:{completed:completed.length,inProgress:inProgress.length,delayed:delayed.length,achievements:achievements.length,issues:issues.length,logs:logs.length,total:taskTotal}};
  });
  const totals=members.reduce((a,m)=>{for(const k of Object.keys(a))a[k]+=m.counts[k]||0;return a},
    {completed:0,inProgress:0,delayed:0,achievements:0,issues:0,logs:0,total:0});
  const days=['월','화','수','목','금','토','일'].map((wd,i)=>{
    const date=addDaysISO(start,i);
    return {date,weekday:wd,isToday:date===today,isFuture:date>today};
  });
  const report={start,end,today,days,scope:me===ADMIN?'전체':'본인',members,totals};
  report.text=weeklyReportText(report);
  return report;
}
function weeklyReportText(r){
  const L=[];
  L.push('[주간 업무 보고] 검사기술팀 검사운영 파트');
  L.push('기간: '+r.start+'(월) ~ '+r.end+'(일)');
  L.push('');
  L.push('■ 파트 전체 요약');
  L.push('- 완료 업무 '+r.totals.completed+'건 · 진행 중 '+r.totals.inProgress+'건 · 지연 '+r.totals.delayed+'건');
  L.push('- 주요 성과 '+r.totals.achievements+'건 · 이슈/지원 요청 '+r.totals.issues+'건 · 일일 실적 '+r.totals.logs+'건');
  for(const m of r.members){
    L.push('');
    L.push('■ '+m.name);
    if(m.planAchievement&&m.planAchievement.total)L.push('[주간 계획 달성] '+m.planAchievement.label+' · 부분 '+m.planAchievement.partial+'건 · 미달성 '+m.planAchievement.missed+'건 · 달성률 '+m.planAchievement.ratePct+'%');
    if(m.daily){
      const marks=m.daily.map(d=>d.weekday+(d.written?'✓':(d.state==='future'?'·':(d.state==='today'?'△':'✗')))).join(' ');
      L.push('[일일 실적 작성] '+marks+'  (평일 '+m.writtenWeekdays+'/5일 작성)');
    }
    const sec=(title,items,fmt)=>{
      L.push('['+title+'] '+items.length+'건');
      if(!items.length)L.push('- 없음');
      else items.forEach(it=>L.push('- '+fmt(it)));
    };
    sec('완료 업무',m.completed,t=>t.title+(t.due?' (목표일 '+t.due+')':''));
    sec('진행 중 업무',m.inProgress,t=>t.title+(t.due?' (목표일 '+t.due+')':'')+(t.status&&t.status!=='진행'?' ['+t.status+']':''));
    sec('지연 업무',m.delayed,t=>t.title+' (목표일 '+t.due+' 지남)');
    sec('주요 성과',m.achievements,a=>a.title+(a.impact?' — '+a.impact:(a.detail?' — '+a.detail:'')));
    sec('이슈 / 지원 요청',m.issues,i=>i.date+' '+i.taskTitle+': '+i.issue);
  }
  return L.join('\n');
}


// ===== 주간 계획/결과 (구조화 저장: 월간/분기 롤업 대비) =====
// entry: {id, owner, weekStart(월요일), type:'plan'|'result', category, title, body,
//         table: [[셀,...],...]|null, images:[{file,name}], linkedTaskId, createdAt, updatedAt}
const PR_CATEGORIES = ['업무', '성과', '이슈', '기타'];
const IMG_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp' };
const EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
function prEntries() { if (!Array.isArray(store.app.planResults)) store.app.planResults = []; return store.app.planResults; }
function sanitizeEntry(b, me, existing) {
  const type = b.type === 'result' ? 'result' : (b.type === 'plan' ? 'plan' : null);
  if (!type) return { error: '유형(plan/result)이 올바르지 않습니다.' };
  const title = String(b.title || '').trim().slice(0, 200);
  if (!title) return { error: '제목을 입력해 주세요.' };
  let table = null;
  if (Array.isArray(b.table) && b.table.length) {
    table = b.table.slice(0, 30).map(row => (Array.isArray(row) ? row : [row]).slice(0, 12).map(c => String(c == null ? '' : c).slice(0, 500)));
    if (table.every(row => row.every(c => !c.trim()))) table = null;
  }
  let images = [];
  if (Array.isArray(b.images)) {
    for (const im of b.images.slice(0, 10)) {
      const file = String((im && im.file) || '');
      if (!/^[a-z0-9]+\.(png|jpg|jpeg|gif|webp|bmp)$/.test(file)) return { error: '이미지 파일명이 올바르지 않습니다.' };
      if (!fs.existsSync(path.join(UPLOAD_DIR, file))) return { error: '업로드되지 않은 이미지입니다: ' + file };
      images.push({ file, name: String((im && im.name) || file).slice(0, 120) });
    }
  }
  const now = new Date().toISOString();
  return { entry: {
    id: existing ? existing.id : crypto.randomBytes(8).toString('hex'),
    owner: me, // 작성자는 항상 로그인 본인
    weekStart: mondayOf(b.weekStart || ''),
    type,
    category: PR_CATEGORIES.includes(b.category) ? b.category : '업무',
    title,
    body: String(b.body || '').slice(0, 20000),
    table, images,
    linkedTaskId: b.linkedTaskId ? String(b.linkedTaskId).slice(0, 64) : null,
    linkedPlanId: type === 'result' && b.linkedPlanId ? String(b.linkedPlanId).slice(0, 64) : null,
    // 달성 체크는 계획 항목에만: 'done'(완료) | 'partial'(부분) | 'missed'(미달성) | null(미체크)
    achievement: type === 'plan' && ['done', 'partial', 'missed'].includes(b.achievement) ? b.achievement
      : (type === 'plan' && existing ? (existing.achievement || null) : null),
    carriedFrom: existing ? (existing.carriedFrom || null) : (b.carriedFrom ? String(b.carriedFrom).slice(0, 64) : null),
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now
  } };
}
function cleanupImages(files) {
  const used = new Set();
  prEntries().forEach(e => (e.images || []).forEach(im => used.add(im.file)));
  (files || []).forEach(f => { if (f && !used.has(f)) { try { fs.unlinkSync(path.join(UPLOAD_DIR, f)); } catch (e) {} } });
}
function prVisible(me, ownerFilter) {
  let list = prEntries();
  if (me !== ADMIN) list = list.filter(e => e.owner === me);
  else if (ownerFilter && PEOPLE.includes(ownerFilter)) list = list.filter(e => e.owner === ownerFilter);
  return list;
}

// ===== 주간 계획 달성 현황 / 이월 (단순 운영: 월요일 계획 → 금요일 전 달성 체크) =====
function planStats(entries) {
  const plans = entries.filter(e => e.type === 'plan');
  const done = plans.filter(e => e.achievement === 'done').length;
  const partial = plans.filter(e => e.achievement === 'partial').length;
  const missed = plans.filter(e => e.achievement === 'missed').length;
  const unchecked = plans.length - done - partial - missed;
  // 달성률: 완료 1점, 부분 0.5점
  const ratePct = plans.length ? Math.round((done + partial * 0.5) / plans.length * 100) : 0;
  return { total: plans.length, done, partial, missed, unchecked, ratePct,
    label: plans.length ? plans.length + '건 중 ' + done + '건 달성' : '계획 없음' };
}
function planSummary(me, startParam) {
  const start = mondayOf(startParam), end = addDaysISO(start, 6);
  const people = me === ADMIN ? PEOPLE.slice() : [me];
  const entries = prEntries().filter(e => e.weekStart === start);
  const members = people.map(name => {
    const mine = entries.filter(e => e.owner === name);
    return { name, ...planStats(mine),
      plans: mine.filter(e => e.type === 'plan').map(e => ({ id: e.id, title: e.title, category: e.category, achievement: e.achievement || null })),
      results: mine.filter(e => e.type === 'result').length };
  });
  const totals = planStats(entries.filter(e => people.includes(e.owner)));
  return { start, end, today: todayISO(), scope: me === ADMIN ? '전체' : '본인', members, totals };
}
// 지난주 미달성(부분/미달성/미체크) 계획을 이번 주로 복사. 같은 제목이 이미 있으면 건너뜀.
function carryOver(me, toWeekParam) {
  const toWeek = mondayOf(toWeekParam || '');
  const fromWeek = addDaysISO(toWeek, -7);
  const all = prEntries();
  const existingTitles = new Set(all.filter(e => e.owner === me && e.weekStart === toWeek && e.type === 'plan').map(e => e.title));
  const source = all.filter(e => e.owner === me && e.weekStart === fromWeek && e.type === 'plan' && e.achievement !== 'done');
  const now = new Date().toISOString();
  let carried = 0, skipped = 0;
  for (const e of source) {
    if (existingTitles.has(e.title)) { skipped++; continue; }
    all.push({ ...clone(e), id: crypto.randomBytes(8).toString('hex'), weekStart: toWeek,
      achievement: null, carriedFrom: e.id, createdAt: now, updatedAt: now });
    existingTitles.add(e.title); carried++;
  }
  if (carried) saveStore();
  return { ok: true, fromWeek, toWeek, carried, skipped, candidates: source.length };
}

function monthlyRollup(me, monthParam, quarterParam) {
  let start, end, label;
  const qm = /^(\d{4})-Q([1-4])$/.exec(quarterParam || '');
  const mm = /^(\d{4})-(\d{2})$/.exec(monthParam || '');
  if (qm) {
    const y = Number(qm[1]), q = Number(qm[2]);
    start = y + '-' + String((q - 1) * 3 + 1).padStart(2, '0') + '-01';
    const endD = new Date(y, q * 3, 0); end = isoOf(endD);
    label = y + '년 ' + q + '분기';
  } else {
    const now = new Date();
    const y = mm ? Number(mm[1]) : now.getFullYear();
    const mo = mm ? Number(mm[2]) : now.getMonth() + 1;
    if (mo < 1 || mo > 12) return { error: '월 형식이 올바르지 않습니다. (YYYY-MM)' };
    start = y + '-' + String(mo).padStart(2, '0') + '-01';
    end = isoOf(new Date(y, mo, 0));
    label = y + '년 ' + mo + '월';
  }
  // 주가 월 경계에 걸치면 weekStart가 기간 안에 있는 항목을 포함
  const entries = prVisible(me).filter(e => e.weekStart >= addDaysISO(start, -6) && e.weekStart <= end)
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.owner.localeCompare(b.owner) || a.createdAt.localeCompare(b.createdAt));
  const byWeek = {};
  entries.forEach(e => { (byWeek[e.weekStart] = byWeek[e.weekStart] || []).push(e); });
  const weeks = Object.keys(byWeek).sort().map(ws => {
    const byMember = {};
    byWeek[ws].forEach(e => { (byMember[e.owner] = byMember[e.owner] || []).push(e); });
    return { weekStart: ws, weekEnd: addDaysISO(ws, 6),
      members: Object.keys(byMember).sort().map(name => ({ name, entries: byMember[name] })) };
  });
  const counts = { plan: 0, result: 0, byCategory: {} };
  PR_CATEGORIES.forEach(c => counts.byCategory[c] = { plan: 0, result: 0 });
  entries.forEach(e => { counts[e.type]++; counts.byCategory[e.category][e.type]++; });
  counts.achievement = planStats(entries);
  const r = { label, start, end, scope: me === ADMIN ? '전체' : '본인', weeks, counts, total: entries.length };
  r.text = monthlyRollupText(r);
  return r;
}
function monthlyRollupText(r) {
  const L = ['[' + r.label + ' 실적 정리] 검사기술팀 검사운영 파트',
    '기간: ' + r.start + ' ~ ' + r.end,
    '계획 ' + r.counts.plan + '건 · 결과 ' + r.counts.result + '건' +
      (r.counts.achievement ? ' · 계획 달성 ' + r.counts.achievement.label + ' (달성률 ' + r.counts.achievement.ratePct + '%)' : '')];
  for (const w of r.weeks) {
    L.push('', '■ ' + w.weekStart + '(월) ~ ' + w.weekEnd + '(일) 주');
    for (const m of w.members) {
      L.push('  [' + m.name + ']');
      for (const e of m.entries) {
        L.push('  - ' + (e.type === 'plan' ? '계획' : '결과') + ' · ' + e.category + ' · ' + e.title +
          (e.type === 'plan' && e.achievement ? ' [' + ({done:'완료',partial:'부분 달성',missed:'미달성'})[e.achievement] + ']' : ''));
        if (e.body) e.body.split('\n').forEach(line => { if (line.trim()) L.push('      ' + line.trim()); });
        if (e.table) e.table.forEach(row => L.push('      | ' + row.join(' | ') + ' |'));
        if (e.images && e.images.length) L.push('      (이미지 ' + e.images.length + '장 첨부)');
      }
    }
  }
  if (!r.weeks.length) L.push('', '등록된 계획/결과가 없습니다.');
  return L.join('\n');
}

// ===== HTTP =====
function sendJSON(res, code, obj, downloadName) {
  const body = JSON.stringify(obj, null, 2);
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (downloadName) headers['Content-Disposition'] = 'attachment; filename="' + downloadName + '"';
  res.writeHead(code, headers);
  res.end(body);
}
function readBody(req, limit) {
  const maxBytes = limit || 5 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > maxBytes) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(INDEX_FILE));
    }
    if (p === '/api/status' && req.method === 'GET') {
      return sendJSON(res, 200, { needsSetup: !store.accounts[ADMIN], people: PEOPLE });
    }
    if (p === '/api/setup' && req.method === 'POST') {
      if (store.accounts[ADMIN]) return sendJSON(res, 403, { error: '이미 초기 설정이 완료됐습니다.' });
      const b = await readBody(req);
      if (!b.password || String(b.password).length < 4) return sendJSON(res, 400, { error: '비밀번호는 4자 이상이어야 합니다.' });
      setAccount(ADMIN, b.password);
      return sendJSON(res, 200, { token: newSession(ADMIN), name: ADMIN, role: 'admin' });
    }
    if (p === '/api/login' && req.method === 'POST') {
      const b = await readBody(req);
      if (!PEOPLE.includes(b.name) || !store.accounts[b.name]) return sendJSON(res, 401, { error: '아직 계정이 만들어지지 않았습니다. PL에게 계정 생성을 요청하세요.' });
      if (!checkPassword(b.name, b.password || '')) return sendJSON(res, 401, { error: '비밀번호가 올바르지 않습니다.' });
      return sendJSON(res, 200, { token: newSession(b.name), name: b.name, role: store.accounts[b.name].role });
    }
    // 이하 로그인 필요
    const me = sessionUser(req, url.searchParams.get('token') || '');
    if (!me) return sendJSON(res, 401, { error: '로그인이 필요합니다.' });
    if (p === '/api/logout' && req.method === 'POST') {
      sessions.delete((req.headers.authorization || '').slice(7));
      return sendJSON(res, 200, { ok: true });
    }
    if (p === '/api/data' && req.method === 'GET') return sendJSON(res, 200, { name: me, data: viewFor(me) });
    if (p === '/api/data' && req.method === 'POST') {
      const b = await readBody(req);
      const r = mergeSubmit(me, b.data);
      if (r.error) return sendJSON(res, 403, { error: r.error });
      store.app = r.data;
      saveStore();
      return sendJSON(res, 200, { ok: true });
    }
    if (p === '/api/weekly' && req.method === 'GET') return sendJSON(res, 200, weeklyReport(me, url.searchParams.get('start') || ''));

    if (p === '/api/plan-summary' && req.method === 'GET') return sendJSON(res, 200, planSummary(me, url.searchParams.get('start') || ''));
    if (p === '/api/plan-results/carry-over' && req.method === 'POST') {
      const b = await readBody(req);
      return sendJSON(res, 200, carryOver(me, b.toWeekStart || b.start || ''));
    }
    if (p === '/api/plan-results' && req.method === 'GET') {
      const start = mondayOf(url.searchParams.get('start') || '');
      const entries = prVisible(me, url.searchParams.get('owner') || '')
        .filter(e => e.weekStart === start)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return sendJSON(res, 200, { start, end: addDaysISO(start, 6), me, isAdmin: me === ADMIN, people: PEOPLE, categories: PR_CATEGORIES, entries });
    }
    if (p === '/api/plan-results' && req.method === 'POST') {
      const b = await readBody(req);
      const r = sanitizeEntry(b, me, null);
      if (r.error) return sendJSON(res, 400, { error: r.error });
      prEntries().push(r.entry);
      saveStore();
      return sendJSON(res, 200, { ok: true, entry: r.entry });
    }
    const achMatch = /^\/api\/plan-results\/([a-z0-9]+)\/achievement$/.exec(p);
    if (achMatch && req.method === 'POST') {
      const entry = prEntries().find(e => e.id === achMatch[1]);
      if (!entry) return sendJSON(res, 404, { error: '항목을 찾을 수 없습니다.' });
      if (entry.owner !== me) return sendJSON(res, 403, { error: '본인 계획만 달성 체크할 수 있습니다.' });
      if (entry.type !== 'plan') return sendJSON(res, 400, { error: '계획 항목만 달성 체크할 수 있습니다.' });
      const b = await readBody(req);
      if (!['done', 'partial', 'missed', null].includes(b.achievement)) return sendJSON(res, 400, { error: '달성 상태가 올바르지 않습니다. (done/partial/missed/null)' });
      entry.achievement = b.achievement;
      entry.updatedAt = new Date().toISOString();
      saveStore();
      const stats = planStats(prEntries().filter(e => e.owner === me && e.weekStart === entry.weekStart));
      return sendJSON(res, 200, { ok: true, entry, stats });
    }
    const prMatch = /^\/api\/plan-results\/([a-z0-9]+)$/.exec(p);
    if (prMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
      const idx = prEntries().findIndex(e => e.id === prMatch[1]);
      if (idx < 0) return sendJSON(res, 404, { error: '항목을 찾을 수 없습니다.' });
      const cur = prEntries()[idx];
      if (cur.owner !== me) return sendJSON(res, 403, { error: '본인이 작성한 항목만 수정/삭제할 수 있습니다.' });
      const oldFiles = (cur.images || []).map(im => im.file);
      if (req.method === 'DELETE') {
        prEntries().splice(idx, 1);
        saveStore(); cleanupImages(oldFiles);
        return sendJSON(res, 200, { ok: true });
      }
      const b = await readBody(req);
      const r = sanitizeEntry(b, me, cur);
      if (r.error) return sendJSON(res, 400, { error: r.error });
      prEntries()[idx] = r.entry;
      saveStore(); cleanupImages(oldFiles);
      return sendJSON(res, 200, { ok: true, entry: r.entry });
    }
    if (p === '/api/upload' && req.method === 'POST') {
      const b = await readBody(req, 12 * 1024 * 1024);
      const ext = IMG_EXT[String(b.mime || '')];
      if (!ext) return sendJSON(res, 400, { error: '이미지 파일만 첨부할 수 있습니다. (png/jpg/gif/webp/bmp)' });
      const buf = Buffer.from(String(b.dataBase64 || ''), 'base64');
      if (!buf.length) return sendJSON(res, 400, { error: '이미지 데이터가 비어 있습니다.' });
      if (buf.length > 5 * 1024 * 1024) return sendJSON(res, 400, { error: '이미지는 5MB 이하만 첨부할 수 있습니다.' });
      const file = crypto.randomBytes(12).toString('hex') + '.' + ext;
      fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
      return sendJSON(res, 200, { ok: true, file, name: String(b.name || file).slice(0, 120), url: '/uploads/' + file });
    }
    const upMatch = /^\/uploads\/([a-z0-9]+\.(png|jpg|jpeg|gif|webp|bmp))$/.exec(p);
    if (upMatch && req.method === 'GET') {
      const fp = path.join(UPLOAD_DIR, upMatch[1]);
      if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '이미지를 찾을 수 없습니다.' });
      res.writeHead(200, { 'Content-Type': EXT_MIME[upMatch[2]], 'Cache-Control': 'private, max-age=3600' });
      return res.end(fs.readFileSync(fp));
    }
    if (p === '/api/monthly' && req.method === 'GET') {
      const r = monthlyRollup(me, url.searchParams.get('month') || '', url.searchParams.get('quarter') || '');
      if (r.error) return sendJSON(res, 400, { error: r.error });
      return sendJSON(res, 200, r);
    }
    if (p === '/api/my-data' && req.method === 'GET') {
      const fname = 'smartwork_' + me.replace(/[()]/g, '') + '_' + todayISO().replace(/-/g, '') + '.json';
      return sendJSON(res, 200, myData(me), encodeURIComponent(fname));
    }
    if (p === '/api/backup' && req.method === 'GET') {
      if (me !== ADMIN) return sendJSON(res, 403, { error: 'PL만 전체 백업을 받을 수 있습니다.' });
      return sendJSON(res, 200, { type: 'smartwork-backup', version: 2, exportedAt: new Date().toISOString(), data: store.app }, 'smart-work-backup-' + todayISO() + '.json');
    }
    if (p === '/api/accounts' && req.method === 'GET') {
      if (me !== ADMIN) return sendJSON(res, 403, { error: 'PL만 계정을 관리할 수 있습니다.' });
      return sendJSON(res, 200, { accounts: PEOPLE.map(n => ({ name: n, hasAccount: !!store.accounts[n] })) });
    }
    if (p === '/api/accounts' && req.method === 'POST') {
      if (me !== ADMIN) return sendJSON(res, 403, { error: 'PL만 계정을 관리할 수 있습니다.' });
      const b = await readBody(req);
      if (!PEOPLE.includes(b.name)) return sendJSON(res, 400, { error: '명단에 없는 이름입니다.' });
      if (!b.password || String(b.password).length < 4) return sendJSON(res, 400, { error: '비밀번호는 4자 이상이어야 합니다.' });
      setAccount(b.name, b.password);
      return sendJSON(res, 200, { ok: true });
    }
    if (p === '/api/change-password' && req.method === 'POST') {
      const b = await readBody(req);
      if (!checkPassword(me, b.current || '')) return sendJSON(res, 401, { error: '현재 비밀번호가 올바르지 않습니다.' });
      if (!b.next || String(b.next).length < 4) return sendJSON(res, 400, { error: '새 비밀번호는 4자 이상이어야 합니다.' });
      setAccount(me, b.next);
      return sendJSON(res, 200, { ok: true });
    }
    return sendJSON(res, 404, { error: '없는 주소입니다.' });
  } catch (e) {
    return sendJSON(res, 500, { error: '서버 오류: ' + e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('==============================================');
  console.log(' 검사기술팀 검사운영 파트 업무관리 서버 실행 중');
  console.log('==============================================');
  console.log(' 내 PC에서 접속:      http://localhost:' + PORT);
  const nets = os.networkInterfaces();
  Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal)
    .forEach(n => console.log(' 동료 PC에서 접속:    http://' + n.address + ':' + PORT));
  console.log(' 종료하려면 이 창에서 Ctrl+C 를 누르세요.');
  console.log(' 데이터 파일: ' + DATA_FILE);
});
