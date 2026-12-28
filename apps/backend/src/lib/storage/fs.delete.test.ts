import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-fs-delete-'));
process.chdir(root);

const { FS } = await import('./fs.js');
const { RESULTS_FOLDER, REPORTS_FOLDER } = await import('./constants.js');

describe('filesystem deletes', () => {
  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('reports a filesystem failure instead of treating the delete as done', async () => {
    fs.mkdirSync(RESULTS_FOLDER, { recursive: true });
    // unlink on a directory fails, which is the failure the caller must see.
    fs.mkdirSync(path.join(RESULTS_FOLDER, 'blocked.zip'));

    await assert.rejects(() => FS.deleteResults(['blocked']), /failed to delete/);
    assert.equal(fs.existsSync(path.join(RESULTS_FOLDER, 'blocked.zip')), true);
  });

  it('treats a result file that is already gone as deleted', async () => {
    await FS.deleteResults(['missing']);
  });

  it('reports a report directory that cannot be removed', async () => {
    const reportDir = path.join(REPORTS_FOLDER, 'stuck');
    fs.mkdirSync(path.join(reportDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(reportDir, 'nested', 'index.html'), 'report');
    fs.chmodSync(path.join(reportDir, 'nested'), 0o500);
    fs.chmodSync(reportDir, 0o500);

    await assert.rejects(
      () => FS.deleteReports([{ reportID: 'stuck', project: 'p', storagePath: null }]),
      /failed to delete files/
    );

    fs.chmodSync(reportDir, 0o700);
    fs.chmodSync(path.join(reportDir, 'nested'), 0o700);
    assert.equal(fs.existsSync(path.join(reportDir, 'nested', 'index.html')), true);
  });
});
