---
name: astack
description: Use when starting or resuming a coding task in a repository, when a change must be trusted without a full read, or when handing work to another agent. Covers features, bug fixes, refactors, and reviews.
---

# astack

## Goal

Make the smallest change that the repository can prove correct.

## The three rules

1. The codebase is the source of truth for current behavior. Run it, read it,
   trace it. A comment or README that describes current behavior is wrong until
   the code proves otherwise. A spec states intent, so a conflict between the
   spec and the code is a gap to report, not a fact to assume.
2. Every behavior claim ends with an executable check chosen from the 20-type
   matrix. A phase without one produces a guess.
3. A design pattern is an answer to a named smell. No smell, no pattern.

## Phase loop

Run the phases in order. Each phase has a gate. Open a gate with an artifact,
not a claim.

### 1. Frame

Restate the goal in one sentence. Name the observable behavior that changes and
who observes it. Find the smallest change that delivers it. List what you do not
know.

Gate: one-sentence goal and an explicit list of unknowns.

### 2. Recon

Load `../codebase-truth/SKILL.md` and follow it.

Produce a truth table for every claim the change depends on:

| Claim | Evidence | Status |
| --- | --- | --- |
| Orders under 100 get 5% | `src/discount.js:4` | verified |
| Every order gets 10% | `README.md:12` | false, code gives 5% under 100 |

Run the existing test suite. Record the command and the result.

Gate: every claim cites `path:line` or a command, and the baseline suite has a
recorded result.

### 3. Contract

Load `../test-confidence/SKILL.md` and `../test-types/SKILL.md` and follow them.

Write the check before the change.

- Bug: a reproduction that fails now.
- Feature: the smallest test of the new observable behavior.
- Refactor: the existing suite plus a characterization test for behavior it
  misses.

Select the applicable test types and record them in `TEST_PLAN.md`. A repo-level
task lists all 20 rows. A one-file change lists the rows it touches.

Gate: a check that fails for the expected reason, and a test plan that names a
command or a skip reason for every applicable type.

### 4. Design

Name the data shape before the code. Write down the types, the fields, the
states, and the boundary where external data is parsed.

If the change adds an abstraction or moves a module boundary, load
`../design-patterns/SKILL.md`. Name the smell for an object pattern or the
forces for an architecture pattern. Record the choice, its cost, and its test
focus. If there is no smell and no force, write the smallest function that
works.

Gate: data shapes named, and either a pattern record or the sentence "no smell,
no new abstraction".

### 5. Build

Work in small steps. For each step:

1. Add one failing test.
2. Make it pass with the smallest change.
3. Refactor with the suite green.

Keep the diff inside the blast radius mapped in Recon. Do not fix unrelated bugs
in the same change. File them.

Gate: the suite is green after every step.

### 6. Verify

1. Run every row marked `run` in `TEST_PLAN.md`. Record each command and its
   summary line.
2. Run the full suite. Record the command and the summary line.
3. Run the real artifact the user will use. For a CLI, run the command. For an
   HTTP service, send a request. For a UI, drive the flow.
4. Read the diff. Check for debug output, commented-out code, unrelated edits,
   and comments the change made false.
5. Report the commands and their output.

Gate: every run row and the full suite have visible output.

## Stop conditions

Stop and report when:

- The test suite cannot run.
- The request contradicts the current behavior and the correct behavior is not
  stated.
- The next step is irreversible and no one approved it.

If a phase cannot finish, say which artifact is missing. Do not continue on a
guess.

## Scope

Small task, one file, obvious test: run Frame, Contract, Build, Verify. Skip the
full Recon table and the Design gate with one line each. Update only the
`TEST_PLAN.md` rows the change touches. Never skip Contract or Verify.
