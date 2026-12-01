# ResearchGPT 2

输入一个研究想法，生成带有文献来源、方法、评估方案和局限的可编辑论文初稿。可以在本机网页填入自己的模型 API Key，也可以直接使用已登录的 Codex 或 DeepSeek Harness。只有想法时交付研究提案，提供测量记录后可生成实证初稿。

[中文提案样稿 PDF](skills/researchgpt/assets/citation-audit-zh.pdf) · [英文长稿 PDF](skills/researchgpt/assets/codex-example.pdf)

## 快速开始

需要 Node.js 20.11 或更新版本。在本仓库或解压后的插件包中运行：

```sh
npm run serve
```

打开终端打印的本机地址，输入 idea，选择 OpenAI 或 DeepSeek，填写该服务的 API Key，然后点击生成。也可以填写账户可访问的模型名称。页面会显示实际阶段、工作目录和完成后的论文入口。模型费用由你选择的服务商按账户计收。

密钥随本次请求交给仅监听回环地址的本地进程。模型服务商接收生成所需的研究内容，Crossref 接收模型提取的检索词。密钥不进入项目、浏览器本地存储或导出包。API 模式检索 DOI、题录及可用摘要，阅读范围会写入证据报告。[Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)

### 从终端生成

```sh
npm install -g .
researchgpt doctor
researchgpt "固定计算预算下，如何核查生成论文的引用？" --agent api --language chinese
```

在启动 CLI 的终端设置相应变量。网页表单里的密钥仅用于那次网页任务。

| 使用方式 | CLI 环境变量 |
| --- | --- |
| OpenAI | `OPENAI_API_KEY` |
| DeepSeek | `DEEPSEEK_API_KEY` |
| 兼容 Chat Completions 的端点 | `RESEARCHGPT_BASE_URL`、`RESEARCHGPT_API_KEY`、`RESEARCHGPT_MODEL` |

`RESEARCHGPT_MODEL` 也可覆盖预设模型。两个服务商的密钥同时存在时，用 `RESEARCHGPT_BASE_URL` 指定服务商。自定义端点需要支持 JSON 对象输出和足够的上下文长度。

### 使用已有 Agent

```sh
researchgpt "固定计算预算下，如何核查生成论文的引用？" --agent codex
researchgpt "小样本时间序列异常检测方法与实验设计" --agent dsh --language chinese
```

这两个入口使用宿主的登录状态、模型和研究工具。默认论文语言为 English。CLI 工作区位于 `researchgpt-runs/`，也可用 `--out` 指定新的目录。以上命令均可从当前源码或本地包运行。

## 安装为 Skill / 插件

从源码或解压后的插件包目录运行：

```sh
# 当前项目 .agents/skills/researchgpt，供 Codex 与 DSH 发现
node skills/researchgpt/scripts/researchgpt.mjs install --target shared

# DSH 专用项目目录 .dsh/skills/researchgpt
node skills/researchgpt/scripts/researchgpt.mjs install --target dsh

# 显式选择用户级安装，跨项目使用
node skills/researchgpt/scripts/researchgpt.mjs install --target shared --scope user
```

安装器仅复制技能，不写模型配置、凭据或宿主权限；遇到不同版本/用户修改会拒绝覆盖。备份原目录后再更新，或指定新的 `--out`。复制相同内容是幂等操作。

Codex 中输入：

```text
$researchgpt 帮我把“让研究代理的论文结论可追溯到证据”写成一篇英文论文初稿。
```

DSH 中让 Agent 使用 `researchgpt` 技能完成同样任务。标准技能发现规则及原生调用语法以所装宿主版本为准。

`npm run build` 生成 `dist/researchgpt-plugin.zip`，内含 `.codex-plugin/plugin.json`、自包含技能与 CLI，可用于支持本地插件包的宿主入口。**该包尚未提交任何插件市场，未宣称通过市场审核。** DSH 使用标准 Skill 安装；本项目不伪装成 Cordis 服务插件。

## 一键流程与产物

短提案默认最多保留 3 个来源，宿主收到最多 6 次检索或查阅的提示。可在 `run` 或 `init` 使用 `--max-sources N` 覆盖并保存来源预算。API 入口限制 Crossref 返回的候选数量，Codex、DSH 和 Skill 通过阶段提示控制检索。审稿复用来源记录，对影响判断的疑点重查已收录的原文。

四个真实阶段：`sources → outline → paper → review`。每阶段校验成功再保存，最后渲染打包。阶段最长默认 600 秒，用 `--timeout` 设置 1–7200 秒的单阶段截止时间。默认不自动重试付费生成，不提供虚构进度百分比或随机费用。

```text
brief.json                 不变的项目 ID、idea 与语言
evidence.json              用户提供的结果记录（默认空）
sources.json               来源、阅读范围、检索记录及缺口
outline.json               研究问题、贡献表述与章节 ID
paper.json                 逐段可编辑的论文源文件
review.json                审阅后的正文、问题与局限
.researchgpt/              检查点、私有运行日志与历史版本
```

`finish` 生成 `paper.html`、`paper.md`、`main.tex`、`references.bib`、`evidence-report.json`、`paper.zip`。工程包排除内部 Prompt、宿主诊断日志、账号配置。工程包包含输入 idea 与结构化证据，分享前可以先检查内容。

HTML 包含章节目录、可点击引用、分节批注、逐段编辑及打印入口。浏览器会保存草稿和批注。下载修改后的 `paper.json` 后，可让 Agent 核查修改并重新导出。公式在导出时排成浏览器原生 MathML。TeX 源码随工程包提供，遇到不支持的语法会在阅读页显示原式。离线转换使用随包附带的 MIT 许可 Temml。

只有 idea 时生成完整 **研究提案**：背景、相关工作、方法、计划评估、局限与结论，明确实验尚未运行。有数据时可提供结构化结果：

```json
{
  "schemaVersion": 1,
  "items": [{
    "id": "run-1",
    "description": "实际测量的内容",
    "source": "你的数据表或运行日志标识",
    "value": "你实际提供的结果"
  }]
}
```

```sh
researchgpt "你的 idea" --evidence ./results.json --agent codex
```

结果段落/结果表必须关联提供的证据 ID。结构校验能验证字段与引用关系，**不能独立证明实验正确、来源支持论断或 idea 具有新颖性**。用户提供的结果会如实标记；科学核查仍然必要。没有检索工具时必须记录限制，不能静默返回模拟论文。

### 研究设计与检索预算

比较性研究会提出同等数据和资源下的简单对照，并交代什么结果足以支持或推翻主张。对等权二元率，若已知设计分母，工作区根据每组起始数、测试比例和纳入比例计算一次判定改变多少个百分点。配对、聚类及抽样功效另需相应的变异信息。缺少依据时，稿件记录预试验需要测什么。影响结论的审稿警告随正文一起导出到 PDF、HTML 和 Markdown。

短稿默认最多保留 3 个来源。可在建项时用 `--max-sources N` 覆盖。以 3 条为上限时，Codex 和 DSH 的检索提示至多查找或打开 6 次，审稿只针对具体疑点复查已有来源。API 模式限制 Crossref 请求的候选数和最终留存数。

## 续跑、修改与版本

```sh
researchgpt status ./my-paper
researchgpt resume ./my-paper
researchgpt resume ./my-paper --from review
researchgpt revise ./my-paper --section method --instruction "明确基线和消融设计"
researchgpt resume ./my-paper --from paper
researchgpt history ./my-paper
researchgpt restore ./my-paper --snapshot 从history取得的快照ID
researchgpt finish ./my-paper
```

失败、超时或 Ctrl-C 后保留已保存成果。续跑检查输入/输出摘要，复用未改变的成功阶段。定点修改校验其他章节不变；恢复前备份当前内容。运行锁阻止两个进程同时覆盖项目。

在已有 Agent 会话使用技能时，宿主直接完成四阶段并调用离线助手 `init`、`prompt`、`checkpoint`、`finish`，不会递归启动另一个 Agent CLI。

## PDF 与 LaTeX

默认不在宿主机执行任意 LaTeX，也不承诺稿件已经编译为 PDF。可以在阅读页使用浏览器打印，或把工程包导入自己的可信 LaTeX 环境。

可选隔离编译需要已有 Docker，以及你选择的、已安装且提供 `latexmk` / `xelatex` 的可信镜像：

```sh
researchgpt run "你的研究想法" --agent api --image 你的本地镜像标签
researchgpt compile ./my-paper --image 你的本地镜像标签
```

不自动拉取镜像；使用无网络、只读根文件系统、非 root、禁用 shell escape、资源限制与临时目录。只挂载生成的 TeX/BibTeX；成功且无未解析引用后才替换 `paper.pdf`。导出时核对 TeX、BibTeX 和 PDF 的 SHA-256，一致的 PDF 会加入阅读页和工程包。中文模板使用 XeLaTeX / CTeX Fandol 字体，镜像需自带相应字体包。

## 开发与零模型演示

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run build
node skills/researchgpt/scripts/researchgpt.mjs demo
```

运行时 **零 npm 依赖**。`dist/` 是纯静态安装首页、可读演示和插件包，可放到静态托管；无需 Next.js 或服务器 API。本地工作台由 `npm run serve` 启动，静态站点提供阅读样例和安装入口。`demo` 和首页“查看样例”离线重建同一份经复审的真实 Codex 运行存档，包含 19 条文献记录。

测试涵盖失败续跑、检查点一致性、审阅阻断、章节约束、恢复、并发锁、超时、结果证据、HTML 转义和安装保护。CI 配置覆盖 Node 20/22/24、Linux/Windows；本地验证不代表远端 CI 已运行。真实模型质量、检索和 Docker 编译需要对应环境独立验证。

## 从 v1 迁移

网页直连模型、多套 API 和后端从 v2 工作树移除；历史代码保留在提交 `a7918e04ce0ea52a209ce37635254402dc94e060`。不重写 Git 历史，不自动修改用户数据。

旧浏览器计划可手工导出后交给 Skill 作为研究材料；没有可靠来源的结果仍视为未核实。此前公开的供应商密钥须由维护者在控制台撤销，删除代码不能使旧凭据失效。见 [SECURITY.md](SECURITY.md)。

## Compatibility sources

- [Codex local skills](https://learn.chatgpt.com/docs/build-skills) / [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode).
- [DSH skill discovery](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/skills.md) / [headless CLI](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cli-help.md).
- Checked against local Codex `0.166.0` help and DSH upstream docs on 2026-11-05. DSH is not installed locally; live DSH execution remains unverified.

## English

ResearchGPT 2 turns one idea into an editable manuscript. Run `npm run serve` for the local web workspace and enter your OpenAI or DeepSeek API key. The terminal equivalent is `researchgpt "your idea" --agent api` with your provider key in the environment. From this v2 checkout, run `npm install -g .`, then `researchgpt "your idea" --agent codex` or `--agent dsh`. Install the portable skill with `researchgpt install --target shared` and invoke it in your existing session. No ResearchGPT API key or hosted backend is required.

The workflow researches sources, creates an outline, drafts and reviews the manuscript, then exports a local HTML workspace, Markdown and a LaTeX/BibTeX project. Resumable checkpoints and section-scoped revisions preserve work. Without measurements, it produces a complete research proposal with explicitly unrun experiments. Result claims require supplied evidence; structural validation is not scientific verification. Host usage and billing follow your provider plan.

MIT · [Scodive/ResearchGPT](https://github.com/Scodive/ResearchGPT)
