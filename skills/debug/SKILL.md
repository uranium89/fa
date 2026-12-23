---
name: debug
description: Systematic root-cause debugging workflow (reproduce -> isolate -> hypothesize -> minimal fix -> regression lock). Use when invoked via /debug or /skill:debug, or when diagnosing bugs, failing tests, regressions, or unexpected runtime behavior.
---

# Systematic Debugging

Find and fix the root cause with the smallest provable change. Do not guess-and-patch.

## Workflow

1. **Capture symptom & reproduce first**
   - Record the exact failing command, input, error output, and stack trace.
   - Write or run a minimal failing reproduction before proposing a fix.
   - If you cannot reproduce the bug, stop and gather more evidence instead of guessing.

2. **Isolate the failure boundary**
   - Trace the failing value backward: output → transform → state → input/boundary.
   - Read the actual implementation and error paths (never rely on function names or comments).
   - Search callers with `grep` and check `git log -S"<symbol>"` / `git diff` if it looks like a regression.

3. **Rank hypotheses before editing**
   - List 2–3 plausible causes ordered by evidence.
   - Test the cheapest falsifying hypothesis first (read a line, run a narrow check, inspect a fixture).
   - Cross out disproven hypotheses explicitly.

4. **Fix the root cause & lock regression**
   - Apply the smallest fix at the cause (not a defensive workaround at the caller).
   - Add or keep a regression test that fails without the fix and passes with it.
   - Run the reproduction, then the full test suite and relevant typecheck/lint checks.

## Anti-patterns

- Making multiple speculative edits before confirming which assumption broke.
- Swallowing exceptions or weakening assertions to turn a red test green.
- Fixing unrelated issues in the same diff—report them separately.
- Claiming "fixed" without visible passing output from the reproduction command.
