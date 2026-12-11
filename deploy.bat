@echo off
setlocal
cd /d C:\auracrm || (echo Folder C:\auracrm not found & pause & exit /b 1)
echo Building...
call npm run build
if errorlevel 1 (echo BUILD FAILED. Nothing was deployed. & pause & exit /b 1)
echo Publishing to GitHub Pages...
call gh-pages -d dist
if errorlevel 1 (echo PUBLISH FAILED. & pause & exit /b 1)
echo.
for /f "tokens=2 delims='" %%a in ('findstr /c:"const BUILD" src\App.jsx') do echo Deployed. The app header should read BUILD %%a when the countdown ends...
timeout /t 30 /nobreak