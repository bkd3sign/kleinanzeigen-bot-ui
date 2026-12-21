// Bundled and run by dataset.test.ts: holds the lock repeatedly and logs when it starts and ends holding it.
import fs from 'fs';
import { withFileLock } from '../../lock';

async function main(): Promise<void> {
  const file = process.env.LOCK_FILE as string;
  const log = process.env.LOCK_LOG as string;
  for (let i = 0; i < Number(process.env.LOCK_ROUNDS); i++) {
    await withFileLock(file, async () => {
      fs.appendFileSync(log, `start ${process.pid}\n`);
      await new Promise<void>(resolve => setTimeout(resolve, 20));
      fs.appendFileSync(log, `end ${process.pid}\n`);
    });
  }
}

void main();
