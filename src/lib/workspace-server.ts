import "server-only";
import { authenticatedTeamUid, teamJson } from "@/lib/team-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { toTeamTask } from "@/lib/task-server";
import { uuidPattern } from "@/lib/workspace";

export async function withWorkspaceUser(request: Request, run: (actor: string) => Promise<Response>) {
  try {
    const actor = await authenticatedTeamUid(request, true);
    if (!actor) return teamJson({ error: "Sign in to open your workspace." }, 401);
    return await run(actor);
  } catch (err) {
    const code = typeof err === "object" && err && "code" in err ? String(err.code) : "";
    const errors: Record<string, [number, string]> = {
      "42501": [403, "Your membership or role does not allow this action."],
      P0002: [404, "This team or task is no longer available."],
      P0001: [409, "This action is no longer available. Refresh the workspace."],
      PT409: [409, "Another teammate changed this task. Review the latest card and try again."],
      PT429: [429, "You have sent 30 messages this minute. Wait a moment before retrying."],
      "23514": [400, "The submitted information is invalid."],
      "22023": [400, "The submitted member or message is invalid."],
    };
    const [status, error] = errors[code] ?? [503, "The workspace is temporarily unavailable. Please retry."];
    return teamJson({ error }, status);
  }
}

export async function workspaceRpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await getSupabaseAdminClient().rpc(name, args);
  if (error) throw error;
  return data;
}

export async function writeTask(
  request: Request,
  team: string,
  actor: string,
  operation: string,
  task: string | null,
  patch: object,
) {
  if (!uuidPattern.test(team) || (task !== null && !uuidPattern.test(task)))
    return teamJson({ error: "Task not found." }, 404);
  const expected = request.headers.get("If-Unmodified-Since-Version");
  if (
    expected !== null &&
    (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$/.test(expected) ||
      !Number.isFinite(Date.parse(expected)))
  ) {
    return teamJson({ error: "Invalid task version." }, 400);
  }
  const row = await workspaceRpc("workspace_task", { team, actor, operation, task, patch, expected });
  if (operation === "delete") return teamJson({ success: true, deleted: true });
  return teamJson({ task: toTeamTask(row) }, operation === "create" ? 201 : 200);
}

export function realtimeConfig() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const url = process.env.SUPABASE_URL;
  if (
    process.env.WORKSPACE_REALTIME_ENABLED !== "true" ||
    !key ||
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key) ||
    !url ||
    !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) ||
    !process.env.FIREBASE_ADMIN_PROJECT_ID ||
    process.env.FIREBASE_ADMIN_PROJECT_ID !== process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID
  )
    return null;
  return { url, key, presence: process.env.WORKSPACE_PRESENCE_ENABLED === "true" };
}
