#!/bin/bash
# Готовит Android-проект (android/) из игры: www, Capacitor, значки, полный экран. Вызывают android-build.yml и android-test.yml.
# Запуск: ./prepare-android.sh 1.0.N
set -euo pipefail
cd "$(dirname "$0")"
VER="${1:?нужен номер версии}"
./prepare-www.sh "$VER"
npm install --no-audit --no-fund
npx cap add android
# значки и заставка
cp -r res/mipmap-* android/app/src/main/res/
cp res/values/ic_launcher_background.xml android/app/src/main/res/values/
rm -f android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml
# своя MainActivity: игра на весь экран (без строки состояния и полоски навигации)
cp native/MainActivity.java android/app/src/main/java/com/blockminer/puzzle/MainActivity.java
for f in $(find android/app/src/main/res -name splash.png); do cp res/splash.png "$f"; done
# только вертикально; тёмная заставка на Android 12+
sed -i 's#android:name=".MainActivity"#android:name=".MainActivity"\n            android:screenOrientation="portrait"#' android/app/src/main/AndroidManifest.xml
sed -i 's#<item name="android:background">@drawable/splash</item>#<item name="android:background">@drawable/splash</item>\n        <item name="windowSplashScreenBackground">\#0B0D14</item>#' android/app/src/main/res/values/styles.xml
grep -q screenOrientation android/app/src/main/AndroidManifest.xml
grep -q windowSplashScreenBackground android/app/src/main/res/values/styles.xml
# зона выреза камеры — тоже наша (тема для Android 9+), фон окна — цвет игры
mkdir -p android/app/src/main/res/values-v28
cat > android/app/src/main/res/values-v28/cutout.xml <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <item name="android:windowBackground">@color/bm_bg</item>
        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>
    </style>
    <color name="bm_bg">#0B0D14</color>
</resources>
XML
