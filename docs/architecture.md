# fa architecture

`fa` is a Node.js (>= 22.19.0) CLI built on the Pi agent toolkit (`@earendil-works/pi-*`). It adds the `astack` verification workflow, GitOps/DevSecOps guardrails, bundled skills, and provider support (FPT AI Factory, OpenCode, and any Pi provider).

## Module map

| Path | Responsibility |
| --- | --- |
| `src/cli.ts` | Executable entry point (shebang); calls `runCli`. |
| `src/app.ts` | CLI router: `--version`, self-update, `doctor`, FPT/OpenCode auth, agent dir bootstrap, Pi startup. |
| `src/commands/doctor.ts` | Read-only diagnostics report (`fa doctor [--json]`). |
| `src/extension/index.ts` | Pi extension factory: `astack` tool, `tool_result` tracking/redaction, `session_compact` persistence, `/phase`, `/gate`, `/scope`, `/strict`, `/gitops`, `/grill-me`, `/debug`, `/refactor`, `/review`, `/hallmark`, status/header UI. |
| `src/extension/header.ts`, `src/extension/ask-question.ts` | TUI components. |
| `src/astack/state.ts` | Phase/scope state machine, gate requirements, phase-focused prompt section, strict write gating (including shell mutation checks). |
| `src/astack/execution-tracker.ts` | Bounded, secret-redacted session execution tracker verifying gate evidence commands and preserving post-compaction continuity. |
| `src/astack/gitops-devsecops.ts` | Workspace detection (branch, ecosystems, project commands, instruction files, scanners), secret redaction, and `bash`/`powershell` guardrails. |
| `src/providers/fpt.ts` | FPT AI Factory model discovery and provider definition. |
| `src/providers/opencode.ts` | OpenCode device login, credential storage/refresh, model catalog, provider factory. |
| `src/config/agent-dir.ts` | Agent dir resolution (`--agent-dir`, `FA_CODING_AGENT_DIR`, `PI_CODING_AGENT_DIR`, `~/.fa/agent`) and `~/.pi` fallback seeding. |
| `src/config/version.ts` | Version read from `package.json`. |

## Runtime flow

1. `src/cli.ts` calls `runCli(process.argv.slice(2))`.
2. `--version` and `fa update` short-circuit before anything else.
3. The agent dir is resolved; when the default `~/.fa/agent` is used, `~/.pi/agent` credentials and settings are seeded if missing.
4. `fa doctor` and `fa auth ...` are handled without starting the TUI.
5. Otherwise FPT models are prewarmed into `models-store.json` (5-minute cache, skipped offline), then Pi starts with the `fa-astack` extension factory.

## Trust boundaries

- Credentials live in `<agentDir>/auth.json` (written with private permissions) or environment variables, and are never logged. `fa doctor` reports presence, type, and expiry only.
- Every agent tool call passes through GitOps/DevSecOps guardrails before execution (protected branches, imperative IaC commands, sensitive files, hardcoded secrets, remote-script piping).
- CI actions are pinned to commit SHAs. Installers verify `SHA256SUMS.txt` before installing release tarballs.

## Testing

Vitest suites live in `tests/{unit,component,functional,regression,security}`. `TEST_PLAN.md` maps them to the `astack` 20-type matrix, and `vitest.config.ts` enforces coverage thresholds (80% lines/functions/statements, 75% branches).

## Extension points

- **Providers**: add a module under `src/providers/` and register it in `src/app.ts` / `src/extension/index.ts`.
- **CLI commands**: intercept in `runCli` before Pi starts (see `doctor`).
- **Skills**: add `skills/<name>/SKILL.md`; Pi discovers them via `resources_discover`.
- **Tests**: follow the existing suite category conventions and update `TEST_PLAN.md`.
- **Coding evals**: run `pnpm run eval:dry` offline or `pnpm run eval:run -- --provider <id> --model <id>` against live models using fixtures in `evals/fixtures/`.
