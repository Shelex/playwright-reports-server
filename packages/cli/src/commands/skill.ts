import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitJson } from '../format.js';

export const SKILL_NAME = 'playwright-reports';

export const SUPPORTED_ASSISTANTS = [
  'claude',
  'codex',
  'cursor',
  'opencode',
  'pi',
  'grok',
] as const;
export type AssistantName = (typeof SUPPORTED_ASSISTANTS)[number];
export type InstallScope = 'user' | 'project';

const REQUIRED_ENTRIES = ['SKILL.md', 'setup.md', 'authoring.md', 'references'] as const;

const ASSISTANT_DIRS: Record<AssistantName, { user: string[]; project: string[] }> = {
  claude: {
    user: ['.claude', 'skills', SKILL_NAME],
    project: ['.claude', 'skills', SKILL_NAME],
  },
  codex: {
    user: ['.agents', 'skills', SKILL_NAME],
    project: ['.agents', 'skills', SKILL_NAME],
  },
  cursor: {
    user: ['.agents', 'skills', SKILL_NAME],
    project: ['.agents', 'skills', SKILL_NAME],
  },
  opencode: {
    user: ['.agents', 'skills', SKILL_NAME],
    project: ['.agents', 'skills', SKILL_NAME],
  },
  pi: {
    user: ['.agents', 'skills', SKILL_NAME],
    project: ['.agents', 'skills', SKILL_NAME],
  },
  grok: {
    user: ['.grok', 'skills', SKILL_NAME],
    project: ['.grok', 'skills', SKILL_NAME],
  },
};

export function isAssistantName(value: string): value is AssistantName {
  return (SUPPORTED_ASSISTANTS as readonly string[]).includes(value);
}

export function skillDestination(
  assistant: AssistantName,
  scope: InstallScope,
  options: { home?: string; cwd?: string } = {}
): string {
  const dirs = ASSISTANT_DIRS[assistant][scope];
  const root = scope === 'user' ? (options.home ?? homedir()) : (options.cwd ?? process.cwd());
  return resolve(root, ...dirs);
}

export function resolveSkillSource(fromDir = dirname(fileURLToPath(import.meta.url))): string {
  const candidates = [
    resolve(fromDir, '../../skills', SKILL_NAME),
    resolve(fromDir, '../../../skill/skills', SKILL_NAME),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'SKILL.md'))) return candidate;
  }
  throw new Error(
    `Could not find the ${SKILL_NAME} skill directory. Reinstall @shelex/pwrs-cli or rebuild packages/cli.`
  );
}

export function assertCompleteSkill(source: string): void {
  for (const name of REQUIRED_ENTRIES) {
    const path = join(source, name);
    if (!existsSync(path)) {
      throw new Error(`Skill source is missing ${name}: ${source}`);
    }
  }
  const references = join(source, 'references');
  if (!statSync(references).isDirectory()) {
    throw new Error(`Skill source is missing references/: ${source}`);
  }
}

function listSkillFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(relative(root, path).replaceAll('\\', '/'));
    }
  };
  walk(root);
  return files.sort();
}

export function installSkill(options: {
  assistant: string;
  scope?: InstallScope;
  source?: string;
  home?: string;
  cwd?: string;
}): {
  ok: true;
  skill: string;
  assistant: AssistantName;
  scope: InstallScope;
  destination: string;
  files: string[];
} {
  const assistant = options.assistant.trim().toLowerCase();
  if (!isAssistantName(assistant)) {
    throw new Error(
      `Unknown assistant '${options.assistant}'. Supported: ${SUPPORTED_ASSISTANTS.join(', ')}.`
    );
  }
  const scope = options.scope ?? 'user';
  if (scope !== 'user' && scope !== 'project') {
    throw new Error(`Unknown scope '${scope}'. Use user or project.`);
  }

  const source = options.source ?? resolveSkillSource();
  assertCompleteSkill(source);
  const destination = skillDestination(assistant, scope, {
    home: options.home,
    cwd: options.cwd,
  });

  mkdirSync(dirname(destination), { recursive: true });
  rmSync(destination, { recursive: true, force: true });
  cpSync(source, destination, { recursive: true });
  assertCompleteSkill(destination);

  return {
    ok: true,
    skill: SKILL_NAME,
    assistant,
    scope,
    destination,
    files: listSkillFiles(destination),
  };
}

export async function runSkillCommand(args: string[]): Promise<void> {
  const [action, assistant, ...rest] = args;
  if (!action || action === '--help' || action === '-h') {
    process.stdout.write(skillHelp());
    return;
  }
  if (action !== 'install') {
    throw new Error(`Unknown skill action '${action}'. Use: pwrs-cli skill install <assistant>`);
  }
  if (!assistant || assistant === '--help' || assistant === '-h') {
    if (assistant === '--help' || assistant === '-h') {
      process.stdout.write(skillHelp());
      return;
    }
    throw new Error(
      `Usage: pwrs-cli skill install <assistant> [--scope user|project]. Supported: ${SUPPORTED_ASSISTANTS.join(', ')}.`
    );
  }

  let scope: InstallScope = 'user';
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--scope' || arg.startsWith('--scope=')) {
      const value = arg.startsWith('--scope=') ? arg.slice('--scope='.length) : rest[i + 1];
      if (value !== 'user' && value !== 'project') {
        throw new Error(`Unknown scope '${value ?? ''}'. Use user or project.`);
      }
      scope = value;
      if (!arg.startsWith('--scope=')) i += 1;
      continue;
    }
    throw new Error(`Unknown option '${arg}'. Use --scope user|project.`);
  }

  emitJson(installSkill({ assistant, scope }));
}

function skillHelp(): string {
  return [
    'pwrs-cli skill - install the playwright-reports skill',
    '',
    'Usage:',
    '  pwrs-cli skill install <assistant> [--scope user|project]',
    '',
    'Assistants:',
    '  claude                         ~/.claude/skills/playwright-reports',
    '  codex, cursor, opencode, pi    ~/.agents/skills/playwright-reports',
    '  grok                           ~/.grok/skills/playwright-reports',
    '',
    'Default scope is user. Pass --scope project to install into the current project.',
    'The command copies the whole skill directory: SKILL.md, setup.md, authoring.md, and references/.',
    '',
  ].join('\n');
}
