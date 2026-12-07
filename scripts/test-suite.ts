import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { VaultEngine } from '../server/vault/engine.ts';
import { fetchLinkPreview } from '../server/vault/linkPreview.ts';
import { parseMarkdownDocument } from '../server/vault/markdown.ts';
import { createDiskMediaSource } from '../server/vault/telegram.ts';

async function runTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kontur-test-'));
  console.log(`▶ Запуск тестов Контур в ${tmpRoot}\n`);

  try {
    // 1. Markdown AST extraction test
    const parsed = parseMarkdownDocument(`---
title: Тест парсера
tags: [PKM, Заметки]
---

Ссылка на [[Первая заметка]] и [[Вторая заметка|с псевдонимом]].
В коде \`[[Игнорировать]] #не_тег\` не должны извлекаться.

\`\`\`ts
const s = "[[Тоже игнорировать]] #skip";
\`\`\`

А вот настоящий тег #архитектура и #local-first.
`);
    assert.equal(parsed.wikiLinks.length, 2, 'Должно извлечь ровно 2 wiki-ссылки');
    assert.equal(parsed.wikiLinks[0].targetTitle, 'Первая заметка');
    assert.equal(parsed.wikiLinks[1].targetTitle, 'Вторая заметка');
    assert.equal(parsed.wikiLinks[1].alias, 'с псевдонимом');
    assert.deepEqual(parsed.inlineTags.sort(), ['local-first', 'архитектура']);
    console.log('✓ 1. Парсинг Markdown AST (unified/remark): wiki-ссылки, псевдонимы, #теги, игнор кода');

    // 2. Engine CRUD & plain .md interoperability
    const engine = new VaultEngine(tmpRoot);
    await engine.initialize({ watch: false, runStartupBackup: false });

    const noteA = engine.createNote({
      title: 'Атомарность знаний',
      folder: 'Мысли/Система',
      type: 'note',
      tags: ['pkm', 'zettelkasten'],
      body: 'Главная мысль о дроблении текста. См. [[Связность графа]].',
    });
    assert.ok(fs.existsSync(path.join(tmpRoot, noteA.path)), 'Файл .md должен существовать на диске');

    const noteB = engine.createNote({
      title: 'Связность графа',
      folder: 'Мысли',
      type: 'note',
      tags: ['pkm', 'граф'],
      body: 'Обратная заметка о визуализации без волосатого ежа.',
    });

    // External plain .md file with NO YAML frontmatter
    const plainPath = path.join(tmpRoot, 'внешний-файл.md');
    fs.writeFileSync(
      plainPath,
      '# Внешняя запись без YAML\n\nСоздана в блокноте. Ссылается на [[Атомарность знаний]] #блокнот\n',
      'utf-8'
    );
    const scan1 = engine.scanIncremental();
    assert.equal(scan1.indexed, 1, 'Инкрементальное сканирование должно проиндексировать только новый файл');
    assert.equal(scan1.skipped, 2, 'Неизменённые файлы должны быть пропущены');

    const bDetail = engine.getNote(noteB.id)!;
    assert.equal(bDetail.backlinks.length, 1, 'У noteB должна быть 1 обратная ссылка');
    assert.equal(bDetail.backlinks[0].noteId, noteA.id);
    console.log('✓ 2. CRUD на диске, внешние .md без YAML, инкрементальное сканирование и backlinks');

    // 3. Manual links & Rename propagation
    engine.addManualLink(noteB.id, noteA.id, 'развивает');
    engine.updateNote(noteB.id, { title: 'Читаемый граф знаний' });
    const aAfterRename = engine.getNote(noteA.id)!;
    assert.ok(
      aAfterRename.body.includes('[[Читаемый граф знаний]]'),
      'Wiki-ссылка в noteA должна автоматически обновиться при переименовании noteB'
    );
    console.log('✓ 3. Ручные связи в YAML и автообновление [[wiki-ссылок]] при переименовании');

    // 4. SQLite FTS5 Cyrillic prefix search
    const searchHits = engine.listNotes({ q: 'визуализ' });
    assert.equal(searchHits.length, 1, 'FTS5 должен находить русское слово по префиксу');
    assert.equal(searchHits[0].id, noteB.id);
    assert.ok(searchHits[0].searchSnippet?.includes('<mark>'), 'Сниппет должен содержать <mark>');
    console.log('✓ 4. SQLite FTS5 полнотекстовый поиск на кириллице с BM25 и сниппетами');

    // 5. Full index rebuild strictly from .md files
    const rebuild = engine.rebuildIndex();
    assert.equal(rebuild.totalFiles, 3);
    const bRebuilt = engine.getNote(noteB.id)!;
    assert.equal(bRebuilt.backlinks.length, 1, 'Обратные ссылки сохраняются после полной перестройки БД');
    assert.equal(bRebuilt.manualLinks.length, 1, 'Ручные связи сохраняются после полной перестройки БД');
    assert.equal(bRebuilt.manualLinks[0].label, 'развивает');
    console.log('✓ 5. Полная перестройка производного индекса SQLite из .md файлов');

    // 6. ZIP Backup create, inspect, delete note, restore
    const backup = await engine.createBackupNow('manual');
    const zipFiles = engine.backups.inspectBackup(backup.filename);
    assert.equal(zipFiles.length, 3, 'В ZIP должны быть все 3 .md файла');

    engine.deleteNote(noteA.id);
    assert.equal(engine.listNotes().length, 2);

    const restored = await engine.restoreBackup(backup.filename);
    assert.equal(restored.restoredFiles, 3);
    assert.ok(restored.safetyBackup, 'Должен создаться страховочный pre-restore архив');
    assert.equal(engine.listNotes().length, 3, 'Все 3 заметки восстановлены из ZIP');
    console.log('✓ 6. Создание, инспекция и восстановление ZIP-бэкапов (+ pre-restore копия)');

    // 7. Telegram JSON + media import & duplicate protection
    const sampleDir = path.resolve(process.cwd(), 'samples');
    const sampleJson = JSON.parse(
      fs.readFileSync(path.join(sampleDir, 'telegram-export-sample.json'), 'utf-8')
    );
    const mediaSrc = createDiskMediaSource(sampleDir);
    const tgOpts = {
      targetFolder: 'Telegram/Тест',
      groupByMonth: false,
      skipServiceMessages: true,
      skipDuplicates: true,
      mergeWithinMinutes: 0,
      createReplyLinks: true,
      autoTagType: true,
      extraTags: ['импорт'],
      copyMedia: true,
    };

    const preview = engine.previewTelegramImport(sampleJson, tgOpts, mediaSrc);
    assert.equal(preview.serviceSkippedCount, 1);
    assert.equal(preview.importableCount, 8);
    assert.equal(preview.replyLinksCount, 3);
    assert.equal(preview.mediaMatchedCount, 1);

    const report1 = engine.executeTelegramImport(sampleJson, tgOpts, mediaSrc);
    assert.equal(report1.createdCount, 8);
    assert.equal(report1.mediaCopied, 1);
    assert.equal(report1.replyLinksCreated, 3);

    const graphTg = engine.getGraph({ folder: 'Telegram/Тест', includeTagEdges: false });
    assert.equal(graphTg.nodes.length, 8);
    assert.ok(graphTg.stats.replyEdges === 3, 'Граф должен содержать 3 ребра ответов Telegram');

    // Second import skips all 8 duplicates idempotently
    const report2 = engine.executeTelegramImport(sampleJson, tgOpts, mediaSrc);
    assert.equal(report2.createdCount, 0);
    assert.equal(report2.skippedDuplicates, 8);
    console.log('✓ 7. Импорт Telegram JSON + медиа, связи ответов и идемпотентность дубликатов');

    // 8. SSRF protection & privacy toggle on link preview
    await assert.rejects(() => fetchLinkPreview('http://127.0.0.1:8080/secret', true));
    await assert.rejects(() => fetchLinkPreview('http://192.168.1.1/admin', true));
    const offlinePrev = await fetchLinkPreview('https://example.com/my-article', false);
    assert.equal(offlinePrev.offlineFallback, true);
    assert.equal(offlinePrev.domain, 'example.com');
    console.log('✓ 8. Защита от SSRF и приватный офлайн-режим превью ссылок');

    // 9. Performance test: 1,000 notes index rebuild + FTS5 query + anti-hairball graph
    engine.close();
    const perfRoot = path.join(tmpRoot, 'perf-1000');
    fs.mkdirSync(perfRoot, { recursive: true });
    const folders = ['Мысли', 'Книги', 'Ссылки', 'Видео', 'Telegram'];
    const tagPool = ['pkm', 'архитектура', 'дизайн', 'код', 'книги', 'фокус', 'sqlite', 'граф', 'идеи', 'архив'];
    for (let i = 0; i < 1000; i++) {
      const f = folders[i % folders.length];
      fs.mkdirSync(path.join(perfRoot, f), { recursive: true });
      const linkTarget = i > 2 ? `[[Заметка ${i - 1}]] и [[Заметка ${Math.max(0, i - 7)}]]` : '';
      const t1 = tagPool[i % tagPool.length];
      const t2 = tagPool[(i * 3 + 1) % tagPool.length];
      fs.writeFileSync(
        path.join(perfRoot, f, `note-${i}.md`),
        `---\nid: p-${i}\ntitle: Заметка ${i}\ntype: note\ntags: [${t1}, ${t2}]\ncreated: 2026-10-01T10:00:00.000Z\nupdated: 2026-11-01T10:00:00.000Z\n---\n\nТекст синтетической заметки номер ${i} про локальные знания. ${linkTarget}\n`
      );
    }

    const perfEngine = new VaultEngine(perfRoot);
    const tRebuild = perfEngine.rebuildIndex();
    const tSearch0 = performance.now();
    const hits = perfEngine.listNotes({ q: 'синтетической', limit: 25 });
    const searchMs = Math.round((performance.now() - tSearch0) * 10) / 10;

    const tGraph0 = performance.now();
    const bigGraph = perfEngine.getGraph({
      includeTagEdges: true,
      minSharedTags: 2,
      maxTagEdgesPerNode: 2,
    });
    const graphMs = Math.round((performance.now() - tGraph0) * 10) / 10;

    assert.equal(tRebuild.totalFiles, 1000);
    assert.equal(hits.length, 25);
    assert.equal(bigGraph.nodes.length, 1000);
    assert.ok(
      bigGraph.stats.tagEdges <= 1000,
      `Анти-ёж ограничение теговых рёбер должно работать (получено ${bigGraph.stats.tagEdges})`
    );
    perfEngine.close();
    console.log(
      `✓ 9. Бенчмарк 1 000 заметок: индексация ${tRebuild.durationMs} мс | FTS5 поиск ${searchMs} мс | граф ${graphMs} мс (${bigGraph.edges.length} рёбер, теговых ${bigGraph.stats.tagEdges})`
    );

    console.log('\n✅ Все 9 групп тестов успешно пройдены!');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('\n❌ Ошибка тестов:', err);
  process.exit(1);
});
