import { readTeamJson, teamJson } from "@/lib/team-server";
import { validateTaskPatch } from "@/lib/task-validation";
import { withWorkspaceUser, writeTask } from "@/lib/workspace-server";

type Context = { params: Promise<{ id: string; taskId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  return withWorkspaceUser(request, async (actor) => {
    const { id, taskId } = await params;
    const parsed = await readTeamJson(request);
    if (parsed.response) return parsed.response;
    const patch = validateTaskPatch(parsed.value);
    if (!patch) return teamJson({ error: "Invalid task update." }, 400);
    return writeTask(request, id, actor, "edit", taskId, patch);
  });
}

export async function DELETE(request: Request, { params }: Context) {
  return withWorkspaceUser(request, async (actor) => {
    const { id, taskId } = await params;
    return writeTask(request, id, actor, "delete", taskId, {});
  });
}
