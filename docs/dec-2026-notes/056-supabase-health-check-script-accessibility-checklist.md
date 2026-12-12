# Supabase health check script — accessibility checklist

> December 2026 documentation note #056 for **Amma Odisha**, dated 2026-12-08.
> Part of the December 2026 documentation improvement series (docs-only; no code changes).

## Overview

This note collects the practical accessibility checklist for the supabase health check script area of
Amma Odisha. The primary file for this area is `scripts/check-supabase.mjs`; start there, then follow
its imports/exports to the surrounding modules listed under "Related files".

Keeping this information in the repository (rather than in chat or a ticket)
means a new contributor can work through it without asking for tribal knowledge.

## What to check

- Check that interactive elements in this area are reachable and operable by keyboard.
- Verify visible focus states and sufficient colour contrast on text and controls.
- Confirm icons and images convey meaning without relying on colour alone.
- Check that form errors are announced in text, not colour alone.
- Verify the layout still works at 200% zoom and on a narrow mobile viewport.

## Related files

- `scripts/check-supabase.mjs` — primary implementation for this area
- `README.md` — project overview, setup, and scripts
- `CHANGELOG.md` — what changed, per release/PR series
- `docs/dec-2026-notes/` — the rest of this December 2026 documentation series

## Suggested follow-ups

- If any step above no longer matches the code, open a small docs PR to correct it.
- If a check fails repeatedly, convert it into an automated test or CI check.
- Link this note from any runbook or issue that touches this area.
