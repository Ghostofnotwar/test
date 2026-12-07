import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import AdmZip from 'adm-zip';
import { assertInsideVault, toPosixPath } from './markdown.ts';
import type { BackupInfo } from './types.ts';

function walkVaultFiles(
  root: string,
  dir: string,
  out: Array<{ abs: string; rel: string; size: number; mtimeMs: number }>
): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.kontur' || entry.name === '.git' || entry.name === 'node_modules') {
      continue;
    }
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkVaultFiles(root, abs, out);
    } else if (entry.isFile()) {
      const stat = fs.statSync(abs);
      out.push({
        abs,
        rel: toPosixPath(path.relative(root, abs)),
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    }
  }
}

function formatTimestampForFile(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function parseReasonFromFilename(name: string): BackupInfo['reason'] {
  if (name.includes('-startup')) return 'startup';
  if (name.includes('-scheduled')) return 'scheduled';
  if (name.includes('-pre-restore')) return 'pre-restore';
  return 'manual';
}

export class BackupManager {
  private vaultRoot: string;
  public readonly backupsDir: string;
  private fingerprintFile: string;
  private timer: NodeJS.Timeout | null = null;

  constructor(vaultRoot: string) {
    this.vaultRoot = path.resolve(vaultRoot);
    this.backupsDir = path.join(this.vaultRoot, '.kontur', 'backups');
    this.fingerprintFile = path.join(this.backupsDir, '.last-fingerprint');
    fs.mkdirSync(this.backupsDir, { recursive: true });
  }

  public computeVaultFingerprint(): { hash: string; fileCount: number } {
    const files: Array<{ abs: string; rel: string; size: number; mtimeMs: number }> = [];
    walkVaultFiles(this.vaultRoot, this.vaultRoot, files);
    files.sort((a, b) => a.rel.localeCompare(b.rel));
    const hasher = crypto.createHash('sha256');
    for (const f of files) {
      hasher.update(`${f.rel}:${f.size}:${Math.round(f.mtimeMs)}\n`);
    }
    return { hash: hasher.digest('hex'), fileCount: files.length };
  }

  public async createBackup(
    reason: BackupInfo['reason'],
    maxBackups: number,
    skipIfUnchanged = false
  ): Promise<BackupInfo | null> {
    fs.mkdirSync(this.backupsDir, { recursive: true });
    const { hash, fileCount } = this.computeVaultFingerprint();
    if (fileCount === 0 && skipIfUnchanged) return null;

    if (skipIfUnchanged && fs.existsSync(this.fingerprintFile)) {
      const prev = fs.readFileSync(this.fingerprintFile, 'utf-8').trim();
      if (prev === hash && this.listBackups().length > 0) {
        return null;
      }
    }

    const now = new Date();
    const filename = `kontur-backup-${formatTimestampForFile(now)}-${reason}.zip`;
    const destPath = path.join(this.backupsDir, filename);
    const tmpPath = `${destPath}.tmp`;

    const files: Array<{ abs: string; rel: string; size: number; mtimeMs: number }> = [];
    walkVaultFiles(this.vaultRoot, this.vaultRoot, files);

    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(tmpPath);
      const archive = archiver('zip', { zlib: { level: 6 } });

      output.on('close', () => resolve());
      output.on('error', (err) => reject(err));
      archive.on('error', (err) => reject(err));

      archive.pipe(output);

      const manifest = {
        app: 'Контур PKM',
        version: '1.0.0',
        createdAt: now.toISOString(),
        reason,
        fileCount: files.length,
        fingerprint: hash,
      };
      archive.append(JSON.stringify(manifest, null, 2), { name: 'kontur-manifest.json' });

      for (const f of files) {
        archive.file(f.abs, { name: f.rel });
      }

      archive.finalize().catch(reject);
    });

    fs.renameSync(tmpPath, destPath);
    fs.writeFileSync(this.fingerprintFile, hash, 'utf-8');

    this.pruneOldBackups(maxBackups);

    const stat = fs.statSync(destPath);
    return {
      filename,
      sizeBytes: stat.size,
      createdAt: now.toISOString(),
      reason,
      fileCount: files.length,
    };
  }

  public pruneOldBackups(maxBackups: number): void {
    const keep = Math.max(1, maxBackups);
    const list = this.listBackups();
    if (list.length <= keep) return;
    for (const old of list.slice(keep)) {
      try {
        fs.unlinkSync(path.join(this.backupsDir, old.filename));
      } catch {
        // ignore cleanup errors
      }
    }
  }

  public listBackups(): BackupInfo[] {
    if (!fs.existsSync(this.backupsDir)) return [];
    const entries = fs.readdirSync(this.backupsDir, { withFileTypes: true });
    const items: BackupInfo[] = [];

    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.zip')) continue;
      const abs = path.join(this.backupsDir, e.name);
      const stat = fs.statSync(abs);
      let fileCount: number | undefined;
      try {
        const zip = new AdmZip(abs);
        const manifestEntry = zip.getEntry('kontur-manifest.json');
        if (manifestEntry) {
          const parsed = JSON.parse(manifestEntry.getData().toString('utf-8')) as {
            fileCount?: number;
          };
          fileCount = parsed.fileCount;
        } else {
          fileCount = zip.getEntries().filter((ze) => !ze.isDirectory).length;
        }
      } catch {
        // corrupted or partial zip still shown safely
      }
      items.push({
        filename: e.name,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        reason: parseReasonFromFilename(e.name),
        fileCount,
      });
    }

    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return items;
  }

  public getBackupPath(filename: string): string {
    const clean = path.basename(filename);
    if (!clean.endsWith('.zip')) {
      throw new Error('Некорректное имя архива');
    }
    const target = path.join(this.backupsDir, clean);
    assertInsideVault(this.backupsDir, target);
    if (!fs.existsSync(target)) {
      throw new Error('Резервная копия не найдена');
    }
    return target;
  }

  public inspectBackup(filename: string): Array<{ path: string; sizeBytes: number }> {
    const target = this.getBackupPath(filename);
    const zip = new AdmZip(target);
    return zip
      .getEntries()
      .filter((e) => !e.isDirectory && e.entryName !== 'kontur-manifest.json')
      .map((e) => ({
        path: e.entryName,
        sizeBytes: e.header.size,
      }))
      .sort((a, b) => a.path.localeCompare(b.path, 'ru'));
  }

  public deleteBackup(filename: string): void {
    const target = this.getBackupPath(filename);
    fs.unlinkSync(target);
  }

  /**
   * Restores a ZIP backup after creating an automatic `pre-restore` safety backup.
   * Guards strictly against Zip-Slip path traversal.
   */
  public async restoreBackup(
    filename: string,
    maxBackups: number
  ): Promise<{ restoredFiles: number; safetyBackup: string | null }> {
    const target = this.getBackupPath(filename);
    const safety = await this.createBackup('pre-restore', maxBackups + 2, false);

    // Clear existing non-.kontur files
    const topEntries = fs.readdirSync(this.vaultRoot, { withFileTypes: true });
    for (const entry of topEntries) {
      if (entry.name === '.kontur' || entry.name === '.git') continue;
      fs.rmSync(path.join(this.vaultRoot, entry.name), { recursive: true, force: true });
    }

    const zip = new AdmZip(target);
    let restoredFiles = 0;
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const entryName = entry.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
      if (
        !entryName ||
        entryName === 'kontur-manifest.json' ||
        entryName.startsWith('.kontur/') ||
        entryName.startsWith('.git/') ||
        entryName.includes('..')
      ) {
        continue;
      }
      const dest = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, entryName));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
      restoredFiles++;
    }

    return {
      restoredFiles,
      safetyBackup: safety?.filename ?? null,
    };
  }

  public configureSchedule(intervalMinutes: number, maxBackups: number): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (intervalMinutes > 0) {
      const ms = Math.max(1, intervalMinutes) * 60 * 1000;
      this.timer = setInterval(() => {
        this.createBackup('scheduled', maxBackups, true).catch(() => {
          // non-fatal background backup failure
        });
      }, ms);
      this.timer.unref?.();
    }
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
