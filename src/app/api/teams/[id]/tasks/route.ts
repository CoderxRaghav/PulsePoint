import type { NextRequest } from "next/server";
import { readTeamJson, teamJson } from "@/lib/team-server";
import { withWorkspaceUser, workspaceRpc, writeTask } from "@/lib/workspace-server";
import { uuidPattern } from "@/lib/workspace";
import { toTeamTask } from "@/lib/task-server";
import { validateTaskCreate } from "@/lib/task-validation";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withWorkspaceUser(request, async (actor) => {
    const { id: team } = await params;
    if (!uuidPattern.test(team)) return teamJson({ error: "Team not found." }, 404);
    const board = await workspaceRpc("workspace_tasks", { team, actor });
    return teamJson({ tasks: board.tasks.map(toTeamTask), can_edit: board.can_edit });
  });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withWorkspaceUser(request, async (actor) => {
    const { id } = await params;
    const parsed = await readTeamJson(request);
    if (parsed.response) return parsed.response;
    const patch = validateTaskCreate(parsed.value);
    if (!patch) return teamJson({ error: "Invalid task." }, 400);
    return writeTask(request, id, actor, "create", null, patch);
  });
}
