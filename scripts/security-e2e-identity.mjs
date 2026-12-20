"use strict";
// Read-only identity probe. No .env.local fallback or Firebase user operations.
import fs from "node:fs";
import path from "node:path";
import { GoogleAuth } from "google-auth-library";
const expectedUrl = "https://mddbbhemdpdwwupyblsq.supabase.co";
const expectedFirebase = "pulsepoint-workspace-e2e";
const [,, envFile, accountFile] = process.argv;
if (!envFile || !accountFile) throw new Error("Supply explicit isolated environment and service-account paths.");
const env = Object.fromEntries(fs.readFileSync(envFile,"utf8").split(/\r?\n/).map(line=>line.match(/^\s*([A-Z][A-Z0-9_]*)=(.*)$/)).filter(Boolean).map(m=>[m[1],m[2].trim().replace(/^["']|["']$/g,"")]));
const account = JSON.parse(fs.readFileSync(accountFile,"utf8"));
if (env.WORKSPACE_E2E_SUPABASE_URL!==expectedUrl || account.project_id!==expectedFirebase || process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Isolated identity guard failed.");

async function main() {
  const dbHeaders = { apikey:env.WORKSPACE_E2E_SUPABASE_SECRET_KEY };
  const rest = await fetch(expectedUrl+"/rest/v1/", { headers:dbHeaders, signal:AbortSignal.timeout(20000) });
  if (!rest.ok) throw new Error("Isolated Supabase metadata identity probe failed.");
  const auth = new GoogleAuth({ credentials:{client_email:account.client_email,private_key:account.private_key},scopes:["https://www.googleapis.com/auth/cloud-platform"] });
  const access = await (await auth.getClient()).getAccessToken();
  const headers = { Authorization:`Bearer ${access.token}` };
  const project = await fetch(`https://firebase.googleapis.com/v1beta1/projects/${expectedFirebase}`,{headers,signal:AbortSignal.timeout(20000)});
  if (!project.ok) throw new Error("Isolated Firebase metadata probe failed.");
  const data = await project.json();
  if (data.projectId!==expectedFirebase || data.state!=="ACTIVE") throw new Error("Live Firebase identity mismatch.");
  const privateSchemas = [];
  for (const schema of ["workspace_private","realtime"]) {
    const response = await fetch(expectedUrl+"/rest/v1/",{headers:{...dbHeaders,"Accept-Profile":schema},signal:AbortSignal.timeout(20000)});
    const body = await response.json();
    privateSchemas.push({schema,status:response.status,code:body.code,exposedSchemasHint:body.code==="PGRST106"?body.hint:undefined});
  }
  const evidence = {observedAt:new Date().toISOString(),supabaseUrl:expectedUrl,supabaseMetadataStatus:rest.status,firebaseProject:data.projectId,firebaseState:data.state,privateSchemas,mutations:false};
  const directory = path.resolve("test-results/security-hardening");
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,"isolated-identity.json"),JSON.stringify(evidence,null,2)+"\n");
  console.log(JSON.stringify(evidence,null,2));
}
main().catch(()=>{console.error("Read-only isolated identity probe failed; no resources were changed.");process.exitCode=1;});
