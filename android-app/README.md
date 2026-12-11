# Android-версия Block Miner

Обёртка [Capacitor](https://capacitorjs.com) вокруг той же игры, что в Telegram (`../index.html`).
Ничего вручную собирать не нужно — всё делает GitHub Actions (`.github/workflows/android-build.yml`):

1. `prepare-www.sh` копирует игру в `www/` (без скрипта Telegram).
2. `npx cap add android` создаёт Android-проект, сверху кладутся значки из `res/`.
3. Gradle собирает `.aab` (для Google Play) и `.apk` (поставить на телефон для проверки), подписанные ключом загрузки.
4. Файлы выкладываются в GitHub Releases (тег `android-vN`).

- Пакет: `com.blockminer.puzzle` (менять НЕЛЬЗЯ после первой загрузки в Google Play).
- Ключ загрузки (upload key) создаётся при первой сборке, хранится зашифрованным в `.github/android/upload.jks.enc`;
  пароль выводится из секрета `BOT_TOKEN`. При смене `BOT_TOKEN` ключ не расшифровать → в Play Console
  «Подписание приложения» → «Запросить сброс ключа загрузки» (Google подписывает приложение своим ключом, приложение не теряется).
- `store/` — картинки для страницы в магазине.
