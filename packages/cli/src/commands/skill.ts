import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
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
  'copilot',
  'zcode',
  'omp',
  'gemini',
  'qwen',
  'zed',
  'cline',
  'kiro',
  'devin',
  'junie',
  'roo',
  'amp',
  'factory',
  'kilo',
  'freebuff',
  'antigravity',
] as const;
export type AssistantName = (typeof SUPPORTED_ASSISTANTS)[number];
export type InstallScope = 'user' | 'project';

export type SkillPathOptions = {
  home?: string;
  cwd?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
};

const REQUIRED_ENTRIES = ['SKILL.md', 'setup.md', 'authoring.md', 'references'] as const;

type FolderLayout = {
  user: string[];
  project: string[];
};

const ASSISTANT_FOLDERS: Record<AssistantName, FolderLayout> = {
  claude: { user: ['.claude', 'skills'], project: ['.claude', 'skills'] },
  codex: { user: ['.agents', 'skills'], project: ['.agents', 'skills'] },
  cursor: { user: ['.cursor', 'skills'], project: ['.cursor', 'skills'] },
  opencode: {
    user: ['.config', 'opencode', 'skills'],
    project: ['.opencode', 'skills'],
  },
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
  antigravity: {
    user: ['.gemini', 'config', 'skills'],
    project: ['.agents', 'skills'],
  },
};

export function isAssistantName(value: string): value is AssistantName {
  return (SUPPORTED_ASSISTANTS as readonly string[]).includes(value);
}

function envValue(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

function absoluteEnvPath(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = envValue(env, key);
  if (!value || !isAbsolute(value)) return undefined;
  return value;
}

function userHome(assistant: AssistantName, options: SkillPathOptions): string {
  if (options.home) return options.home;
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  if (assistant === 'zcode' && platform === 'win32') {
    const home = absoluteEnvPath(env, 'HOME');
    if (home) return home;
  }
  return homedir();
}

function userSkillRoot(
  assistant: AssistantName,
  options: SkillPathOptions
): { root: string; parts: string[] } {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = userHome(assistant, options);

  if (assistant === 'opencode') {
    const configDir =
      absoluteEnvPath(env, 'OPENCODE_CONFIG_DIR') ??
      join(absoluteEnvPath(env, 'XDG_CONFIG_HOME') ?? join(home, '.config'), 'opencode');
    return { root: configDir, parts: ['skills', SKILL_NAME] };
  }

  if (assistant === 'pi') {
    const agentDir = absoluteEnvPath(env, 'PI_CODING_AGENT_DIR') ?? join(home, '.pi', 'agent');
    return { root: agentDir, parts: ['skills', SKILL_NAME] };
  }

  if (assistant === 'omp') {
    const configured = absoluteEnvPath(env, 'PI_CODING_AGENT_DIR');
    if (configured) return { root: configured, parts: ['skills', SKILL_NAME] };
    const profile = envValue(env, 'OMP_PROFILE') ?? envValue(env, 'PI_PROFILE');
    if (profile) {
      return {
        root: join(home, '.omp', 'profiles', profile, 'agent'),
        parts: ['skills', SKILL_NAME],
      };
    }
    return { root: join(home, '.omp', 'agent'), parts: ['skills', SKILL_NAME] };
  }

  if (assistant === 'kiro') {
    const kiroHome = absoluteEnvPath(env, 'KIRO_HOME') ?? join(home, '.kiro');
    return { root: kiroHome, parts: ['skills', SKILL_NAME] };
  }

  if (assistant === 'devin') {
    if (platform === 'win32') {
      const appData = absoluteEnvPath(env, 'APPDATA') ?? join(home, 'AppData', 'Roaming');
      return { root: appData, parts: ['devin', 'skills', SKILL_NAME] };
    }
    const configHome = absoluteEnvPath(env, 'XDG_CONFIG_HOME') ?? join(home, '.config');
    return { root: configHome, parts: ['devin', 'skills', SKILL_NAME] };
  }

  return { root: home, parts: [...ASSISTANT_FOLDERS[assistant].user, SKILL_NAME] };
}

export function skillDestination(
  assistant: AssistantName,
  scope: InstallScope,
  options: SkillPathOptions = {}
): string {
  if (scope === 'project') {
    const root = options.cwd ?? process.cwd();
    return resolve(root, ...ASSISTANT_FOLDERS[assistant].project, SKILL_NAME);
  }
  const { root, parts } = userSkillRoot(assistant, options);
  return resolve(root, ...parts);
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
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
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
    platform: options.platform,
    env: options.env,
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
    `  ${SUPPORTED_ASSISTANTS.join(', ')}`,
    '',
    'Default scope is user. Pass --scope project to install into the current project.',
    'The command copies the whole skill directory: SKILL.md, setup.md, authoring.md, and references/.',
    'User installs use the platform home directory. Project installs use the current directory.',
    '',
  ].join('\n');
}
