# Test Plan

Verification plan for `fa` following the `astack` 20-type matrix.

## Threshold overrides

- Unit suite max: 10 seconds
- Smoke suite max: 60 seconds
- Coverage overall: >= 80%
- Coverage core (`src/astack/`, `src/providers/fpt.ts`, `src/providers/opencode.ts`): >= 90%

## Matrix

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `pnpm test` | Core `astack` state machine, execution tracker & evidence matching, GitOps/DevSecOps guardrails (`bash` + `powershell`), secret redaction & project command detection, path classification, `fpt` model parser, OpenCode account device flow/refresh/revoke/storage/catalog filtering, agentDir resolution, `fa update` command routing |
| 2 | Component tests | run | `pnpm test` | Extension lifecycle hooks (`tool_result` tracking/redaction, `session_compact`), `astack` tools/commands, `/debug`/`/refactor`/`/review` skill slash commands, `fpt` and OpenCode account providers with mocked HTTP, `fa auth login|logout|check opencode` orchestration, `runCli` update dispatch |
| 3 | Functional tests | run | `pnpm test && pnpm run eval:dry` | End-to-end `dist/cli.js`, `scripts/package-release.mjs`, real `sh install.sh` installation from local release tarball, and offline coding eval contract suite |
| 4 | Contract tests | run | `pnpm test` | Pi `ExtensionAPI`/`Provider` contracts, FPT `/v1/models` schema, release tarball + `SHA256SUMS.txt` contract |
| 5 | Acceptance tests | run | `pnpm test` | Given/When/Then scenarios for `--strict` gating, `small`/`qa` scopes, `fpt` discovery, `~/.pi` fallback, and one-line installer |
| 6 | Regression tests | run | `pnpm test` | Pins CLI `auth login fpt`, `fa auth login|logout|check opencode`, `PI_CODING_AGENT_DIR` init order, and `fa update` vs `fa update <pkg>` routing |
| 7 | Smoke tests | run | `node dist/cli.js --version && node dist/cli.js --agent-dir /tmp/fa-smoke --help && sh -n install.sh` | Built CLI binary and POSIX installer boot/parse cleanly |
| 8 | Fuzz tests | skip | none | CLI args and JSONL parsing are delegated to Pi; FPT `/v1/models` uses strict schema guards |
| 9 | Property-based tests | run | `pnpm test` | State-machine invariants across arbitrary phase/scope/tool sequences |
| 10 | Mutation tests | skip | none | No mutation runner installed; critical invariants verified with exhaustive state-space checks |
| 11 | Formal verification | run | `pnpm test` | Exhaustive state-space verification of `(scope, phase, strict, tool, path)` write-gating matrix |
| 12 | Static analysis | run | `pnpm run typecheck` | TypeScript strict mode (`strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`) |
| 13 | Lint tests | run | `pnpm run lint` | Static checks for disallowed debug output, relative import hygiene, and clean build |
| 14 | Coverage tests | run | `pnpm run test:coverage` | V8 coverage >= 80% overall, >= 90% on `src/astack/`, `src/providers/fpt.ts`, and `src/providers/opencode.ts` |
| 15 | Performance tests | skip | none | Local CLI wrapper; inference latency belongs to upstream model providers |
| 16 | Benchmark tests | skip | none | No hot-loop benchmark target beyond 10s unit suite budget |
| 17 | Usability tests | skip | none | No separate human usability study; TUI status/widget and CLI help verified via tests |
| 18 | UI/UX tests | covered | `pnpm test` | Extension component tests assert `ctx.ui.setStatus`, `ctx.ui.setWidget`, and notifications |
| 19 | Penetration tests | skip | none | Local CLI with no exposed network listener; no authorization to pen-test external endpoints |
| 20 | Threat modeling | run | `pnpm test` | Verifies API keys/OpenCode tokens are never written to session entries/logs/prompts, auth.json is written with private permissions, device verification URLs are validated, strict gating resists path traversal, and GitOps/DevSecOps guardrails block secret writes and imperative bypasses |
