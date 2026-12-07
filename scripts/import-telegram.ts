#!/usr/bin/env tsx
/**
 * Консольная утилита миграции экспорта Telegram Desktop (JSON + медиа) в хранилище Контур (.md + YAML).
 *
 * Пример запуска:
 *   npm run import:telegram -- ./ChatExport_2026 --vault ./vault --folder "Telegram/Избранное" --group-by-month
 */
import fs from 'node:fs';
import path from 'node:path';
import { VaultEngine } from '../server/vault/engine.ts';
import { createDiskMediaSource } from '../server/vault/telegram.ts';
import type { TelegramImportOptions } from '../server/vault/types.ts';

function printHelp(): void {
  console.log(`
Контур — CLI импорта экспорта Telegram Desktop

Использование:
  npm run import:telegram -- <путь-к-папке-или-result.json> [опции]

Опции:
  --vault <dir>           Путь к папке хранилища (по умолчанию: ./vault)
  --folder <name>         Целевая папка внутри хранилища (по умолчанию: Telegram/Импорт)
  --group-by-month        Раскладывать заметки по подпапкам YYYY-MM
  --merge-minutes <N>     Объединять подряд идущие сообщения в пределах N минут (по умолчанию: 0)
  --no-media              Не копировать медиафайлы в vault/attachments/telegram
  --no-replies            Не создавать [[wiki-ссылки]] для ответов
  --include-duplicates    Не пропускать уже импортированные message_id
  --tag <name>            Добавить дополнительный тег (можно указать несколько раз)
  --chat-index <N>        Индекс чата при полном экспорте аккаунта (по умолчанию: 0)
  --dry-run               Только анализ без записи файлов
  -h, --help              Показать эту справку
`);
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    printHelp();
    process.exit(0);
  }

  let inputPath = '';
  let vaultPath = path.resolve(process.cwd(), 'vault');
  let dryRun = false;
  const options: TelegramImportOptions = {
    targetFolder: 'Telegram/Импорт',
    groupByMonth: false,
    skipServiceMessages: true,
    skipDuplicates: true,
    mergeWithinMinutes: 0,
    createReplyLinks: true,
    autoTagType: true,
    extraTags: [],
    copyMedia: true,
    chatIndex: 0,
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--vault') vaultPath = path.resolve(args[++i] || './vault');
    else if (a === '--folder') options.targetFolder = args[++i] || options.targetFolder;
    else if (a === '--group-by-month') options.groupByMonth = true;
    else if (a === '--merge-minutes') options.mergeWithinMinutes = Number(args[++i] || 0);
    else if (a === '--no-media') options.copyMedia = false;
    else if (a === '--no-replies') options.createReplyLinks = false;
    else if (a === '--include-duplicates') options.skipDuplicates = false;
    else if (a === '--tag') options.extraTags.push(args[++i] || '');
    else if (a === '--chat-index') options.chatIndex = Number(args[++i] || 0);
    else if (a === '--dry-run') dryRun = true;
    else if (!a.startsWith('-') && !inputPath) inputPath = path.resolve(a);
  }

  if (!inputPath || !fs.existsSync(inputPath)) {
    console.error('Ошибка: укажите существующий путь к result.json или папке экспорта Telegram.');
    process.exit(1);
  }

  const stat = fs.statSync(inputPath);
  const jsonPath = stat.isDirectory() ? path.join(inputPath, 'result.json') : inputPath;
  const baseDir = stat.isDirectory() ? inputPath : path.dirname(inputPath);

  if (!fs.existsSync(jsonPath)) {
    console.error(`Ошибка: файл ${jsonPath} не найден.`);
    process.exit(1);
  }

  const rawJson = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
  const mediaSource = createDiskMediaSource(baseDir);

  const engine = new VaultEngine(vaultPath);
  engine.scanIncremental();

  try {
    if (dryRun) {
      const preview = engine.previewTelegramImport(rawJson, options, mediaSource);
      console.log(`\n[Анализ] Чат: ${preview.selectedChatName}`);
      console.log(`  Всего записей:     ${preview.totalRawMessages}`);
      console.log(`  Будет создано:     ${preview.importableCount}`);
      console.log(`  Служебных проп.:   ${preview.serviceSkippedCount}`);
      console.log(`  Дубликатов проп.:  ${preview.duplicateCount}`);
      console.log(`  Связей-ответов:    ${preview.replyLinksCount}`);
      console.log(`  Медиа найдено:     ${preview.mediaMatchedCount} / ${preview.mediaReferencedCount}`);
      if (preview.dateRange.from && preview.dateRange.to) {
        console.log(`  Период:            ${preview.dateRange.from.slice(0, 10)} — ${preview.dateRange.to.slice(0, 10)}`);
      }
      console.log('');
    } else {
      const report = engine.executeTelegramImport(rawJson, options, mediaSource);
      console.log(`\n[Готово] Импорт чата «${report.chatName}» завершён за ${report.durationMs} мс`);
      console.log(`  Создано заметок:   ${report.createdCount}`);
      console.log(`  Папка:             vault/${report.targetFolder}`);
      console.log(`  Скопировано медиа: ${report.mediaCopied}`);
      console.log(`  Связей-ответов:    ${report.replyLinksCreated}`);
      console.log(`  Дубликатов проп.:  ${report.skippedDuplicates}\n`);
    }
  } finally {
    engine.close();
  }
}

main();
