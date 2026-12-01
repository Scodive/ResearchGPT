import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createProject, loadProject, optional, writeJson } from './storage.mjs';
import { createExampleProject } from './example.mjs';
import { pdfStatus } from './pdf-receipt.mjs';
import { runWorkflow } from './workflow.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const staticFiles = new Map([
  ['/', 'site/index.html'], ['/styles.css', 'site/styles.css'], ['/app.js', 'site/app.js'],
  ['/local.js', 'site/local.js'], ['/assets/researchgpt.svg', 'assets/researchgpt.svg'],
  ['/README.md', 'README.md'], ['/SECURITY.md', 'SECURITY.md'],
]);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.zip': 'application/zip', '.md': 'text/plain; charset=utf-8' };
const outputs = new Set(['paper.html', 'paper.zip', 'paper.md', 'paper.pdf']);
const fail = (code, message) => Object.assign(new Error(message), { status: code });

async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail(415, '需要 JSON 请求。');
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 100000) throw fail(413, '输入内容过长。');
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw fail(400, 'JSON 格式无效。'); }
}

export async function startLocalServer({ out = 'researchgpt-runs', port = 4317, run = runWorkflow } = {}) {
  port = Number(port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be between 0 and 65535');
  try { await fs.access(path.join(root, 'site/index.html')); }
  catch { throw new Error('The local workbench requires the complete ResearchGPT package. Run researchgpt serve from the CLI installation or repository checkout.'); }
  const jobs = new Map();
  const directory = path.resolve(out);
  let current, active = false, sample, sampleRoot, url;
  const controller = new AbortController();
  const pointer = path.join(directory, '.workbench-current.json');
  const saved = await optional(pointer);
  if (typeof saved?.id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(saved.id)) {
    const dir = path.join(directory, saved.id);
    try {
      if ((await fs.lstat(dir)).isDirectory()) {
        const { state, brief } = await loadProject(dir);
        if (brief.id === saved.projectId) {
          current = { id: saved.id, dir, status: state.status === 'completed' ? 'completed' : 'failed' };
          if (current.status === 'failed') current.error = '上次任务尚未完成。填写密钥可从已保存的阶段继续。';
          jobs.set(saved.id, current);
        }
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  async function example() {
    sampleRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-example-'));
    return createExampleProject(path.join(sampleRoot, 'example'));
  }
  async function status(job) {
    if (!job) return null;
    const { state } = await loadProject(job.dir);
    return { id: job.id, directory: job.dir, status: job.status,
      stages: Object.fromEntries(Object.entries(state.stages).map(([k, v]) => [k, v.status])),
      error: job.error };
  }

  const server = http.createServer(async (req, res) => {
    const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    try {
      if (!url || req.headers.host !== new URL(url).host) throw fail(403, '仅允许本机工作台访问。');
      if (req.headers.origin && req.headers.origin !== url) throw fail(403, '来源不匹配。');
      const route = req.url;
      if (req.method === 'POST' && route === '/api/jobs') {
        if (req.headers.origin !== url || req.headers['x-researchgpt-client'] !== 'workspace') throw fail(403, '请从本机工作台提交。');
        const data = await body(req);
        if (!data || !['openai', 'deepseek'].includes(data.provider) || typeof data.apiKey !== 'string' || !data.apiKey.trim() || data.apiKey.length > 4096)
          throw fail(400, '请选择服务商并填写有效的 API Key。');
        if (data.model !== undefined && (typeof data.model !== 'string' || data.model.length > 200)) throw fail(400, '模型名称无效。');
        if (!data.retry && (!['english', 'chinese'].includes(data.language) || typeof data.idea !== 'string' || !data.idea.trim() || data.idea.length > 20000)) throw fail(400, '请填写研究想法并选择论文语言。');
        if (active) throw fail(409, '当前已有任务在运行。');
        const retry = data.retry ? jobs.get(data.retry) : null;
        if (data.retry && retry?.status !== 'failed') throw fail(400, '只能继续失败的任务。');
        active = true;
        let job;
        try {
          const id = retry?.id || randomUUID();
          const dir = retry?.dir || await createProject(data.idea, { out: path.join(directory, id), language: data.language });
          const { brief } = await loadProject(dir);
          await writeJson(pointer, { id, projectId: brief.id });
          job = { id, dir, status: 'running' };
          jobs.set(id, job);
          current = job;
        } catch (error) { active = false; throw error; }
        const api = { provider: data.provider, apiKey: data.apiKey.trim(), model: data.model?.trim() || undefined };
        Promise.resolve().then(() => run(job.dir, { agent: 'api', api, signal: controller.signal }))
          .then(() => { job.status = 'completed'; })
          .catch(error => {
            job.status = 'failed';
            job.error = String(error.message || '运行失败。').replaceAll(api.apiKey, '[redacted]').split('\n')[0].slice(0, 600);
          }).finally(() => { active = false; });
        return json(202, { id: job.id });
      }
      if (req.method !== 'GET') throw fail(405, '请求方式不支持。');
      if (route === '/api/current') return json(200, await status(current));
      let file;
      if (staticFiles.has(route)) file = path.join(root, staticFiles.get(route));
      else {
        const match = /^\/(example|runs\/([a-f0-9-]{36}))\/([a-z]+\.[a-z]+)$/.exec(route);
        if (!match || !outputs.has(match[3])) throw fail(404, '文件不存在。');
        const job = jobs.get(match[2]);
        const dir = match[1] === 'example' ? await (sample ||= example()) : job?.status === 'completed' && job.dir;
        if (!dir) throw fail(404, '论文尚未就绪。');
        if (match[3] === 'paper.pdf' && !(await pdfStatus(dir)).receipt) throw fail(404, '当前稿件尚无已核验的 PDF。');
        file = path.join(dir, match[3]);
        if (await fs.realpath(file) !== path.join(await fs.realpath(dir), match[3])) throw fail(404, '文件不可用。');
      }
      let bytes = await fs.readFile(file);
      if (route === '/') bytes = bytes.toString().replace('<html lang=', '<html data-local="true" lang=')
        .replace("connect-src 'none'", "connect-src 'self'").replace('</head>', '<script src="local.js" defer></script></head>');
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(bytes);
    } catch (error) { json(error.status || 500, { error: error.status ? error.message : '读取或写入本机工作区失败，请检查终端及输出目录。' }); }
  });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error('Port ' + port + ' is in use. Reopen the existing workbench or run researchgpt serve --port 0 for a separate browser workspace.');
    throw error;
  }
  url = 'http://127.0.0.1:' + server.address().port;
  server.once('close', () => { controller.abort(); if (sampleRoot) fs.rm(sampleRoot, { recursive: true, force: true }).catch(() => {}); });
  return { server, url };
}
