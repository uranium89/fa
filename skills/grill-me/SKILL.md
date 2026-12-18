---
name: grill-me
description: Interview the user relentlessly about every aspect of a plan, design, or requirement until reaching a shared understanding. Use when invoked via /grill-me or /skill:grill-me, or when resolving design decisions before implementation.
---

# Grill Me

Interview the user about every aspect of their task until you reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one.

## Rules

1. **Explore first**: If a question can be answered by reading or searching the codebase, explore the codebase instead of asking the user.
2. **One question at a time**: Ask a single focused question per turn using the `ask_question` tool. Never bundle multiple unrelated decisions into one prompt.
3. **Recommend an answer**: Always put your recommended choice first, prefixed with `(Recommended)`.
4. **Stay read-only during the interview**: Do not edit or write code files while interviewing. Only inspect code and ask clarifying questions.
5. **Follow dependencies**: Resolve foundational architectural decisions before drilling into downstream details that depend on them.
6. **Close with alignment & handoff**: Once every branch of the design tree is resolved, present a concise summary of the agreed design and ask whether to begin `astack` implementation (starting with Frame & Recon).
