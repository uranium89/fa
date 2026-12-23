---
name: review
description: Structured, read-only code review playbook covering correctness, edge cases, security/GitOps, test confidence, and diff hygiene. Use when invoked via /review or /skill:review, or when auditing a diff, PR, or recent change.
---

# Code Review

Inspect changes critically from the diff and surrounding call sites. Stay read-only unless explicitly asked to apply fixes.

## Step 1: Gather Context

1. Run `git status` and `git diff` (or the requested commit/range).
2. Read the surrounding implementation and callers of every changed function—do not review isolated hunk lines blindly.
3. Check whether `TEST_PLAN.md` and tests were updated for behavior changes.

## Step 2: Review Rubric (Priority Order)

1. **Correctness & edge cases**: null/empty/undefined inputs, off-by-one bounds, error/early-return paths, async races, resource cleanup, backwards compatibility.
2. **Security & GitOps**: trust boundaries, input validation/escaping, authn/authz, least privilege, secret exposure, hardcoded keys, CI permissions, destructive/imperative IaC changes.
3. **Tests & evidence**: would the test fail if the production fix were reverted? Are mocks hiding real wiring bugs? Are skipped test types justified?
4. **Scope & clarity**: unrelated edits, duplicated helpers that already exist, unnecessary abstractions without a named smell, stale comments or docs made false by the change.

## Step 3: Output Format

Report findings ordered from highest to lowest severity:

- **`[blocker]`** — correctness bug, security issue, data loss, or breaking contract change.
- **`[major]`** — missing edge-case handling, weak/missing test coverage for risky behavior, or workflow/CI violation.
- **`[minor]`** — maintainability issue, unnecessary complexity, or stale comment/doc.
- **`[nit]`** — optional clarity or style suggestion.

For each finding include:
1. `path:line` citation
2. Concrete failure scenario (not vague advice)
3. Smallest recommended fix

If no issues are found, state that explicitly and note which checks/files were reviewed and any residual risks not covered by tests.
