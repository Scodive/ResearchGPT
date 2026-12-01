import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExampleProject } from '../skills/researchgpt/scripts/lib/example.mjs';
import { writeZip } from '../skills/researchgpt/scripts/lib/zip.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
await fs.mkdir(dist, { recursive: true });
await fs.cp(path.join(root, 'site'), dist, { recursive: true });
await fs.cp(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true });
const sample = path.join(dist, 'example');
// Only the build-owned sample is replaced. User projects are never touched.
await fs.rm(sample, { recursive: true, force: true });
await createExampleProject(sample);
await fs.rm(path.join(sample, '.researchgpt'), { recursive: true, force: true });
for (const name of ['README.md', 'SECURITY.md']) await fs.copyFile(path.join(root, name), path.join(dist, name));
const entries = [];
async function addTree(name) {
  for (const file of await fs.readdir(path.join(root, name), { withFileTypes: true })) {
    const relative = path.posix.join(name, file.name);
    if (file.isSymbolicLink()) throw new Error('Symlinks cannot be bundled');
    if (file.isDirectory()) await addTree(relative);
    else entries.push({ name: `researchgpt/${relative}`, file: path.join(root, relative) });
  }
}
for (const name of ['skills', '.codex-plugin', 'assets', 'site']) await addTree(name);
for (const name of ['package.json', 'README.md', 'SECURITY.md', 'LICENSE']) entries.push({ name: `researchgpt/${name}`, file: path.join(root, name) });
await writeZip(path.join(dist, 'researchgpt-plugin.zip'), entries);
process.stdout.write(`Built static site, offline example and installable plugin archive in ${dist}\n`);
