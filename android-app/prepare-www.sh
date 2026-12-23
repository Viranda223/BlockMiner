#!/bin/bash
# Собирает папку www/ для приложения из основной игры (index.html в корне репозитория).
# В приложении нет Telegram — скрипт Telegram убираем (игра работает в «браузерном» режиме, без него).
set -euo pipefail
cd "$(dirname "$0")"
rm -rf www && mkdir -p www
# www/index.html — запускатель (loader.html): сам берёт свежую игру с сайта; www/game.html — встроенная игра на случай без сети.
grep -q 'telegram-web-app.js' ../index.html
sed 's#<script src="https://telegram.org/js/telegram-web-app.js"></script>##' ../index.html > www/game.html
! grep -q 'telegram-web-app.js' www/game.html
grep -q '__bmOk=1' www/game.html
VER="${1:-0}"
sed "s/BUILD='0'/BUILD='$VER'/" loader.html > www/index.html
grep -q "BUILD='$VER'" www/index.html
# игра требует не больше того, что умеет эта оболочка
S=$(grep -o 'SHELL=[0-9]*' loader.html | head -1 | cut -d= -f2); N=$(grep -o 'bm-shell:[0-9]*' ../index.html | head -1 | cut -d: -f2); [ "$N" -le "$S" ]
echo "www готова: игра $(wc -c < www/game.html) байт, запускатель $(wc -c < www/index.html) байт, версия $VER"
