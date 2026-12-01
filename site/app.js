const idea = document.getElementById('idea');
const entry = document.getElementById('entry');
const agent = document.getElementById('agent');
const language = document.getElementById('language');
const shell = document.getElementById('shell');
const command = document.getElementById('command');
const button = document.getElementById('copy-command');
const status = document.getElementById('copy-status');
const draftStatus = document.getElementById('draft-status');
const draftKey = 'researchgpt-new-research-v2';
const quote = value => shell.value === 'powershell' ? "'" + value.replace(/'/g, "''") + "'" : "'" + value.replace(/'/g, "'\"'\"'") + "'";
const local = document.documentElement.dataset.local === 'true';
if (local) entry.value = 'api';
let savingEnabled = true;
try {
  const saved = JSON.parse(localStorage.getItem(draftKey) || 'null');
  if (saved && typeof saved.idea === 'string') {
    idea.value = saved.idea.slice(0, 20000);
    for (const [key, input, allowed] of [['entry', entry, ['api','cli','skill']], ['agent', agent, ['codex','dsh']], ['language', language, ['english','chinese']], ['shell', shell, ['posix','powershell']]]) if (allowed.includes(saved[key])) input.value = saved[key];
  }
} catch { savingEnabled = false; }
function update(save = true) {
  const text = idea.value.trim();
  const skill = entry.value === 'skill';
  const api = entry.value === 'api';
  document.getElementById('agent-option').hidden = api;
  document.getElementById('api-fields').hidden = !(local && api);
  document.querySelector('.command-panel').hidden = local && api;
  document.getElementById('clear-draft').hidden = !idea.value;
  shell.hidden = skill || api;
  document.getElementById('command-label').textContent = skill ? 'Skill 请求' : api ? '启动本机工作台' : '终端命令';
  const invocation = agent.value === 'dsh' ? '请使用 researchgpt 技能：' : '$researchgpt ';
  command.textContent = api ? 'researchgpt serve' : skill ? `${invocation}${text || '你的研究 idea'}。${language.value === 'chinese' ? '请用中文撰写论文。' : 'Please write the manuscript in English.'}` : `researchgpt ${quote(text || '你的研究 idea')} --agent ${agent.value} --language ${language.value}`;
  button.disabled = !api && !text;
  button.textContent = skill ? '复制技能请求' : '复制命令';
  document.getElementById('character-count').textContent = `${idea.value.length.toLocaleString()} / 20,000`;
  status.textContent = '';
  draftStatus.textContent = savingEnabled && idea.value ? '本机草稿' : '';
  if (savingEnabled && save) {
    try { localStorage.setItem(draftKey, JSON.stringify({ idea: idea.value, entry: entry.value, agent: agent.value, language: language.value, shell: shell.value })); }
    catch { savingEnabled = false; draftStatus.textContent = '浏览器存储不可用，输入不会被保存。'; }
  }
}
for (const input of [idea, entry, agent, language, shell]) input.addEventListener(input === idea ? 'input' : 'change', () => update());
button.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(command.textContent); status.textContent = '已复制'; }
  catch { const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(command); selection.removeAllRanges(); selection.addRange(range); status.textContent = '命令已选中，请手动复制。'; }
});
document.getElementById('clear-draft').addEventListener('click', () => {
  try { localStorage.removeItem(draftKey); } catch {}
  idea.value = ''; update(false); draftStatus.textContent = '草稿已清除';
});
update(false);
if (!savingEnabled) draftStatus.textContent = '浏览器存储不可用，输入不会被保存。';
