# fa

**A disciplined AI coding assistant that proves every change works before finishing.**

Most AI coding tools generate code first and leave your team to discover broken tests, missed requirements, or security gaps later. **`fa`** enforces a structured engineering workflow out of the box—aligning on requirements before writing code, writing failing checks before changing production files, and verifying real execution results before declaring work done.

Built on the open-source [Pi](https://github.com/earendil-works/pi) agent toolkit and the [`astack`](https://github.com/uranium89/astack) verification standard, with native support for **FPT AI Factory Serverless Inference** (`fpt`) alongside global LLM providers.

---

## Why Teams Use `fa`

- **Built-in GitOps Process & DevSecOps Mindset**: `fa` embeds declarative GitOps guardrails and DevSecOps checks into every session—blocking force-pushes, direct pushes to protected branches, imperative cluster/IaC apply commands, sensitive file access (`.env`, private keys, `.tfstate`), and hardcoded secrets, while requiring a `securityReview` in Design and a `securityCheckCommand` in Verify.
- **Fewer Broken Releases & Rework**: By default, `fa` follows a gated 6-step engineering loop (`Frame → Recon → Contract → Design → Build → Verify`). In `--strict` mode, the agent is blocked from modifying production code until requirements are framed and a failing test + `TEST_PLAN.md` are in place.
- **Clear Alignment Before Building (`/grill-me`)**: When a request is ambiguous, `/grill-me` interviews the stakeholder one focused question at a time—recommending practical defaults—so you agree on scope and trade-offs before a single line of code changes.
- **Audit-Ready Evidence**: Every claim is tied to real file paths, test commands, and observed outputs—recorded in `TEST_PLAN.md` and the session history rather than optimistic summaries.
- **Enterprise-Friendly AI Cost & Provider Choice**: Connects directly to **FPT AI Factory Serverless Inference** (pay-per-token, no idle GPU provisioning) as well as Anthropic, OpenAI, Google Gemini, and local OpenAI-compatible endpoints.
- **Zero-Hassle Rollout**: One-command installer for macOS, Linux, and Windows that verifies SHA-256 checksums and installs a sandboxed Node.js runtime automatically if your machine doesn't have one.

---

## Install

**macOS / Linux:**

```sh
curl -fsSL https://raw.githubusercontent.com/uranium89/fa/main/install.sh | sh
```

**Windows (PowerShell):**

```powershell
powershell -c "irm https://raw.githubusercontent.com/uranium89/fa/main/install.ps1 | iex"
```

Keep `fa` up to date anytime with:

```sh
fa update
```

*(Pass `fa update --from-source` to build directly from the latest `main` branch.)*

---

## Quick Start (3 Steps)

### 1. Connect Your AI Provider

With **FPT AI Factory Serverless Inference**:

```sh
fa auth login fpt
# or set FPT_API_KEY in your environment
export FPT_API_KEY="your-fpt-api-key"
```

You can also connect Anthropic, OpenAI, Google, or other Pi-supported providers via `fa auth login <provider>` or `/login` inside a session. (Existing `~/.pi/agent/` credentials and settings are picked up automatically when `~/.fa/agent/` is uninitialized.)

### 2. Start `fa` in Your Project

```sh
cd /path/to/your/project
fa
```

Want hard enforcement so production code cannot be edited before tests and `TEST_PLAN.md` exist?

```sh
fa --strict
```

### 3. Use Built-in Workflows

| Command | What it does |
| --- | --- |
| `/grill-me <idea>` | Interviews you one question at a time to clarify goals, scope, and trade-offs before building |
| `/hallmark <prompt>` | Runs the bundled Hallmark design skill for websites, landing pages, components, and app screens (`redesign` / `audit`) |
| `/phase` | Shows or advances the active `astack` phase (`frame`, `recon`, `contract`, `design`, `build`, `verify`) |
| `/gate` | Displays recorded evidence and gate artifacts for the current task |
| `/scope <full\|small\|qa>` | Sets full verification, streamlined single-file scope, or read-only Q&A |
| `/strict [on\|off]` | Toggles hard file-write gating before the Contract gate |
| `/gitops` | Shows detected GitOps/IaC mode, branch status, ecosystems, and available security scanners |
| `/model` / `/login` | Switches models or manages provider credentials |

---

## Automation & CI Usage

`fa` also supports non-interactive scripting and machine-readable output:

```sh
# Print mode for automated tasks
fa -p "Summarize the test coverage gaps in this repository"

# Structured JSON output or RPC control
fa --mode json -p "Audit recent changes"
fa --mode rpc

# List available models (e.g., FPT AI Factory catalog)
fa --list-models fpt
```

### FPT AI Factory Configuration Overrides

- `FPT_API_KEY`: API key for FPT AI Factory Serverless Inference.
- `FPT_BASE_URL`: Override the default endpoint (`https://token-api.fpt.ai/v1`) for custom gateways or regions.
- `~/.fa/agent/models.json`: Customize per-model limits or compatibility settings on top of dynamically discovered `/v1/models`.

---

## Development & Verification

```sh
pnpm install
pnpm run build
pnpm run typecheck
pnpm run lint
pnpm run test:coverage
```

## License

[MIT](LICENSE)
