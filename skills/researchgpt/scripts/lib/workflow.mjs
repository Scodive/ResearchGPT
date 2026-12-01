import path from 'node:path';
import { promises as fs } from 'node:fs';
import { STAGES, validateStage } from './schema.mjs';
import { checkpoint, contextFor, hash, inputHash, loadProject, optional, readJson, saveState, snapshot, stamp, withLock, writeJson } from './storage.mjs';
import { invokeAgent } from './agent.mjs';
import { checkLocalImage, compileProject } from './compile.mjs';
import { finishProject } from './render.mjs';

export async function runWorkflow(dir, options = {}) {
  const first = await loadProject(dir);
  return withLock(first.dir, async () => {
    if (options.from && !STAGES.includes(options.from)) throw new Error('--from must be sources, outline, paper or review');
    const agent = options.agent || first.state.agent || 'codex';
    if (!['codex', 'dsh', 'api'].includes(agent)) throw new Error('--agent must be codex, dsh or api');
    const timeout = Number(options.timeout || 600);
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 7200) throw new Error('--timeout must be 1–7200 seconds per stage');
    if (options.image) await checkLocalImage(options.image);
    if (options.from) {
      await snapshot(first.dir, `rerun from ${options.from}`);
      const p = await loadProject(first.dir);
      for (const s of STAGES.slice(STAGES.indexOf(options.from))) p.state.stages[s].status = 'pending';
      await saveState(p.dir, p.state);
    }
    for (const stage of STAGES) {
      const project = await loadProject(first.dir), context = await contextFor(first.dir, stage);
      const existing = await optional(path.join(first.dir, `${stage}.json`));
      const record = project.state.stages[stage];
      if (existing && record.status === 'succeeded' && record.inputHash === inputHash(stage, context) && record.outputHash === hash(existing)) {
        validateStage(stage, existing, context); options.notify?.(`${stage}: using saved checkpoint`); continue;
      }
      if (existing) await snapshot(first.dir, `before replacing ${stage}`);
      project.state.status = 'running'; project.state.agent = agent;
      project.state.stages[stage] = { ...record, status: 'running', attempts: record.attempts + 1, startedAt: stamp() };
      await saveState(first.dir, project.state);
      options.notify?.(`${stage}: starting with ${agent}`);
      try {
        const value = await (options.invoke || invokeAgent)(project, stage, context, { agent, timeout, notify: options.notify, api: options.api, signal: options.signal });
        await checkpoint(first.dir, stage, value);
        options.notify?.(`${stage}: validated and saved`);
      } catch (error) {
        const latest = await loadProject(first.dir);
        latest.state.status = error.code === 'CANCELLED' ? 'cancelled' : 'failed';
        latest.state.stages[stage] = { ...latest.state.stages[stage], status: latest.state.status, error: error.message, failedAt: stamp() };
        await saveState(first.dir, latest.state);
        throw Object.assign(new Error(`${stage} failed: ${error.message}\nYour files are preserved. Continue with: researchgpt resume ${JSON.stringify(first.dir)}`), { code: error.code });
      }
    }
    await finishProject(first.dir);
    if (options.image) {
      options.notify?.('pdf: compiling with the selected local Docker image');
      await compileProject(first.dir, options.image);
    }
    return loadProject(first.dir);
  });
}

export async function reviseProject(dir, sectionId, instruction) {
  const project = await loadProject(dir), paper = await readJson(path.join(project.dir, 'paper.json'));
  if (!instruction?.trim() || instruction.length > 20000) throw new Error('Provide --instruction (up to 20,000 characters)');
  if (!sectionId || !paper.sections.some(s => s.id === sectionId)) throw new Error('--section must be an existing section ID');
  const saved = await snapshot(project.dir, `before revising ${sectionId}`);
  await writeJson(path.join(project.dir, 'revision-request.json'), { schemaVersion: 1, sectionId, instruction: instruction.trim(), createdAt: stamp(), snapshotId: saved, baseline: paper });
  for (const s of ['paper', 'review']) project.state.stages[s].status = 'pending';
  project.state.status = 'pending'; await saveState(project.dir, project.state);
  return { snapshotId: saved, next: 'Apply the scoped revision with your host skill, or resume --from paper.' };
}
export async function historyProject(dir) {
  const project = await loadProject(dir), history = path.join(project.dir, '.researchgpt/history');
  const names = await fs.readdir(history).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  return Promise.all(names.sort().reverse().map(name => readJson(path.join(history, name, 'snapshot.json'))));
}
export async function restoreProject(dir, id) {
  if (!/^\d{13}-[a-f0-9]{8}$/.test(id || '')) throw new Error('Supply a snapshot ID from history');
  const project = await loadProject(dir), source = path.join(project.dir, '.researchgpt/history', id);
  const manifest = await readJson(path.join(source, 'snapshot.json'));
  const allowed = new Set(['evidence.json', 'sources.json', 'outline.json', 'paper.json', 'review.json', 'revision-request.json']);
  if (!Array.isArray(manifest.files) || manifest.files.some(f => !allowed.has(f))) throw new Error('Invalid snapshot manifest');
  const values = await Promise.all(manifest.files.map(async name => [name, await readJson(path.join(source, name))]));
  const before = await snapshot(project.dir, `before restoring ${id}`);
  for (const [name, value] of values) await writeJson(path.join(project.dir, name), value);
  if (!manifest.files.includes('revision-request.json')) await fs.rm(path.join(project.dir, 'revision-request.json'), { force: true });
  // Re-check all restored outputs. Any missing/stale review leaves the project pending, never falsely completed.
  project.state.status = 'pending';
  for (const s of STAGES) project.state.stages[s].status = 'pending';
  await saveState(project.dir, project.state);
  for (const s of STAGES) {
    if (!manifest.files.includes(`${s}.json`)) break;
    try { await checkpoint(project.dir, s); } catch { break; }
  }
  return { restored: id, backupOfPreviousState: before, next: 'Run finish to validate and regenerate exports, or resume to continue.' };
}
