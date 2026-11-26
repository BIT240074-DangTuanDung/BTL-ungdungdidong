@echo off
cd /d "C:\Users\dangt\Hethongquanlytro\backend"
set "NODE_PATH=C:\Users\dangt\Hethongquanlytro\backend\node_modules"
:restart
"C:\Program Files\node.exe" "C:\Users\dangt\AppData\Local\TroHome-v23-hotfix-c2bc55f5\package\start-main-release.cjs" >> "C:\Users\dangt\AppData\Local\TroHome-v23-hotfix-c2bc55f5\backend.log" 2>&1
timeout /t 10 /nobreak >nul
goto restart
