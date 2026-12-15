import { isRecord, readTeamJson, teamJson } from "@/lib/team-server";
import { ensureWorkspaceRole } from "@/lib/firebase-admin";
import { realtimeConfig, withWorkspaceUser, workspaceRpc } from "@/lib/workspace-server";
import { isMessageId, uuidPattern } from "@/lib/workspace";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  return withWorkspaceUser(request, async (actor) => {
    const { id: team } = await params;
    if (!uuidPattern.test(team)) return teamJson({ error: "Team not found." }, 404);
    const query = new URL(request.url).searchParams;
    const view = query.get("view") ?? "state";
    const before = query.get("before");
    if (
      [...query.keys()].some((key) => !["view", "before"].includes(key) || query.getAll(key).length > 1) ||
      (before !== null && (!isMessageId(before) || view === "state"))
    )
      return teamJson({ error: "Invalid page." }, 400);
    if (view === "state")
      return teamJson({
        ...(await workspaceRpc("workspace_state", { team, actor })),
        realtime: realtimeConfig(),
      });
    if (view !== "messages" && view !== "activity")
      return teamJson({ error: "Unknown workspace view." }, 400);
    return teamJson(await workspaceRpc("workspace_" + view, { team, actor, before_id: before }));
  });
}

export async function POST(request: Request, { params }: Context) {
  return withWorkspaceUser(request, async (actor) => {
    const { id: team } = await params;
    if (!uuidPattern.test(team)) return teamJson({ error: "Team not found." }, 404);
    const parsed = await readTeamJson(request);
    if (parsed.response) return parsed.response;
    const value = parsed.value;
    if (isRecord(value) && value.prepareRealtime === true && Object.keys(value).length === 1) {
      if (!realtimeConfig()) return teamJson({ error: "Live updates are disabled." }, 503);
      const state = await workspaceRpc("workspace_state", { team, actor });
      if (!state.topic || !(await ensureWorkspaceRole(actor)))
        return teamJson({ error: "Live updates are unavailable for this account." }, 403);
      return teamJson({ ok: true });
    }
    if (isRecord(value) && Object.keys(value).length === 1 && isMessageId(value.read)) {
      await workspaceRpc("workspace_mark_read", { team, actor, message_id: value.read });
      return teamJson({ ok: true });
    }
    if (
      !isRecord(value) ||
      Object.keys(value).length !== 2 ||
      typeof value.key !== "string" ||
      !uuidPattern.test(value.key) ||
      typeof value.body !== "string" ||
      !value.body.trim() ||
      value.body.includes("\0") ||
      [...value.body].length > 2000
    )
      return teamJson({ error: "Enter 1–2,000 characters and a valid message key." }, 400);
    return teamJson(
      await workspaceRpc("workspace_post", { team, actor, body: value.body.trim(), client_key: value.key }),
      201,
    );
  });
}
