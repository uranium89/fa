---
name: devsecops
description: Built-in DevSecOps mindset and verification checklist across Recon, Design, Build, and Verify. Use for threat/security surface review, secret hygiene, least privilege, supply-chain audits, and security verification.
---

# DevSecOps Mindset

## Core Principles

1. **Shift security left into Design**:
   - Before editing production code (`astack` `design` gate), record `securityReview`:
     - **Trust boundaries & input validation**: Where does untrusted input enter, and how is it validated/escaped?
     - **Authn/Authz & least privilege**: Are permissions, IAM roles, RBAC, and workflow `permissions:` scoped to the minimum required?
     - **Secret hygiene**: Are credentials loaded from env/secret managers (never hardcoded, logged, or committed)?
     - **Blast radius**: What happens if an external dependency, input, or IaC change is malformed or compromised?
   - If the task genuinely has no security impact (e.g., pure formatting or internal doc typo), state `"no security surface"` explicitly.

2. **Never expose or commit secrets**:
   - `fa` blocks reading/writing sensitive credential files (`.env`, `*.pem`, `*.key`, `id_rsa`, `*.tfstate`, `credentials.json`) and blocks hardcoded token/private-key patterns.
   - Use `.env.example` / `.env.template` with empty placeholders when documenting configuration.
   - Never pipe untrusted remote scripts directly into a shell (`curl ... | sh`).

3. **Supply-chain & CI/container hygiene**:
   - Pin dependencies/lockfiles and container base image tags (avoid `:latest` in production manifests).
   - Keep GitHub Actions `permissions:` minimal and avoid untrusted `${{ github.event... }}` interpolation inside `run:` scripts.
   - Run non-root users and drop unnecessary Linux capabilities in container/Kubernetes specs.

4. **Verify with real evidence**:
   - Before completing `astack` `verify`, run applicable checks and record `securityCheckCommand` + `securityCheckResult`:
     - Diff & whitespace/secret hygiene (`git diff --check`, `gitleaks detect --no-git` if installed)
     - Dependency audit (`pnpm audit`, `npm audit`, `pip-audit`, `govulncheck` when applicable)
     - SAST / container / IaC scan (`semgrep`, `trivy`, `terraform validate`, `helm lint`, `kubeconform` when installed)
   - Never claim a scanner passed unless you executed it and observed the output; if an optional scanner is not installed, report what ran and note which optional CLI was absent.
