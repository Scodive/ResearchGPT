import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { runProcess } from './agent.mjs';
import { atomic } from './storage.mjs';
import { recordCompiledPdf } from './pdf-receipt.mjs';
import { renderProject, exportProject } from './render.mjs';

export async function checkLocalImage(image) {
  if (!image || !/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,240}$/.test(image)) throw new Error('Choose an already-installed trusted Docker image with --image; no image is pulled automatically');
  await runProcess('docker', ['image', 'inspect', image], { timeoutMs: 10000 });
}

export async function compileProject(dir, image) {
  await checkLocalImage(image);
  const p = await renderProject(dir), temp = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-tex-'));
  const container = `researchgpt-tex-${randomUUID()}`;
  try {
    const input = path.join(temp, 'input'), output = path.join(temp, 'output');
    await fs.mkdir(input); await fs.mkdir(output, { mode: 0o777 }); await fs.chmod(output, 0o777);
    for (const name of ['main.tex', 'references.bib']) await fs.copyFile(path.join(p.dir, name), path.join(input, name));
    await fs.chmod(input, 0o755);
    for (const name of ['main.tex', 'references.bib']) await fs.chmod(path.join(input, name), 0o644);
    const args = ['run', '--name', container, '--rm', '--pull=never', '--network=none', '--read-only', '--user=65534:65534', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=64', '--memory=512m', '--cpus=1', '--tmpfs=/tmp:rw,noexec,nosuid,size=128m', '--mount', `type=bind,src=${input},dst=/work,readonly`, '--mount', `type=bind,src=${output},dst=/out`, '--workdir=/work', image, 'latexmk', '-xelatex', '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', '-outdir=/out', '-latexoption=-no-shell-escape', 'main.tex'];
    await runProcess('docker', args, { timeoutMs: 120000 });
    const pdf = path.join(output, 'main.pdf'), stat = await fs.lstat(pdf);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024) throw new Error('Unsafe or oversized PDF output');
    const log = await fs.readFile(path.join(output, 'main.log'), 'utf8');
    if (/undefined citations|Citation .+ undefined|undefined references|LaTeX Warning:.*undefined/i.test(log)) throw new Error('PDF compiled with unresolved citations or references; editable sources were preserved');
    await atomic(path.join(p.dir, 'paper.pdf'), await fs.readFile(pdf));
    await recordCompiledPdf(p.dir, 'compiled-in-isolated-container', image);
    await exportProject(p.dir);
    return { pdf: path.join(p.dir, 'paper.pdf'), image, unresolvedCitations: false };
  } finally {
    // A killed docker client does not imply that its container stopped.
    await runProcess('docker', ['rm', '--force', container], { timeoutMs: 10000 }).catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
}
