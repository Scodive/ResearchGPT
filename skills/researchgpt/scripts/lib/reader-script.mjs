// This function runs inside the exported HTML and uses only browser APIs.
function initializeReader(project) {
  const byId = id => document.getElementById(id);
  const t = (en, zh) => project.paper.language === 'chinese' ? zh : en;
  const notify = text => { byId('notification').textContent = text; };
  const notesKey = 'researchgpt-notes:' + project.id;
  const editsKey = 'researchgpt-edits:' + project.id;
  const working = structuredClone(project.paper);
  const paragraphs = new Map(working.sections.flatMap(s => s.paragraphs.map(p => [p.id, p])));
  const originals = new Map([...paragraphs].map(([id, p]) => [id, p.text]));
  const changed = new Set();
  const invalid = new Set();

  function readSaved(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '{}');
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      notify(t('Browser storage is unavailable. Download your changes before closing.', '浏览器存储不可用，请在关闭页面前下载修改。'));
    }
    return {};
  }
  const notes = readSaved(notesKey);
  const edits = readSaved(editsKey);

  function download(name, data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function applyEdit(input) {
    const id = input.dataset.editParagraph;
    const text = input.value;
    paragraphs.get(id).text = text;
    document.querySelector('[data-prose="' + id + '"]').textContent = text;
    if (text === originals.get(id)) changed.delete(id);
    else changed.add(id);
    if (text.trim()) invalid.delete(id);
    else invalid.add(id);
    input.setAttribute('aria-invalid', String(invalid.has(id)));
    byId('download-paper').disabled = !changed.size || Boolean(invalid.size);
  }
  for (const input of document.querySelectorAll('[data-edit-paragraph]')) {
    const id = input.dataset.editParagraph;
    const saved = edits[id];
    input.maxLength = 100000;
    if (saved?.baseText === originals.get(id) && typeof saved.text === 'string' && saved.text.length <= input.maxLength) {
      input.value = saved.text;
      applyEdit(input);
    }
    input.addEventListener('input', () => {
      applyEdit(input);
      if (changed.has(id)) edits[id] = { baseText: originals.get(id), text: input.value };
      else delete edits[id];
      try {
        localStorage.setItem(editsKey, JSON.stringify(edits));
        notify(invalid.size
          ? t('A paragraph is empty. Add its text before downloading the manuscript.', '有段落为空，请补上正文再下载修改稿。')
          : t('Draft saved locally.', '本机草稿已保存。'));
      } catch {
        notify(t('Browser storage is unavailable. Download your changes before closing.', '浏览器存储不可用，请在关闭页面前下载修改。'));
      }
    });
  }
  if (Object.entries(edits).some(([id, saved]) => !originals.has(id) || saved?.baseText !== originals.get(id))) {
    notify(t('The source changed. Download revision notes to recover conflicting edits.', '源稿已变更。可下载修改意见，取回与新版冲突的旧修改。'));
  }

  function mode(edit) {
    for (const el of document.querySelectorAll('.paragraph-editor,.revision-tools,#save-notes,#download-paper')) el.hidden = !edit;
    for (const el of document.querySelectorAll('.paragraph-text')) el.hidden = edit;
    byId('read-mode').setAttribute('aria-pressed', String(!edit));
    byId('edit-mode').setAttribute('aria-pressed', String(edit));
  }
  byId('read-mode').addEventListener('click', () => mode(false));
  byId('edit-mode').addEventListener('click', () => mode(true));
  byId('download-paper').addEventListener('click', () => download('paper.json', working));
  byId('print').addEventListener('click', () => window.print());
  byId('save-notes').addEventListener('click', () => download('revision-notes.json', {
    projectId: project.id, title: project.title, notes, paragraphEdits: edits
  }));

  for (const input of document.querySelectorAll('[data-section]')) {
    input.value = typeof notes[input.dataset.section] === 'string' ? notes[input.dataset.section] : '';
    input.addEventListener('input', () => {
      notes[input.dataset.section] = input.value;
      try { localStorage.setItem(notesKey, JSON.stringify(notes)); }
      catch { notify(t('Download revision notes to keep your comments.', '请下载修改意见以保留批注。')); }
    });
  }
  for (const button of document.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', async () => {
      const section = button.dataset.copy;
      const instruction = t('Use ResearchGPT to revise section ' + section + ' of ' + project.title,
        '请用 ResearchGPT 修改《' + project.title + '》中的 ' + section + ' 一节');
      try {
        await navigator.clipboard.writeText(instruction + '\n' + (notes[section] || ''));
        notify(t('Revision request copied. Paste it into your agent.', '已复制修改请求，可粘贴到 Agent 会话。'));
      } catch {
        notify(t('Clipboard unavailable. Download the revision notes instead.', '剪贴板不可用，可下载修改意见。'));
      }
    });
  }
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        for (const link of document.querySelectorAll('nav a')) {
          if (link.hash === '#' + entry.target.id) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        }
      }
    }, { rootMargin: '-10% 0px -70% 0px' });
    for (const section of document.querySelectorAll('article>section')) observer.observe(section);
  }
}

export function readerScript(project) {
  const payload = JSON.stringify(project).replace(/</g, '\\u003c');
  return '(' + initializeReader.toString() + ')(' + payload + ');';
}
