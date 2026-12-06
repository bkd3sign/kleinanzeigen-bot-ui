import fs from 'fs';
import path from 'path';

/**
 * Whether the Xvnc binary that startVncLogin spawns is installed (Docker image, install.sh).
 * Desktop dev machines usually lack it; there a VNC start fails with ENOENT.
 */
export function isVncStackAvailable(): boolean {
  const names = process.platform === 'win32' ? ['Xvnc.exe'] : ['Xvnc'];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      try {
        fs.accessSync(path.join(dir, name), fs.constants.X_OK);
        return true;
      } catch {
        // not in this PATH entry
      }
    }
  }
  return false;
}
