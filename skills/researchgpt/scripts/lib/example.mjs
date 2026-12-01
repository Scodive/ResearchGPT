import { fileURLToPath } from 'node:url';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, createProject, checkpoint } from './storage.mjs';
import { finishProject } from './render.mjs';
import { STAGES } from './schema.mjs';

// The CLI, local workbench and static site reproduce the same reviewed manuscript.
export async function createExampleProject(out) {
  const asset = fileURLToPath(new URL('../../assets/codex-example.json', import.meta.url));
  const example = await readJson(asset);
  const paper = example.review.paper;
  const dir = await createProject(example.idea, { out, language: paper.language, exampleOrigin: example.origin });
  for (const stage of STAGES) await checkpoint(dir, stage, stage === 'paper' ? paper : example[stage]);
  await fs.copyFile(new URL('../../assets/codex-example.pdf', import.meta.url), path.join(dir, 'paper.pdf'));
  await writeJson(path.join(dir, '.researchgpt/pdf.json'), example.pdf);
  await finishProject(dir);
  if (!(await readJson(path.join(dir, 'evidence-report.json'))).pdf) throw new Error('Bundled sample PDF does not match its source files.');
  return dir;
}
