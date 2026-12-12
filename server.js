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
const ADMIN = '서종학(PL)';
const MEMBERS = ['박정수 책임', '이정식 책임', '이지민 선임', '정영석 선임', '최은혁 선임'];
const PEOPLE = [ADMIN, ...MEMBERS];
const SESSION_MS = 12 * 60 * 60 * 1000; // 12시간

const seedProfiles = {
 '서종학(PL)':{role:'PL',certs:['6시그마 MBB','Spotfire Expert'],official:{ax:'AX Level 2 (추정 · 확인 필요)',mas:'확인 필요'},notes:{'검사 도메인 지식':'Display 검사 업무·공정·불량 이해도 높은 편','설비 이해도':'설비 이해도 높은 편','검사 시스템 이해도':'시스템 이해도 높은 편','데이터 분석·활용':'Spotfire Expert 자격 보유 · 데이터 분석 실무 수준은 확인 필요','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AI 모델 개발·검증 및 업무 적용 수준 평가 필요'},status:'초기 정보 입력 · 공식 인증 등급 확인 필요'},
 '박정수 책임':{role:'파트원',certs:['6시그마 GB (추정 · 확인 필요)'],official:{ax:'AX Level 2',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'설비 이해도 높은 편','검사 시스템 이해도':'시스템 이해도 중급','데이터 분석·활용':'평가 필요','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AI 활용·모델 적용 실무 수준 평가 필요'},status:'초기 정보 입력 · 6시그마 등급 확인 필요'},
 '이정식 책임':{role:'파트원',certs:[],official:{ax:'AX Level 1',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'평가 필요','검사 시스템 이해도':'평가 필요','데이터 분석·활용':'Spotfire 활용 수준은 낮은 편','프로그래밍·자동화':'C# 및 C++ 설비 프로그래밍 강점 · Python 수준 확인 필요','AI / AX 역량':'AX Level은 공식 인증으로 별도 관리 · AI 실무 적용 수준 평가 필요'},status:'초기 정보 입력 · 실제 수행 사례 확인 필요'},
 '이지민 선임':{role:'파트원',certs:[],official:{ax:'AX Level 1',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'평가 필요','검사 시스템 이해도':'평가 필요','데이터 분석·활용':'Spotfire 활용 능력 높은 편 · Expert 취득 여부 확인 필요','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AX Level 2 과제 진행 여부 및 AI 실무 적용 수준 확인 필요'},status:'초기 정보 입력 · 자격 및 과제 상태 확인 필요'},
 '정영석 선임':{role:'파트원',certs:[],official:{ax:'AX Level 1',mas:'확인 필요'},notes:{'검사 도메인 지식':'평가 필요','설비 이해도':'평가 필요','검사 시스템 이해도':'평가 필요','데이터 분석·활용':'Spotfire Basic 수준 추정','프로그래밍·자동화':'평가 필요','AI / AX 역량':'AI 활용·업무 적용 수준 평가 필요'},status:'초기 정보 입력 · Spotfire 등급 확인 필요'},
 '최은혁 선임':{role:'신규 전입',certs:[],official:{ax:'확인 필요',mas:'확인 필요'},notes:{'검사 도메인 지식':'전입 초기 · 파악 필요','설비 이해도':'파악 필요','검사 시스템 이해도':'파악 필요','데이터 분석·활용':'파악 필요','프로그래밍·자동화':'파악 필요','AI / AX 역량':'파악 필요'},status:'신규 전입 · 평가 보류'}
};
const initialAssessmentSeed = {
 '박정수 책임':{self:[4.5,4.7,4.5,4.1,4.0,4.2],peer:[4.4,4.6,4.4,4.0,3.9,4.1],pl:[4.6,4.8,4.6,4.2,4.1,4.3]},
 '서종학(PL)':{self:[4.3,4.3,4.2,3.9,3.6,4.0],peer:[4.2,4.3,4.1,3.8,3.5,3.9],pl:[4.3,4.4,4.2,3.9,3.7,4.0]},
 '이정식 책임':{self:[3.8,3.9,3.7,3.0,4.6,3.4],peer:[3.7,3.8,3.6,2.9,4.5,3.3],pl:[3.9,4.0,3.8,3.0,4.7,3.5]},
 '이지민 선임':{self:[3.5,3.4,3.5,4.0,3.2,3.4],peer:[3.5,3.4,3.6,3.9,3.2,3.4],pl:[3.6,3.5,3.7,4.0,3.3,3.5]},
 '정영석 선임':{self:[2.9,2.8,2.7,2.8,2.6,2.7],peer:[2.8,2.7,2.7,2.7,2.5,2.6],pl:[3.0,2.9,2.8,2.9,2.7,2.8]}
};

function todayISO() { return new Date().toISOString().slice(0, 10); }
function datePlus(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

function buildSeedApp() {
  const app = {
    members: MEMBERS.slice(),
    tasks: [
      { id: 't1', owner: '박정수 책임', title: 'AP4 DL Filtering 개선', category: 'AI/DL 모델 개발', priority: '상', due: datePlus(3), goal: 'Non-killer Filtering 조건 개선 및 검증', status: '진행', created: todayISO() },
      { id: 't2', owner: '이정식 책임', title: 'PI 돌출 검사 자동판정', category: '검사자동화', priority: '상', due: datePlus(5), goal: '자동판정 적용 범위 확대', status: '진행', created: todayISO() },
      { id: 't3', owner: '이지민 선임', title: 'ADJ Recipe 최적화', category: 'Recipe 개선', priority: '중', due: datePlus(2), goal: '고정좌표 Recipe 조건 개선', status: '완료', created: todayISO() },
      { id: 't4', owner: '정영석 선임', title: '검사 품질 이슈 분석', category: '운영 및 품질 대응', priority: '상', due: datePlus(1), goal: '반복 불량 원인 분석 및 대책', status: '진행', created: todayISO() },
      { id: 't5', owner: '최은혁 선임', title: '신규 알고리즘 성능 검증', category: '기술개발', priority: '중', due: datePlus(6), goal: '테스트 데이터 기반 성능 확인', status: '진행', created: todayISO() }
    ],
    logs: [], achievements: [], feedbacks: [],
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

let store;
function loadStore() {
  try {
    store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!store.accounts || !store.app) throw new Error('형식 오류');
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
function sessionUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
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
    return {name,completed,inProgress,delayed,achievements,issues,logs:logLines,daily,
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

// ===== HTTP =====
function sendJSON(res, code, obj, downloadName) {
  const body = JSON.stringify(obj, null, 2);
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (downloadName) headers['Content-Disposition'] = 'attachment; filename="' + downloadName + '"';
  res.writeHead(code, headers);
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 5 * 1024 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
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
    const me = sessionUser(req);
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
