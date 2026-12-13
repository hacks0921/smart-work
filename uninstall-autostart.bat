@echo off
chcp 65001 >nul
setlocal
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "SHORTCUT=%STARTUP%\검사운영파트_업무관리.lnk"

if exist "%SHORTCUT%" (
  del /f /q "%SHORTCUT%"
  echo [완료] Windows 시작프로그램 등록이 해제되었습니다.
) else (
  echo [안내] 등록된 시작프로그램 바로가기가 없습니다.
)
pause
