/* Read-only production metadata audit. Never mints user tokens or prints secrets. */
/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS audit, invoked directly by Node. */
const fs = require('node:fs');
function env(file) {
  const values = {};
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match) values[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return values;
}
async function main() {
  const local = env('.env.local');
  const deployed = env('vercel_production.env');
  const expected = 'https://fjbqwnkpqcsqlqeiyqrb.supabase.co';
  if (local.SUPABASE_URL !== expected) throw new Error('Production Supabase identity mismatch');
  const project = local.FIREBASE_ADMIN_PROJECT_ID;
  if (!project || project !== local.NEXT_PUBLIC_FIREBASE_PROJECT_ID || project !== deployed.FIREBASE_ADMIN_PROJECT_ID || project !== deployed.NEXT_PUBLIC_FIREBASE_PROJECT_ID) throw new Error('Firebase configuration identity mismatch');
  console.log(JSON.stringify({ supabase: expected, firebase: project, storedProductionFirebaseMatches: true, localRealtimeFlag: local.WORKSPACE_REALTIME_ENABLED ?? 'absent', localPresenceFlag: local.WORKSPACE_PRESENCE_ENABLED ?? 'absent', databaseCredentialConfigured: Boolean(local.DATABASE_URL || local.SUPABASE_DB_URL || process.env.PGHOST) }));
  const request = async (label, url, headers, select) => {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      const data = await r.json().catch(() => ({}));
      console.log(JSON.stringify({ label, status: r.status, ...(r.ok ? select(data) : { code: data.code, schemaHint: data.code === 'PGRST106' ? data.hint : undefined }) }));
    } catch { console.log(JSON.stringify({ label, blocked: 'network or credential access unavailable' })); }
  };
  const headers = { apikey: local.SUPABASE_SECRET_KEY };
  await request('Data API exposed public metadata', expected + '/rest/v1/', headers, data => ({ exposedPaths: Object.keys(data.paths || {}), title: data.info?.title }));
  for (const schema of ['workspace_private', 'realtime']) {
    await request('Data API schema ' + schema, expected + '/rest/v1/', { ...headers, 'Accept-Profile': schema }, data => ({ exposedPaths: Object.keys(data.paths || {}) }));
  }
  await request('GitHub production commit checks', 'https://api.github.com/repos/CoderxRaghav/PulsePoint/commits/e76867cfaa83085703e915da6eb356d12ba1ec9d/status', { 'User-Agent': 'PulsePoint-readonly-audit' }, data => ({ state: data.state, statuses: data.statuses?.map(s => ({ context: s.context, state: s.state, targetUrl: s.target_url, updatedAt: s.updated_at })) }));
  await request('GitHub deployment metadata', 'https://api.github.com/repos/CoderxRaghav/PulsePoint/deployments?per_page=5', { 'User-Agent': 'PulsePoint-readonly-audit' }, data => ({ deployments: Array.isArray(data) ? data.map(d => ({ id: d.id, sha: d.sha, environment: d.environment, createdAt: d.created_at })) : [] }));
  const { GoogleAuth } = require('google-auth-library');
  try {
    const google = new GoogleAuth({ credentials: { client_email: local.FIREBASE_ADMIN_CLIENT_EMAIL, private_key: local.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, '\n') }, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
    const access = await (await google.getClient()).getAccessToken();
    await request('Firebase live project identity', 'https://firebase.googleapis.com/v1beta1/projects/' + project, { Authorization: 'Bearer ' + access.token }, data => ({ projectId: data.projectId, state: data.state, displayName: data.displayName }));
    await request('Firebase Authentication config', 'https://identitytoolkit.googleapis.com/admin/v2/projects/' + project + '/config', { Authorization: 'Bearer ' + access.token }, data => ({ name: data.name, authorizedDomains: data.authorizedDomains, emailPasswordEnabled: data.signIn?.email?.enabled, anonymousEnabled: data.signIn?.anonymous?.enabled }));
    const { initializeApp, cert, deleteApp } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const app = initializeApp({ credential: cert({ projectId: project, clientEmail: local.FIREBASE_ADMIN_CLIENT_EMAIL, privateKey: local.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, '\n') }) }, 'production-readonly-audit');
    try {
      const counts = { total: 0, authenticatedRole: 0, missingRole: 0, conflictingRole: 0, disabled: 0, syntheticPrefix: 0 };
      let pageToken;
      do {
        const page = await getAuth(app).listUsers(1000, pageToken);
        for (const user of page.users) {
          counts.total++;
          if (user.disabled) counts.disabled++;
          if (/^e2etest-/.test(user.uid)) counts.syntheticPrefix++;
          const role = user.customClaims?.role;
          if (role === 'authenticated') counts.authenticatedRole++;
          else if (role === undefined) counts.missingRole++;
          else counts.conflictingRole++;
        }
        pageToken = page.pageToken;
      } while (pageToken);
      console.log(JSON.stringify({ label: 'Firebase read-only claim inventory', ...counts }));
    } finally { await deleteApp(app); }
  } catch { console.log(JSON.stringify({ label: 'Firebase live metadata', blocked: 'OAuth credential or network unavailable' })); }
}
main().catch(() => { console.error('Audit stopped: project identity or local configuration failure'); process.exitCode = 1; });
