# Team Workspace v2 hosted E2E preflight

Reviewed December 14, 2026. Hosted readiness is blocked pending identification and inspection of the E2E project. The available local environment matches the documented production Supabase reference, `fjbqwnkpqcsqlqeiyqrb`. No E2E connection is available in the inspected configuration.

The effective local application Realtime gate evaluates to false and the publishable key is absent. These were checked without printing credentials. Actual hosted settings, the database configuration row and Firebase token claims remain unverified. No hosted database was contacted, and no migrations, hosted settings changes, deployments, commits or pushes were performed for this preflight. The previously reported 216 passing local tests are not hosted authorization evidence.

## A. Migration inventory and dependency order

Exactly one new migration exists, [20261213000000_team_workspace.sql](../supabase/migrations/20261213000000_team_workspace.sql).

| Order | Exact filename | Dependency and evidence to compare |
| --- | --- | --- |
| 1 | `20261102000000_create_profiles.sql` | Supabase `auth.jwt()` and roles; profiles, timestamp trigger and Firebase policies |
| 2 | `20261107000000_create_hackathons_aggregator.sql` | Supabase auth/roles; hackathons, sync state, bookmarks and initial global state row |
| 3 | `20261107190000_harden_hackathons_sync.sql` | #2; revised constraints/grants, both sync-lock functions, columns, indexes and disabled source rows |
| 4 | `20261112000000_create_team_formation.sql` | Supabase roles and `storage.buckets`; five team tables, seven transactional RPCs, grants and public `team-logos` bucket settings |
| 5 | `20261115000000_create_match_feedback.sql` | #4 teams; feedback table, indexes and service-only grants |
| 6 | `20261116000000_create_team_tasks.sql` | #4 teams; tasks, status constraints, timestamp trigger and service-only grants |
| 7 | `20261117000000_phase5_opportunities.sql` | #2 and #3 hackathons; suggestions, audit log, curator columns, partial unique slug index, archival function and final catalog policy |
| 8 | `20261213000000_team_workspace.sql` | #1, #4, #6 and managed Realtime; workspace tables, functions, triggers and five private-channel policies |

The new migration directly depends on profiles, team formation, tasks, `auth.jwt()`, `realtime.topic()` and `realtime.send(jsonb,text,text,boolean)`. It moves `public.remove_team_member(text,uuid,text)` into its private schema and creates a public wrapper with the same signature and argument names. It is the only untracked/new migration; the other seven are existing files. Neither `docs/workspace-hosted-preflight.sql` nor `tests/workspace/*.sql` is an application migration.

**The seven baseline migrations have not been confirmed in E2E.** On the verified E2E project, manually run the [read-only catalog inventory](workspace-hosted-preflight.sql) and compare its definitions with all seven files, including the final definitions after later migrations. Mere table existence does not prove equivalence. Inspect the migration ledger if present, but manual SQL Editor applications may have no ledger entries.

Resolve missing objects or drift before deciding which migrations to apply. If all seven match and workspace objects are absent, the single workspace file is the next migration. A partially applied or already installed workspace requires separate reconciliation. The migration is transactional and intended for one application; `create schema workspace_private` and the added columns are deliberately not idempotent. Do not replay the baseline blindly: #3 and #7 change the same catalog policy, #4 replaces team functions, and #6 replaces the task timestamp function.

Capture the E2E project reference, inventory output, reviewer/date, and a PASS/DRIFT/MISSING result for each of #1–#7. Also compare the bucket settings and required sync-state rows, which are not included in a schema-only dump. The historical production E2E reports in this repository do not establish the schema of a separate E2E project. Until this evidence exists, **no hosted migration application is recommended**.

## B. SQL and permission review

No mandatory SQL change was identified in the workspace migration by static review. This finding does not establish hosted executability.

| Object or behavior | Finding |
| --- | --- |
| Messages and activity | RLS enabled, browser grants revoked, service-only RPC execution. Durable reads and writes check current membership. |
| Read positions | Stored on the existing membership row. Its RLS/grants protect the added column. The RPC validates that the message belongs to the team and moves the marker forward only. |
| Team/task grants | Existing table grants and policies are retained. Leaders manage task metadata, assignment and deletion. Members change only their assigned task's status. |
| Archive | Task writes fail. Remaining members retain task/activity reads. Chat operations and new private subscriptions are denied. |
| Elevated helpers | Fixed empty search paths. Private helper execution revoked from browser roles except the boolean topic predicate required by RLS. |
| Function replacements | The task timestamp trigger becomes monotonic. The membership-removal wrapper captures the verified actor and invokes the existing implementation. |
| Realtime policy scope | Exact team/epoch topic, string Firebase UID, issuer, audience, role, active membership and archive state are checked. Restrictive guards constrain workspace topics alongside other permissive policies. |
| Browser publication | Presence is allowed for authorized members. Browser Broadcast publication to workspace topics is denied. Database events contain empty invalidation payloads. |

No policy on `public.teams`, `team_members`, `team_tasks` or the other existing team tables is dropped or replaced. The new file does not grant browser access to those tables. Existing service-role table privileges remain, so the server credential is still trusted and must never enter a browser authorization test. The durable-data boundary is the Firebase-verified route plus its service-only RPC, not a browser SELECT policy. The actor argument is derived from the verified token, never from the request body.

The changes to existing SQL objects are explicit: add `teams.workspace_epoch`; add `team_members.last_read_message`; replace the body of `set_team_tasks_updated_at()`; relocate/wrap `remove_team_member`; attach membership and team triggers. The original removal function still performs its permission checks and updates capacity inside its transaction. Compare its pre-application definition and ACL with the baseline, and compare the relocated definition after application. Review other features' `team:` topic usage: the new restrictive policies intentionally reserve that namespace.

The new authorization requires a membership row even for a leader. The previous task helper accepted the leader UID alone. After confirming the baseline tables exist, this read-only integrity check must return zero.

```sql
select count(*) as leaders_without_membership
from public.teams t
where not exists (
  select from public.team_members m
  where m.team_id = t.id and m.user_uid = t.leader_uid
);
```

Supabase's managed `realtime.messages` owner is normally `supabase_realtime_admin`. Its `postgres` role can manage policies through Supabase's delegated privileges. The migration creates five policies and performs no structural alteration of the managed table or creation of objects inside `realtime`. The documented ownership restriction therefore requires no SQL workaround in this file. In particular, do not add `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY`, change its owner or try to grant the managed owner role: even the redundant RLS statement fails ownership checks. Verify the target's actual role, existing RLS and managed functions with the catalog report. A missing `pg_extension` entry alone does not establish that Supabase's policy delegation is unavailable. [Supabase ownership guidance](https://supabase.com/kb/troubleshooting/realtime-must-be-owner-of-table-messages)

Exclude `tests/workspace/local-platform.sql` from hosted application. It creates local stand-ins for Supabase-managed objects.

## C. Manual Supabase E2E setup

These are future operator steps, conditional on approval to activate the isolated E2E environment.

1. Select the intended E2E project. Record its Project Settings reference and project URL. Compare the credentials' target against that reference before using them. The production reference above must not be selected.
2. Run the read-only inventory as `postgres` in SQL Editor. Confirm the seven baseline migrations, leader-membership integrity, existing Realtime policies, RLS status, and managed function signatures. Verify the workspace migration has not already been applied. Save the output before application for the permission comparison. Do not use SQL Editor's `anon` or `authenticated` role to apply DDL.
3. Only after the baseline is confirmed and the future application stage is authorized, apply the workspace migration manually, as a complete transaction. Install it before running the updated task routes. Re-run the inventory and compare existing table policies/grants, all five new Realtime policies and service-only RPC privileges. Read `workspace_private.realtime_config` as `postgres` and confirm zero rows before the test stage.
4. In Authentication → Third-party Auth → Add integration, select Firebase and enter the real Firebase test project's exact **Project ID**, then save/enable the integration. This is the Firebase third-party integration, not a Supabase Google OAuth provider. Do not enter a Firebase API key or private key in the Project ID field. [Firebase integration](https://supabase.com/docs/guides/auth/third-party/firebase-auth)
5. In Realtime → Settings, disable Allow public access and save. In Data API settings, keep `workspace_private` and `realtime` out of exposed schemas. The implementation uses database Broadcast and requires no Postgres Changes publication entries for the workspace tables. [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)
6. Obtain the E2E URL, server secret and `sb_publishable_` key from Project Settings → API Keys / the project's Connect panel. Configure an isolated test app directory with only test credentials. Keep the app's Realtime flag false. Do not change the existing production-targeting `.env.local`. Inspect inherited shell variables too; they can override environment files. The current gate accepts only an HTTPS `*.supabase.co` URL and an `sb_publishable_` key, not the legacy JWT anon key or a custom-domain URL.
7. At the explicitly authorized direct-channel test stage, insert the configuration row below on E2E only. Its presence enables database notifications and eligible private-topic authorization.

```sql
insert into workspace_private.realtime_config (firebase_project_id)
values ('REPLACE_WITH_REAL_FIREBASE_TEST_PROJECT_ID');
```

## D. Separate real Firebase test project

1. Create a real Firebase project dedicated to this test, for example PulsePoint Workspace E2E. Record its unique Project ID.
2. Register a Web app in Project settings → General and copy its Firebase web configuration.
3. Open Security → Authentication (or Authentication in the project's navigation) → Sign-in method, enable Email/Password and save. In Authentication → Settings → Authorized domains, explicitly add `localhost` for `http://localhost:3100`, and any other test hostname actually used. Use domain names without schemes or ports. [Password authentication setup](https://firebase.google.com/docs/auth/web/password-auth)
4. In Project settings → Service accounts → Firebase Admin SDK, choose Generate new private key and store the downloaded test-project credentials outside version control. Use its `project_id`, `client_email` and `private_key` for the three `FIREBASE_ADMIN_*` variables. Keep the private key server-side. [Firebase Admin setup](https://firebase.google.com/docs/admin/setup)
5. Create synthetic users A, B and C with a unique `e2etest-<run>-` UID/email tag using the test Admin SDK, complete their profiles, and use the application to make A leader of `E2E Test <run> Alpha`, B its member, and C leader/member of `E2E Test <run> Beta`. Record the run's exact UIDs and resource IDs. Create a separate synthetic account without a role claim for the negative-token test. Do not import production accounts, profiles or memberships.
6. Use the test Admin SDK to provision the authenticated role for A, B and C only; leave the negative-test account without it. Preserve existing custom claims and stop on conflicting roles. The app's claim-preparation API remains gated while its Realtime flag is false, so direct-channel tests require this separate administrative bootstrap.
7. Sign in through the real Firebase client and call `getIdToken(true)`. Verify the resulting ID token with the test Admin SDK, then check the claims below. Pass the ID token to Supabase. A Firebase Admin custom sign-in token must first be exchanged through Firebase sign-in.

For step 6, with `testAuth` initialized from the dedicated test project's Admin credentials and `testUid` taken from the recorded synthetic run manifest, the exact claim update is:

```js
const { customClaims = {} } = await testAuth.getUser(testUid);
if (customClaims.role !== undefined && customClaims.role !== "authenticated") {
  throw new Error("Conflicting role; stop and review this test account.");
}
await testAuth.setCustomUserClaims(testUid, { ...customClaims, role: "authenticated" });
```

| Claim | Expected |
| --- | --- |
| `role` | `authenticated` |
| `iss` | `https://securetoken.google.com/<test-project-id>` |
| `aud` | Exact test Project ID |
| `sub` | Signed-in synthetic Firebase UID |
| `exp` | Future expiration |

For each actor, assert the claims on an Admin-verified ID token and record only the assertions, UID and expiry, never the bearer token. Check the configured project ID at all four points: Firebase Web, Firebase Admin, Supabase third-party integration and `workspace_private.realtime_config`. `allowed_topic()` uses `auth.jwt()->>'sub'` as text, not `auth.uid()`; it checks exact issuer/audience/role, a current membership row, a non-archived team and the current full topic including its epoch. The test account's actual claim is still **unverified** in this preflight.

Claims become available in newly issued ID tokens. Inspect claim assertions without logging tokens or credentials. The implementation preserves existing custom claims and refuses an existing conflicting role. Firebase replaces the complete custom-claims object, so concurrent independent claim writers require coordination. [Firebase custom claims](https://firebase.google.com/docs/auth/admin/custom-claims)

Firebase Auth Emulator tokens are unsigned. They cannot authenticate directly with hosted Supabase's Firebase JWT verification. Keep `FIREBASE_AUTH_EMULATOR_HOST` unset and avoid `connectAuthEmulator` for this test environment. [Emulator token limitations](https://firebase.google.com/docs/emulator-suite/connect_auth)

## E. Environment variable names

| Use | Variables |
| --- | --- |
| Firebase Web configuration | `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID` |
| Firebase Admin | `FIREBASE_ADMIN_PROJECT_ID`, `FIREBASE_ADMIN_CLIENT_EMAIL`, `FIREBASE_ADMIN_PRIVATE_KEY` |
| Supabase | `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY` |
| Activation | `WORKSPACE_REALTIME_ENABLED`, initially false |

The Firebase Admin and Web project IDs must match each other, the Supabase third-party integration and the SQL configuration row. Preserve literal backslash-n sequences in the private key as required by this repository. Rebuild after changing public variables. Keep `AI_ASSISTANT_ENABLED=false` and `HACKATHON_CURATOR_UIDS` empty for this scope.

`FIREBASE_AUTH_EMULATOR_HOST` must be absent from the app and runner processes. No `NEXT_PUBLIC_SUPABASE_SECRET_KEY`, Supabase JWT signing secret, or Firebase private key in public configuration is needed. `NEXT_PUBLIC_FIREBASE_GITHUB_CLIENT_ID` is optional and not required for Email/Password tests.

The existing E2E scripts read `.env.local` directly and hardcode `http://localhost:3100`. They do not independently prove the project is E2E and do not implement this hosted WebSocket matrix. Use a separately verified test directory/environment and inspect both the app target and runner target before execution. `npm run test:e2e` uses `&&` between the runner and cleanup, so a failed runner skips automatic cleanup; reconcile the ownership-checked run manifest explicitly. Its shared OS-temp state filename also means runs must not overlap.

## F. Security risks and blockers

- E2E identity, seven-migration baseline, managed-role privileges, Firebase integration and actual ID-token claims are unverified. Application approval is blocked on those checks.
- Supabase caches authorization on active channels. It rechecks on a new join or a new JWT sent over the socket, not on every message. The client uses an `accessToken` callback, updates tokens through `onIdTokenChanged` and `realtime.setAuth`, and cleans up channels on logout, unmount and topic changes. The installed SDK sends an `access_token` update only when the token string changes; calling `setAuth` with the same cached token is not a revocation mechanism. [Authorization caching](https://supabase.com/docs/guides/realtime/authorization)
- After a membership-removal transaction commits, subsequent protected workspace API operations fail. The database rotates the topic epoch so future durable notifications use a new channel. The old room receives a final empty roster invalidation. The client now invalidates the old channel generation immediately on that event, removes its channels, suppresses stale callbacks, reloads state and rejoins the current epoch. A hostile socket can ignore the event and remain connected; fresh joins are denied and durable events do not reach it, but Supabase's cached authorization can still acknowledge its own ephemeral Presence/typing tracking until disconnect, reauthorization or token expiry. **Immediate eviction of every existing socket is not implemented.** Already received information cannot be recalled.
- Protected Workspace APIs use Firebase Admin `verifyIdToken` with the optional revoked-token check and return 401 after account-level session revocation. Other APIs using the shared verifier without that flag, and already-authorized Realtime sockets, can retain access until their next verification, reconnect, token expiry or disconnect. [Firebase session revocation](https://firebase.google.com/docs/auth/admin/manage-sessions)
- Presence payloads are supplied by authorized clients and remain advisory. The client configures a participant key and sends only a bounded typing expiry; Supabase may add an opaque `presence_ref`. Neither the key nor payload may establish authorization or authoritative identity. `WORKSPACE_PRESENCE_ENABLED=false` is an emergency disable mechanism that leaves durable Realtime invalidations available.
- Local Realtime is disabled now. The flag is an operator gate, with no automatic test-pass attestation. The database configuration row is a separate gate. Setting the app flag false alone does not retract already open sockets or stop database notifications.
- Hosted SQL execution has not been tested by the disposable local SQL fixture. A managed-schema permission error requires investigation of the target's supported role and privileges.
- Archive rotates the epoch and denies chat/history/read-marker/state operations and task writes. Remaining members can read tasks and activity. Existing membership-removal and leadership-transfer permissions are retained; archive is not a new blanket prohibition on every team-management operation.
- The new authenticated-role claim also makes existing authenticated Data API policies reachable. Profiles/bookmark policies do not independently pin one exact Firebase project. Keep the isolated hosted integration restricted to the intended test project and verify foreign-project rejection. Do not add broad authenticated policies or use SQL Editor/service-role results as proof of browser authorization.

## G. Activation sequence and hosted matrix

Every test below is pending. No hosted success is claimed.

1. Confirm the E2E project and baseline schema. Establish the separate real Firebase project and isolated app configuration.
2. Apply the workspace migration manually after the baseline passes. Configure Firebase integration and private-only channels.
3. Keep the app Realtime flag false. Provision test claims and verify real ID tokens.
4. With future authorization to begin isolated E2E testing, populate the private configuration row and use a direct Supabase client test harness while **the app flag remains false**. This is a deliberate database/channel activation for the tests, not a claim that all Realtime is still off. Use only the publishable key and each actor's Firebase ID token: `createClient(url, publishableKey, { accessToken: () => user.getIdToken() })`, `await client.realtime.setAuth(await user.getIdToken())`, and `client.channel(topic, { config: { private: true } })`. Retrieve topics through `GET /api/teams/<id>/workspace` as an authorized member. Deliberately give the full topic to the outsider harness; topic secrecy must not be the security boundary. Run all authorization rows in the matrix, including connected-member removal and archive, before the app gate changes.
5. After the authorization tests pass with recorded evidence (and the retired-channel limitation is accepted), set only the isolated E2E app's `WORKSPACE_REALTIME_ENABLED=true` and, only for the Presence/typing feature rows, `WORKSPACE_PRESENCE_ENABLED=true`; restart its local server. Execute all feature tests below in separate browser profiles. Confirm the returned Realtime config contains the URL, publishable key and the explicit Presence gate. No deployment or production activation is part of this plan's execution during preflight.
6. On any authorization failure, disable the E2E app transport and stop test clients. Remove the E2E private configuration row if database notifications and new subscriptions must stop. Cached sockets require disconnect/expiry. Investigate before another activation attempt.
7. Record pass/fail evidence, then clean up only resources whose ownership matches the synthetic run manifest. Production activation is outside this preflight.

| Stage / case | Test and required outcome | Evidence to retain |
| --- | --- | --- |
| Authorization: positive control | A and B join Alpha's exact private topic using real signed Firebase ID tokens. Observe a database Broadcast and Presence so a broken transport cannot make a negative test look successful. | Claims assertions, subscription status and received event names |
| Authorization: outsider | C attempts Alpha's known exact topic. No Alpha Broadcast or Presence is received/published; its workspace/task/activity APIs return 403. Repeat on the correct topic after C successfully joins Beta. | Rejected channel status/error and API statuses, with positive controls |
| Authorization: invalid credentials | Anonymous, missing-role, unsigned emulator, tampered, expired and validly signed foreign-project ID tokens fail. An Admin custom sign-in token must not work as an ID token. Do not create an extra integration to make foreign tokens accepted. A tampered issuer only tests signature rejection, not the issuer policy. | Each credential case separately; mark unavailable fixtures BLOCKED |
| Authorization: publication/data access | Even A cannot publish browser Broadcast events (`messages`, `tasks`, `reads`, `roster`) over WebSocket or HTTP. A may track Presence. Browser REST access to messages/activity/read markers and direct `workspace_*` RPC calls with a forged actor is denied. Public channel joins fail. | Publish results, zero peer Broadcast receipt, REST status/empty visibility and unchanged synthetic data |
| Authorization and UI: removal while connected | Hold B's old socket open and ignore roster callbacks; remove B through the app. After commit, workspace reads/writes/tasks/activity fail with 403. A gets a different epoch. B must fail a fresh join to both old and new exact topics, even when told the new topic. Send new messages/tasks: no durable events reach B. Repeat with a cooperative UI and token refresh/reconnect. | Removal commit/response time, old/new topic, API results, captured events and retired-room Presence duration |
| Authorization and UI: archive | Archive Alpha with sockets open. New joins to its old/current topic fail. Chat history/send/state/read-marker operations return 409 for remaining members, task writes fail, inbox omits Alpha, tasks/activity remain readable. Outsiders still fail. Existing sockets have the same retired-room caveat. | API/channel results and read-only UI screenshots |
| Feature: two teammates | On a fresh active fixture, A and B exchange messages in separate browser profiles. Each committed message appears once in both browsers. | Message IDs and both browser views |
| Feature: persistence and retries | Refresh restores messages. Retry an ambiguous send with the original key and verify one durable message ID. Older history loads without moving the visible anchor. | IDs before/after refresh/retry and history view |
| Feature: typing and Presence | Typing excludes self, is throttled (three-second interval) and expires (about 5.2 seconds). Two B tabs produce one teammate entry. Closing one tab retains B's presence through the other. Malformed/unknown Presence does not grant access. | Both browser views, timings and multi-tab results |
| Feature: task updates | A creates, assigns, edits, moves and deletes a task. B observes updates without refresh. B can change only an assigned task's status; title/assignment/delete and unassigned-task edits fail. A stale version returns 409. Reassignment removes B's status permission. One activity is recorded per actual mutation. | Task versions, API statuses, activity IDs and both browser views |
| Feature: unread counts | Own messages are excluded. Hidden/unfocused/scrolled-away chat retains unread state. Reading the latest fetched history updates the marker across devices and My Teams. Older devices cannot move it backwards. Cross-team message markers fail. | Counts and marker IDs before/after each action |
| Authorization and feature: token lifecycle | Force a new Firebase token while connected and observe `access_token` update. Wait through normal automatic token renewal. Test logout/account switch, network loss and reconnect; recover missed chat/task/unread state. Repeat with removed membership. Separately document Firebase account revocation until expiry; do not report immediate invalidation as implemented. | Token expiry times only, socket lifecycle and API outcomes; no bearer tokens |
| Gate and cleanup | App flag false produces no app sockets; empty DB config denies fresh joins and suppresses notifications. Neither action proves old sockets are evicted. Delete only records/accounts whose IDs and tags match this run's manifest. | Gate responses, connection observations and ownership-checked cleanup |

For every row record NOT RUN / BLOCKED / PASS / FAIL, time, E2E Supabase reference, Firebase project ID, tested revision or migration hash, actor labels and redacted evidence. **All rows are NOT RUN at this preflight.** The current repository has no hosted workspace runner that executes this matrix; local mocks and the old API E2E script cannot supply this evidence.
