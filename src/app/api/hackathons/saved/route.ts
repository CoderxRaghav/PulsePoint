import { NextRequest, NextResponse } from "next/server";
import { verifyFirebaseIdToken } from "@/lib/firebase-admin";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";

function getBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  return authHeader.slice("Bearer ".length).trim();
}

async function authenticatedUid(req: NextRequest) {
  const token = getBearerToken(req);
  if (!token) return null;
  try { return await verifyFirebaseIdToken(token); } catch { return null; }
}

/**
 * GET /api/hackathons/saved
 * Returns array of saved hackathon IDs for the authenticated user.
 */
export async function GET(req: NextRequest) {
  const uid = await authenticatedUid(req);
  if (!uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdminClient();

    const { data, error } = await supabase
      .from("saved_hackathons")
      .select("hackathon_id")
      .eq("user_id", uid);

    if (error) {
      throw error;
    }

    const savedIds = (data || []).map((row) => row.hackathon_id);
    return NextResponse.json({ savedIds });
  } catch {
    return NextResponse.json({ error: "Bookmarks are temporarily unavailable." }, { status: 503 });
  }
}

/**
 * POST /api/hackathons/saved
 * Saves/bookmarks a hackathon for the authenticated user.
 */
export async function POST(req: NextRequest) {
  const uid = await authenticatedUid(req);
  if (!uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { hackathonId } = body;

    if (!hackathonId || typeof hackathonId !== "string") {
      return NextResponse.json({ error: "Invalid hackathonId" }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { error } = await supabase
      .from("saved_hackathons")
      .upsert(
        { user_id: uid, hackathon_id: hackathonId },
        { onConflict: "user_id,hackathon_id", ignoreDuplicates: true }
      );

    if (error) {
      throw error;
    }

    return NextResponse.json({ success: true, saved: true, hackathonId });
  } catch {
    return NextResponse.json({ error: "Bookmarks are temporarily unavailable." }, { status: 503 });
  }
}

/**
 * DELETE /api/hackathons/saved
 * Removes a bookmark for the authenticated user.
 */
export async function DELETE(req: NextRequest) {
  const uid = await authenticatedUid(req);
  if (!uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { hackathonId } = body;

    if (!hackathonId || typeof hackathonId !== "string") {
      return NextResponse.json({ error: "Invalid hackathonId" }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { error } = await supabase
      .from("saved_hackathons")
      .delete()
      .match({ user_id: uid, hackathon_id: hackathonId });

    if (error) {
      throw error;
    }

    return NextResponse.json({ success: true, removed: true, hackathonId });
  } catch {
    return NextResponse.json({ error: "Bookmarks are temporarily unavailable." }, { status: 503 });
  }
}
