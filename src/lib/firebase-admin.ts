import "server-only";

import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

function getFirebaseAdminApp() {
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error("Firebase Admin is not configured for hosted token verification: Auth emulator is enabled.");
  }
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  if (!projectId || projectId !== process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) {
    throw new Error("Firebase Admin is not configured for the browser's Firebase project.");
  }
  // Another SDK consumer may have initialized an app for a different project.
  const existing = getApps().find((app) => app.name === "pulsepoint-server");
  if (existing) {
    if (existing.options.projectId !== projectId) throw new Error("Firebase Admin project changed; restart the server.");
    return existing;
  }
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, "\n");

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("Firebase Admin is not configured on the server.");
  }

  return initializeApp({ projectId, credential: cert({ projectId, clientEmail, privateKey }) }, "pulsepoint-server");
}

export async function verifyFirebaseIdToken(idToken: string, checkRevoked = true) {
  const decoded = await getAuth(getFirebaseAdminApp()).verifyIdToken(idToken, checkRevoked);
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  const uid = decoded.uid;
  if (
    typeof uid !== "string" || uid.length === 0 || uid.length > 128 || decoded.sub !== uid ||
    decoded.aud !== projectId || decoded.iss !== `https://securetoken.google.com/${projectId}` ||
    (decoded.role !== undefined && decoded.role !== "authenticated")
  ) throw new Error("Invalid Firebase identity.");
  // New users need no Realtime role to access the protected HTTP APIs.
  return uid;
}

export async function ensureWorkspaceRole(uid: string) {
  const admin = getAuth(getFirebaseAdminApp());
  if (!uid || uid.length > 128) return false;
  const { customClaims = {}, disabled } = await admin.getUser(uid);
  if (disabled) return false;
  if (customClaims.role === "authenticated") return true;
  if (customClaims.role !== undefined) return false;
  await admin.setCustomUserClaims(uid, { ...customClaims, role: "authenticated" });
  return true;
}
