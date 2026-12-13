# 검사운영 파트 업무관리 v3.0 — SQLite DB & 과제 연결망
검사기술팀 검사운영 파트용 업무관리 시스템입니다.
외부 npm 패키지 설치 없이 Node.js 내장 `node:sqlite` DB(`smartwork.db`)를 사용해 회사 내부망 PL PC에서 즉시 실행됩니다.

## 핵심 기능 (5개 단순화 메뉴)
- **대시보드**: 파트원 간 완료·진행·지연 및 투입 시간(h)을 **세로 막대 그래프**로 상호 비교하고, **일별 / 주별 / 월별** 개인별 업무량을 그래프와 표로 파악합니다.
- **연간계획 · 세부과제**: PL이 **1년 메인 계획**을 등록하면, 파트원 각자가 하부 **세부 과제**와 날짜별 투입 시간(h)·한 줄 메모를 기록합니다. (검색·필터·CSV 다운로드·A4 인쇄/PDF 지원)
- **과제 연결망 (옵시디언 스타일)**: 세부 과제끼리 `협업`·`선행`·`데이터공유`·`기술지원` 고리를 연결해 누가 누구와 얼마나 연계해 일하는지 인터랙티브 그래프와 **파트원 간 협업 매트릭스**로 확인합니다.
- **기술역량**: 6개 역량 자기평가(50%) + 동료평가(50%, 3명 이상 공개) 레이더 차트 및 히트맵 관리.
- **설정**: SQLite DB 상태 확인, 파트원 추가/이름 변경(CASCADE 자동 동기화)/제외, 계정 초기화, JSON 백업/복원 및 일별 `.db` 자동 스냅샷 다운로드.

## 구성 파일
- `start.bat` — Windows 콘솔 창으로 서버 실행
- `start-bg.vbs` — 콘솔 창 없이 백그라운드 서버 실행 (`server.log` 기록)
- `stop.bat` — 백그라운드 서버 종료 (`server.pid` 기반)
- `server.js` — Node.js 내장 HTTP 서버 및 v3 REST API
- `db/schema.sql`, `db/database.js` — SQLite(`node:sqlite`, WAL 모드, 외래키 CASCADE, 일별 `VACUUM INTO` 백업)
- `index.html`, `assets/` — 5개 메뉴 UI, 세로 막대 차트, 옵시디언 캔버스 그래프(`graph.js`), `localStorage` 테스트 모드(`demo.js`)
- `smartwork.db` — 실제 운영 SQLite 데이터베이스 (첫 실행 시 기존 `data.json`이 있으면 자동 이관)

## PL PC 실행 방법
- Node.js v22.5 이상(LTS v24 권장) 설치 후 폴더를 PL PC에 복사합니다.
- `start.bat` 또는 `start-bg.vbs`를 더블클릭하고 방화벽 허용을 누릅니다.
- `http://localhost:3000`에 접속해 처음 화면에서 PL 관리자 비밀번호를 설정합니다.
- `설정` 화면에서 파트원 계정을 생성하고 `http://<PL-PC-IP>:3000` 접속 주소를 공유합니다.
- 기존 `data.json` 파일이 같은 폴더에 있으면 첫 실행 시 자동으로 `smartwork.db`로 이관되고 원본은 `data.json.migrated-*`로 백업됩니다.

## 테스트 실행
```powershell
npm test
```
또는:
```powershell
node --test tests/core.test.js tests/server.test.js
```
