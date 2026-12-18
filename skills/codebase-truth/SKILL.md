---
name: codebase-truth
description: Use when reading an unfamiliar repository, before changing behavior, or when code, comments, and docs disagree. Applies to a single function or a whole module.
---

# Codebase truth

## Principle

The codebase is the best truth reference for an agent. Comments and docs are
claims about code. Claims need evidence.

The codebase tells you what the system does. A spec or a request tells you what
it should do. Keep the two claims separate. When they disagree, report the gap
before you pick a side.

## Evidence order

Use the first source that can answer the question. Go down only when the upper
source is silent.

1. Running code and tests. Execute the behavior or the test that covers it.
2. Types, schemas, and public interfaces.
3. Call sites and data flow. Search every caller.
4. Configuration, fixtures, and migrations.
5. Git history. Use `git log -S"<symbol>"` and `git blame` for intent.
6. README and docs.
7. Comments.

A comment is never evidence on its own. It is a hypothesis to test against the
code it describes.

## Recon recipe

1. Read the manifest and the entry points. Find the test command in the manifest
   or the CI config.
2. Run the test suite before touching anything. Record the command and result.
3. Trace the target symbol. Find its definition, every caller, and its tests.
   Use `grep` or `rg`, not memory.
4. Read the tests as the executable specification.
5. Search for an existing helper, type, or pattern before adding a new one.
6. Map the blast radius: public API, serialized data, config, and downstream
   callers.
7. Write a characterization test for behavior you are about to change that no
   test covers.

## Reading the code

- Read the implementation, not the name. A function called `validateEmail` may
  only check for `@`.
- Read the error path. Bugs hide in the branch that returns early.
- Read the boundary where external data becomes a type.
- Read the tests for examples the docs omit.
- Trust the type checker and the running tests over prose.

## Comments

Keep a comment when it explains why, records an invariant, warns about an
external constraint, or links to an issue. Delete a comment that restates the
code, describes behavior the code no longer has, or only marks a section.

When a comment and the code disagree:

1. Treat the code as the behavior and the comment as a possible intent.
2. Check tests and history to see which one is stale.
3. Fix the stale one in the same change. Do not leave the contradiction.

Never cite a comment as proof of behavior. Cite the code or a command.

## Output

Before editing, write the truth table when the task is not trivial:

| Claim | Evidence | Status |
| --- | --- | --- |
| ... | `path:line` or command | verified / false / unknown |

An `unknown` row is a reason to stop and investigate, not a reason to guess.

## Red flags

- "The comment says so."
- "The name suggests so."
- "The docs are clear", with no run of the code.
- Editing a function without reading its callers.
- Adding a helper that already exists.
- Leaving a comment that the change just made false.
