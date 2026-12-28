import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-litestream-'));
const bin = path.join(root, 'bin');
fs.mkdirSync(bin);
process.chdir(root);
process.env.PATH = `${bin}:${process.env.PATH}`;
process.env.DATA_STORAGE = 's3';
process.env.S3_BUCKET = 'reports';
process.env.S3_ENDPOINT = '127.0.0.1';
process.env.S3_ACCESS_KEY = 'access';
process.env.S3_SECRET_KEY = 'secret';
process.env.S3_USE_SSL = 'false';

function installLitestream(script: string): void {
  const file = path.join(bin, 'litestream');
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

const { isNoBackupError, litestreamService } = await import('./litestream.js');

describe('restoreIfNeeded', () => {
  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('recognizes Litestream reporting that no backup exists yet', () => {
    assert.equal(isNoBackupError('failed to run error="no matching backups found"'), true);
    assert.equal(isNoBackupError('config file not found: /tmp/litestream.yml'), false);
    assert.equal(isNoBackupError('connection refused'), false);
  });

  it('starts fresh only when the replica has no backup', async () => {
    installLitestream('echo "failed to run error=\\"no matching backups found\\"" >&2; exit 1');
    assert.equal(await litestreamService.restoreIfNeeded(), false);
    assert.equal(fs.existsSync(path.join(root, 'data', 'metadata.db')), false);
  });

  it('refuses to start with an empty database when the restore fails', async () => {
    installLitestream('echo "dial tcp 127.0.0.1:9000: connection refused" >&2; exit 1');
    await assert.rejects(
      () => litestreamService.restoreIfNeeded(),
      /refusing to start with an empty database/
    );
    assert.equal(fs.existsSync(path.join(root, 'data', 'metadata.db')), false);
  });

  it('restarts a replication process that exits on its own', async () => {
    const counter = path.join(root, 'runs');
    installLitestream(
      `runs=$(cat ${counter} 2>/dev/null || echo 0); runs=$((runs+1)); echo $runs > ${counter}; exit 1`
    );
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'metadata.db'), '');
    fs.writeFileSync(counter, '0');
    await litestreamService.start();
    const started = Date.now();
    while (Number(fs.readFileSync(counter, 'utf8')) < 3) {
      if (Date.now() - started > 8_000) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await litestreamService.stop();
    assert.ok(Number(fs.readFileSync(counter, 'utf8')) >= 3);
  });
});
