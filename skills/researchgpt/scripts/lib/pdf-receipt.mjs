import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { optional, writeJson, stamp } from './storage.mjs';

const methods = new Set(['compiled-in-isolated-container', 'verified-local-build']);
const files = ['main.tex', 'references.bib', 'paper.pdf'];

async function digests(dir) {
  const values = {};
  for (const name of files) {
    const file = path.join(dir, name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error('Invalid compiled artifact: ' + name);
    const content = await fs.readFile(file);
    if (name === 'paper.pdf' && content.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF header.');
    values[name] = createHash('sha256').update(content).digest('hex');
  }
  return values;
}

export async function recordCompiledPdf(dir, method, image) {
  if (!methods.has(method)) throw new Error('Unknown PDF compilation method');
  const receipt = { method, compiledAt: stamp(), ...(image && { image }), sha256: await digests(dir) };
  await writeJson(path.join(dir, '.researchgpt/pdf.json'), receipt);
}

export async function pdfStatus(dir) {
  const receipt = await optional(path.join(dir, '.researchgpt/pdf.json'));
  if (!receipt) return { status: 'not-compiled' };
  if (methods.has(receipt.method) && receipt.sha256) {
    try {
      const current = await digests(dir);
      if (files.every(name => current[name] === receipt.sha256[name])) return { status: receipt.method, receipt };
    } catch (error) {
      if (error.code === 'ENOENT') return { status: 'not-compiled' };
      if (error.code) throw error;
    }
  }
  return { status: 'stale-pdf' };
}
