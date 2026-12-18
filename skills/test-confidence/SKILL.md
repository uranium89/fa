---
name: test-confidence
description: Use when adding or changing behavior, when a bug needs a reproduction, or before claiming work is done. Applies to unit, integration, and artifact-level checks.
---

# Test confidence

## Principle

Confidence comes from executing a check, not from reading code and believing it.
Add a check in every phase that can produce one. Pick the strongest check the
phase allows.

## The full menu

This skill chooses the check inside a phase. For the 20 test types, their
thresholds, and the repo-level `TEST_PLAN.md` contract, load
`../test-types/SKILL.md`.

## Phase checks

| Phase | Types | Check | What it proves |
| --- | --- | --- | --- |
| Recon | 6, 7 | Existing suite, then a characterization test | The baseline is known and pinned |
| Contract | 1, 4, 5, 9 | A failing test for the new behavior or bug | The change is observable and absent |
| Build | 1, 8, 9, 16, 18 | Red-green-refactor loop | Each step is driven by a check |
| Integrate | 3, 18 | Real artifact with real input | The wiring and environment work |
| Verify | 7, 10, 12 to 15, 17, 19 | Full suite, static and coverage gates, performance run | Nothing else broke and the SLOs hold |

## Confidence ladder

Weakest to strongest:

1. It compiles or typechecks. Proves syntax.
2. A unit test with mocks everywhere. Proves the mock calls.
3. A unit test on real values. Proves the logic.
4. An integration test through the boundary. Proves the wiring.
5. A real artifact run with real input. Proves the behavior.
6. A failing reproduction, then a pass after the fix. Proves the cause.

Report the level you reached. Do not call level 2 "tested".

## Writing the check

- Name one observable behavior. A return value, an error, a state a caller can
  read, or an effect on an external system.
- Derive the expected value from the requirement or a fixture, never from the
  code under test.
- Run the two-edit check. Break the behavior: the test must fail. Change the
  internals and keep the behavior: the test must pass.
- Pair "this never happens" with a case where it does.
- Assert the error type callers branch on, not the message text.
- Test through the public interface. A private helper call is not behavior.
- For a constant, assert it only when the value is a promise to users.

## Bug protocol

1. Reproduce the bug with a test that fails.
2. Confirm the failure message matches the reported symptom.
3. Fix the cause, not the symptom.
4. Watch the test pass.
5. Run the suite.

If you cannot reproduce the bug, you do not understand it. Say so and collect
more evidence. Do not guess a fix and call it done.

## When the spec and the code disagree

The code is the current behavior, not proof that the behavior is correct. A test
that asserts the spec will fail while the gap is open. Do not leave the suite red
for a product decision no one made.

1. Add a passing test for current behavior. Mark it as a characterization test.
2. Record the gap in a skipped or expected-failure test, or in a tracked issue.
   Cite the spec.
3. Report the conflict and who can resolve it.

Do not silently change the code to match the doc, or the doc to match the code.

## Refactor protocol

1. Run the suite. Record the result.
2. Add a characterization test for behavior the suite does not pin. A
   characterization test records what the code does now, including behavior that
   looks wrong. Mark it as such. It protects the refactor; it does not claim the
   behavior is correct.
3. Change structure only. Behavior and test expectations stay fixed.
4. Run the suite after each small move.

## Integration

Mocks check collaboration, not integration. Run the real thing at least once:

- CLI: run the command with real arguments. Read stdout, stderr, and the exit
  code.
- HTTP: send a request. Read the status and the body.
- UI: drive the flow. Read the rendered result.
- Data: run the migration or job against real-shaped data.

## Verify report

Report the exact commands and their output summary:

```
$ npm test
# 42 passing, 0 failing

$ node bin/cli.js --dry-run
# wrote 0 files, exit 0
```

"Tests pass" without the command and output is a claim, not evidence.

## Flaky tests

A flaky test is broken. Find the shared state, the clock, or the ordering that
causes it. Fix it, or delete it and replace it with a deterministic check. Never
retry until green and report success.

## Red flags

- "The logic looks right."
- "It compiles."
- "We have 90% coverage" as an argument that behavior is correct.
- Mocking the function under test.
- An expected value computed by calling the code under test.
- A bug fix with no failing test before it.
- "The test passed on the second run."
