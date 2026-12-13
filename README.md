<div align="center">

# 🗑️ Amma Odisha

**Crowdsourced garbage reporting & civic accountability for Bhubaneswar, India**

Report garbage dumps with photo + GPS · Auto-detect your ward, MLA & MP · Track resolution over time

[![CI](https://github.com/MrinallSamal-byte/Garbage_Reporter_BBSR/actions/workflows/ci.yml/badge.svg)](https://github.com/MrinallSamal-byte/Garbage_Reporter_BBSR/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Tests](https://img.shields.io/badge/tests-87%20passing-brightgreen)
[![Live site](https://img.shields.io/badge/live-ammaodisha.me-e31b23)](https://www.ammaodisha.me)

</div>

---

Amma Odisha ("Our Odisha") is a bilingual (English / ଓଡ଼ିଆ) progressive web app that lets citizens
report uncollected garbage across Bhubaneswar's **67 wards** — and see exactly which
public representative is accountable for it. Reports age publicly through an escalation
ladder, so neglect becomes visible and measurable.

## ✨ Features

- 📸 **Photo reports with GPS** — camera capture, client-side compression, automatic thumbnail generation
- 🗺️ **Interactive ward map** — MapLibre GL with clustered markers, ward boundaries, and coverage overlay
- 🏛️ **Accountability mapping** — every report resolves to its ward councillor, MLA, and MP with contact channels
- ⏳ **Escalation ladder** — reports visually escalate from *New → Active → Aging → Stale → Critical → Emergency* based on how long they've been unresolved
- 🔁 **Duplicate detection** — nearby open reports are surfaced while filing to reduce noise
- ✅ **Cleanup proofs** — anyone can submit a "cleaned" photo; submissions are re-flagged into the moderation queue for verification
- 👍 **Community upvotes** — one vote per device fingerprint, atomic server-side counters
- 🛡️ **Moderation queue** — admin panel for approve/reject/restore, bulk actions, undo, and keyboard shortcuts
- 🌐 **Bilingual UI** — full English and Odia parity with a translation test guarding drift
- 📱 **Installable PWA** — offline shell via service worker, add-to-homescreen ready
- ⚡ **Realtime updates** — sanitized Supabase Realtime signals keep the public feed live
- 🔒 **Privacy-first design** — no accounts required; exact GPS coordinates are masked to ward centroids in all public surfaces

## 🧱 Tech stack

| Layer | Tools |
|---|---|
| Frontend | React 18, TypeScript, Vite 6, Tailwind CSS 3 |
| Map | MapLibre GL JS 4 + CARTO basemaps |
| Backend | Supabase (Postgres + PostGIS, RLS, Storage, Edge Functions, Realtime) |
| Testing | Vitest 3 (unit), Playwright (e2e) |
| CI/CD | GitHub Actions → Vercel |

## 🚀 Getting started

**Prerequisites:** Node.js ≥ 20 (22 recommended), npm.

```bash
git clone https://github.com/MrinallSamal-byte/Garbage_Reporter_BBSR.git
cd Garbage_Reporter_BBSR
npm install
cp .env.example .env.local   # then fill in your values
npm run dev                  # http://localhost:5173
```

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | yes (prod mode) | Your Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | yes (prod mode) | Browser-safe publishable key (legacy `VITE_SUPABASE_ANON_KEY` also supported) |
| `VITE_ADMIN_FUNCTION_URL` | yes (admin panel) | URL of the `admin-moderation` edge function |
| `VITE_LOCAL_ADMIN_KEY` | no | Enables the static-JSON fallback admin mode (**local dev only** — never set in production) |
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` | seed scripts only | Server-only secret key for seeding (**never** prefix with `VITE_`) |
| `ADMIN_KEY` | edge function | Shared secret the admin panel must send |
| `ADMIN_ALLOWED_ORIGINS` | edge function | CORS allow-list for admin calls |

> Without Supabase env vars the app runs in **demo mode**: static seed data from
> `/public/*.json`, fully functional UI, localStorage persistence. Great for exploring the codebase.

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite dev server |
| `npm run build` | Typecheck (`tsc -b`) + production build |
| `npm run lint` | ESLint with zero-warning policy |
| `npm run typecheck` | TypeScript project build check |
| `npm test` | Run unit tests (Vitest) |
| `npm run e2e` | Run Playwright e2e suite |
| `npm run check:supabase` | Round-trip health probe of a Supabase project |
| `npm run seed:pull` | Import seed data from a source project |
| `npm run seed:supabase` | Upsert seed data into your project (`SEED_DRY_RUN=1` to preview) |

## 🏗️ Architecture

```
┌───────────────────────────── Browser ─────────────────────────────┐
│  React SPA (no router lib — history API)                          │
│  ├─ PublicApp  : feed, map, report wizard, profiles, modals       │
│  ├─ AdminPanel : moderation queue (lazy-loaded)                   │
│  └─ MapView    : MapLibre GL clusters + ward layers (lazy-loaded) │
│                                                                   │
│  Backend abstraction (src/services/backend.ts)                    │
│  ├─ LocalBackend    : static JSON seeds + localStorage (demo)     │
│  └─ SupabaseBackend : PostgREST views/RPCs, Storage XHR uploads,  │
│                       realtime subscriptions w/ reconnect         │
└───────────────┬───────────────────────────────────────────────────┘
                │ anon key (RLS-scoped)
┌───────────────▼───────────── Supabase ────────────────────────────┐
│  garbage_reports ──▶ public_garbage_reports VIEW (approved-only,  │
│  report_upvotes      GPS masked to ward centroid)                 │
│  wards / representatives / ward_escalations                       │
│  Storage: garbage-photos bucket (insert-only for clients)         │
│  Edge fn: admin-moderation (ADMIN_KEY header, service role)       │
│  Realtime: sanitized change-signal tables                         │
└───────────────────────────────────────────────────────────────────┘
```

Deep dive: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Security model: [SECURITY.md](SECURITY.md)

## 🗄️ Database setup (your own instance)

1. Create a Supabase project
2. `supabase link && supabase db push` — applies migrations in `supabase/migrations/`
3. Deploy the edge function: `supabase functions deploy admin-moderation`
4. Set its secrets: `ADMIN_KEY`, `ADMIN_ALLOWED_ORIGINS`
5. Fill `.env.local` and run `npm run check:supabase` to verify

## 🤝 Contributing

PRs welcome! See [CONTRIBUTING.md](CONTRIBUTING.md). Every PR runs lint + typecheck +
87 unit tests + build in CI — please make sure they pass locally first:

```bash
npm run lint && npm run typecheck && npm test
```

## 🐛 Reporting issues

Found a bug or have a feature idea? Open an issue using the templates.
Security vulnerabilities: please follow [SECURITY.md](SECURITY.md) — do not open public issues.

## 📜 License

[MIT](LICENSE) © Amma Odisha contributors

---

<div align="center">
<sub>Built for a cleaner Bhubaneswar 🇮🇳 · ଅମା ଓଡ଼ିଶା, ସ୍ୱଚ୍ଛ ଓଡ଼ିଶା</sub>
</div>

## December 2026 documentation notes

One docs-only improvement per PR during December 2026:

- [Map view component — operations handbook](docs/dec-2026-notes/001-map-view-component-operations-handbook.md) (2026-12-01)
- [Public reporting app — operations handbook](docs/dec-2026-notes/002-public-reporting-app-operations-handbook.md) (2026-12-01)
- [Admin panel — operations handbook](docs/dec-2026-notes/003-admin-panel-operations-handbook.md) (2026-12-01)
- [Error boundary — operations handbook](docs/dec-2026-notes/004-error-boundary-operations-handbook.md) (2026-12-01)
- [Backend service layer — operations handbook](docs/dec-2026-notes/005-backend-service-layer-operations-handbook.md) (2026-12-01)
- [Duplicate report detection — operations handbook](docs/dec-2026-notes/006-duplicate-report-detection-operations-handbook.md) (2026-12-01)
- [Report escalation rules — operations handbook](docs/dec-2026-notes/007-report-escalation-rules-operations-handbook.md) (2026-12-02)
- [Geolocation helpers — operations handbook](docs/dec-2026-notes/008-geolocation-helpers-operations-handbook.md) (2026-12-02)
- [Internationalisation service — operations handbook](docs/dec-2026-notes/009-internationalisation-service-operations-handbook.md) (2026-12-02)
- [My Reports tracking — operations handbook](docs/dec-2026-notes/010-my-reports-tracking-operations-handbook.md) (2026-12-02)
- [Report image handling — operations handbook](docs/dec-2026-notes/011-report-image-handling-operations-handbook.md) (2026-12-02)
- [Share flows — operations handbook](docs/dec-2026-notes/012-share-flows-operations-handbook.md) (2026-12-02)
- [App limits and constants — operations handbook](docs/dec-2026-notes/013-app-limits-and-constants-operations-handbook.md) (2026-12-02)
- [Map markers and coverage — operations handbook](docs/dec-2026-notes/014-map-markers-and-coverage-operations-handbook.md) (2026-12-02)
- [Supabase seeding scripts — operations handbook](docs/dec-2026-notes/015-supabase-seeding-scripts-operations-handbook.md) (2026-12-03)
- [Supabase health check script — operations handbook](docs/dec-2026-notes/016-supabase-health-check-script-operations-handbook.md) (2026-12-03)
- [Ward and boundary data — operations handbook](docs/dec-2026-notes/017-ward-and-boundary-data-operations-handbook.md) (2026-12-03)
- [Service worker and PWA cache — operations handbook](docs/dec-2026-notes/018-service-worker-and-pwa-cache-operations-handbook.md) (2026-12-03)
- [PWA manifest — operations handbook](docs/dec-2026-notes/019-pwa-manifest-operations-handbook.md) (2026-12-03)
- [Playwright end-to-end tests — operations handbook](docs/dec-2026-notes/020-playwright-end-to-end-tests-operations-handbook.md) (2026-12-03)
- [Map view component — troubleshooting guide](docs/dec-2026-notes/021-map-view-component-troubleshooting-guide.md) (2026-12-03)
- [Public reporting app — troubleshooting guide](docs/dec-2026-notes/022-public-reporting-app-troubleshooting-guide.md) (2026-12-03)
- [Admin panel — troubleshooting guide](docs/dec-2026-notes/023-admin-panel-troubleshooting-guide.md) (2026-12-04)
- [Error boundary — troubleshooting guide](docs/dec-2026-notes/024-error-boundary-troubleshooting-guide.md) (2026-12-04)
- [Backend service layer — troubleshooting guide](docs/dec-2026-notes/025-backend-service-layer-troubleshooting-guide.md) (2026-12-04)
- [Duplicate report detection — troubleshooting guide](docs/dec-2026-notes/026-duplicate-report-detection-troubleshooting-guide.md) (2026-12-04)
- [Report escalation rules — troubleshooting guide](docs/dec-2026-notes/027-report-escalation-rules-troubleshooting-guide.md) (2026-12-04)
- [Geolocation helpers — troubleshooting guide](docs/dec-2026-notes/028-geolocation-helpers-troubleshooting-guide.md) (2026-12-04)
- [Internationalisation service — troubleshooting guide](docs/dec-2026-notes/029-internationalisation-service-troubleshooting-guide.md) (2026-12-04)
- [My Reports tracking — troubleshooting guide](docs/dec-2026-notes/030-my-reports-tracking-troubleshooting-guide.md) (2026-12-04)
- [Report image handling — troubleshooting guide](docs/dec-2026-notes/031-report-image-handling-troubleshooting-guide.md) (2026-12-05)
- [Share flows — troubleshooting guide](docs/dec-2026-notes/032-share-flows-troubleshooting-guide.md) (2026-12-05)
- [App limits and constants — troubleshooting guide](docs/dec-2026-notes/033-app-limits-and-constants-troubleshooting-guide.md) (2026-12-05)
- [Map markers and coverage — troubleshooting guide](docs/dec-2026-notes/034-map-markers-and-coverage-troubleshooting-guide.md) (2026-12-05)
- [Supabase seeding scripts — troubleshooting guide](docs/dec-2026-notes/035-supabase-seeding-scripts-troubleshooting-guide.md) (2026-12-05)
- [Supabase health check script — troubleshooting guide](docs/dec-2026-notes/036-supabase-health-check-script-troubleshooting-guide.md) (2026-12-05)
- [Ward and boundary data — troubleshooting guide](docs/dec-2026-notes/037-ward-and-boundary-data-troubleshooting-guide.md) (2026-12-05)
- [Service worker and PWA cache — troubleshooting guide](docs/dec-2026-notes/038-service-worker-and-pwa-cache-troubleshooting-guide.md) (2026-12-05)
- [PWA manifest — troubleshooting guide](docs/dec-2026-notes/039-pwa-manifest-troubleshooting-guide.md) (2026-12-05)
- [Playwright end-to-end tests — troubleshooting guide](docs/dec-2026-notes/040-playwright-end-to-end-tests-troubleshooting-guide.md) (2026-12-06)
- [Map view component — accessibility checklist](docs/dec-2026-notes/041-map-view-component-accessibility-checklist.md) (2026-12-06)
- [Public reporting app — accessibility checklist](docs/dec-2026-notes/042-public-reporting-app-accessibility-checklist.md) (2026-12-06)
- [Admin panel — accessibility checklist](docs/dec-2026-notes/043-admin-panel-accessibility-checklist.md) (2026-12-06)
- [Error boundary — accessibility checklist](docs/dec-2026-notes/044-error-boundary-accessibility-checklist.md) (2026-12-06)
- [Backend service layer — accessibility checklist](docs/dec-2026-notes/045-backend-service-layer-accessibility-checklist.md) (2026-12-06)
- [Duplicate report detection — accessibility checklist](docs/dec-2026-notes/046-duplicate-report-detection-accessibility-checklist.md) (2026-12-06)
- [Report escalation rules — accessibility checklist](docs/dec-2026-notes/047-report-escalation-rules-accessibility-checklist.md) (2026-12-06)
- [Geolocation helpers — accessibility checklist](docs/dec-2026-notes/048-geolocation-helpers-accessibility-checklist.md) (2026-12-07)
- [Internationalisation service — accessibility checklist](docs/dec-2026-notes/049-internationalisation-service-accessibility-checklist.md) (2026-12-07)
- [My Reports tracking — accessibility checklist](docs/dec-2026-notes/050-my-reports-tracking-accessibility-checklist.md) (2026-12-07)
- [Report image handling — accessibility checklist](docs/dec-2026-notes/051-report-image-handling-accessibility-checklist.md) (2026-12-07)
- [Share flows — accessibility checklist](docs/dec-2026-notes/052-share-flows-accessibility-checklist.md) (2026-12-07)
- [App limits and constants — accessibility checklist](docs/dec-2026-notes/053-app-limits-and-constants-accessibility-checklist.md) (2026-12-07)
- [Map markers and coverage — accessibility checklist](docs/dec-2026-notes/054-map-markers-and-coverage-accessibility-checklist.md) (2026-12-07)
- [Supabase seeding scripts — accessibility checklist](docs/dec-2026-notes/055-supabase-seeding-scripts-accessibility-checklist.md) (2026-12-07)
- [Supabase health check script — accessibility checklist](docs/dec-2026-notes/056-supabase-health-check-script-accessibility-checklist.md) (2026-12-08)
- [Ward and boundary data — accessibility checklist](docs/dec-2026-notes/057-ward-and-boundary-data-accessibility-checklist.md) (2026-12-08)
- [Service worker and PWA cache — accessibility checklist](docs/dec-2026-notes/058-service-worker-and-pwa-cache-accessibility-checklist.md) (2026-12-08)
- [PWA manifest — accessibility checklist](docs/dec-2026-notes/059-pwa-manifest-accessibility-checklist.md) (2026-12-08)
- [Playwright end-to-end tests — accessibility checklist](docs/dec-2026-notes/060-playwright-end-to-end-tests-accessibility-checklist.md) (2026-12-08)
- [Map view component — testing notes](docs/dec-2026-notes/061-map-view-component-testing-notes.md) (2026-12-08)
- [Public reporting app — testing notes](docs/dec-2026-notes/062-public-reporting-app-testing-notes.md) (2026-12-08)
- [Admin panel — testing notes](docs/dec-2026-notes/063-admin-panel-testing-notes.md) (2026-12-08)
- [Error boundary — testing notes](docs/dec-2026-notes/064-error-boundary-testing-notes.md) (2026-12-09)
- [Backend service layer — testing notes](docs/dec-2026-notes/065-backend-service-layer-testing-notes.md) (2026-12-09)
- [Duplicate report detection — testing notes](docs/dec-2026-notes/066-duplicate-report-detection-testing-notes.md) (2026-12-09)
- [Report escalation rules — testing notes](docs/dec-2026-notes/067-report-escalation-rules-testing-notes.md) (2026-12-09)
- [Geolocation helpers — testing notes](docs/dec-2026-notes/068-geolocation-helpers-testing-notes.md) (2026-12-09)
- [Internationalisation service — testing notes](docs/dec-2026-notes/069-internationalisation-service-testing-notes.md) (2026-12-09)
- [My Reports tracking — testing notes](docs/dec-2026-notes/070-my-reports-tracking-testing-notes.md) (2026-12-09)
- [Report image handling — testing notes](docs/dec-2026-notes/071-report-image-handling-testing-notes.md) (2026-12-09)
- [Share flows — testing notes](docs/dec-2026-notes/072-share-flows-testing-notes.md) (2026-12-09)
- [App limits and constants — testing notes](docs/dec-2026-notes/073-app-limits-and-constants-testing-notes.md) (2026-12-10)
- [Map markers and coverage — testing notes](docs/dec-2026-notes/074-map-markers-and-coverage-testing-notes.md) (2026-12-10)
- [Supabase seeding scripts — testing notes](docs/dec-2026-notes/075-supabase-seeding-scripts-testing-notes.md) (2026-12-10)
- [Supabase health check script — testing notes](docs/dec-2026-notes/076-supabase-health-check-script-testing-notes.md) (2026-12-10)
- [Ward and boundary data — testing notes](docs/dec-2026-notes/077-ward-and-boundary-data-testing-notes.md) (2026-12-10)
- [Service worker and PWA cache — testing notes](docs/dec-2026-notes/078-service-worker-and-pwa-cache-testing-notes.md) (2026-12-10)
- [PWA manifest — testing notes](docs/dec-2026-notes/079-pwa-manifest-testing-notes.md) (2026-12-10)
- [Playwright end-to-end tests — testing notes](docs/dec-2026-notes/080-playwright-end-to-end-tests-testing-notes.md) (2026-12-10)
- [Map view component — maintenance checklist](docs/dec-2026-notes/081-map-view-component-maintenance-checklist.md) (2026-12-11)
- [Public reporting app — maintenance checklist](docs/dec-2026-notes/082-public-reporting-app-maintenance-checklist.md) (2026-12-11)
- [Admin panel — maintenance checklist](docs/dec-2026-notes/083-admin-panel-maintenance-checklist.md) (2026-12-11)
- [Error boundary — maintenance checklist](docs/dec-2026-notes/084-error-boundary-maintenance-checklist.md) (2026-12-11)
- [Backend service layer — maintenance checklist](docs/dec-2026-notes/085-backend-service-layer-maintenance-checklist.md) (2026-12-11)
- [Duplicate report detection — maintenance checklist](docs/dec-2026-notes/086-duplicate-report-detection-maintenance-checklist.md) (2026-12-11)
- [Report escalation rules — maintenance checklist](docs/dec-2026-notes/087-report-escalation-rules-maintenance-checklist.md) (2026-12-11)
- [Geolocation helpers — maintenance checklist](docs/dec-2026-notes/088-geolocation-helpers-maintenance-checklist.md) (2026-12-11)
- [Internationalisation service — maintenance checklist](docs/dec-2026-notes/089-internationalisation-service-maintenance-checklist.md) (2026-12-12)
- [My Reports tracking — maintenance checklist](docs/dec-2026-notes/090-my-reports-tracking-maintenance-checklist.md) (2026-12-12)
- [Report image handling — maintenance checklist](docs/dec-2026-notes/091-report-image-handling-maintenance-checklist.md) (2026-12-12)
- [Share flows — maintenance checklist](docs/dec-2026-notes/092-share-flows-maintenance-checklist.md) (2026-12-12)
- [App limits and constants — maintenance checklist](docs/dec-2026-notes/093-app-limits-and-constants-maintenance-checklist.md) (2026-12-12)
- [Map markers and coverage — maintenance checklist](docs/dec-2026-notes/094-map-markers-and-coverage-maintenance-checklist.md) (2026-12-12)
- [Supabase seeding scripts — maintenance checklist](docs/dec-2026-notes/095-supabase-seeding-scripts-maintenance-checklist.md) (2026-12-12)
- [Supabase health check script — maintenance checklist](docs/dec-2026-notes/096-supabase-health-check-script-maintenance-checklist.md) (2026-12-12)
- [Ward and boundary data — maintenance checklist](docs/dec-2026-notes/097-ward-and-boundary-data-maintenance-checklist.md) (2026-12-13)
- [Service worker and PWA cache — maintenance checklist](docs/dec-2026-notes/098-service-worker-and-pwa-cache-maintenance-checklist.md) (2026-12-13)
- [PWA manifest — maintenance checklist](docs/dec-2026-notes/099-pwa-manifest-maintenance-checklist.md) (2026-12-13)
- [Playwright end-to-end tests — maintenance checklist](docs/dec-2026-notes/100-playwright-end-to-end-tests-maintenance-checklist.md) (2026-12-13)
