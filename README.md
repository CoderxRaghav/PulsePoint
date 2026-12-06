<p align="center">
  <img src="public/images/hero-poster.png" alt="PulsePoint" width="120" height="120" style="border-radius: 24px;">
</p>

<h1 align="center">PulsePoint</h1>

<p align="center">
  <strong>Student teammate discovery, team formation, and project collaboration platform.</strong>
</p>

<p align="center">
  <a href="#technology-stack"><img src="https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white" alt="Next.js 16"></a>
  <a href="#technology-stack"><img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19"></a>
  <a href="#technology-stack"><img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5"></a>
  <a href="#technology-stack"><img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4"></a>
  <br>
  <a href="#technology-stack"><img src="https://img.shields.io/badge/Firebase_Auth-13-FFCA28?logo=firebase&logoColor=black" alt="Firebase Auth"></a>
  <a href="#technology-stack"><img src="https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?logo=supabase&logoColor=white" alt="Supabase PostgreSQL"></a>
  <a href="#technology-stack"><img src="https://img.shields.io/badge/Groq-AI_Assistant-F55036?logo=groq&logoColor=white" alt="Groq AI"></a>
  <a href="#testing-and-quality"><img src="https://img.shields.io/badge/Tests-189_Passing-brightgreen?logo=vitest&logoColor=white" alt="189 Tests Passing"></a>
  <a href=".github/workflows/ci.yml"><img src="https://img.shields.io/badge/CI-GitHub_Actions-2088FF?logo=githubactions&logoColor=white" alt="GitHub Actions CI"></a>
</p>

<p align="center">
  <a href="#product-overview">Product Overview</a> •
  <a href="#product-features">Features</a> •
  <a href="#technology-stack">Tech Stack</a> •
  <a href="#system-architecture">Architecture</a> •
  <a href="#security-design">Security</a> •
  <a href="#getting-started">Getting Started</a> •
  <a href="#environment-configuration">Environment</a> •
  <a href="#testing-and-quality">Testing</a> •
  <a href="#roadmap">Roadmap</a> •
  <a href="#contributing-and-license">Contributing</a>
</p>

---

## Product Overview

PulsePoint solves the core friction in student software development: **finding the right people to build with**.

Students spend hours posting in Discord servers, Slack channels, and LinkedIn groups trying to find teammates with complementary skills, aligned schedules, and shared project ambition. PulsePoint replaces that chaos with a structured, skill-aware platform.

### What PulsePoint Does

| Domain | Capability |
|--------|------------|
| **Teammate Discovery** | Skill-based recommendations, role matching, availability alignment |
| **Team Formation** | Transactional team creation, join-request workflows, capacity enforcement |
| **Project Collaboration** | Kanban task boards, project metadata, role assignment |
| **Hackathon Discovery** | Curated, verified listings with bookmarks and registration tracking |
| **Student Profiles** | Structured 6-section profiles with completion tracking |
| **AI Assistant** | Groq-powered (`openai/gpt-oss-20b`), context-aware, **disabled by default** |

### Current Status

- **Phase 7A (AI Assistant)**: Implemented, tested, **disabled by default** (`AI_ASSISTANT_ENABLED=false`). Requires founder verification before enabling.
- **Team Formation & Tasks**: Fully implemented with server-only RPC functions, RLS, and Supabase Storage for logos.
- **Hackathon Curation**: Manual, human-verified pipeline. Automated connectors remain disabled pending written authorization.
- **Authentication & Profiles**: Production-ready with Firebase OAuth (Google + GitHub) and Supabase-backed profiles.

---

## Product Features

### Landing Experience
- **Immersive hero** with looping space video (static poster fallback)
- **Session-aware preloader** with accessible skip-to-content
- **Liquid-glass navigation** with mobile drawer
- **Interactive product preview** simulating the workspace
- **6-card feature grid** with development status badges
- **AI workflow demonstration** with privacy disclosure
- **WCAG AA compliant** contrast, reduced-motion support

### Authentication
- `/sign-in` and `/sign-up` with split-screen branding
- Google and GitHub OAuth via Firebase (popup + redirect fallback)
- Intelligent post-auth routing: new users → `/profile/setup`, existing → `/profile`
- Server-side token verification on every privileged route

### Student Profiles
- **Routes**: `/profile/setup` (onboarding), `/profile` (view), `/profile/edit` (editor)
- **6 structured sections**:
  1. Photo picker → Supabase Storage upload
  2. Basic details (name, headline, university, degree, branch, year, city)
  3. Categorized skills with familiarity levels
  4. Preferred team roles (multi-select + custom)
  5. Interests & project goals
  6. Weekly availability & collaboration styles
- Portfolio, GitHub, LinkedIn links
- Real-time completion percentage + live companion preview
- Draft saving before publishing

### Team Formation & Discovery
- `/teams` — Live directory with skill-based recommendations, filters, newest/recruiting
- `/teams/new` — Transactional creation: team + project + first membership + required skills
- `/teams/[id]` — Project details, members, recruitment, join-request workflow
- `/teams/mine` — Membership dashboard; leads review requests, edit, archive, transfer leadership
- **Join requests**: pending → accepted/rejected/withdrawn; capacity rechecked in DB transaction
- **PostgreSQL RPC functions** for all mutations (capacity, member counts atomic)
- **Team logos**: 5 MB upload via `POST /api/teams/logo` to `team-logos` bucket

### Team Collaboration & Tasks
- Kanban board (`todo` / `in_progress` / `done`) per project
- Task CRUD with assignment (`you` / `teammate` / `unassigned`), due dates, status
- Server-validated mutations via `POST /api/teams/[id]/tasks`
- Real-time member count and open positions maintained by DB triggers

### Hackathon Curation
- **Manual-only pipeline** — no automated scraping or connectors
- `/hackathons/manage` — Curator console (allowlist-gated via `HACKATHON_CURATOR_UIDS`)
- Admin API: `POST /api/admin/hackathons`, suggestions queue, archive/restore
- Verified listings only; drafts never exposed publicly
- Bookmarks survive archival; audit log for every privileged action
- Seed script: `npm run seed:hackathons` (validated, idempotent)

### AI Assistant
- **Phase 7A**: Authenticated endpoint (`POST/GET /api/ai/assistant`), Groq `openai/gpt-oss-20b`
- **Phase 7B-1** (approved): Caller-scoped context — own profile, member teams, minimized tasks, saved hackathons
- **Disabled by default** (`AI_ASSISTANT_ENABLED=false`)
- **No persistence**, no tools, no external providers, no write operations
- Privacy disclosure in both UIs (`/assistant` page + floating widget)
- Per-user rate limiting (10 req/5 min + 30 req/day) + Groq org-level backstop

---

## Screenshots

> **Note**: Product screenshots are not yet captured in the repository. The landing page hero assets (`public/images/hero-poster.png`, `public/videos/hero-space.mp4`) are reference media for prototype development. Asset-rights verification must be completed before production deployment.

```markdown
## Placeholder Structure (when screenshots are added)

| Area | Screenshot |
|------|------------|
| Landing Hero | `docs/screenshots/landing-hero.png` |
| Team Directory | `docs/screenshots/teams-directory.png` |
| Team Detail | `docs/screenshots/team-detail.png` |
| Profile Editor | `docs/screenshots/profile-editor.png` |
| Task Board | `docs/screenshots/task-board.png` |
| Hackathon Catalog | `docs/screenshots/hackathons-catalog.png` |
| AI Assistant | `docs/screenshots/assistant-widget.png` |
```

---

## Technology Stack

| Category | Technologies |
|----------|--------------|
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript 5, Tailwind CSS v4 (`@tailwindcss/turbopack`) |
| **Authentication** | Firebase Auth 13 (Google, GitHub OAuth), Firebase Admin 13 (server-side token verification) |
| **Backend / API** | Next.js Route Handlers (server-only), custom `teamJson`/`teamError` helpers |
| **Database** | Supabase PostgreSQL (PostgREST + direct SQL via `supabase-js`), 6 migrations |
| **Storage** | Supabase Storage (`profile-photos`, `team-logos` public buckets, 5 MB limit) |
| **AI Integration** | Groq (`openai/gpt-oss-20b`), OpenAI-compatible Chat Completions, server-only key |
| **Testing** | Vitest 3, React Testing Library, JSDOM, 189 unit/integration tests |
| **Linting** | ESLint 9 (Next.js config), TypeScript strict mode |
| **CI** | GitHub Actions (lint → typecheck → unit tests → build) |

---

## System Architecture

```mermaid
flowchart TB
    subgraph Client["Browser"]
        UI["Next.js App Router (React 19)"]
        Auth["Firebase SDK"]
    end

    subgraph Edge["Next.js Server"]
        Routes["Route Handlers (/api/*)"]
        Middleware["Auth Middleware"]
    end

    subgraph AuthLayer["Identity"]
        FirebaseAuth["Firebase Auth (Google, GitHub)"]
        FirebaseAdmin["Firebase Admin SDK\nToken Verification"]
    end

    subgraph DataLayer["Data & Storage"]
        SupabaseDB["Supabase PostgreSQL\n(RLS + RPC Functions)"]
        SupabaseStorage["Supabase Storage\n(profile-photos, team-logos)"]
    end

    subgraph AI["AI Assistant (Phase 7A)"]
        Groq["Groq API\nopenai/gpt-oss-20b"]
        Context["buildCallerContext()\nUid-scoped retrieval"]
        RateLimit["Per-user Throttle\n(10/5min + 30/day)"]
    end

    UI -->|Firebase ID Token| Routes
    Routes -->|verifyFirebaseIdToken| FirebaseAdmin
    FirebaseAdmin -->|UID| Routes
    Routes -->|SUPABASE_SECRET_KEY| SupabaseDB
    Routes -->|SUPABASE_SECRET_KEY| SupabaseStorage
    Routes -->|Auth + Enabled Check| Context
    Context -->|Groq Chat Completions| Groq
    Routes -->|Rate Limit| RateLimit

    Auth -.-> FirebaseAuth
    FirebaseAuth -.->|ID Token| UI

    classDef server fill:#1e1e2e,color:#cdd6f4;
    classDef client fill:#181825,color:#cdd6f4;
    classDef data fill:#1e1e2e,color:#a6e3a1;
    classDef ai fill:#1e1e2e,color:#fab387;
    class Routes,Middleware,FirebaseAdmin,Context,RateLimit server;
    class UI,Auth client;
    class SupabaseDB,SupabaseStorage data;
    class Groq ai;
```

### Request Flow (Privileged Operations)

```
Browser → Firebase ID Token → Route Handler
  → verifyFirebaseIdToken() → UID
  → Check assistant/config flags
  → Assemble uid-scoped context (Supabase Admin)
  → Groq Chat Completions (server-only key)
  → Response + metadata
```

- **Never** query `teams` or `hackathons` tables from the browser
- **Never** expose `SUPABASE_SECRET_KEY`, `FIREBASE_ADMIN_PRIVATE_KEY`, or `GROQ_API_KEY` to client bundles
- All mutations go through PostgreSQL RPC functions (capacity rechecked in transaction)

---

## Security Design

| Layer | Mechanism |
|-------|-----------|
| **Authentication** | Firebase ID token on every privileged request; verified server-side via `firebase-admin` |
| **Authorization** | UID ownership checks; team membership verified via `team_members.user_uid = verified_uid` |
| **Database Access** | `SUPABASE_SECRET_KEY` (service role) bypasses RLS; only used in Route Handlers after token verification |
| **RLS Policies** | `profiles`: Firebase UID match on `auth.jwt()->>'sub'`; `teams`/`hackathons`: no client policies (server-only) |
| **Input Validation** | Strict body parsing (32 KB limit), message limits (12 msg, 2K chars each, 8K total), schema validation |
| **Secret Handling** | All secrets server-only (`import "server-only"` in `firebase-admin.ts`, `supabase-admin.ts`); `.env.local` gitignored; `.env.example` contains placeholders only |
| **Rate Limiting** | Per-user in-memory throttle (10 req/5 min + 30 req/day); Groq org limits as hard backstop |
| **AI Safety** | No tools, no URL fetching, no persistence, no write ops; system prompt enforces grounding over fluency |

### Environment Variable Classification

| Variable | Scope | Purpose |
|----------|-------|---------|
| `NEXT_PUBLIC_FIREBASE_*` | Client | Firebase web SDK config |
| `FIREBASE_ADMIN_*` | Server | Token verification, Admin SDK |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Server | Database & Storage (service role) |
| `GROQ_API_KEY` | Server | AI Assistant inference |
| `AI_ASSISTANT_ENABLED` | Server | Kill switch (`"true"` enables) |
| `HACKATHON_CURATOR_UIDS` | Server | Admin allowlist (comma-separated UIDs) |
| `NEXT_PUBLIC_FIREBASE_GITHUB_CLIENT_ID` | Client | GitHub OAuth client ID |

---

## Project Structure

```
PulsePoint/
├── .github/workflows/ci.yml          # CI: lint → typecheck → test → build
├── AGENTS.md                         # Architecture invariants & environment rules
├── docs/
│   ├── ai/assistant.md               # AI Assistant architecture & phased scope
│   ├── ai/matching-v1.md             # Deterministic matching rules (separate from AI)
│   ├── hackathons-curation.md        # Manual curation runbook
│   ├── hackathons-sources.md         # External source approval ledger
│   ├── progress-audit.md             # Implementation decision log
│   ├── team-formation.md             # Team workflow & security model
│   └── technical-debt.md             # Known debt items
├── public/
│   ├── images/hero-poster.png        # Hero fallback (reference media)
│   └── videos/hero-space.mp4         # Hero video (reference media)
├── scripts/
│   ├── seed-hackathons.mjs           # Validated seed (dry-run + apply)
│   └── verify-seed-readonly.mjs      # Read-only verification
├── seeds/
│   ├── hackathons.curated.json       # Verified hackathon data
│   └── hackathons.pending.json       # Unverified suggestions
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── admin/hackathons/     # Curator-only admin endpoints
│   │   │   ├── ai/assistant/route.ts # Phase 7A+7B-1 endpoint
│   │   │   ├── hackathons/           # Public catalog + sync + saved
│   │   │   ├── matching/             # Suggest + feedback
│   │   │   ├── profile/              # Profile CRUD + avatar upload
│   │   │   ├── teams/                # Team lifecycle + tasks + logo
│   │   │   └── runtime-check/        # Build-time env validation
│   │   ├── assistant/page.tsx        # Standalone AI chat page
│   │   ├── hackathons/               # Catalog, detail, suggest, manage
│   │   ├── profile/                  # Setup, view, edit
│   │   ├── sign-in/page.tsx          # Firebase OAuth
│   │   ├── sign-up/page.tsx          # Firebase OAuth
│   │   ├── teams/                    # Directory, new, detail, mine
│   │   ├── globals.css               # Design tokens, glassmorphism
│   │   ├── layout.tsx                # Root layout + metadata
│   │   └── page.tsx                  # Landing page assembly
│   ├── components/
│   │   ├── assistant/                # Widget + chat UI
│   │   ├── auth/                     # Forms, initializer, brand panel
│   │   ├── hackathons/               # Cards, filters, hero, squad drawer
│   │   ├── landing/                  # Hero, features, preview, footer, etc.
│   │   ├── profile/                  # Form, view, sidebar, toast
│   │   ├── teams/                    # Cards, details, form, task board
│   │   └── ui/                       # Icons, theme provider, toggle
│   └── lib/
│       ├── aggregator/               # Hackathon source adapters + policy
│       ├── ai/                       # Groq client, context, prompt, rate-limit
│       ├── firebase*.ts              # Client + Admin SDK init
│       ├── supabase-admin.ts         # Server-only Supabase client
│       ├── team-*.ts                 # Server/client team logic + validation
│       ├── matching/                 # Scoring + features + types
│       ├── hackathon-*.ts            # DB, curator, status, validation
│       ├── profile.ts                # Profile helpers
│       └── task-*.ts                 # Task server + validation
├── supabase/migrations/              # 6 SQL migrations (profiles → match_feedback)
├── tests/                            # 189 unit/integration tests (vitest)
└── vercel_production.env             # Production env template (gitignored)
```

---

## Getting Started

### Prerequisites

- **Node.js**: v20 or v24 (tested on v24.21.0)
- **npm**: v10+
- **Firebase Project** with Authentication enabled (Google + GitHub providers)
- **Supabase Project** with PostgreSQL and Storage

### Installation

```bash
git clone https://github.com/CoderxRaghav/PulsePoint.git
cd PulsePoint
npm install
```

### Environment Setup

```bash
cp .env.example .env.local
```

Edit `.env.local` with your project credentials. **Never commit `.env.local` or `vercel_production.env`.**

Required variables:
- `NEXT_PUBLIC_FIREBASE_*` — Firebase web config
- `FIREBASE_ADMIN_*` — Service account for token verification
- `SUPABASE_URL`, `SUPABASE_SECRET_KEY` — Supabase service role
- `GROQ_API_KEY` — Optional; AI assistant remains off without it
- `AI_ASSISTANT_ENABLED` — Set `"true"` to enable (default: `"false"`)
- `HACKATHON_CURATOR_UIDS` — Optional; comma-separated Firebase UIDs for admin access

### Database Migrations

Apply migrations **in order** via Supabase SQL Editor:

```sql
-- 1. Profiles
\i supabase/migrations/20261102000000_create_profiles.sql

-- 2. Hackathons aggregator
\i supabase/migrations/20261107000000_create_hackathons_aggregator.sql
\i supabase/migrations/20261107190000_harden_hackathons_sync.sql

-- 3. Team formation (creates team-logos bucket + RPC functions)
\i supabase/migrations/20261112000000_create_team_formation.sql

-- 4. Match feedback
\i supabase/migrations/20261115000000_create_match_feedback.sql

-- 5. Team tasks
\i supabase/migrations/20261116000000_create_team_tasks.sql

-- 6. Phase 5 opportunities (curated hackathons schema)
\i supabase/migrations/20261117000000_phase5_opportunities.sql
```

Create Storage buckets:
- `profile-photos` (public, 5 MB, JPEG/PNG/WebP/GIF)
- `team-logos` (created by team formation migration)

### Development

```bash
npm run dev
# Open http://localhost:3000
```

### Testing

```bash
# Unit + integration tests (189 tests)
npm test

# TypeScript type checking
npx tsc --noEmit

# Linting
npm run lint

# E2E (requires production server on port 3100 + local env)
npm run test:e2e
```

### Production Build

```bash
npm run build
npm run start
```

---

## Environment Configuration

> **Security**: All secrets live in `.env.local` (gitignored) or deployment secrets. `.env.example` contains **placeholder values only**. Never commit real credentials.

| File | Status | Purpose |
|------|--------|---------|
| `.env.example` | ✅ Tracked | Safe template with placeholders |
| `.env.local` | 🔒 Gitignored | Local development secrets |
| `vercel_production.env` | 🔒 Gitignored | Production deployment template |
| `.env`, `.env.*` | 🔒 Gitignored | All variants protected by `.gitignore` |

**`.gitignore` protection verified:**
```gitignore
.env*.local
.env
.env.production
.env.development
!.env.example
```

No secret-bearing environment file is tracked by Git. `vercel_production.env` exists locally but is untracked.

---

## Testing and Quality

| Command | Description |
|---------|-------------|
| `npm test` | 189 unit/integration tests (Vitest + React Testing Library) |
| `npm run lint` | ESLint (Next.js config) |
| `npx tsc --noEmit` | TypeScript strict type checking |
| `npm run build` | Production compilation + type generation |
| `npm run test:e2e` | Live regression suite (synthetic users, tagged records, ownership-verified cleanup) |

**Test Coverage Areas:**
- AI Assistant: auth gates, Groq error mapping, context scoping, rate limiting
- Context Assembly: profile, teams, projects, tasks, saved hackathons (failure degradation)
- Hackathons: API, curator policy, deduplication, status transitions
- Matching: scoring algorithm, task validation
- Assistant Widget: panel states, chat flow, error handling, sending locks
- Assistant History: trimming, persistence

**CI Pipeline** (`.github/workflows/ci.yml`):
1. `npm ci` (locked install)
2. `npm run lint`
3. `npx tsc --noEmit`
4. `npm test`
5. `npm run build` (with placeholder Firebase config)

---

## Roadmap

### Implemented (Verified)
- ✅ Landing experience, authentication, student profiles
- ✅ Team formation, discovery, join-request workflow
- ✅ Team collaboration (Kanban tasks, role assignment)
- ✅ Hackathon curation pipeline (manual, verified)
- ✅ AI Assistant Phase 7A + 7B-1 (disabled by default)

### Proposed / Under Review (Not Implemented)
| Phase | Scope | Gate |
|-------|-------|------|
| 7B | Richer permission-aware retrieval (broader schemas, citations) | Founder approval + written scope |
| 7C | Project mentoring grounded in caller's projects/teams/goals | Founder approval + evaluation plan |
| 7D | Real-time external info via individually approved providers | Per-provider written approval in ledger |
| 7E | Conversation persistence (chat history) | Migration + retention policy + privacy review |
| 7F | Write-capable actions (e.g., "create a task") | Explicit per-action confirmation + audit logging |

**Reference**: `docs/ai/assistant.md`, `docs/progress-audit.md`, `PulsePoint_Joint_Project_Roadmap.pdf`

---

## Contributing and License

### License
This repository does **not** currently include an open-source license. All rights reserved.

### Contributing
This is a private project with a defined roadmap and approval gates. External contributions are not accepted at this time.

If you are a designated contributor:
1. Follow `AGENTS.md` architecture invariants
2. Run `npm run lint && npx tsc --noEmit && npm test && npm run build` before submitting
3. Never commit environment files or secrets
4. Document approval requirements for any new external provider or data source

---

<p align="center">
  <sub>Built with Next.js 16, React 19, Firebase, Supabase, and Groq.</sub>
</p>