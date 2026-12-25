# Security Policy

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Email `kuldeep.pal.eng@gmail.com` with:
- A concise description of the issue and affected component (`apps/android`, `apps/backend`, or `src`)
- Steps to reproduce using **synthetic data only**
- Any suggested fix or mitigation

Never include real customer data, live tokens, API keys, statements or PDF passwords in a report.

## Scope & privacy boundaries

- Voice audio never leaves the device.
- Credit card statement PDFs and passwords never leave the device.
- Bill photos are uploaded only after explicit per-image consent when the owner-operated reader is enabled.
- Production `/docs` and `/openapi.json` remain disabled.
