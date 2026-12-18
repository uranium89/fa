---
name: gitops
description: Declarative GitOps workflow and guardrails for application, CI/CD, Kubernetes, Helm, Kustomize, and Terraform repositories. Use when working with git branches, PRs, CI workflows, or declarative infrastructure.
---

# GitOps Workflow

## Core Principles

1. **Git is the single source of truth**: Every environment, deployment, and configuration change lives in version-controlled declarative files—never as ad-hoc live mutations.
2. **Branch & PR discipline**:
   - Work on a dedicated feature/fix branch rather than committing or pushing directly to `main`, `master`, `production`, or `prod`.
   - Keep working-tree edits clean, minimal, and PR-ready; only commit or push when explicitly requested.
   - Never force-push (`git push --force`, `-f`, `--force-with-lease`).
3. **Declarative-first infrastructure**:
   - Update Kubernetes manifests, Helm values/charts, Kustomize overlays, ArgoCD/Flux specs, Terraform `.tf` files, or `.github/workflows` rather than running imperative apply commands.
   - Prefer safe read-only / dry-run validation (`kubectl apply --dry-run=client`, `helm lint`, `helm template`, `terraform validate`, `terraform plan`, `kubeconform`, `actionlint`).

## Guardrails Enforced by `fa`

- Direct pushes to protected branches and force-pushes are blocked by `fa`'s `tool_call` policy.
- Imperative mutations (`kubectl apply/delete/edit`, `helm install/upgrade/uninstall`, `terraform apply/destroy`, `argocd app sync/delete`) are blocked inside `fa`; dry-run/plan/template commands are allowed.
- When live operations are genuinely required, the human operator executes them outside `fa` or via `!` after reviewing the declarative diff.

## Verify Checklist for GitOps / IaC Changes

1. Run declarative syntax/schema validation (`helm lint`, `kubectl apply --dry-run=client`, `terraform validate`, `kubeconform`, or `actionlint` when installed).
2. Inspect `git diff` to ensure no drift, hardcoded secrets, unpinned `:latest` tags, or unintended environment overrides.
3. Record the command and observed output in `astack` `verify` (`securityCheckCommand` / `securityCheckResult`).
