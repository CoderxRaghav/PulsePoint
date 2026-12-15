"use client";

import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { teamRequest, TeamRequestError } from "@/lib/team-client";
import type { TeamMember, TeamTask, TeamTaskStatus } from "@/lib/team-types";

const panelClass = "rounded-2xl border border-charcoal-700 bg-charcoal-900 p-5 sm:p-7";

const COLUMNS: Array<{ status: TeamTaskStatus; label: string; accent: string }> = [
  { status: "todo", label: "To do", accent: "text-warm-white-muted" },
  { status: "in_progress", label: "In progress", accent: "text-amber-500" },
  { status: "done", label: "Done", accent: "text-emerald-500" },
];

export function TaskBoard({
  user,
  teamId,
  members,
  isLeader,
  canEdit,
  revision,
  onChanged,
  onDenied,
}: {
  user: User;
  teamId: string;
  members: TeamMember[];
  isLeader: boolean;
  canEdit: boolean;
  revision: number;
  onChanged: () => void;
  onDenied: (e: unknown) => void;
}) {
  const [tasks, setTasks] = useState<TeamTask[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [assigneeUid, setAssigneeUid] = useState<string>("");
  const [dueDate, setDueDate] = useState<string>("");
  const [editing, setEditing] = useState<TeamTask | null>(null);
  const [filter, setFilter] = useState<TeamTaskStatus | "all">("all");
  const [dragged, setDragged] = useState<TeamTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let active = true;
    teamRequest<{ tasks: TeamTask[] }>(user, `/api/teams/${teamId}/tasks`)
      .then((data) => {
        if (active) {
          setTasks(data.tasks);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Could not load the task board.");
          onDenied(err);
        }
      });
    return () => {
      active = false;
    };
  }, [user, teamId, retryNonce, revision, onDenied]);

  const load = () => {
    setLoadError(null);
    setRetryNonce((n) => n + 1);
  };

  const assignOptions = useMemo(() => members.filter((m) => m.user_uid), [members]);

  const edit = (task: TeamTask | null) => {
    setEditing(task);
    setTitle(task?.title ?? "");
    setDetails(task?.details ?? "");
    setAssigneeUid(task?.assignee_uid ?? "");
    setDueDate(task?.due_date ?? "");
  };

  const failed = (err: unknown) => {
    onDenied(err);
    if (err instanceof TeamRequestError && err.status === 409) {
      edit(null);
      load();
    }
    setActionError(err instanceof Error ? err.message : "Could not save the task.");
  };
  const createTask = async () => {
    if (busy) return;
    if (title.trim().length < 2) {
      setActionError("Give the task a title (at least 2 characters).");
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const body = {
        title: title.trim(),
        details: details.trim(),
        assigneeUid: assigneeUid || null,
        dueDate: dueDate || null,
      };
      const path = `/api/teams/${teamId}/tasks`;
      await teamRequest(
        user,
        editing ? path + "/" + editing.id : path,
        editing ? "PATCH" : "POST",
        body,
        editing?.updated_at,
      );
      edit(null);
      onChanged();
      load();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const advance = async (task: TeamTask, next: TeamTaskStatus) => {
    if (busy || !canEdit) return;
    setBusy(true);
    setActionError(null);
    try {
      await teamRequest(
        user,
        `/api/teams/${teamId}/tasks/${task.id}`,
        "PATCH",
        { status: next },
        task.updated_at,
      );
      onChanged();
      load();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (task: TeamTask) => {
    if (busy || !canEdit) return;
    if (!window.confirm(`Delete “${task.title}”?`)) return;
    setBusy(true);
    setActionError(null);
    try {
      await teamRequest(user, `/api/teams/${teamId}/tasks/${task.id}`, "DELETE", undefined, task.updated_at);
      if (editing?.id === task.id) edit(null);
      onChanged();
      load();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const canAdvance = (task: TeamTask) => canEdit && (isLeader || task.assignee_uid === user.uid);

  return (
    <section className={panelClass} aria-label="Team tasks">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="team-heading text-xl font-bold">Task board</h2>
        <select
          aria-label="Filter tasks"
          className="rounded-lg border border-charcoal-700 bg-space-black px-3 py-2 text-sm"
          value={filter}
          onChange={(event) => setFilter(event.target.value as TeamTaskStatus | "all")}
        >
          <option value="all">All statuses</option>
          {COLUMNS.map((column) => (
            <option key={column.status} value={column.status}>
              {column.label}
            </option>
          ))}
        </select>
      </div>

      {canEdit && isLeader && (
        <form
          className="mt-5 grid gap-3 rounded-xl bg-space-black/50 p-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            void createTask();
          }}
        >
          <label className="min-w-0 flex-1 text-xs text-warm-white-muted">
            {editing ? "Edit task" : "New task"}
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={140}
              required
              placeholder="e.g. Draft the onboarding flow"
              className="mt-1 w-full rounded-xl border border-charcoal-700 bg-space-black px-3.5 py-2.5 text-sm text-warm-white outline-none focus:border-crimson"
            />
          </label>
          <label className="sm:w-40 text-xs text-warm-white-muted">
            Due date
            <input
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
              className="mt-1 w-full rounded-xl border border-charcoal-700 bg-space-black px-3 py-2.5 text-sm text-warm-white outline-none focus:border-crimson"
            />
          </label>
          <label className="sm:w-44 text-xs text-warm-white-muted">
            Assignee
            <select
              value={assigneeUid}
              onChange={(event) => setAssigneeUid(event.target.value)}
              className="mt-1 w-full rounded-xl border border-charcoal-700 bg-space-black px-3 py-2.5 text-sm text-warm-white outline-none focus:border-crimson"
            >
              <option value="">Unassigned</option>
              {assignOptions.map((member) => (
                <option key={member.user_uid} value={member.user_uid}>
                  {member.full_name}
                  {member.role === "Team Lead" ? " (Lead)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-warm-white-muted">
            Details
            <textarea
              maxLength={1000}
              rows={1}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              className="mt-1 block w-full rounded-xl border border-charcoal-700 bg-space-black p-2.5 text-sm text-warm-white"
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy || title.trim().length < 2}
              className="rounded-xl bg-crimson px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {editing ? "Save changes" : "Add task"}
            </button>
            {editing && (
              <button type="button" onClick={() => edit(null)} className="text-sm underline">
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {actionError && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/20 bg-rose-500/5 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300"
        >
          {actionError}
        </p>
      )}

      {tasks === null && !loadError && (
        <div className="mt-5 space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-16 animate-pulse rounded-xl border border-charcoal-700 bg-space-black/40"
            />
          ))}
        </div>
      )}

      {loadError && (
        <div className="mt-5">
          <p
            role="alert"
            className="rounded-xl border border-rose-500/20 bg-rose-500/5 px-4 py-3 text-sm text-rose-700 dark:text-rose-300"
          >
            {loadError}
          </p>
          <button
            type="button"
            onClick={load}
            className="mt-3 rounded-lg border border-charcoal-700 px-3 py-2 text-sm font-semibold text-warm-white-muted hover:text-warm-white"
          >
            Try again
          </button>
        </div>
      )}

      {tasks && !loadError && (
        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          {COLUMNS.filter((column) => filter === "all" || filter === column.status).map((column) => {
            const cards = tasks.filter((task) => task.status === column.status);
            return (
              <section
                key={column.status}
                aria-label={column.label}
                onDragOver={(event) => {
                  if (dragged && canAdvance(dragged)) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragged && canAdvance(dragged) && dragged.status !== column.status)
                    void advance(dragged, column.status);
                  setDragged(null);
                }}
                className="min-w-0 rounded-xl border border-charcoal-700 bg-space-black/50 p-3"
              >
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <span aria-hidden="true" className={column.accent}>
                    ●
                  </span>
                  {column.label}
                  <span className="ml-auto text-xs text-warm-white-muted">{cards.length}</span>
                </h3>
                {!cards.length && <p className="py-3 text-sm text-warm-white-muted">No tasks here.</p>}
                <ul className="space-y-2">
                  {cards.map((task) => (
                    <li
                      key={task.id}
                      draggable={!busy && canAdvance(task)}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", task.id);
                        setDragged(task);
                      }}
                      onDragEnd={() => setDragged(null)}
                      className="rounded-xl border border-charcoal-700 bg-charcoal-900 p-3 shadow-sm"
                    >
                      <strong className="block text-sm [overflow-wrap:anywhere]">{task.title}</strong>
                      {task.details && (
                        <p className="mt-1 whitespace-pre-wrap text-sm text-warm-white-muted [overflow-wrap:anywhere]">
                          {task.details}
                        </p>
                      )}
                      <p className="mt-3 break-words text-xs text-warm-white-muted">
                        {task.assignee_name || "Unassigned"}
                        {task.due_date && (
                          <>
                            {" "}
                            · Due <time dateTime={task.due_date}>{task.due_date}</time>
                          </>
                        )}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {canAdvance(task) && (
                          <select
                            aria-label={"Move " + task.title}
                            disabled={busy}
                            value={task.status}
                            onChange={(e) => void advance(task, e.target.value as TeamTaskStatus)}
                            className="max-w-full rounded-md border border-charcoal-700 bg-space-black px-2 py-1 text-xs"
                          >
                            {COLUMNS.map((c) => (
                              <option key={c.status} value={c.status}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        )}
                        {isLeader && canEdit && (
                          <>
                            <button
                              disabled={busy}
                              onClick={() => edit(task)}
                              className="px-1 py-1 text-xs font-semibold text-crimson"
                            >
                              Edit
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => void remove(task)}
                              className="px-1 py-1 text-xs text-warm-white-muted"
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
