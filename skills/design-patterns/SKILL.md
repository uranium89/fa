---
name: design-patterns
description: Use when a change introduces an abstraction, moves a module boundary, chooses a code structure, or someone asks for a design or architecture pattern. Covers object collaboration and system structure.
---

# Design patterns

## Two scales

- System and module structure: `references/architecture.md` lists 24 architecture
  patterns with a code shape and a boundary test. Choose by forces.
- Object collaboration: `references/catalog.md` lists 22 object patterns. Choose
  by smell.

Pick the scale before the pattern. A module boundary change is an architecture
choice even when it looks like a small refactor.

## Principle

A pattern is an answer to a force or a smell. It is not a starting point. Apply
the smallest structure that answers the force.

## Architecture workflow

1. Name the forces: team size, deploy cadence, data consistency, latency,
   change axis, and operational budget.
2. Read `references/architecture.md` and shortlist two patterns.
3. Read each candidate's `avoidWhen` in
   `references/architecture-patterns.json`. Reject the pattern when a condition
   holds.
4. Pick the smaller structure. A monolith is a valid end state.
5. Copy the code shape. Adapt names to the project. Keep the dependency
   direction.
6. Add the boundary test. An architecture without a boundary test decays into
   the old structure.
7. Record the choice and the forces in an ADR or a short architecture note.

### Defaults

| Situation | Start with |
| --- | --- |
| Small team, one deploy | Layered or modular monolith |
| Complex domain, one deploy | Hexagonal or clean inside a modular monolith |
| Independent team deploys | Microservices with contracts and a database per service |
| Audit or replay | Event sourcing, then CQRS for reads |
| Long workflow across services | Saga |
| Legacy migration | Strangler fig with an anti-corruption layer |
| Shared UI state | MVC, MVVM, or Flux by platform |
| Bursty event work | Serverless or event-driven |

Architecture patterns cost operations and team coordination, not just code. A
two-person team that adopts microservices buys on-call, tracing, and data
consistency work.

## Object workflow

1. Name the smell in the code. Use the smell table in `references/catalog.md`.
2. Look up candidate patterns for that smell.
3. Read each candidate's `avoidWhen` in `references/patterns.json`. Reject the
   pattern when a condition holds.
4. Write the smallest version that removes the smell. Delete unused hooks,
   interfaces with one implementation, and parameters nothing passes.
5. Add the test named in `testFocus`.
6. Name the pattern in the code or commit message only if the name helps a
   reader.

If no smell exists, no pattern. Write the plain function.

## Cost check

Answer these before adding an abstraction:

- How many callers or variants exist today? One caller gets a function, not an
  interface.
- What varies, and does it vary at runtime? Runtime choice supports Strategy or
  State. A compile-time choice usually supports a plain function or a subclass.
- Who owns the new type? If it crosses a module boundary, the module that owns
  the data should own the type.
- What breaks if the pattern is removed later? If nothing, do not add it.

## Patterns to reach for last

| Pattern | Default instead | Use the pattern when |
| --- | --- | --- |
| Singleton | Pass the instance in | One process-wide resource has a lifecycle you control |
| Abstract Factory | Factory Method | Several product families must stay consistent |
| Visitor | A function over the type | The element hierarchy is stable and operations keep growing |
| Flyweight | A cache with an eviction policy | Many objects share large identical state, measured |
| Proxy | Decorator without added control | Access control, lazy load, or lifecycle is the point |

## Testing a pattern

Test the promise, not the class names.

- Strategy and State: the client behavior changes when the strategy or state
  changes.
- Observer: every subscriber is notified, unsubscribe stops it, and one failing
  subscriber does not block the rest.
- Decorator and Proxy: the wrapped object keeps its interface, and the added
  behavior applies per call.
- Composite: a leaf and a composite respond to the same operation.
- Factory: the factory returns a working product for every variant.
- Builder: the same steps produce independent, valid objects.
- Chain: a handler passes the request on when it cannot handle it.
- Command: the command performs exactly its effect, and undo works when undo is
  promised.

For an architecture, the test is the boundary:

- An import-direction test fails when an inner layer imports an outer one.
- A module API test fails on a cross-module internal import or shared table.
- A contract test fails when a provider breaks a published schema.
- A migration parity test fails when an old and a new route diverge.

## References

- `references/architecture.md` lists 24 architecture patterns with code shapes,
  forces, costs, and boundary tests.
- `references/architecture-patterns.json` is the machine-readable architecture
  catalog, sourced from the
  [awesome-design-patterns](https://github.com/DovAmir/awesome-design-patterns)
  list.
- `references/catalog.md` maps object smells to patterns and lists every pattern
  with its cost.
- `references/patterns.json` is the machine-readable object catalog, 22
  patterns, sourced from RefactoringGuru.
- Code examples in several languages live in the
  [RefactoringGuru GitHub organization](https://github.com/RefactoringGuru).

## Red flags

- Microservices for one team with one deploy.
- Clean or hexagonal ceremony around a CRUD form.
- A shared database across services.
- CQRS without a read and write asymmetry.
- Event sourcing without an event versioning plan.
- A module boundary with no test.
- A pattern named before a force or a smell.
- An interface with one implementation and no second caller.
- A factory that returns one concrete type.
- A Singleton used to avoid passing a dependency.
- A Visitor added to an unstable hierarchy.
- Wrapper layers that only forward calls.
