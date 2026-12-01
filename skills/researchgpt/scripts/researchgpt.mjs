#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schemas, STAGES, VERSION, validateStage } from './lib/schema.mjs';
import { checkpoint, contextFor, createProject, loadProject, withLock } from './lib/storage.mjs';
import { promptFor, runProcess } from './lib/agent.mjs';
import { runWorkflow, reviseProject, restoreProject, historyProject } from './lib/workflow.mjs';
import { renderProject, exportProject, finishProject, validatedArtifacts } from './lib/render.mjs';
import { installSkill } from './lib/install.mjs';
import { compileProject } from './lib/compile.mjs';
import { resolveApiConfig } from './lib/api.mjs';
import { createExampleProject } from './lib/example.mjs';

const HELP = `ResearchGPT ${VERSION} — one idea → an evidence-linked paper, with your own agent.

  researchgpt "your idea" [--agent codex|dsh|api] [--language english|chinese] [--out DIR]
  researchgpt run "your idea" [--evidence FILE] [--timeout SECONDS] [--image LOCAL_IMAGE]
  researchgpt resume DIR [--from sources|outline|paper|review] [--agent codex|dsh|api]
  researchgpt serve [--out DIR] [--port PORT]  Start the local browser workspace
  researchgpt status DIR
  researchgpt init "idea" [--out DIR] [--max-sources N]          Create a workspace for an in-session skill
  researchgpt prompt DIR --stage STAGE         Stage instructions and data contract
  researchgpt schema --stage STAGE             Print a JSON schema
  researchgpt checkpoint DIR --stage STAGE     Validate and save a host-authored stage
  researchgpt finish DIR                      Validate, render and export paper.zip
  researchgpt validate|render|export DIR
  researchgpt revise DIR --section ID --instruction "change requested"
  researchgpt history DIR
  researchgpt restore DIR --snapshot ID
  researchgpt compile DIR --image IMAGE       Optional isolated Docker PDF compilation
  researchgpt install [--target shared|codex|dsh] [--scope project|user] [--out DIR]
  researchgpt doctor                         Check host CLIs and local API configuration
  researchgpt demo [--out DIR]                Render a labelled offline example

Node 20.11+. Sign into your selected host CLI, or use --agent api with OPENAI_API_KEY
or DEEPSEEK_API_KEY. For other compatible endpoints set RESEARCHGPT_BASE_URL,
RESEARCHGPT_MODEL and RESEARCHGPT_API_KEY. The API route queries Crossref for literature.
Use --max-sources N on run or init to set the workspace literature budget.
Ctrl-C cancels a run; resume reuses successful checkpoints. PDF compilation is optional.
`;
const commands = new Set(['run', 'resume', 'serve', 'status', 'init', 'prompt', 'schema', 'checkpoint', 'finish', 'validate', 'render', 'export', 'revise', 'history', 'restore', 'compile', 'install', 'doctor', 'demo']);
const flags = new Set(['agent', 'language', 'out', 'evidence', 'timeout', 'from', 'stage', 'section', 'instruction', 'snapshot', 'image', 'target', 'scope', 'port', 'max-sources']);
function parse(argv) {
  const options = {}, positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (!flags.has(key)) throw new Error(`Unknown option ${arg}`);
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${arg} requires a value`);
      if (key in options) throw new Error(`Duplicate option ${arg}`);
      options[key] = argv[++i];
    } else positional.push(arg);
  }
  const command = commands.has(positional[0]) ? positional.shift() : 'run';
  return { command, options, positional };
}
const print = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n');
async function demo(options) {
  const dir = await createExampleProject(options.out);
  return { project: dir, preview: path.join(dir, 'paper.html'), bundle: path.join(dir, 'paper.zip'), demo: true, modelCalled: false, exampleOrigin: 'codex' };
}
export async function main(argv = process.argv.slice(2)) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) { process.stdout.write(HELP); return; }
  if (argv.includes('--version') || argv.includes('-V')) { process.stdout.write(VERSION + '\n'); return; }
  const { command, options, positional } = parse(argv);
  const subject = positional.join(' ');
  if (options['max-sources'] !== undefined && !['run', 'init'].includes(command)) throw new Error('--max-sources is set when a workspace is created (run or init).');
  const stage = options.stage;
  if (['schema', 'prompt', 'checkpoint'].includes(command) && !STAGES.includes(stage)) throw new Error('--stage must be sources, outline, paper or review');
  if (command === 'schema') { print(schemas[stage]); return; }
  if (command === 'install') { print(await installSkill(options)); return; }
  if (command === 'demo') { print(await demo(options)); return; }
  if (command === 'serve') {
    if (subject || (options.port !== undefined && (!/^\d+$/.test(options.port) || Number(options.port) > 65535))) throw new Error('Use serve [--out DIR] [--port 0–65535].');
    const { startLocalServer } = await import('./lib/local-server.mjs');
    const { url } = await startLocalServer({ out: options.out, port: options.port === undefined ? undefined : Number(options.port) });
    process.stdout.write(`ResearchGPT workspace: ${url}\n`);
    return;
  }
  if (command === 'doctor') {
    const result = { version: VERSION, node: process.version, apiKeyRequired: false, agents: {} };
    try { const config = resolveApiConfig(); result.agents.api = { configured: true, model: config.model, checked: 'local configuration only' }; }
    catch (error) { result.agents.api = { configured: false, message: error.message }; }
    for (const agent of ['codex', 'dsh']) {
      try { const probe = await runProcess(agent, ['--version'], { timeoutMs: 5000 }); result.agents[agent] = { installed: true, version: probe.stdout.trim() }; }
      catch { result.agents[agent] = { installed: false }; }
    }
    print(result); return;
  }
  if (!subject) throw new Error(`Provide ${['run', 'init'].includes(command) ? 'an idea' : 'a workspace directory'}; see --help`);
  if (['run', 'init'].includes(command)) {
    if (command === 'run' && options.agent === 'api') resolveApiConfig();
    const dir = await createProject(subject, options);
    if (command === 'init') { print({ project: dir, next: 'Use prompt and checkpoint for each stage, then finish.' }); return; }
    process.stderr.write(`Workspace: ${dir}\n`);
    await runWorkflow(dir, { ...options, notify: text => process.stderr.write(text + '\n') });
    print({ project: dir, status: 'completed', preview: path.join(dir, 'paper.html'), bundle: path.join(dir, 'paper.zip'), pdf: options.image ? path.join(dir, 'paper.pdf') : 'not-compiled' }); return;
  }
  const project = await loadProject(subject);
  if (command === 'status') { print({ project: project.dir, title: project.brief.idea, ...project.state }); return; }
  if (command === 'prompt') { process.stdout.write(promptFor(stage, await contextFor(project.dir, stage))); return; }
  if (command === 'history') { print(await historyProject(project.dir)); return; }
  if (command === 'resume') {
    await runWorkflow(project.dir, { ...options, notify: text => process.stderr.write(text + '\n') });
    print({ project: project.dir, status: 'completed', preview: path.join(project.dir, 'paper.html'), bundle: path.join(project.dir, 'paper.zip'), ...(options.image && { pdf: path.join(project.dir, 'paper.pdf') }) }); return;
  }
  await withLock(project.dir, async () => {
    if (command === 'checkpoint') { await checkpoint(project.dir, stage); print({ stage, status: 'succeeded' }); }
    else if (command === 'validate') { await validatedArtifacts(project.dir); print({ structure: 'passed', scientificCorrectness: 'not-independently-verified' }); }
    else if (command === 'render') { await renderProject(project.dir); print({ preview: path.join(project.dir, 'paper.html') }); }
    else if (command === 'export') { await exportProject(project.dir); print({ bundle: path.join(project.dir, 'paper.zip') }); }
    else if (command === 'finish') { await finishProject(project.dir); print({ status: 'completed', preview: path.join(project.dir, 'paper.html'), bundle: path.join(project.dir, 'paper.zip') }); }
    else if (command === 'revise') print(await reviseProject(project.dir, options.section, options.instruction));
    else if (command === 'restore') print(await restoreProject(project.dir, options.snapshot));
    else if (command === 'compile') print(await compileProject(project.dir, options.image));
    else throw new Error(`Unknown command: ${command}`);
  });
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { process.stderr.write(`ResearchGPT: ${error.message}\n`); process.exitCode = error.code === 'CANCELLED' ? 130 : 1; });
