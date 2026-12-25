#!/bin/bash
# Готовый подписанный APK (тот же, что уходит в Play) на виртуальном телефоне: старая версия → обновление поверх → запуск,
# данные на месте, 3000 случайных нажатий, без интернета. Вылет или пропавшие данные = ошибка. Вызов: android_release.sh <старый.apk> <новый.apk> [quick — только обновление и аккаунт]
P=com.blockminer.puzzle; bad=0; OLD=$1; NEW=$2
say(){ if [ "$2" = 1 ]; then echo "ok   $1"; else echo "FAIL $1 $3"; bad=1; fi; }
shot(){ adb exec-out screencap -p > /tmp/$1.png; echo "SHOT $1 $(python3 -c "import base64,io;from PIL import Image;i=Image.open('/tmp/$1.png').convert('RGB');i.thumbnail((360,800));b=io.BytesIO();i.save(b,'JPEG',quality=70);print(base64.b64encode(b.getvalue()).decode())")"; }
go(){ adb shell am start -W -n $P/.MainActivity >/dev/null; sleep ${1:-14}; }
alive(){ [ -n "$(adb shell pidof $P)" ] && adb shell dumpsys window | grep mCurrentFocus | grep -q $P && echo 1 || echo 0; }
crash(){ adb logcat -b crash -d | grep -c "$P"; }
data(){ adb root >/dev/null 2>&1; sleep 2; adb wait-for-device; adb shell "strings -a /data/data/$P/app_webview/Default/Local\ Storage/leveldb/* 2>/dev/null || cat /data/data/$P/app_webview/Default/Local\ Storage/leveldb/*" | tr -d '\000' | grep -aoE 'a1\.[0-9a-f]{64}|"token":"[^"]{20,}"' | sort -u | md5sum | cut -c1-12; }
# сразу после загрузки виртуальный телефон перегружен (нагрузка 20+) и «зависает» сам — ждём, пока успокоится
calm(){ for i in $(seq 40); do L=$(adb shell cat /proc/loadavg | cut -d. -f1); [ "$L" -lt 3 ] && break; sleep 6; done; echo "нагрузка телефона: $(adb shell cat /proc/loadavg)"; }
adb shell settings put secure immersive_mode_confirmations confirmed; adb logcat -b crash -c
calm
adb install "$OLD" | tail -1; go 16; say "старая версия работает" "$(alive)"
# на медленном эмуляторе игра грузится дольше: ждём, пока у игрока появится аккаунт (до ~2,5 мин), иначе сравнивать не с чем
for i in $(seq 10); do D1=$(data); [ "$D1" != d41d8cd98f00 ] && break; sleep 13; done; shot old
adb shell am force-stop $P; sleep 2; D1=$(data); say "у старой версии есть аккаунт" "$([ "$D1" != d41d8cd98f00 ] && echo 1)"
R=$(adb install -r "$NEW" | tail -1); say "новая встала поверх старой" "$([ "$R" = Success ] && echo 1)" "$R"
adb shell dumpsys package $P | grep -E "versionName|versionCode" | head -2
go 16; say "после обновления открылась" "$(alive)"; shot new; adb shell am force-stop $P; sleep 2; D2=$(data)
say "аккаунт игрока после обновления тот же" "$([ "$D1" = "$D2" ] && [ "$D1" != d41d8cd98f00 ] && echo 1)" "$D1 $D2"
[ "$3" = quick ] && { [ $bad = 0 ] && echo "ОБНОВЛЕНИЕ ПРОВЕРЕНО" || echo "ЕСТЬ ОШИБКИ"; exit $bad; }
# случайные нажатия: SEEDS раз по 1000. При зависании печатаем причину Android и чем был занят главный поток приложения
press(){ local anr=0; adb logcat -c; for s in 7 21 99; do adb shell am force-stop $P; sleep 1; calm; go 10; adb shell monkey -p $P --pct-syskeys 0 --pct-appswitch 0 --pct-anyevent 0 --throttle 150 -s $s 1000 2>&1 | grep -E "^// CRASH|^ANR|Events injected"; done
  adb logcat -d | grep -A9 "ANR in $P" | cut -c1-220; anr=$(adb logcat -d | grep -c "ANR in $P")
  if [ "$anr" != 0 ]; then F=$(adb shell ls -t /data/anr | head -1); echo "след $F"; adb shell cat /data/anr/$F | tr -d '\r' | grep -m1 -A28 '"main" prio' | cut -c1-160; fi
  echo "зависаний: $anr"; [ "$anr" = 0 ]; }
adb root >/dev/null 2>&1; sleep 2; adb wait-for-device; adb shell uptime
press && H=1 || H=0; shot monkey
say "3000 случайных нажатий без вылета" "$([ "$(crash)" = 0 ] && echo 1)" "$(adb logcat -b crash -d | tail -30)"
say "не зависала" "$H"
echo "--- для сравнения: старая версия"; adb uninstall $P >/dev/null; adb install "$OLD" | tail -1; press; adb uninstall $P >/dev/null; adb install "$NEW" | tail -1
echo "--- новая ещё раз"; press && H=1 || H=0; say "второй заход: не зависала" "$H"; go 14
adb shell am force-stop $P; adb shell cmd connectivity airplane-mode enable; sleep 4; go 12; say "без интернета открывается" "$(alive)"; shot offline
[ $bad = 0 ] && echo "ГОТОВЫЙ ФАЙЛ ПРОВЕРЕН" || echo "ЕСТЬ ОШИБКИ"; exit $bad
