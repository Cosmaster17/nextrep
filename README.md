# NextRep

**Hevy registra. NextRep decide la prossima mossa.**

NextRep is a closed-loop progression agent for Hevy Labs. After a workout it
classifies exercises as **Sale**, **Pilota automatico**, **Stallo**, **Calo** or
**Dati insufficienti**, shows the numerical evidence, proposes one bounded
micro-change per key exercise, and prepares a routine copy only after the user
approves each change.

This repository contains the NextRep MVP, deployed on Vercel (`cosimo8/nextrep`, https://nextrep-swart.vercel.app) with Hevy OAuth, real import, approved routine-copy creation and Supabase persistence verified live on the owner's account on 23 Dec 2026:

- demo mode based on the 21 Dec 2026 verdict, with verdict / evidence / diff
  approve-reject screens;
- real Hevy import for a connected account: server-only paginated workout and
  routine fetch, defensive normalization, deterministic verdict on the real
  history and a routine diff (deployed 23 Dec 2026, commit
  `77e1b03a0d558dc51f1b7c9e6fcf8c93f48dd7d2`; owner dashboard verified live:
  26 workouts, 6 routines at import time, latest verdict 225 reps / 4,800 kg /
  18 sets);
- approved routine-copy creation (deployed 23 Dec 2026, commit `cc8f4bb`,
  Vercel auto-deploy, verified live on the owner's account): server
  re-imports and re-derives the diff, validates routine fingerprint +
  approved change ids (409 if changed, no write), preserves
  warmup/superset/rest/notes/rep_range, anti-duplicate check,
  POST /v1/routines only after explicit UI confirmation, read-back
  verification; original routine never modified. Live proof: owner approved
  Romanian Deadlift 14×8/8/8 → 14.5×6, 14×8, 14×8 and Cable Crunch
  20×12/12 → 21×10, 20×12, confirmed creation, and
  "C | Full Body – Volume e completamento · NextRep" was created and verified
  with read-back; independent API check showed the copy created
  2026-12-23T18:28:07Z with correct sets and the original unchanged
  (8 routines total, including a separate non-NextRep routine "Copia").
  Note: the owner's browser first served the cached local-preview UI;
  reloading with `?v=routine-copy-1` loaded the new build and approvals were
  redone before creation;
- deterministic TypeScript progression engine with tests;
- Hevy OAuth authorize, callback and refresh route structure;
- Hevy webhook route with HMAC verification and idempotent recording;
- Supabase persistence layer (**live and verified 23 Dec 2026 evening**):
  organization `NextRep` (Free), project `nextrep` (Free) in Central EU
  (Frankfurt) `eu-central-1`, ref `sueviudbcfipqmslflcg`, Healthy; schema with
  7 tables applied; Vercel Production `SUPABASE_URL` (Config) +
  `SUPABASE_SERVICE_ROLE_KEY` (Secret), values never in chat; code pushed
  `03b3dea`, `/api/health` reports `supabaseConfigured=true`. Server-only
  PostgREST client with no extra dependency, encrypted token storage in
  `oauth_tokens`, per-user refresh locking via conditional
  `refresh_locked_until` claim, webhook idempotency on the `webhook_events`
  unique key, audit log and prescription records. Without the env vars the
  encrypted-cookie session and local webhook store remain the fallback, and
  legacy cookie sessions migrate to the DB on first import. Grant lesson:
  first live import wrote 0 rows because `service_role` lacked table grants
  (RLS bypass alone is not enough); grants applied live and added to
  `supabase/schema.sql` (push `d1d7441`). Live re-import verified
  `users=1`, `oauth_tokens=1`, `audit_log=1` (action `import`,
  2026-12-23T18:43:22Z), `webhook_events=0`, `prescriptions=0`.
- Disconnect/data deletion (implemented locally 23 Dec 2026, **not yet
  deployed or tested on real data**): `POST /api/hevy/disconnect` with
  `{mode:"disconnect"|"delete", confirm:true}`, identity only from the
  encrypted session cookie (client ids ignored). Disconnect deletes stored
  OAuth tokens, sets `users.disconnected_at`, writes audit `disconnect` and
  clears the cookie, keeping NextRep history; delete removes audit rows and
  webhook events first, then the `users` row (cascade tokens/snapshots/
  exercise states/prescriptions), and clears the cookie. Hevy workouts and
  routines are never touched. Without Supabase configured it only clears the
  cookie and honestly reports `persisted:false`. Dashboard "Account Hevy"
  section explains the difference with a two-step confirmation; demo buttons
  are disabled. Mock-Supabase tests cover both modes, cascade order,
  idempotent re-delete, no-session/invalid and no-leak.
- no real credentials in this code; Hevy writes happen only through the
  approved routine-copy flow above.

## Run locally

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. Demo mode works without any environment
variables. Clicking **Connect Hevy** without OAuth configuration returns to the
demo with a clear missing-configuration notice instead of crashing.

Verification commands:

```bash
npm test
npm run lint
npm run build
```

`npm run lint` currently runs the TypeScript compiler in no-emit mode.

## Environment

Copy `.env.example` to `.env.local` and fill values locally or in hosting
secrets. Never commit `.env.local`.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_APP_URL` | Public origin, for example `http://localhost:3000` locally or the Vercel URL in production. |
| `HEVY_CLIENT_ID` | OAuth client ID from the Hevy Developer Portal. Server-only. |
| `HEVY_CLIENT_SECRET` | OAuth client secret and webhook HMAC key. Server-only. |
| `HEVY_REDIRECT_URI` | Exact callback registered in Hevy, ending in `/api/hevy/callback`. |
| `TOKEN_ENCRYPTION_KEY` | 32-byte AES key as base64 or 64 hex characters. Server-only. |
| `SUPABASE_URL` | Supabase project URL (production: Config in Vercel). Not required for demo. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only database key (production: Secret in Vercel). Never expose to the browser. |

Generate a token encryption key locally, for example:

```bash
openssl rand -base64 32
```

Store the result only in `.env.local` or the hosting secret manager.

## Register the Hevy OAuth app

1. Deploy the app over HTTPS first, or use a stable HTTPS tunnel for testing.
   Hevy redirect and webhook URLs must be exact and public for real users.
2. Open the Hevy Developer Portal and create the **NextRep** OAuth app under
   Cosimo's developer account.
3. Register the redirect URI exactly:

   ```text
   https://YOUR_DOMAIN/api/hevy/callback
   ```

4. Register the webhook URL exactly:

   ```text
   https://YOUR_DOMAIN/api/hevy/webhook
   ```

5. Request only these scopes:

   ```text
   read-workout read-routine modify-routine
   ```

6. Put the client ID and client secret in Vercel environment variables. Do not
   paste them into chat, issues, screenshots or this repository.
7. Set `NEXT_PUBLIC_APP_URL=https://YOUR_DOMAIN` and
   `HEVY_REDIRECT_URI=https://YOUR_DOMAIN/api/hevy/callback`.
8. Redeploy, then test connect, callback, refresh and a signed webhook with a
   non-owner Hevy account before inviting other testers.

Hevy OAuth apps initially work for up to 10 accounts before integration
review, according to the construction plan. Judges must be able to connect
their own Hevy accounts, so demo mode is a supplement, not a substitute.

## Deploy on Vercel

Production is deployed from `Cosmaster17/nextrep` `main` to Vercel team `cosimo8`, canonical URL https://nextrep-swart.vercel.app, with Hevy OAuth configured and real import verified live on the owner account (23 Dec 2026). The steps below describe the setup for a new deployment.

1. Create or connect a GitHub repository owned by the project owner.
2. Import the repository into Vercel as a Next.js project.
3. Add every server environment variable above in Vercel Project Settings.
4. Deploy and note the production HTTPS domain.
5. Register that domain's callback and webhook URLs in Hevy exactly as shown
   above. If the domain changes, update Hevy and environment variables before
   testing OAuth again.
6. Create a Supabase project, apply `supabase/schema.sql` (including the
   `service_role` table grants — RLS bypass alone does not grant access),
   and add `SUPABASE_URL` plus `SUPABASE_SERVICE_ROLE_KEY` to Vercel secrets.
   Production project `nextrep` (`eu-central-1`) is already live and verified.
7. Verify Supabase-backed storage live (health flag, OAuth connect, import,
   refresh-under-lock, webhook duplicate) before opening the app beyond
   private testing. Owner import/audit persistence verified 23 Dec 2026.

## Architecture

```text
src/app/page.tsx                         Demo entry point
src/components/DemoDashboard.tsx         Verdict, evidence and diff UI
src/lib/demo-data.ts                     21 Dec 2026 demo history and routine
src/lib/engine.ts                        Deterministic metrics/classification/diff
src/lib/config.ts                        Server env validation and scopes
src/lib/crypto.ts                        AES-256-GCM and HMAC helpers
src/lib/hevy-oauth.ts                    Authorize URL, token exchange, refresh
src/lib/hevy-client.ts                   Server-only paginated Hevy API client
src/lib/hevy-import.ts                   Payload normalization + verdict builder
src/lib/hevy-session.ts                  Encrypted session cookie helpers
src/app/api/hevy/import/route.ts         Real import endpoint (no tokens out)
src/lib/supabase.ts                      Server-only PostgREST persistence, refresh lock, audit
src/lib/webhook-store.ts                 Local fallback webhook idempotency
src/app/api/hevy/connect/route.ts        OAuth start + signed state cookie
src/app/api/hevy/callback/route.ts       State check + server token exchange
src/app/api/hevy/refresh/route.ts        Rotating refresh-token flow
src/app/api/hevy/webhook/route.ts        Raw-body HMAC + fast queued response
src/app/api/health/route.ts              Non-secret configuration status
supabase/schema.sql                      Production tables, indexes and RLS
```

## Safety rules

- The deterministic engine owns numbers, classifications and increment limits.
- A proposed load increase changes only the first set and is capped at 5% of
  that set's load.
- No progression is proposed for **Calo** or **Dati insufficienti**.
- The original routine is never overwritten by the MVP design. Approved
  changes produce a separate `· NextRep` routine copy.
- AI, when added, may prioritize and explain only inside deterministic limits.
  It must not invent metrics or write directly to Hevy.
- OAuth state is random, signed and stored in an httpOnly cookie.
- Token exchange and refresh happen server-side only.
- Tokens are encrypted with AES-256-GCM, in the httpOnly cookie and, when
  Supabase is configured, in `oauth_tokens` ciphertext columns. Refresh is
  serialized per user with a conditional lock claim because Hevy refresh
  tokens rotate and are single-use; contenders wait for the holder's rotated
  bundle instead of refreshing themselves. The service-role key is
  server-only and never logged; Supabase errors expose status only.
- Webhook signatures are verified against the raw body with timing-safe HMAC
  comparison before JSON is trusted.
- Webhook handling is idempotent by `userId:workoutId`: unique
  `webhook_events.idempotency_key` insert when Supabase is configured, local
  file/memory store as fallback otherwise.
- Logs and error responses must never contain client secrets, access tokens,
  refresh tokens or full health payloads.
- User data must not be sold or used to train models.

## What remains before a real Hevy Labs submission

1. Real import is deployed and verified live on the owner's history; still verify refresh rotation and sparse histories with non-owner accounts.
2. Supabase persistence is live and verified on the owner account (project
   `nextrep`, `eu-central-1`, health `supabaseConfigured=true`, import wrote
   users/oauth_tokens/audit rows); still verify refresh-under-lock and
   webhook-duplicate behaviour under real Hevy deliveries.
3. Routine-copy creation is deployed and verified live with the owner's
   explicit approval; audit/prescription recording is implemented with the
   now-live Supabase layer.
4. Process queued webhook events and verify prescription outcomes after the
   next comparable workout.
5. Disconnect/data deletion implemented locally 23 Dec 2026 (endpoint
   `POST /api/hevy/disconnect`, two-step UI confirmation, privacy page
   updated; 47/47 tests). Not yet deployed or exercised on real data: after
   deploy, verify only UI presence live until the owner chooses to test
   disconnect/delete. Support page still to add.
6. Test from a clean browser with non-owner Hevy accounts, including sparse
   histories.
7. Prepare the public repository, live link, three screenshots and Labs form
   copy without any secret material.
