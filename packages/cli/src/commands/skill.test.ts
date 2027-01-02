import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  installSkill,
  resolveSkillSource,
  SUPPORTED_ASSISTANTS,
  skillDestination,
} from './skill.js';

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe('skillDestination', () => {
  const home = '/tmp/pwrs-home';
  const cwd = '/tmp/pwrs-project';

  it('defaults destinations by assistant and scope', () => {
    assert.equal(
      skillDestination('claude', 'user', { home, cwd }),
      join(home, '.claude', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('claude', 'project', { home, cwd }),
      join(cwd, '.claude', 'skills', 'playwright-reports')
    );
    for (const assistant of ['codex', 'cursor', 'opencode', 'pi'] as const) {
      assert.equal(
        skillDestination(assistant, 'user', { home, cwd }),
        join(home, '.agents', 'skills', 'playwright-reports')
      );
      assert.equal(
        skillDestination(assistant, 'project', { home, cwd }),
        join(cwd, '.agents', 'skills', 'playwright-reports')
      );
    }
    assert.equal(
      skillDestination('grok', 'user', { home, cwd }),
      join(home, '.grok', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('grok', 'project', { home, cwd }),
      join(cwd, '.grok', 'skills', 'playwright-reports')
    );
  });
});

describe('installSkill', () => {
  it('copies the whole skill directory for each supported assistant', () => {
    const source = resolveSkillSource();
    for (const assistant of SUPPORTED_ASSISTANTS) {
      const home = makeTempDir(`pwrs-skill-${assistant}-`);
      try {
        const result = installSkill({ assistant, scope: 'user', source, home });
        assert.equal(result.ok, true);
        assert.equal(result.assistant, assistant);
        assert.equal(result.scope, 'user');
        assert.equal(
          readFileSync(join(result.destination, 'SKILL.md'), 'utf8').includes(
            'name: playwright-reports'
          ),
          true
        );
        assert.equal(readFileSync(join(result.destination, 'setup.md'), 'utf8').length > 0, true);
        assert.equal(
          readFileSync(join(result.destination, 'authoring.md'), 'utf8').length > 0,
          true
        );
        assert.equal(
          readFileSync(join(result.destination, 'references', 'quick-reference.md'), 'utf8')
            .length > 0,
          true
        );
        assert.equal(result.files.includes('SKILL.md'), true);
        assert.equal(result.files.includes('setup.md'), true);
        assert.equal(result.files.includes('authoring.md'), true);
        assert.equal(
          result.files.some((file) => file.startsWith('references/')),
          true
        );
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }
  });

  it('installs into the project directory when scope is project', () => {
    const source = resolveSkillSource();
    const cwd = makeTempDir('pwrs-skill-project-');
    try {
      const result = installSkill({ assistant: 'cursor', scope: 'project', source, cwd });
      assert.equal(result.destination, join(cwd, '.agents', 'skills', 'playwright-reports'));
      assert.equal(readFileSync(join(result.destination, 'SKILL.md'), 'utf8').length > 0, true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('fails clearly for an unknown assistant', () => {
    assert.throws(
      () => installSkill({ assistant: 'notepad' }),
      /Unknown assistant 'notepad'\. Supported: claude, codex, cursor, opencode, pi, grok\./
    );
  });

  it('refuses a skill source that is missing supporting files', () => {
    const source = makeTempDir('pwrs-skill-incomplete-');
    try {
      mkdirSync(source, { recursive: true });
      writeFileSync(join(source, 'SKILL.md'), '---\nname: playwright-reports\n---\n');
      assert.throws(() => installSkill({ assistant: 'claude', source }), /missing setup\.md/);
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  });
});
