# fa

**A disciplined AI coding assistant with built-in `astack` verification, GitOps/DevSecOps guardrails, and crafted UI design.**

Most AI coding tools generate code first and leave your team to discover broken tests, missed requirements, leaked secrets, or unsafe infrastructure changes later. **`fa`** enforces a structured engineering workflow out of the box—aligning on requirements before coding (`/grill-me`), gating edits behind failing checks (`astack`), enforcing declarative GitOps and secret-hygiene guardrails at tool execution time, and pairing verification with crafted frontend design (`/hallmark`).

Built on the open-source [Pi](https://github.com/earendil-works/pi) agent toolkit and the [`astack`](https://github.com/uranium89/astack) verification standard, with native support for **FPT AI Factory Serverless Inference** (`fpt`) alongside global LLM providers.

---

## Why Teams Use `fa`

- **Built-in GitOps Process & DevSecOps Mindset**: Every session enforces tool-level guardrails—blocking force-pushes, direct pushes to protected branches, imperative cluster/IaC apply commands, sensitive credential file access (`.env`, private keys, `.tfstate`), and hardcoded secrets—while requiring a `securityReview` in Design and a `securityCheckCommand` in Verify.
- **Fewer Broken Releases & Rework**: `fa` follows a gated 6-step engineering loop (`Frame → Recon → Contract → Design → Build → Verify`). In `--strict` mode, production edits are blocked until requirements are framed and a failing test + `TEST_PLAN.md` are recorded.
- **Clear Alignment Before Building (`/grill-me`)**: When a request is ambiguous, `/grill-me` interviews you one focused question at a time—with a recommended default—so scope and architecture are settled before changing code.
- **Crafted UI Design (`/hallmark`)**: Bundles [`nutlope/hallmark`](https://github.com/nutlope/hallmark) (`skills/hallmark/`) so `/hallmark` builds websites, landing pages, components, and app screens with real design tokens, theme dealing, and automated `sloplint` checks instead of generic AI templates.
- **Audit-Ready Evidence**: Every behavior claim is tied to real `path:line` citations, executable commands, and observed outputs recorded in `TEST_PLAN.md` and session gate entries.
- **Enterprise-Friendly Provider & Rollout**: Connects natively to **FPT AI Factory Serverless Inference** as well as Anthropic, OpenAI, Google Gemini, and OpenAI-compatible endpoints, with a checksum-verified one-line installer for macOS, Linux, and Windows.

---

## Install & Update

**macOS / Linux:**

```sh
curl -fsSL https://raw.githubusercontent.com/uranium89/fa/main/install.sh | sh
```

**Windows (PowerShell):**

```powershell
powershell -c "irm https://raw.githubusercontent.com/uranium89/fa/main/install.ps1 | iex"
```

**npm (macOS, Linux, Windows):**

```sh
npm install -g @uranium89/fa
```

The `fa` command is the same regardless of install method.

Keep `fa` up to date anytime with:

```sh
fa update
```

Check your setup anytime with:

```sh
fa doctor          # runtime, agent dir, credentials, workspace & installed scanners
fa doctor --json   # machine-readable report
```

*(Pass `fa update --from-source` to build directly from the latest `main` branch, or `--version <tag>` for a specific release.)*

---

## Quick Start (3 Steps)

### 1. Connect Your AI Provider

With **FPT AI Factory Serverless Inference**:

```sh
fa auth login fpt
# or set FPT_API_KEY in your environment
export FPT_API_KEY="your-fpt-api-key"
```

With an **OpenCode account** (OpenCode Console and Go catalogs):

```sh
fa auth login opencode
# device flow: open the printed URL, enter the code, and `opencode` + `opencode-go` models become available
fa auth check opencode
fa auth logout opencode
```

`fa auth login opencode` works over SSH or headless terminals (it prints the verification URL and code, and opens a browser only in an interactive TTY). It sets `opencode` as the default provider with the first available workspace model; inside a session, `/login opencode` stores the same account credential without changing your defaults. API keys via `OPENCODE_API_KEY` or `/login opencode` remain supported.

You can also connect Anthropic, OpenAI, Google, or other Pi-supported providers via `fa auth login <provider>` or `/login` inside a session. When `~/.fa/agent/` is uninitialized, existing `~/.pi/agent/` credentials and settings are picked up automatically.

### 2. Start `fa` in Your Project

```sh
cd /path/to/your/project
fa
```

Want hard enforcement so production code cannot be edited before tests and `TEST_PLAN.md` exist?

```sh
fa --strict
```

Start directly in a streamlined or read-only scope:

```sh
fa --scope small
fa --scope qa
```

### 3. Built-in Slash Commands

| Command | What it does |
| --- | --- |
| `/grill-me <idea>` | Interviews you one question at a time to clarify requirements, trade-offs, and design decisions |
| `/debug <issue>` | Systematic root-cause debugging (`reproduce → isolate → hypothesize → minimal fix → regression test`) |
| `/refactor <target>` | Safe, behavior-preserving refactoring with characterization tests and small green steps |
| `/review [scope]` | Read-only diff audit with severity-ranked correctness, security/GitOps, and test findings |
| `/hallmark <prompt>` | Designs new pages, components, or app screens with Hallmark (`redesign <path>` / `audit <path>` also supported) |
| `/phase [phase]` | Shows or advances the active `astack` phase (`frame`, `recon`, `contract`, `design`, `build`, `verify`) |
| `/gate` | Displays recorded evidence and gate artifacts for the current task |
| `/scope <full\|small\|qa>` | Switches between full verification, streamlined single-file scope, or read-only Q&A |
| `/strict [on\|off]` | Toggles hard file-write gating before the Contract gate |
| `/gitops` | Shows detected GitOps/IaC mode, active git branch, ecosystems, and installed security scanners |
| `/model` / `/login` | Switches models or manages provider credentials |

---

## How `fa` Enforces Engineering Discipline

### `astack` Phase Loop & Scopes

| Scope | Phase Loop | When to use |
| --- | --- | --- |
| `full` *(default)* | `Frame → Recon → Contract → Design → Build → Verify` | Multi-file features, refactors, security/infra changes, and bug fixes |
| `small` | `Frame → Contract → Build → Verify` | Single-file, obvious fix (skips Recon & Design; Contract & Verify remain mandatory) |
| `qa` | `Frame → Recon` | Read-only codebase exploration and architecture Q&A |

What each gate records via the `astack` tool:

1. **Frame**: One-sentence goal, observable behavior change, unknowns, and scope.
2. **Recon**: `path:line` / command truth table and baseline test suite output.
3. **Contract**: Failing reproduction/behavior check and `TEST_PLAN.md` coverage.
4. **Design**: Named data shapes, pattern record (only when a smell/force exists), and **DevSecOps `securityReview`** (authz, input boundaries, least privilege, secret handling, IaC blast radius).
5. **Build**: Small red-green-refactor steps with the suite green after each step.
6. **Verify**: Executed `TEST_PLAN.md` checks, full test suite, real artifact run, git diff review, and **`securityCheckCommand` / `securityCheckResult`** (diff/secret hygiene, dependency audit, or IaC/container lint).

---

## Built-in GitOps Process & DevSecOps Guardrails

`fa` inspects your repository on every turn (`detectWorkspaceContext`)—reading `.git/HEAD`, ecosystem markers (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `Chart.yaml`, `kustomization.yaml`, `*.tf`, `Pulumi.yaml`, `ansible.cfg`, `.github/workflows`, `Dockerfile`), and locally installed scanners (`gitleaks`, `trivy`, `semgrep`, `kubeconform`, `helm`, `terraform`, `tofu`, `actionlint`, `govulncheck`, `pip-audit`).

These tool-call guardrails are **always active** (even when `--strict` is off):

| Category | Blocked Inside `fa` | Allowed Safe Alternatives |
| --- | --- | --- |
| **Git History & Branches** | `git push --force`, `-f`, `--force-with-lease`, `--force-if-includes`; pushing directly to `main`, `master`, `production`, or `prod` (including bare `git push` while on a protected branch) | Feature-branch commits/pushes (`git push -u origin feat/...`), `git status`, `git diff` (edits on protected branches emit a reminder warning) |
| **Declarative GitOps / IaC** | Imperative `kubectl apply/delete/edit/patch/scale/rollout`, `helm install/upgrade/uninstall/rollback`, `terraform`/`tofu` `apply/destroy/import/taint`, `argocd app sync/delete/terminate-op` | Read-only & dry-run validation (`kubectl --dry-run=client`, `kubectl get/diff`, `helm lint`, `helm template`, `terraform validate`, `terraform plan`) |
| **Secret & Key Hygiene** | `read`/`write`/`edit` or `cat`/`head`/`tail`/`sed`/`awk` on `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.tfstate`, `id_rsa`, `id_ed25519`, `.npmrc`, `.pypirc`, `.netrc`, `credentials.json`, `secrets.*`, `.git/config`, `.git/hooks/*`; hardcoded private keys or AWS/GitHub/Slack/Google/API key patterns | Template files (`.env.example`, `.env.sample`, `.env.template`, `.env.dist`, `.env.schema`) |
| **Supply Chain** | Piping remote scripts directly to a shell (`curl ... \| sh`, `wget ... \| bash`) | Inspecting downloaded scripts or using verified package/lockfile installs |

---

## Bundled Skills

All skills below ship inside `skills/` and are automatically discovered via Pi `resources_discover`:

| Skill | Purpose |
| --- | --- |
| `astack` | 6-phase engineering workflow and evidence gates |
| `codebase-truth` | Verifying behavior from code and execution rather than assumptions |
| `debug` | Root-cause debugging workflow (repro, isolate, hypothesize, minimal fix, regression lock) |
| `refactor` | Behavior-preserving refactoring with characterization tests and blast-radius mapping |
| `review` | Structured read-only code review rubric (correctness, security, tests, scope) |
| `design-patterns` | Smell- and force-driven architecture and object pattern selection |
| `test-confidence` | Writing falsifiable checks and avoiding brittle mocks |
| `test-types` | 20-type verification matrix (`TEST_PLAN.md`) |
| `gitops` | Declarative Git/CI/K8s/Helm/Terraform workflow and validation |
| `devsecops` | Shift-left threat review, secret hygiene, supply-chain and Verify checks |
| `grill-me` | One-question-at-a-time stakeholder alignment before coding |
| `hallmark` | UI/web design system, theme dealing, and `sloplint` checks (`nutlope/hallmark`) |

---

## Automation, CI & Provider Configuration

`fa` supports non-interactive scripting and machine-readable output:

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

## Development, Sync & Packaging

```sh
pnpm install
pnpm run build
pnpm run typecheck
pnpm run lint
pnpm run test:coverage
pnpm run eval:dry          # Offline skill, guardrail, redaction & evidence contract evals
pnpm run eval:run -- --provider fpt --model <id>   # Live coding eval suite
```

Sync upstream skills or build release tarballs/checksums:

```sh
pnpm run sync:skills      # Refresh bundled astack skills
pnpm run sync:hallmark    # Refresh Hallmark runtime payload from nutlope/hallmark
pnpm run update:pi        # Update the @earendil-works/pi-* core packages
pnpm run package:release  # Build fa-v<version>.tar.gz, .zip, and SHA256SUMS.txt
```

Dependencies and bundled skills are refreshed manually by maintainers using the commands above, then merged through a pull request.

## License

[MIT](LICENSE) (includes [Hallmark](skills/hallmark/LICENSE), MIT).
