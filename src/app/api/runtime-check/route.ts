import { NextResponse } from "next/server";

// TEMPORARY DIAGNOSTIC ENDPOINT — to be removed after runtime verification.
// Exposes only the Node.js runtime version of the deployed serverless function.
// Intentionally does not import Firebase Admin, Supabase, or any module that
// could trigger the current ERR_REQUIRE_ESM failure.
// Returns only process.version, process.versions.node and process.platform;
// no environment variables, secrets, filesystem contents or request headers.
export async function GET() {
  return NextResponse.json({
    version: process.version,
    node: process.versions.node,
    platform: process.platform,
  });
}
