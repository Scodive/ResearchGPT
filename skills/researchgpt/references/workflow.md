# Research and output contract

The CLI and in-session skill share four artifacts. `schema --stage <name>` prints the authoritative schema; `prompt <workspace> --stage <name>` adds the brief, existing stage outputs, evidence and revision request. Keep records concise enough to inspect. Each stage is checkpointed only after validation.

## Literature

`sources.json` records `sources`, `searchLog` and `limitations`. Each source has a stable ID, title, authors, year, public URL, optional DOI, `accessedAt`, a `readLevel` (`full-text`, `abstract`, `metadata`), and `notes` describing what was actually checked. Use real primary sources and retain conflicting evidence. `searchLog` records query, consulted URL and outcome; no access-bearing URLs, tokens or local credentials. Empty results are permitted only with an explicit limitation. Do not treat a source's existence as proof of the proposed idea's novelty.

## Outline

`outline.json` contains a title, research question, contribution framed as a proposal or measured finding, and stable section IDs. Include a related-work comparison grounded in the consulted sources. Use a planned-evaluation section when experiments have not been run. The output should be a complete narrative, not only a skeleton.

For a comparative study, explain which simple comparator could account for the claimed gain and how the study will match inputs, sampling opportunities and resource limits. State the unit of analysis and population behind each primary rate. Where a planned unweighted binary rate has a supported per-arm pool and inclusion fractions, `precisionPlan` supplies the inputs to the deterministic `precisionCheck` in the paper and review context. For example, 600 planned groups × 20% held out × 50% retained gives a nominal denominator of 60 groups. Changing one outcome at a fixed denominator would move that arm’s rate by 100/60 ≈ 1.67 percentage points. Paired or clustered inference also needs the within-pair or between-cluster variation. State which pilot measurements will justify the sample size. Use null when the inputs are unknown or the estimate is inapplicable.

## Manuscript

`paper.json` is the editable source of truth. Paragraphs have stable IDs, plain-text `text`, `kind` (`background`, `proposal`, `result`, `limitation`), `citationIds`, and `evidenceIds`. Put equations in each section's optional `equations` array (`id`, `latex`, `description`). Put tables in optional `tables` (`id`, `caption`, `columns`, `rows`, `kind`: `planned` or `result`, `evidenceIds`). Keep prose plain text; the renderer handles markup and citations safely. Do not embed raw HTML, arbitrary TeX, or external image code in paragraphs.

Result paragraphs and result tables require evidence IDs present in `evidence.json`. The input format is `{ "schemaVersion": 1, "items": [{ "id": "run-1", "description": "What was measured", "source": "user dataset or run-log identifier", "value": "actual supplied result" }] }`. File import is size-limited, copied into the workspace and validated. It does not execute the data or independently authenticate the measurement. Unverified supplied values remain labelled user-provided. If evidence changes, downstream checkpoints are invalidated on resume.

## Review

The reviewer receives the manuscript, sources and supplied evidence, checks citation support, research logic and result provenance, and corrects the manuscript through the host workflow if needed. In CLI mode it returns a complete `paper` object plus `issues` (`severity`, `message`, `sectionId`) and `limitations`. Errors block completion; warnings are preserved. Schema checks validate structure and cross-references; the report explicitly says they are not a scientific fact-check.

## Delivery and revision

`finish` writes local HTML, Markdown, fixed-template LaTeX/BibTeX, a provenance report and a ZIP. Export excludes internal prompts, model transcripts, account configuration and input files. Citation and evidence links are visible beside paragraphs. No random resource cost is displayed; the host provider owns usage and billing.

The local HTML offers a copyable revision request and downloadable notes. Browser notes are supplementary: the manuscript and version history live on disk. `revise` records a scoped request and snapshot; `restore` first snapshots the current files. `resume --from paper` or `resume --from review` reuses valid earlier checkpoints; it never replaces a successful stage with a failed response.

PDF is optional. The default package does not run LaTeX on the host. `compile --image <locally-installed-image>` uses Docker with no network, a read-only root filesystem, a non-root UID, dropped capabilities, CPU/memory/process limits and no shell escape. It copies only the generated TeX/BibTeX into a disposable workspace. The image must already provide `latexmk` and `xelatex`; no automatic image download or package installation occurs. Compilation failure leaves the editable source and last successful outputs intact.
