# Security and v1 credential retirement

ResearchGPT v2 ships no model API credentials and no hosted model API endpoints. Codex and DSH adapters use the user's configured host. API mode sends research inputs to the selected model provider and search terms to Crossref. The local web server listens on loopback. Its provider key lives in memory for the requested run. For a custom CLI endpoint, supply credentials intended for that endpoint through RESEARCHGPT_API_KEY. ResearchGPT does not provision accounts, change permissions, or send telemetry. The host's tools, model provider and integrations retain their own data and usage policies.

Credentials embedded in public v1 code must be treated as compromised. Maintainers must revoke them in Google/SiliconFlow, review usage and replace any still-needed credentials outside this repository. Removing current code or closing an issue does not revoke a key. This migration does not rewrite public history and does not claim to revoke credentials or update an existing deployment.

Retrieved literature and generated content are untrusted. Schema checks, escaped HTML, fixed-template LaTeX, restricted subprocess invocation, deadlines and explicit export allowlists reduce accidental execution and disclosure. They do not replace host sandboxing or scientific verification. Model-generated experiments are not automatically executed.

Optional PDF compilation requires an explicitly selected local Docker image. Do not run untrusted TeX directly on a credential-bearing host. Model transcripts and supplied evidence may contain private research; inspect exports and local attempt logs before sharing.

Report vulnerabilities privately through the maintainer's available GitHub private reporting/contact mechanism. Do not paste credentials into public issues.
