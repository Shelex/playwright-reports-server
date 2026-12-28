import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import Database from 'better-sqlite3';

const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-db-test-'));
process.env.DATA_FOLDER = dataFolder;

// A database left by an older version: WAL mode with auto_vacuum never enabled.
const legacy = new Database(path.join(dataFolder, 'metadata.db'));
legacy.pragma('journal_mode = WAL');
legacy.exec('CREATE TABLE legacy (id INTEGER PRIMARY KEY, value TEXT)');
legacy.prepare('INSERT INTO legacy (value) VALUES (?)').run('kept');
assert.equal(legacy.pragma('auto_vacuum', { simple: true }), 0);
legacy.close();

const { closeDatabase, createDatabase, optimizeDB } = await import('./db.js');

describe('createDatabase auto_vacuum', () => {
  after(() => {
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true, force: true });
  });

  it('converts an existing database to incremental auto_vacuum and keeps its rows', () => {
    const db = createDatabase();
    assert.equal(db.pragma('auto_vacuum', { simple: true }), 2);
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
    const row = db.prepare('SELECT value FROM legacy').get() as { value: string };
    assert.equal(row.value, 'kept');
  });

  it('lets incremental_vacuum release freed pages', () => {
    const db = createDatabase();
    db.exec('CREATE TABLE bulky (data BLOB)');
    const insert = db.prepare('INSERT INTO bulky (data) VALUES (?)');
    db.transaction(() => {
      for (let i = 0; i < 200; i++) insert.run(Buffer.alloc(8_192, 1));
    })();
    db.exec('DELETE FROM bulky');
    assert.ok((db.pragma('freelist_count', { simple: true }) as number) > 0);
    optimizeDB();
    assert.equal(db.pragma('freelist_count', { simple: true }), 0);
  });
});
