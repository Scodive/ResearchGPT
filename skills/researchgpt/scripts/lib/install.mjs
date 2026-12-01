import { promises as fs } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { hash } from './storage.mjs';

export const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
async function inventory(root, relative = '') {
  const result = [];
  for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
    const name = path.posix.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Skill bundles must not contain symlinks');
    if (entry.isDirectory()) result.push(...await inventory(root, name));
    else if (entry.isFile()) result.push([name, hash((await fs.readFile(path.join(root, name))).toString('base64'))]);
  }
  return result.sort((a, b) => a[0].localeCompare(b[0]));
}
export async function installSkill(options = {}) {
  const target = options.target || 'shared', scope = options.scope || 'project';
  if (!['shared', 'codex', 'dsh'].includes(target) || !['project', 'user'].includes(scope)) throw new Error('Use --target shared|codex|dsh and --scope project|user');
  const base = scope === 'project' ? path.resolve(options.cwd || process.cwd()) : homedir();
  const dest = options.out ? path.resolve(options.out) : path.join(target === 'dsh' && scope === 'user' ? (process.env.DSH_HOME || path.join(base, '.dsh')) : path.join(base, target === 'dsh' ? '.dsh' : '.agents'), 'skills/researchgpt');
  const expected = await inventory(SKILL_ROOT);
  try {
    const stat = await fs.lstat(dest);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Install destination is not a regular directory');
    if (JSON.stringify(await inventory(dest)) === JSON.stringify(expected)) return { installed: dest, changed: false, message: 'This version is already installed.' };
    throw new Error(`A different skill already exists at ${dest}. Back it up or choose another --out; it was not overwritten.`);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  // Never recursively copy the source into itself, including a destination reached through a symlink.
  const parent = await fs.realpath(path.dirname(dest));
  if (parent === SKILL_ROOT || parent.startsWith(SKILL_ROOT + path.sep)) throw new Error('Install destination must be outside the skill source');
  await fs.cp(SKILL_ROOT, dest, { recursive: true, errorOnExist: true, force: false });
  return { installed: dest, changed: true, message: 'Open/reload your host and invoke researchgpt. No credentials or host settings were changed.' };
}
