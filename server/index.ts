import path from 'node:path';
import { createApp } from './app.ts';
import { VaultEngine } from './vault/engine.ts';
import { seedStarterVaultIfEmpty } from './vault/seed.ts';

const PORT = Number(process.env.PORT || process.env.KONTUR_API_PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';
const VAULT_PATH = path.resolve(process.env.KONTUR_VAULT_PATH || path.join(process.cwd(), 'vault'));
const IS_PROD = process.env.NODE_ENV === 'production';
const SKIP_SEED = process.env.KONTUR_SKIP_SEED === '1';

async function main() {
  const engine = new VaultEngine(VAULT_PATH);
  const initialScan = engine.scanIncremental();

  let seeded = false;
  if (!SKIP_SEED && initialScan.totalFiles === 0) {
    seeded = seedStarterVaultIfEmpty(engine);
  }

  const report = await engine.initialize({
    watch: true,
    runStartupBackup: true,
  });

  const distDir = IS_PROD ? path.resolve(process.cwd(), 'dist') : undefined;
  const app = createApp(engine, { staticDistDir: distDir });

  const server = app.listen(PORT, HOST, () => {
    const status = engine.getStatus();
    console.log(
      `[Контур] Сервер запущен на http://${HOST}:${PORT}\n` +
        `[Контур] Хранилище: ${status.vaultPath}\n` +
        `[Контур] Заметок: ${status.notesCount} | Связей: ${status.linksCount} | SQLite ${status.sqliteVersion} (FTS5)\n` +
        `[Контур] Индексация: ${report.indexed} обновлено, ${report.skipped} без изменений (${report.durationMs} мс)` +
        (seeded ? ' · создана стартовая база' : '')
    );
  });

  const shutdown = () => {
    console.log('\n[Контур] Завершение работы...');
    server.close(() => {
      engine.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[Контур] Ошибка запуска:', err);
  process.exit(1);
});
