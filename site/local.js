'use strict';
(() => {
  const el = id => document.getElementById(id);
  const key = el('key'), start = el('run'), panel = el('job-panel'), actions = el('job-actions');
  const stages = { sources: '检索', outline: '提纲', paper: '正文', review: '核查' };
  const states = { pending: '待处理', running: '进行中', succeeded: '完成', failed: '失败', cancelled: '中断' };
  document.querySelector('[href="researchgpt-plugin.zip"]').hidden = true;
  let job, busy = false, polling;
  function ready() {
    start.disabled = busy || job?.status === 'running' || !el('idea').value.trim() || !key.value.trim();
    const retry = el('retry');
    if (retry) retry.disabled = busy || !key.value.trim();
  }
  for (const id of ['key', 'idea']) el(id).addEventListener('input', ready);
  document.addEventListener('click', ready);
  function show(message) { panel.hidden = false; el('job-status').textContent = message; }
  function draw() {
    if (!job) return;
    show(job.status === 'completed' ? '论文已生成。' : job.status === 'failed' ? job.error || '任务失败，已保留检查点。' : '生成中…');
    el('job-dir').textContent = job.directory;
    const list = el('job-stages');
    list.replaceChildren();
    for (const [id, name] of Object.entries(stages)) {
      const item = document.createElement('li');
      const state = job.stages[id];
      item.dataset.state = state; item.textContent = name + ' · ' + (states[state] || state);
      list.append(item);
    }
    actions.replaceChildren();
    if (job.status === 'completed') {
      for (const [file, title] of [['paper.html','阅读论文'],['paper.zip','下载工程包']]) {
        const link = document.createElement('a');
        link.className = 'button'; link.href = '/runs/' + job.id + '/' + file; link.textContent = title;
        actions.append(link);
      }
    } else if (job.status === 'failed') {
      const retry = document.createElement('button');
      retry.id = 'retry'; retry.className = 'button'; retry.textContent = '继续上次任务';
      retry.addEventListener('click', () => submit(job.id)); actions.append(retry);
    }
  }
  async function refresh() {
    clearTimeout(polling);
    try {
      const response = await fetch('/api/current');
      if (!response.ok) throw Error();
      job = await response.json(); draw(); ready();
      if (job?.status === 'running') polling = setTimeout(refresh, 1500);
    } catch { show('本机工作台连接中断。请检查终端，连接恢复后刷新此页查看。'); }
  }
  async function submit(retry) {
    if (busy || !key.value.trim()) return;
    busy = true; ready(); show('正在创建任务…');
    try {
      const response = await fetch('/api/jobs', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ResearchGPT-Client': 'workspace' },
        body: JSON.stringify({ provider: el('provider').value, model: el('model').value, apiKey: key.value,
          language: el('language').value, idea: el('idea').value, retry })
      });
      const value = await response.json();
      if (!response.ok) throw Error(value.error);
      key.value = ''; await refresh();
    } catch (error) { show(error.message || '提交失败，请检查本机工作台。'); }
    finally { busy = false; ready(); }
  }
  start.addEventListener('click', () => submit(undefined));
  refresh();
})();
