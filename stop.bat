@echo off
chcp 65001 >nul
title 검사운영 파트 업무관리 서버 종료
cd /d "%~dp0"
if not exist "server.pid" (
  echo [안내] 실행 중인 서버 PID 파일(server.pid)이 없습니다.
  pause
  exit /b 0
)
set /p SERVER_PID=<server.pid
if "%SERVER_PID%"=="" (
  del /f /q "server.pid" >nul 2>nul
  echo [안내] PID 파일이 비어 있어 정리했습니다.
  pause
  exit /b 0
)
taskkill /PID %SERVER_PID% /T /F >nul 2>nul
if errorlevel 1 (
  echo [안내] PID %SERVER_PID% 프로세스가 이미 종료되었거나 찾을 수 없습니다.
) else (
  echo [완료] 서버(PID %SERVER_PID%)를 종료했습니다.
)
del /f /q "server.pid" >nul 2>nul
pause
