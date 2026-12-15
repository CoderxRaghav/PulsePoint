import "server-only";

import { isTeamTaskStatus } from "@/lib/task-validation";
import type { TeamTask } from "@/lib/team-types";

export function toTeamTask(row: Record<string, unknown>): TeamTask {
  return {
    id: String(row.id),
    team_id: String(row.team_id),
    title: typeof row.title === "string" ? row.title : "",
    details: typeof row.details === "string" ? row.details : "",
    assignee_uid: typeof row.assignee_uid === "string" ? row.assignee_uid : null,
    assignee_name: typeof row.assignee_name === "string" ? row.assignee_name : null,
    status: isTeamTaskStatus(row.status) ? row.status : "todo",
    due_date: typeof row.due_date === "string" ? row.due_date : null,
    created_by: typeof row.created_by === "string" ? row.created_by : "",
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}
