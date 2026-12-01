import { precisionCheck } from './precision.mjs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseSourceLimit, researchBudget } from './research-budget.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { STAGES, VERSION, evidenceSchema, normalizeStage, validateShape, validateStage } from './schema.mjs';

export const MAX_JSON = 8 * 1024 * 1024;
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const stamp = () => new Date().toISOString();
export async function readJson(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_JSON) throw new Error(`Expected a regular JSON file of at most 8 MiB: ${file}`);
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) { throw new Error(`Invalid JSON in ${path.basename(file)}: ${error.message}`); }
}
export async function atomic(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try { await fs.writeFile(temp, content, { mode: 0o600, flag: 'wx' }); await fs.rename(temp, file); }
  finally { await fs.rm(temp, { force: true }); }
}
export const writeJson = (file, value) => atomic(file, JSON.stringify(value, null, 2) + '\n');
export async function optional(file) { try { return await readJson(file); } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; } }

export async function createProject(idea, options = {}) {
  if (typeof idea !== 'string' || !idea.trim() || idea.length > 20000) throw new Error('Provide a non-empty idea of at most 20,000 characters');
  if (!['english', 'chinese'].includes(options.language || 'english')) throw new Error('Language must be english or chinese');
  const id = randomUUID();
  const dir = path.resolve(options.out || path.join('researchgpt-runs', `${new Date().toISOString().slice(0, 10)}-${id.slice(0, 8)}`));
  let created = false;
  try { await fs.mkdir(dir, { recursive: false }); created = true; }
  catch (error) {
    if (error.code === 'ENOENT') { await fs.mkdir(path.dirname(dir), { recursive: true }); await fs.mkdir(dir); created = true; }
    else if (error.code !== 'EEXIST') throw error;
  }
  if (!created) throw new Error(`Output directory already exists; use resume or choose a new --out: ${dir}`);
  try {
    const evidence = options.evidence ? await readJson(path.resolve(options.evidence)) : { schemaVersion: 1, items: [] };
    validateShape(evidence, evidenceSchema);
    if (new Set(evidence.items.map(i => i.id)).size !== evidence.items.length) throw new Error('Duplicate evidence IDs');
    const brief = { schemaVersion: 1, id, idea: idea.trim(), language: options.language || 'english', createdAt: stamp(), demo: Boolean(options.demo) };
    if (options['max-sources'] !== undefined) brief.maxSources = parseSourceLimit(options['max-sources']);
    if (options.exampleOrigin) brief.exampleOrigin = options.exampleOrigin;
    else brief.maxSources ??= researchBudget(brief).maxSources;
    const state = { schemaVersion: 1, version: VERSION, projectId: id, status: 'pending', updatedAt: stamp(), stages: Object.fromEntries(STAGES.map(s => [s, { status: 'pending', attempts: 0 }])) };
    await writeJson(path.join(dir, 'brief.json'), brief);
    await writeJson(path.join(dir, 'evidence.json'), evidence);
    await saveState(dir, state);
    return dir;
  } catch (error) { if (created) await fs.rm(dir, { recursive: true, force: true }); throw error; }
}
export async function loadProject(dir) {
  dir = await fs.realpath(path.resolve(dir));
  const brief = await readJson(path.join(dir, 'brief.json'));
  const state = await readJson(path.join(dir, '.researchgpt/state.json'));
  if (brief.schemaVersion !== 1 || state.schemaVersion !== 1 || !brief.id || state.projectId !== brief.id || !STAGES.every(s => state.stages?.[s])) throw new Error('Not a supported ResearchGPT workspace');
  const evidence = await readJson(path.join(dir, 'evidence.json'));
  validateShape(evidence, evidenceSchema);
  return { dir, brief, state, evidence };
}
export async function contextFor(dir, stage) {
  const project = await loadProject(dir);
  const context = { brief: project.brief, evidence: project.evidence };
  if (stage === 'paper' || stage === 'review') context.revision = await optional(path.join(project.dir, 'revision-request.json'));
  for (const s of STAGES.slice(0, STAGES.indexOf(stage))) context[s] = await readJson(path.join(project.dir, `${s}.json`));
  if (context.outline?.precisionPlan) context.precisionCheck = precisionCheck(context.outline.precisionPlan);
  return context;
}
export async function saveState(dir, state) {
  const current = structuredClone(state);
  if (current.status !== 'completed') delete current.completedAt;
  for (const record of Object.values(current.stages)) {
    if (record.status !== 'failed' && record.status !== 'cancelled') {
      delete record.error;
      delete record.failedAt;
    }
    if (record.status !== 'succeeded') delete record.completedAt;
  }
  current.updatedAt = stamp();
  await writeJson(path.join(dir, '.researchgpt/state.json'), current);
}
export function inputHash(stage, context) { return hash({ version: VERSION, stage, context }); }
export async function checkpoint(dir, stage, data) {
  if (!STAGES.includes(stage)) throw new Error(`Unknown stage: ${stage}`);
  const project = await loadProject(dir);
  const context = await contextFor(project.dir, stage);
  const original = data ?? await readJson(path.join(project.dir, `${stage}.json`));
  const value = normalizeStage(stage, original, context);
  validateStage(stage, value, context);
  // Validate before touching a previously successful artifact.
  if (data || hash(original) !== hash(value)) await writeJson(path.join(project.dir, `${stage}.json`), value);
  if (stage === 'review') {
    await writeJson(path.join(project.dir, 'paper.json'), value.paper);
    context.paper = value.paper;
  }
  project.state.stages[stage] = { ...project.state.stages[stage], status: 'succeeded', inputHash: inputHash(stage, context), outputHash: hash(value), completedAt: stamp() };
  // A reviewer may refine the paper. Preserve the validated refined artifact as the paper checkpoint.
  if (stage === 'review') project.state.stages.paper.outputHash = hash(value.paper);
  for (const s of STAGES.slice(STAGES.indexOf(stage) + 1)) project.state.stages[s] = { ...project.state.stages[s], status: 'pending' };
  project.state.status = 'pending';
  await saveState(project.dir, project.state);
  return value;
}
export async function snapshot(dir, reason) {
  const project = await loadProject(dir);
  const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const dest = path.join(project.dir, '.researchgpt/history', id);
  await fs.mkdir(dest, { recursive: true });
  const files = [];
  for (const name of ['evidence.json', 'sources.json', 'outline.json', 'paper.json', 'review.json', 'revision-request.json']) {
    const value = await optional(path.join(project.dir, name));
    if (value) { await writeJson(path.join(dest, name), value); files.push(name); }
  }
  await writeJson(path.join(dest, 'snapshot.json'), { id, reason, files, createdAt: stamp() });
  return id;
}
export async function withLock(dir, action) {
  const lockfile = path.join(dir, '.researchgpt/run.lock');
  let handle;
  try { handle = await fs.open(lockfile, 'wx', 0o600); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const owner = await optional(lockfile);
    if (!owner?.pid) throw new Error('Workspace lock is invalid; inspect .researchgpt/run.lock before removing it');
    try { process.kill(owner.pid, 0); } catch (e) {
      if (e.code === 'ESRCH') { await fs.unlink(lockfile); return withLock(dir, action); }
      throw e;
    }
    throw new Error(`Workspace already has an active run (PID ${owner.pid})`);
  }
  try { await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: stamp() })); return await action(); }
  finally { await handle.close(); await fs.rm(lockfile, { force: true }); }
}
