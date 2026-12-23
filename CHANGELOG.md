# Changelog

All notable changes to `fa` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.0] - 2026-12-23

### Added

- Execution-evidence tracker (`src/astack/execution-tracker.ts`) recording bounded, normalized reads, modified files, and executed commands (with secret-redacted snippets), verifying `recon`/`contract`/`verify` commands against actual `tool_result` history (blocking in `--strict`, warning in hybrid mode).
- `tool_result` secret redaction across `bash`, `powershell`, and `read` outputs using `redactSecrets`.
- `session_compact` persistence so `astack` gate state and recent execution context survive context compaction without replacing Pi's summary.
- Project command detection (`test`, `typecheck`, `lint`, `build`) across Node (`pnpm`/`yarn`/`bun`/`npm`), Python (`pytest`/`mypy`/`ruff`), Go, and Rust, plus root instruction file detection (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `CONTRIBUTING.md`, `TEST_PLAN.md`).
- Bundled coding playbooks and top-level slash commands: `/debug`, `/refactor`, and `/review` (verified in `scripts/lint-check.mjs` and `header.ts`).
- Offline/live coding eval harness (`scripts/eval-coding.mjs`, `evals/README.md`, 5 fixtures under `evals/fixtures/`, `pnpm run eval:dry`, `pnpm run eval:run`).

### Changed

- Upgraded `formatAstackPromptSection` with phase-specific objectives, detected project commands, repo instruction pointers, coding-discipline reminders, and compact session context.
- Extended `evaluateGitOpsDevSecOpsPolicy` with `powershell` guardrail parity (remote script piping, sensitive reads, git/IaC checks).
- Tightened `--strict` mode to require the `design` gate in `full` scope before editing in `build`/`verify`, and to gate in-place shell mutations (`sed -i`, `perl -i`, `Set-Content`/`Add-Content`/`Out-File`) before `build` or in `qa` scope.
- Added read-before-edit soft warning for existing files not yet read in the current session.
- Updated `/gate` and `astack status` output with command/file evidence counts.

## [0.5.1] - 2026-12-23

### Security

- Override `semver` to `^7.8.6` to resolve the moderate ReDoS advisory (GHSA-rfgr-cjwv-66j6) pulled in transitively via `@earendil-works/pi-coding-agent`.

### Changed

- Re-enabled weekly Dependabot updates for `@earendil-works/pi-*` in a dedicated `pi-core` group (removing the stale ignore left after dropping `.github/workflows/weekly-update.yml`).
- Bumped `typebox` from `1.4.9` to `1.4.10` and `softprops/action-gh-release` from `3.0.6` to `3.1.0`.
- Upgraded the `@earendil-works/pi-*` core packages to `^1.11.0`.
- Removed the Weekly upstream update workflow (`.github/workflows/weekly-update.yml`); Pi core packages and bundled skills are now updated manually with `pnpm run update:pi` and `pnpm run sync:hallmark`.

## [0.5.0] - 2026-12-22

### Changed

- Weekly upstream update workflow no longer syncs `astack` skills from upstream; Pi core and Hallmark updates continue on the same schedule.

## [0.4.0] - 2026-12-19

### Added

- `fa doctor [--json]`: read-only diagnostics for runtime, agent dir, provider credentials, and workspace/scanners.
- CI workflow running build, typecheck, lint, and coverage on pull requests and `main`.
- Security workflow (`pnpm audit --audit-level high`) plus Dependabot updates for npm and GitHub Actions.
- `SECURITY.md`, `CONTRIBUTING.md`, architecture documentation, and issue templates.
- Weekly upstream update workflow: refreshes Pi core packages and bundled astack/Hallmark skills, verifies them, and opens a PR.
- npm distribution as `@uranium89/fa` (the unscoped `fa` name is taken).

### Changed

- Release workflow publishes to npm with provenance (`npm publish --provenance`).
- GitHub Actions are pinned to commit SHAs.
- Dependabot no longer manages `@earendil-works/pi-*`; the weekly update workflow does.
- Squash auto-merge enabled for pull requests.

### Fixed

- `bin.fa` normalized to `dist/cli.js` so npm no longer strips it on publish.

## [0.3.1] - 2026-12-18

### Fixed

- Resolve relative OpenCode device verification URLs.

## [0.3.0] - 2026-12-18

### Added

- OpenCode account login (device flow) for the `opencode` and `opencode-go` providers.

## [0.2.0] - 2026-12-18

### Added

- GitOps process and DevSecOps guardrails for protected branches, imperative IaC commands, secret file access, and supply chain.
- `astack` phase gates informed by GitOps/DevSecOps workspace context.
- Bundled Hallmark UI design skill.
- README documentation for GitOps/DevSecOps, `astack` gates, and Hallmark.

## [0.1.2] - 2026-12-18

### Changed

- Replaced the Pi startup banner with the custom Fa header.

## [0.1.1] - 2026-12-18

### Fixed

- FPT provider uses `https://token-api.fpt.ai/v1` and parses the FPT models catalog.

## [0.1.0] - 2026-12-18

### Added

- Initial release: coding agent CLI with the `astack` workflow, FPT AI Factory provider, `/grill-me`, and cross-platform installers.
