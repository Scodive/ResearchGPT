import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const files = [];
async function walk(dir) {
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    const name = path.join(dir, item.name);
    if (item.isDirectory()) await walk(name); else if (item.isFile()) files.push(name);
  }
}
for (const dir of ['skills', 'scripts', 'site', 'tests', '.codex-plugin']) await walk(dir);
for (const file of files) {
  const text = await fs.readFile(file, 'utf8');
  // Match complete credential literals without printing any credential value.
  if (/AIza[\w-]{30,}|sk-[A-Za-z0-9_-]{40,}/.test(text)) throw new Error(`Credential-like literal found in ${file}`);
  if (file.endsWith('.json')) JSON.parse(text);
  if (file.endsWith('.mjs') || file.endsWith('.js')) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status) throw new Error(result.stderr);
  }
}
const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
const plugin = JSON.parse(await fs.readFile('.codex-plugin/plugin.json', 'utf8'));
if (pkg.version !== plugin.version || pkg.dependencies || pkg.devDependencies) throw new Error('Version mismatch or unexpected runtime dependencies');
const skill = await fs.readFile('skills/researchgpt/SKILL.md', 'utf8');
if (!/^---\nname: researchgpt\ndescription: .+\n---/s.test(skill)) throw new Error('Invalid skill frontmatter');
// frontend/vercel.json supports existing projects whose Vercel root is frontend.
for (const name of ['frontend/app', 'frontend/package.json', 'backend', 'app/api', 'pages/api']) {
  try { await fs.access(name); throw new Error(`Retired API/application directory still exists: ${name}`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
process.stdout.write(`Checked ${files.length} files for syntax, manifest consistency, credential patterns and retired v1 routes.\n`);
