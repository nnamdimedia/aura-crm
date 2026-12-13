@echo off
REM @purpose Builds AuraCRM production bundle and publishes dist/ to GitHub Pages (origin/main).
REM @invariants Aborts immediately on build or gh-pages failure so broken assets never publish.
REM @touches C:\AuraCRM\dist, origin/main (gh-pages branch)
setlocal
cd /d C:\AuraCRM || (echo Folder C:\AuraCRM not found & pause & exit /b 1)

echo Building AuraCRM...
call npm run build
if errorlevel 1 (echo BUILD FAILED. Nothing was deployed. & pause & exit /b 1)

echo Publishing to GitHub Pages...
call gh-pages -d dist
if errorlevel 1 (echo PUBLISH FAILED. & pause & exit /b 1)

echo.
echo Deployed cleanly to https://nnamdimedia.github.io/aura-crm/
exit /b 0