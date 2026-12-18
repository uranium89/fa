# Security Policy

## Supported Versions

`fa` is distributed as a rolling CLI. Security fixes land on the latest release.

| Version | Supported |
| --- | --- |
| Latest release (0.3.x) | ✅ |
| Older releases | ❌ |

## Reporting a Vulnerability

Please do **not** open a public issue for a security problem.

Report privately through GitHub's private vulnerability reporting:

https://github.com/uranium89/fa/security/advisories/new

Include the affected version (`fa --version`), platform, reproduction steps, and impact. If you cannot use the advisory form, open a minimal issue asking for a private contact channel without disclosing details.

## What to Expect

- Acknowledgement within 7 days.
- Triage and severity assessment within 14 days.
- A fix or mitigation for high/critical issues as soon as practical, with credit in the release notes if desired.

## Scope

In scope:

- The `fa` CLI, extension, and bundled skills (`src/`, `skills/`).
- Credential handling (`auth.json`, API keys, OAuth device flow).
- The installer and update path (`install.sh`, `install.ps1`, `fa update`).
- Release artifacts and CI workflows (`.github/workflows/`).

Out of scope:

- Vulnerabilities in upstream Pi packages or model providers (report them upstream).
- Issues that require a compromised local account or physical access.
- Prompt-injection output that does not cross a trust boundary enforced by `fa`.

## Hardening Notes

- Release artifacts ship with SHA256 checksums (`SHA256SUMS.txt`), which the installers verify.
- GitHub Actions are pinned to commit SHAs and kept current by Dependabot.
- `pnpm audit --audit-level high` runs on pull requests, on `main`, and weekly.
