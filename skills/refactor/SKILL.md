---
name: refactor
description: Behavior-preserving refactoring workflow with characterization tests, blast-radius mapping, and incremental green steps. Use when invoked via /refactor or /skill:refactor, or when restructuring, extracting, renaming, or simplifying code without changing observable behavior.
---

# Safe Refactoring

Improve structure while keeping observable behavior strictly unchanged.

## Workflow

1. **Pin current behavior first**
   - Run the existing test suite and record the baseline command and output.
   - Add characterization tests for any behavior you are about to move that is not yet pinned by tests.
   - Mark characterization tests clearly—they record current behavior, not ideal behavior.

2. **Map the blast radius**
   - Trace every caller, public export, serialized format, config schema, and test touching the target symbol.
   - Keep dependency direction clean; if moving a module boundary or adding a pattern, load `../design-patterns/SKILL.md` and name the smell or force.

3. **Move in small green steps**
   - Make one structural move per step (extract helper, rename, inline, split module).
   - Run the relevant tests after every step; never batch unrelated structural moves.
   - Do **not** mix bug fixes or feature changes into a refactor diff—note them separately.

4. **Clean up & verify**
   - Remove dead parameters, single-use wrappers, unused imports, and comments invalidated by the move.
   - Inspect `git diff` to confirm behavior and public contracts are preserved.
   - Run the full suite, typecheck, and lint checks and report exact command outputs.

## Anti-patterns

- Changing behavior and structure in the same commit/diff.
- Adding interfaces, factories, or layers with only one implementation and no named smell.
- Refactoring without first verifying baseline tests run and pass.
