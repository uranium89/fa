# Contributing to fa

Thanks for helping improve `fa`. This guide covers local setup, the workflow, and what a change needs before it merges.

## Prerequisites

- Node.js >= 22.19.0
- pnpm 12 (`corepack enable` or `npm i -g pnpm`)

## Setup

```sh
git clone https://github.com/uranium89/fa.git
cd fa
pnpm install
pnpm run build
pnpm test
```

Try your build with `node dist/cli.js doctor` or `node dist/cli.js --version`.

## Development commands

| Command | Purpose |
| --- | --- |
| `pnpm run build` | Compile TypeScript to `dist/` and make the CLI executable |
| `pnpm run typecheck` | `tsc --noEmit` with strict settings |
| `pnpm run lint` | Static checks (debug output, import hygiene, bundled skills) |
| `pnpm test` | Vitest across unit, component, functional, regression, and security suites |
| `pnpm run test:coverage` | Same suite with V8 coverage and thresholds |

## Workflow

1. Branch from `main` using a descriptive prefix: `feat/`, `fix/`, `ci/`, `docs/`, `security/`, `release/`.
2. Never push directly to `main` or force-push. Open a pull request instead.
3. Use conventional commit subjects (`feat(cli): ...`, `fix(opencode): ...`, `docs: ...`).
4. Keep the pull request focused; describe the observable behavior change and how you verified it.
5. Update `CHANGELOG.md` under `## [Unreleased]`.
6. CI (build, typecheck, lint, coverage) and the dependency audit must pass. Squash auto-merge is enabled once checks are green and the branch is up to date.

## Code standards

- TypeScript strict mode; prefer precise types over `any`.
- Do not leave `console.log` in library modules (`src/app.ts` and `src/cli.ts` are the CLI exceptions). See `scripts/lint-check.mjs`.
- Every behavior claim needs an executable check. Add tests under `tests/unit`, `tests/component`, `tests/functional`, `tests/regression`, or `tests/security`.
- When adding a new kind of verification, map it to the matrix in `TEST_PLAN.md` (the 20 test types).
- Keep modules cohesive; new providers go in `src/providers/`, new CLI commands are intercepted in `runCli`.

## Security

- Never commit API keys, tokens, `.env` files, or `auth.json`.
- Report vulnerabilities privately following `SECURITY.md`. Do not open a public issue.

## Weekly upstream updates

`.github/workflows/weekly-update.yml` runs every Monday (and on demand) to update the Pi core packages and sync the bundled astack and Hallmark skills. Reproduce it locally:

```sh
pnpm run update:pi
ASTACK_SKILLS_DIR=/path/to/astack/skills pnpm run sync:skills
pnpm run sync:hallmark
pnpm run build && pnpm run typecheck && pnpm run lint && pnpm run test:coverage
```

The workflow opens a PR only when files changed and verification passed. If the `AUTOMATION_TOKEN` secret is configured, the PR triggers CI and auto-merge; with the default `GITHUB_TOKEN`, GitHub suppresses those events and a maintainer must re-run checks.

## Release

Maintainers:

1. Bump `version` in `package.json` and move `CHANGELOG.md` entries out of `Unreleased`.
2. Commit and tag `vX.Y.Z`, then push the tag.
3. `.github/workflows/release.yml` verifies the build, packages tarballs with `SHA256SUMS.txt`, publishes the GitHub release, and publishes `@uranium89/fa` to npm with provenance (requires the `NPM_TOKEN` repository secret).
