@echo off
chcp 65001 >nul
setlocal
set "APP_DIR=%~dp0"
set "TARGET=%APP_DIR%start-bg.vbs"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "SHORTCUT=%STARTUP%\검사운영파트_업무관리.lnk"

if not exist "%TARGET%" (
  echo [오류] start-bg.vbs 파일을 찾을 수 없습니다: %TARGET%
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%SHORTCUT%'); $s.TargetPath = 'wscript.exe'; $s.Arguments = '\"%TARGET%\"'; $s.WorkingDirectory = '%APP_DIR%'; $s.Description = '검사운영 파트 업무관리 서버 자동실행'; $s.Save()"

if exist "%SHORTCUT%" (
  echo [완료] Windows 시작프로그램에 등록되었습니다.
  echo  - 바로가기: %SHORTCUT%
  echo  - 다음 재부팅부터 PC 로그인 시 자동으로 서버가 백그라운드 실행됩니다.
) else (
  echo [오류] 시작프로그램 등록에 실패했습니다.
)
pause
