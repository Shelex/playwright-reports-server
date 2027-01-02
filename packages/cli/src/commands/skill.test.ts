import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const EXPECTED_FOLDERS: Record<
  (typeof SUPPORTED_ASSISTANTS)[number],
  { user: string[]; project: string[] }
> = {
  claude: { user: ['.claude', 'skills'], project: ['.claude', 'skills'] },
  codex: { user: ['.agents', 'skills'], project: ['.agents', 'skills'] },
  cursor: { user: ['.cursor', 'skills'], project: ['.cursor', 'skills'] },
  opencode: { user: ['.config', 'opencode', 'skills'], project: ['.opencode', 'skills'] },
  pi: { user: ['.pi', 'agent', 'skills'], project: ['.pi', 'skills'] },
  grok: { user: ['.grok', 'skills'], project: ['.grok', 'skills'] },
  copilot: { user: ['.copilot', 'skills'], project: ['.github', 'skills'] },
  zcode: { user: ['.zcode', 'skills'], project: ['.zcode', 'skills'] },
  omp: { user: ['.omp', 'agent', 'skills'], project: ['.omp', 'skills'] },
  gemini: { user: ['.gemini', 'skills'], project: ['.gemini', 'skills'] },
  qwen: { user: ['.qwen', 'skills'], project: ['.qwen', 'skills'] },
  zed: { user: ['.agents', 'skills'], project: ['.agents', 'skills'] },
  cline: { user: ['.cline', 'skills'], project: ['.cline', 'skills'] },
  kiro: { user: ['.kiro', 'skills'], project: ['.kiro', 'skills'] },
  devin: { user: ['.config', 'devin', 'skills'], project: ['.devin', 'skills'] },
  junie: { user: ['.junie', 'skills'], project: ['.junie', 'skills'] },
  roo: { user: ['.roo', 'skills'], project: ['.roo', 'skills'] },
  amp: { user: ['.config', 'agents', 'skills'], project: ['.agents', 'skills'] },
  factory: { user: ['.factory', 'skills'], project: ['.factory', 'skills'] },
  kilo: { user: ['.kilo', 'skills'], project: ['.kilo', 'skills'] },
  freebuff: { user: ['.agents', 'skills'], project: ['.agents', 'skills'] },
  antigravity: { user: ['.gemini', 'config', 'skills'], project: ['.agents', 'skills'] },
};

describe('skillDestination', () => {
  const home = join('/tmp', 'pwrs-home');
  const cwd = join('/tmp', 'pwrs-project');

  it('defaults destinations by assistant and scope', () => {
    for (const assistant of SUPPORTED_ASSISTANTS) {
      const folders = EXPECTED_FOLDERS[assistant];
      assert.equal(
        skillDestination(assistant, 'user', { home, cwd, env: {} }),
        join(home, ...folders.user, 'playwright-reports')
      );
      assert.equal(
        skillDestination(assistant, 'project', { home, cwd, env: {} }),
        join(cwd, ...folders.project, 'playwright-reports')
      );
    }
  });

  it('selects Windows user folders from home, APPDATA, and ZCode HOME', () => {
    const winHome = join('/tmp', 'Users', 'Ada');
    const appData = join('/tmp', 'Users', 'Ada', 'AppData', 'Roaming');
    const env = { APPDATA: appData, HOME: join('/tmp', 'git-bash-home') };

    assert.equal(
      skillDestination('claude', 'user', { home: winHome, platform: 'win32', env }),
      join(winHome, '.claude', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('copilot', 'user', { home: winHome, platform: 'win32', env }),
      join(winHome, '.copilot', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('opencode', 'user', { home: winHome, platform: 'win32', env }),
      join(winHome, '.config', 'opencode', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('omp', 'user', { home: winHome, platform: 'win32', env }),
      join(winHome, '.omp', 'agent', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('devin', 'user', { home: winHome, platform: 'win32', env }),
      join(appData, 'devin', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('devin', 'user', { home: winHome, platform: 'linux', env: {} }),
      join(winHome, '.config', 'devin', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('zcode', 'user', { platform: 'win32', env }),
      join(env.HOME, '.zcode', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('antigravity', 'user', { home: winHome, platform: 'win32', env }),
      join(winHome, '.gemini', 'config', 'skills', 'playwright-reports')
    );
  });

  it('honors documented config directory overrides', () => {
    const home = join('/tmp', 'pwrs-home');
    assert.equal(
      skillDestination('opencode', 'user', {
        home,
        env: { OPENCODE_CONFIG_DIR: join('/tmp', 'opencode-config') },
      }),
      join('/tmp', 'opencode-config', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('pi', 'user', {
        home,
        env: { PI_CODING_AGENT_DIR: join('/tmp', 'pi-agent') },
      }),
      join('/tmp', 'pi-agent', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('omp', 'user', { home, env: { OMP_PROFILE: 'work' } }),
      join(home, '.omp', 'profiles', 'work', 'agent', 'skills', 'playwright-reports')
    );
    assert.equal(
      skillDestination('kiro', 'user', {
        home,
        env: { KIRO_HOME: join('/tmp', 'kiro-home') },
      }),
      join('/tmp', 'kiro-home', 'skills', 'playwright-reports')
    );
  });
});

describe('installSkill', () => {
  it('copies the whole skill directory for each supported assistant', () => {
    const source = resolveSkillSource();
    for (const assistant of SUPPORTED_ASSISTANTS) {
      const home = makeTempDir(`pwrs-skill-${assistant}-`);
      try {
        const result = installSkill({
          assistant,
          scope: 'user',
          source,
          home,
          env: {},
        });
        assert.equal(result.ok, true);
        assert.equal(result.assistant, assistant);
        assert.equal(result.scope, 'user');
        assert.equal(lstatSync(result.destination).isSymbolicLink(), false);
        assert.equal(lstatSync(result.destination).isDirectory(), true);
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
      assert.equal(result.destination, join(cwd, '.cursor', 'skills', 'playwright-reports'));
      assert.equal(readFileSync(join(result.destination, 'SKILL.md'), 'utf8').length > 0, true);
      assert.equal(lstatSync(result.destination).isSymbolicLink(), false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('fails clearly for an unknown assistant', () => {
    assert.throws(
      () => installSkill({ assistant: 'notepad' }),
      /Unknown assistant 'notepad'\. Supported: .*claude.*copilot.*zcode.*omp/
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
