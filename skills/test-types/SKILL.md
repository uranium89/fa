---
name: test-types
description: Use when planning verification for a repository or a change, when deciding which of the 20 test types apply, or when a review asks what is missing. Covers functional, generated, quality, performance, UX, and security testing.
---

# Test types

## Principle

The 20 types are a menu, not a mandate. Pick the ones the risk earns, run them,
and record why each skipped type does not apply. A gap you can name is cheaper
than a check you cannot run.

The catalog is in `references/test-types.md`. The machine-readable source is
`references/test-types.json`.

## The plan

Every non-trivial change or repo-level verification request gets a
`TEST_PLAN.md` at the repo root, or an update to the existing one. The plan has
one row for each of the 20 types.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm test` | Logic changed in `src/discount.js` |
| 3 | Functional tests | skip | none | Library has no runnable surface |
| 8 | Fuzz tests | run | `npm run fuzz -- --time 60s` | Parser accepts untrusted input |

Status values:

- `run`: execute it now and record the command and output.
- `covered`: an existing suite already covers it. Name the suite and command.
- `skip`: it does not apply. Give the reason from `skipWhen` or a repo fact.

A run row without a command is a plan. A skip row without a reason is a gap.

For a one-file change, update the rows the change touches. For a repo-level
ask, all 20 rows appear.

## Selection

1. Classify the change. Which can break: logic, a boundary, a user flow,
   latency, or security?
2. Read the matrix. Mark each type `run`, `covered`, or `skip`.
3. Pick the strongest check the type allows. Prefer a real artifact over a
   mock.
4. Record any threshold override. The defaults are in the matrix.
5. Run every row marked `run` during Verify and report its output.

Tiers set the default:

- `always`: evaluate first, default to run. Types 1, 6, 7, 12, 13, 14.
- `repo`: run when the repository has the surface. Types 2, 3, 4, 5.
- `risk`: run when a trigger applies. Types 8, 9, 10, 11, 15, 16, 17, 18, 19,
  20.

## Phase map

| Phase | Types to use |
| --- | --- |
| Frame | 5 acceptance scenarios from criteria, 20 threat model for sensitive changes |
| Recon | 6 regression, 7 smoke, baseline runs of 1 to 5, 12 to 14 |
| Contract | 1 unit failing test, 4 contract, 5 acceptance, 8 fuzz target, 9 property |
| Design | 9 invariants, 11 formal model, 15 SLOs, 20 threat model |
| Build | 1 unit, 8 fuzz, 9 property, 16 benchmark, 18 UI |
| Verify | every run row, 7 smoke, 10 mutation, 12 static, 13 lint, 14 coverage, 15 performance, 17 usability, 19 penetration |

## Hard rules

- Every known bug gets a test in `regression/`, linked to its issue or commit.
  Every future fix adds one. This type is never skipped.
- A contract break fails CI.
- Security tests run only against environments you own or are authorized to
  test. Never production and never a third party.
- Formal verification targets the 1 to 3 most critical algorithms or state
  machines. If no tool fits the stack, say why and run model checking or
  exhaustive state-space tests as the closest alternative.
- Mutation score and coverage are signals, not correctness. Pair them with
  behavior tests.
- A UI type is skipped with a note when the project has no UI. The note names
  the reason.
- A performance threshold is an SLO, not a benchmark. Name the p95, the error
  rate, and the scenario.
- Every claim in the plan points to a command, a report, or a committed test.

## References

- `references/test-types.md` lists all 20 types with triggers, evidence, tools,
  phases, and skip conditions. It is generated from the JSON.
- `references/test-types.json` is the machine-readable catalog.
- `../test-confidence/SKILL.md` chooses the check inside a phase.
- `../astack/SKILL.md` runs the phase loop.

## Red flags

- "We have tests" with no type, command, or output.
- A skip with no reason.
- A run row that only says "manual check".
- Coverage or mutation score presented as proof of correct behavior.
- A fuzz target with no seed corpus and no time box.
- A penetration test aimed at production.
- A threat model with no test link for any threat.
- Formal verification skipped because it is hard, with no alternative recorded.
