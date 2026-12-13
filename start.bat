@echo off
chcp 65001 >nul
title 검사운영 파트 업무관리 서버
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [오류] Node.js가 설치되어 있지 않습니다.
  echo https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  pause
  exit /b 1
)
echo 서버를 시작합니다. 잠시 후 http://localhost:3000 이 자동으로 열립니다.
echo (index.html 파일을 직접 열지 말고 반드시 이 창으로 서버를 켠 뒤 접속하세요)
echo 이 창을 닫거나 stop.bat 을 실행하면 서버가 종료됩니다.
echo.
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start "" http://localhost:3000"
node server.js %*
pause
