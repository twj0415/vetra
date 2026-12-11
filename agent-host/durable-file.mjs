import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function writeDurableFile(file, contents) {
  const directory = path.dirname(file);
  const temporary = path.join(directory, `.vetra-write-${randomUUID()}.tmp`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, contents);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, file);
    // Node cannot open a Windows directory for fsync.
    if (process.platform !== 'win32') {
      const parent = fs.openSync(directory, 'r');
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    }
  } finally {
    try { fs.unlinkSync(temporary); } catch {}
  }
}
