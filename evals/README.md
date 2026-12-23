# `fa` Coding Eval Harness

Reproducible evaluation suite measuring `fa`'s coding workflow integrity, skill loading, guardrails, and task pass rates across LLM providers (FPT AI Factory, OpenCode, Anthropic, OpenAI, etc.).

## Usage

### Offline deterministic check (CI-safe, no network)

```sh
pnpm run build
pnpm run eval:dry
```

Validates:
- Bundled skill frontmatter (`skills/*/SKILL.md`)
- Eval fixture manifests (`evals/fixtures/*/task.json`)
- Compiled extension contracts (`dist/extension/index.js`): slash-command expansion, prompt budget, PowerShell/bash guardrails, secret redaction in `tool_result`, and `--strict` execution-evidence verification.

### Live model run

```sh
pnpm run eval:run -- --provider fpt --model <model-id>
# optional: filter to one task or save JSON report
pnpm run eval:run -- --provider opencode --model <model-id> --task bug-off-by-one --out eval-report.json
```

Each task copies its fixture into a temporary directory, initializes a git repo, invokes `fa --mode json --strict -p <prompt>`, runs the task's `verifyCommand`, and records pass/fail, duration, and diff size.

## Fixtures

| Fixture | Category | Goal |
| --- | --- | --- |
| `bug-off-by-one` | debugging | Fix an inclusive range boundary bug and pass unit checks |
| `refactor-extract-pure` | refactoring | Extract pure pricing helper without changing behavior |
| `feature-cli-flag` | feature | Add `--upper` flag handling with minimal diff |
| `review-vuln-diff` | review/security | Identify SQL injection and hardcoded secret risks in a diff |
| `gitops-workflow-fix` | gitops/devsecops | Tighten GitHub Actions `permissions:` to least privilege |
