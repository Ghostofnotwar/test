---
id: mxcxhtsf-a810f38d
title: Устройство SQLite изнутри за 35 минут
type: video
created: "2026-11-18T19:50:00.000Z"
updated: "2026-11-18T19:50:00.000Z"
tags:
  - видео
  - sqlite
  - архитектура
  - лекция
url: https://www.youtube.com/watch?v=sqlite-internals-talk
link_preview:
  url: https://www.youtube.com/watch?v=sqlite-internals-talk
  title: "SQLite Internals: B-Trees, WAL mode & Full-Text Search"
  domain: youtube.com
  description: >-
    Практический разбор режима Write-Ahead Logging (WAL), страниц памяти и инвертированных индексов
    FTS5.
  siteName: YouTube
---

Короткий конспект доклада про надёжность SQLite:
- Режим `WAL` позволяет параллельное чтение без блокировок во время записи.
- `PRAGMA synchronous = NORMAL` даёт отличный баланс скорости и безопасности для производного кэш-индекса.
- Вся база — один файл на диске, поддерживаемый до 2050 года.

Применено в [[SQLite FTS5 как быстрый поисковый индекс]].
