import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cliRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(cliRoot, '..', 'skill', 'skills', 'playwright-reports');
const destination = join(cliRoot, 'skills', 'playwright-reports');

const required = ['SKILL.md', 'setup.md', 'authoring.md', 'references'];
for (const name of required) {
  if (!existsSync(join(source, name))) {
    throw new Error(`Canonical skill is missing ${name} at ${source}`);
  }
}

rmSync(destination, { recursive: true, force: true });
mkdirSync(dirname(destination), { recursive: true });
cpSync(source, destination, { recursive: true });
