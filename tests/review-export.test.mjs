import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProject } from '../skills/researchgpt/scripts/lib/storage.mjs';
import { runWorkflow } from '../skills/researchgpt/scripts/lib/workflow.mjs';

const fixture = JSON.parse(await readFile(new URL('../skills/researchgpt/assets/example.json', import.meta.url)));

test('standalone manuscripts include reviewed risks, with localized headings and a deduplicated appendix', async t => {
  const temp = await mkdtemp(path.join(tmpdir(), 'researchgpt-review-export-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dir = await createProject('验证审稿意见能否随论文交付', { language: 'chinese', out: path.join(temp, 'paper') });
  const data = structuredClone(fixture);
  data.paper.language = 'chinese';
  data.paper.status = 'empirical-draft';
  data.paper.limitations = ['跨领域的可迁移性仍待验证。'];
  data.paper.sections[0].paragraphs[0].text += ' [方法第三节](https://arxiv.org/html/2606.19714v1#methods)';
  data.paper.sections[0].paragraphs[0].evidenceIds = ['observed'];
  const evidence = { schemaVersion: 1, items: [{ id: 'observed', value: '80%', description: '观测值', source: '冻结的校准记录' }] };
  await writeFile(path.join(dir, 'evidence.json'), JSON.stringify(evidence));
  data.review.paper = structuredClone(data.paper);
  data.review.issues = [{ severity: 'warning', sectionId: null, message: '1% 界限缺少样本量论证。' }];
  data.review.limitations = ['1%  界限缺少样本量论证。', '仅核对了已登记的摘要。'];
  data.sources.limitations = ['下载服务返回重定向。'];
  await runWorkflow(dir, { invoke: async (_, stage) => data[stage] });
  const read = filename => readFile(path.join(dir, filename), 'utf8');
  const md = await read('paper.md');
  assert.match(md, /## 摘要/);
  assert.match(md, /## 参考文献/);
  assert.match(md, /## 证据与局限/);
  assert.doesNotMatch(md, /^## (Abstract|References|Evidence and limitations)$/m);
  for (const output of [md, await read('main.tex'), (await read('paper.html')).split('<script>')[0]]) {
    assert.equal(output.split('界限缺少样本量论证。').length - 1, 1);
    assert.match(output, /仅核对了已登记的摘要/);
    assert.match(output, /冻结的校准记录/);
    assert.doesNotMatch(output, /下载服务返回重定向/);
  }
  assert.ok((await read('paper.html')).includes('href="https://arxiv.org/html/2606.19714v1#methods"'));
  assert.ok((await read('main.tex')).includes('\\href{https://arxiv.org/html/2606.19714v1\\#methods}{方法第三节}'));
  assert.match(await read('main.tex'), /1\\% 界限/);
  assert.match(await read('evidence-report.json'), /下载服务返回重定向/);
});
