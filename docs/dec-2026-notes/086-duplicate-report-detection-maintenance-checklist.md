# Duplicate report detection — maintenance checklist

> December 2026 documentation note #086 for **Amma Odisha**, dated 2026-12-11.
> Part of the December 2026 documentation improvement series (docs-only; no code changes).

## Overview

This note collects the practical maintenance checklist for the duplicate report detection area of
Amma Odisha. The primary file for this area is `src/services/duplicate-check.ts`; start there, then follow
its imports/exports to the surrounding modules listed under "Related files".

Keeping this information in the repository (rather than in chat or a ticket)
means a new contributor can work through it without asking for tribal knowledge.

## What to check

- Review recent changes to this area for anything that should be documented.
- Check dependencies used here for outdated or unpinned versions.
- Look for TODO/FIXME markers and either resolve or file them.
- Confirm error handling covers the failure modes this area can hit.
- Re-read this note and delete anything that is no longer true.

## Related files

- `src/services/duplicate-check.ts` — primary implementation for this area
- `README.md` — project overview, setup, and scripts
- `CHANGELOG.md` — what changed, per release/PR series
- `docs/dec-2026-notes/` — the rest of this December 2026 documentation series

## Suggested follow-ups

- If any step above no longer matches the code, open a small docs PR to correct it.
- If a check fails repeatedly, convert it into an automated test or CI check.
- Link this note from any runbook or issue that touches this area.
