import { teamJson } from "@/lib/team-server";
import { realtimeConfig, withWorkspaceUser, workspaceRpc } from "@/lib/workspace-server";

export async function GET(request: Request) {
  return withWorkspaceUser(request, async (actor) =>
    teamJson({ rooms: await workspaceRpc("workspace_inbox", { actor }), realtime: realtimeConfig() }),
  );
}
