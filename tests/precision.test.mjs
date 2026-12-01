import test from 'node:test';
import assert from 'node:assert/strict';
import { precisionCheck } from '../skills/researchgpt/scripts/lib/precision.mjs';
import { validateStage } from '../skills/researchgpt/scripts/lib/schema.mjs';
import { readFile } from 'node:fs/promises';

const { outline, sources } = JSON.parse(await readFile(new URL('../skills/researchgpt/assets/example.json', import.meta.url)));
const plan = {
  metric: 'False acceptance', denominatorUnit: 'accepted claim', independentUnit: 'answer cluster',
  assumptions: 'Nominal design targets, pending pilot', poolPerArm: 600, testFraction: 0.2,
  eligibleFraction: 0.5, marginPp: 2
};

test('derive event granularity in percentage points and retain the independent unit', () => {
  const check = precisionCheck(plan);
  assert.equal(check.testUnits, 120);
  assert.equal(check.eligibleUnits, 60);
  assert.equal(check.oneEventPp, 100 / 60);
  assert.equal(check.independentUnit, 'answer cluster');
  assert.equal(precisionCheck({ ...plan, eligibleFraction: 0 }).oneEventPp, null);
  assert.equal(precisionCheck({ ...plan, poolPerArm: 100, testFraction: 0.29, eligibleFraction: 1 }).eligibleUnits, 29);
  assert.equal(precisionCheck(null), null);
});

test('new design inputs are validated, historical outlines keep their original content', () => {
  validateStage('outline', outline, { sources });
  assert.equal(Object.hasOwn(outline, 'precisionPlan'), false);
  validateStage('outline', { ...outline, precisionPlan: plan }, { sources });
  assert.throws(() => validateStage('outline', { ...outline, precisionPlan: { ...plan, eligibleFraction: 1.1 } }, { sources }));
});

test('a new outline supplies the same arithmetic to author, reviewer and delivered report', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { createProject, checkpoint, contextFor, readJson } = await import('../skills/researchgpt/scripts/lib/storage.mjs');
  const { finishProject } = await import('../skills/researchgpt/scripts/lib/render.mjs');
  const sample = JSON.parse(await readFile(new URL('../skills/researchgpt/assets/example.json', import.meta.url)));
  const parent = await mkdtemp(path.join(tmpdir(), 'researchgpt-precision-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dir = await createProject(sample.idea, { out: path.join(parent, 'paper') });
  await checkpoint(dir, 'sources', sample.sources);
  await checkpoint(dir, 'outline', { ...sample.outline, precisionPlan: plan });
  const author = await contextFor(dir, 'paper');
  await checkpoint(dir, 'paper', sample.paper);
  const reviewer = await contextFor(dir, 'review');
  assert.deepEqual(author.precisionCheck, reviewer.precisionCheck);
  await checkpoint(dir, 'review', sample.review);
  await finishProject(dir);
  const report = await readJson(path.join(dir, 'evidence-report.json'));
  assert.deepEqual(report.precisionPlan, plan);
  assert.deepEqual(report.precisionCheck, author.precisionCheck);
});
