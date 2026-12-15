import { chmodSync, existsSync } from 'node:fs';
import { cp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { backup } from 'node:sqlite';
import { sql } from './db.ts';
import { env } from './env.ts';
import { log } from './sh.ts';

const KEEP = 7;
const DAY_MS = 86_400_000;

/** Daily online backup of the database, the CLI logins, the project brains and the legal cases into BACKUPS_DIR, keeping the last 7 days. */
export function startBackups(): void {
  if (!existsSync(env.backupsDir)) {
    log(`backups: ${env.backupsDir} is not mounted, skipping`);
    return;
  }
  const once = async () => {
    try {
      const day = new Date().toISOString().slice(0, 10);
      const dbCopy = join(env.backupsDir, `db-${day}.sqlite`);
      await backup(sql(), dbCopy);
      // The platform's alone, whoever owns the folder (the agents' user must never read it).
      chmodSync(dbCopy, 0o600);
      // Replace today's copy whole: cp refuses to overwrite a link (codex/skills) left by an earlier start the same day.
      const authCopy = join(env.backupsDir, `auth-${day}`);
      await rm(authCopy, { recursive: true, force: true });
      // A runtime that runs meanwhile (the usage refresh at start) creates and removes its SQLite journals as it goes:
      // copied, one could vanish mid-copy and fail the whole backup. Their database files are copied.
      await cp(env.paths.auth, authCopy, { recursive: true, verbatimSymlinks: true, filter: (src) => !/-(wal|shm|journal)$/.test(src) });
      for (const [name, dir] of [['brain', env.paths.brain], ['cases', env.paths.cases]]) {
        if (!existsSync(dir)) continue;
        const copy = join(env.backupsDir, `${name}-${day}`);
        await rm(copy, { recursive: true, force: true });
        await cp(dir, copy, { recursive: true });
      }
      const old = (await readdir(env.backupsDir)).filter((f) => /^(db|auth|brain|cases)-\d{4}-\d{2}-\d{2}/.test(f)).sort();
      for (const prefix of ['db-', 'auth-', 'brain-', 'cases-']) {
        const mine = old.filter((f) => f.startsWith(prefix));
        for (const f of mine.slice(0, Math.max(0, mine.length - KEEP))) await rm(join(env.backupsDir, f), { recursive: true, force: true });
      }
      log(`backups: saved ${day}`);
    } catch (err) {
      log('backups failed:', (err as Error).message);
    }
  };
  void once();
  setInterval(once, DAY_MS).unref();
}
