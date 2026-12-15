# Team Workspace v2

The existing team detail page has Overview, Tasks, Chat and Activity panels. My Teams shows unread counts and opens the selected chat. Active members can read team history and send text. Archived teams retain read-only tasks and activity. The chat closes on archive. Permanent team deletion cascades to workspace history.

## Apply the database migration

1. Select the dedicated **pulsepoint E2E** project in the Supabase dashboard. Compare its project reference in Project Settings with the host in the E2E environment. The repository records `fjbqwnkpqcsqlqeiyqrb` as production. The checked local environment points to that host. An E2E project could not be identified from it.
2. Follow the [hosted preflight](workspace-hosted-preflight.md) and compare the [read-only schema inventory](workspace-hosted-preflight.sql) with all seven existing migrations first. Their presence in E2E has not been confirmed. Do not replay the baseline or recommend application until it is confirmed. At a later authorized application stage, if the baseline matches and workspace objects are absent, run the full [workspace migration](../supabase/migrations/20261213000000_team_workspace.sql) once. It runs in a transaction. Install it **before** running the updated task routes. Existing task rows, statuses and memberships carry forward. Activity starts with the next mutation.
3. Leave `WORKSPACE_REALTIME_ENABLED=false` and the private configuration table empty for HTTP-only operation. Chat, read markers, activity and task operations use the existing Firebase-verified API. Refresh retrieves current data. Presence and typing require the live transport.

No hosted migration, Firebase claim change or Realtime settings change was performed during local implementation.

## Configure private Realtime in the E2E project

These are future operator steps, not actions performed during preflight. The [hosted preflight](workspace-hosted-preflight.md) is the activation checklist and records all pending authorization tests.

1. Use a **separate real Firebase test project**. Firebase Auth Emulator tokens are unsigned and cannot authenticate directly to hosted Supabase. Keep `FIREBASE_AUTH_EMULATOR_HOST` unset and do not connect the browser to the emulator. In Firebase Project settings → General, copy the Firebase **Project ID**. In Supabase Authentication → Third-party Auth, add **Firebase Auth** with this exact project ID. The browser and Firebase Admin environment must use that same Firebase project. [Firebase third-party authentication](https://supabase.com/docs/guides/auth/third-party/firebase-auth)
2. In Supabase Realtime → Settings, disable **Allow public access** and save. This setting affects the whole project. Check other channel consumers before changing a shared installation. Keep `workspace_private` and `realtime` outside the Data API exposed schemas. The application subscribes to private Broadcast and Presence. [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)
3. Keep the app flag false and the database configuration empty while preparing. Only at the separately authorized direct-channel test stage, in SQL Editor on the verified E2E project, substitute the Firebase test project ID below. This activates database notifications and eligible private-channel authorization for testing. Bootstrap the synthetic users' `role: authenticated` claims with the test Admin SDK and force-refresh their real ID tokens; the app's claim-preparation endpoint is gated while its flag is false.

   ```sql
   insert into workspace_private.realtime_config (firebase_project_id)
   values ('replace-with-your-firebase-project-id');
   ```

4. In Project Settings → API Keys, copy the **publishable** key beginning with `sb_publishable_`. Set `SUPABASE_PUBLISHABLE_KEY` on the **isolated E2E app**, leaving `WORKSPACE_REALTIME_ENABLED=false`. Execute the preflight's direct-channel authorization matrix with the publishable key and real user ID tokens, including removal while connected and archive. Only after those checks pass with recorded evidence, set `WORKSPACE_REALTIME_ENABLED=true` on that test app and restart its local server for browser feature tests. The API returns only the project URL and publishable key to the browser. `SUPABASE_SECRET_KEY` and Firebase Admin credentials remain server-only.
5. Sign in normally with a synthetic team member. On first use, a verified active member can request the Firebase `role: authenticated` claim for their own UID. The server merges the current custom claims, preserves an existing role, and declines a conflicting role. The client force-refreshes once after provisioning. Subsequent ID token changes update the socket. Keep claim updates coordinated if introducing another custom-claim writer, since Firebase replaces the complete claims object. [Firebase custom claims](https://firebase.google.com/docs/auth/admin/custom-claims)
6. Complete the hosted checks below and record their actual results. Production activation and deployments are outside this preflight. To turn off the E2E transport, remove the singleton row in `workspace_private.realtime_config`, set the app switch to false, and restart the app. Removing the row stops new database notifications and new authorized joins. Stop the test clients too: existing sockets with cached permission can exchange ephemeral presence until reauthorization, token expiry or disconnect. Immediate eviction of hostile sockets is not implemented.

## Delivery and authorization

The verified Firebase UID is the database actor. New public tables use RLS with default-deny browser access. The server invokes narrowly granted functions. Team writes lock the existing team row so membership removal, archive, reassignment and task writes have a defined order. The board includes the task's last observed `updated_at` in the optional `If-Unmodified-Since-Version` header. A conflicting edit returns HTTP 409. Older API clients can continue to submit field patches without this header.

A chat send has a per-sender, per-team UUID idempotency key. The same key and text return the committed message even after an ambiguous timeout or a rate limit. Each sender can post 30 new messages per team per minute. Messages use database-assigned sequence IDs serialized as decimal strings. The history endpoint reads 40 at a time. The browser keeps at most 200 and can return from older history to the latest page.

Read positions live on the membership row. The browser advances the marker after the latest chat message is visible in the focused tab. A late device cannot move it backwards. Counts exclude the reader's own messages. New memberships start at the current latest message. Team members can still open earlier history. Profile display names and avatars respect the existing student visibility setting.

A private topic is `team:<team UUID>:<epoch UUID>`. The policy checks membership, archive state, the exact topic, Firebase issuer, audience, authenticated role and string `sub`. The epoch changes on removal, leadership transfer and archive. The old room gets a content-free roster invalidation. A fresh authorized API request supplies the new topic to current members. Remaining clients re-fetch on rejoin, return to the tab or reconnection. Already delivered records cannot be recalled. Supabase caches authorization on an existing connection until reauthorization. A stale client can briefly see ephemeral activity from other clients still on the retired room. [Realtime authorization caching](https://supabase.com/docs/guides/realtime/authorization)

| Event | Publisher and payload | Client action |
| --- | --- | --- |
| `messages` | Database, `{}` | Refresh the latest chat window and unread count |
| `reads` | Database, `{}` | Refresh unread counts across devices |
| `tasks` | Database, `{}` | Refresh the board and activity |
| `roster` | Database, `{}` | Recheck membership, topic, permissions and history |
| Presence sync | Browser, `{member, typingUntil}` | Match the membership-row ID to the authorized roster and merge connections |

Database Broadcast notifications share the transaction with the durable write. They contain no chat text, task titles or profile data. Clients can receive Broadcast and publish Presence. Typing uses throttled Presence with a short expiry and idle updates. Multiple tabs use separate connection keys. Presence is advisory and has no effect on identity or access checks. My Teams listens for invalidations without tracking the viewer as online in those rooms. [Database Broadcast](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes) · [Presence](https://supabase.com/docs/guides/realtime/presence)

## Verify

Local verification completed on December 14, 2026. Lint, TypeScript, all 216 Vitest tests and the production build passed. A browser fixture exercised desktop dragging, status selection, history pagination, sending, dark mode and a 360-pixel mobile viewport without horizontal overflow. The fixture used mocked API responses.

The migration and SQL assertions passed in disposable local PostgreSQL during implementation. Concurrent sessions deduplicated the same message key and rejected a competing task edit using a stale version. Hosted migrations and Firebase-to-Supabase WebSocket authorization remain unverified. Live transport stays disabled pending the hosted acceptance checks below.

Run `npm run lint`, `npx tsc --noEmit`, `npm test` and `npm run build`. The workspace Vitest cases exercise HTTP authentication, validation, fail-closed configuration, retry keys and message rendering.

For database regressions, initialize a disposable loopback PostgreSQL cluster with the local superuser `workspace_test`. Point `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` to its empty database. From the repository root, run the following as a single command.

```sh
psql -X -v ON_ERROR_STOP=1 -f tests/workspace/local-platform.sql -f supabase/migrations/20261102000000_create_profiles.sql -f supabase/migrations/20261112000000_create_team_formation.sql -f supabase/migrations/20261116000000_create_team_tasks.sql -f supabase/migrations/20261213000000_team_workspace.sql -f tests/workspace/database.sql
```

This exercises real PostgreSQL constraints, functions, triggers, grants and RLS with local stand-ins for Supabase's JWT, topic and send functions. The assertion transaction rolls back its fixtures. The hosted WebSocket and Firebase token exchange require a separate E2E run.

### Hosted acceptance

Use two synthetic members of one tagged E2E team and a third synthetic member of another team. Use separate browser profiles. Follow the ownership-verified cleanup in the existing E2E suite and check the target project independently before creating users or records.

- Confirm both authorized members reach **Live**. Confirm anonymous, wrong-project and other-team tokens cannot subscribe to the private topic. Check that a client cannot publish database Broadcast events. Verify that public channel joins are disabled in the project.
- Exchange messages, reload, load older history, then interrupt the network during a send. Retry and verify a single row and one visible message. Leave Chat closed or scroll up to verify unread counts persist. Open the latest message on another device and check My Teams.
- Open a second tab for one member. Check one online member entry, typing expiry and continued presence after closing one tab. Disconnect, change tasks and chat from the other profile, reconnect and check both panels.
- Move a card by dragging and by its status selector. Reassign it while an older edit is open. Check the stale edit gets 409 and the former assignee loses write access. Check one durable activity per mutation.
- Remove the member with the chat open. Check that its protected API requests fail, the old topic gets the roster invalidation and subsequent database events go to the new topic. Archive the team and confirm tasks and activity stay readable to remaining members while chat closes.
