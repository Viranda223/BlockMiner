#!/bin/bash
# Собирает папку www/ для приложения из основной игры (index.html в корне репозитория).
# В приложении нет Telegram — скрипт Telegram убираем (игра работает в «браузерном» режиме, без него).
set -euo pipefail
cd "$(dirname "$0")"
rm -rf www && mkdir -p www
grep -q 'telegram-web-app.js' ../index.html
sed 's#<script src="https://telegram.org/js/telegram-web-app.js"></script>##' ../index.html > www/index.html
! grep -q 'telegram-web-app.js' www/index.html
echo "www готова: $(wc -c < www/index.html) байт"
