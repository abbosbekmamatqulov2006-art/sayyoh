@echo off
cd /d "%~dp0"
echo Sayyoh: rasmiy saytlardan rasm va menyular yigilmoqda (484 sayt, ~40-60 daqiqa)...
python fetch_official.py rasmiy_saytlar.csv sayyoh_rasmiy || py fetch_official.py rasmiy_saytlar.csv sayyoh_rasmiy
powershell -NoProfile -Command "Compress-Archive -Force sayyoh_rasmiy sayyoh_rasmiy.zip"
echo.
echo TAYYOR: sayyoh_rasmiy.zip yaratildi. Claude chatiga "tayyor" deb yozing.
pause
