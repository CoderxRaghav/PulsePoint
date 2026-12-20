"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { User } from "firebase/auth";
import { TaskBoard } from "./task-board";
import { WorkspaceChat } from "./workspace-chat";
import { useWorkspaceLive, type WorkspaceChange } from "./use-workspace-live";
import { teamRequest, TeamRequestError } from "@/lib/team-client";
import type { TeamDetails } from "@/lib/team-types";
import type { Activity, WorkspaceState } from "@/lib/workspace";

const controls = "rounded-lg px-3 py-2 text-sm font-semibold hover:bg-charcoal-800";
const surface = "min-w-0 rounded-2xl border border-charcoal-700 bg-charcoal-900 p-4 sm:p-6";

function describe(a: Activity) {
  const title = a.title ? "“" + a.title + "”" : "a task";
  switch (a.action) {
    case "created":
      return "created " + title + (a.target ? " and assigned it to " + a.target : "");
    case "updated":
      return "updated " + title;
    case "assigned":
      return a.target ? "assigned " + title + " to " + a.target : "unassigned " + title;
    case "status":
      return a.status === "done"
        ? "completed " + title
        : "moved " + title + " to " + (a.status === "todo" ? "To do" : "In progress");
    case "deleted":
      return "deleted " + title;
    case "joined":
      return "joined the team";
    case "left":
      return "left the team";
    case "removed":
      return "removed " + a.target + " from the team";
    case "archived":
      return "archived the team";
    case "leadership":
      return "transferred leadership to " + a.target;
  }
}

function ActivityFeed({
  user,
  path,
  revision,
  summary,
  onDenied,
}: {
  user: User;
  path: string;
  revision: number;
  summary: boolean;
  onDenied: (e: unknown) => void;
}) {
  const [items, setItems] = useState<Activity[] | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    teamRequest<Activity[]>(user, path + "?view=activity")
      .then((data) => {
        if (active) {
          setItems(data);
          setError("");
        }
      })
      .catch((e) => {
        if (active) {
          setError(e.message);
          onDenied(e);
        }
      });
    return () => {
      active = false;
    };
  }, [path, user, revision, refresh, onDenied]);
  return (
    <section className={surface}>
      <h2 className="team-heading text-xl font-bold">{summary ? "Recent activity" : "Team activity"}</h2>
      {error && (
        <p role="alert" className="mt-3 text-sm">
          {error}{" "}
          <button className={controls} onClick={() => setRefresh((n) => n + 1)}>
            Retry
          </button>
        </p>
      )}
      {!items && !error && (
        <div
          className="mt-4 h-14 animate-pulse rounded-lg bg-charcoal-800"
          aria-label="Loading activity"
          aria-busy="true"
        />
      )}
      {items?.length === 0 && (
        <p className="mt-3 text-sm text-warm-white-muted">Task and membership changes will appear here.</p>
      )}
      <ol className="mt-3 divide-y divide-charcoal-700">
        {items?.slice(0, summary ? 3 : 30).map((a) => (
          <li
            key={a.id}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong>{a.actor}</strong> {describe(a)}.
            </span>
            <time dateTime={a.at} className="text-xs text-warm-white-muted">
              {new Date(a.at).toLocaleString()}
            </time>
          </li>
        ))}
      </ol>
      {!summary && items?.length === 30 && (
        <p className="text-xs text-warm-white-muted">Showing the latest 30 events.</p>
      )}
    </section>
  );
}

export function TeamWorkspace({
  user,
  team,
  isLeader,
  onRoster,
  children,
  initialChat,
}: {
  user: User;
  team: TeamDetails;
  isLeader: boolean;
  onRoster: () => void;
  children: ReactNode;
  initialChat: boolean;
}) {
  const path = "/api/teams/" + team.id + "/workspace";
  const archived = Boolean(team.archived_at);
  const [tab, setTab] = useState(initialChat && !archived ? "Chat" : "Overview");
  const [chatOpened, setChatOpened] = useState(initialChat && !archived);
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");
  const [tasks, bumpTasks] = useState(0);
  const [messages, bumpMessages] = useState(0);
  const [activity, bumpActivity] = useState(0);
  const seq = useRef(Symbol());
  const onDenied = useCallback(
    (e: unknown) => {
      if (e instanceof TeamRequestError && [401, 403, 404].includes(e.status)) {
        setDenied(true);
        setState(null);
        onRoster();
      }
    },
    [onRoster],
  );
  const reload = useCallback(async () => {
    if (archived) return;
    const id = Symbol();
    seq.current = id;
    try {
      const data = await teamRequest<WorkspaceState>(user, path);
      if (id === seq.current) {
        setState(data);
        setDenied(false);
        setError("");
      }
    } catch (e) {
      if (id !== seq.current) return;
      setError(e instanceof Error ? e.message : "Could not load workspace.");
      onDenied(e);
      if (e instanceof TeamRequestError && e.status === 409) {
        setState(null);
        onRoster();
      }
    }
  }, [user, path, archived, onDenied, onRoster]);
  useEffect(() => {
    const timer = setTimeout(reload, 0);
    return () => {
      clearTimeout(timer);
      seq.current = Symbol();
    };
  }, [reload]);
  function changed(kind: WorkspaceChange) {
    if (kind === "sync" || kind === "roster") onRoster();
    if (kind !== "tasks") void reload();
    if (kind === "tasks" || kind === "sync" || kind === "roster") {
      bumpTasks((n) => n + 1);
      bumpActivity((n) => n + 1);
    }
    if (kind === "messages" || kind === "sync") bumpMessages((n) => n + 1);
  }
  const { presence, presenceEnabled, connection, typing } = useWorkspaceLive(
    user,
    state?.realtime ?? null,
    state?.topic && !archived ? [state.topic] : [],
    state?.self ?? null,
    changed,
  );
  const section = archived && tab === "Chat" ? "Overview" : tab;
  const checkTaskAccess = useCallback(
    (err: unknown) => {
      if (err instanceof TeamRequestError && [401, 403, 404, 409].includes(err.status)) {
        void reload();
        onRoster();
      }
    },
    [reload, onRoster],
  );
  const feed = (
    <ActivityFeed
      path={path}
      user={user}
      revision={activity}
      summary={section === "Overview"}
      onDenied={onDenied}
    />
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-charcoal-700 pb-2">
        <nav aria-label="Team workspace" className="flex flex-wrap gap-1">
          {(archived ? ["Overview", "Tasks", "Activity"] : ["Overview", "Tasks", "Chat", "Activity"]).map(
            (name) => (
              <button
                key={name}
                aria-current={section === name ? "page" : undefined}
                onClick={() => {
                  setTab(name);
                  if (name === "Chat") setChatOpened(true);
                }}
                className={
                  controls + (section === name ? " bg-crimson/10 text-crimson" : " text-warm-white-muted")
                }
              >
                {name}
                {name === "Chat" && !!state?.unread && (
                  <span className="ml-1 rounded-full bg-crimson px-1.5 py-0.5 text-xs text-white">
                    {state.unread}
                  </span>
                )}
              </button>
            ),
          )}
        </nav>
        <div className="flex items-center gap-2 text-xs text-warm-white-muted">
          <span role="status">{archived ? "Archived" : connection}</span>
          <button className={controls} onClick={() => changed("sync")}>
            Refresh
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm">
          {error}{" "}
          <button className={controls} onClick={reload}>
            Retry
          </button>
        </p>
      )}
      {denied ? (
        <p role="status">Workspace access has changed.</p>
      ) : (
        <>
          {section === "Overview" && (
            <>
              {feed}
              {children}
            </>
          )}
          {section === "Tasks" && (
            <TaskBoard
              user={user}
              teamId={team.id}
              members={team.members}
              isLeader={isLeader}
              canEdit={!archived}
              revision={tasks}
              onChanged={() => bumpActivity((n) => n + 1)}
              onDenied={checkTaskAccess}
            />
          )}
          {chatOpened && !archived && (
            <div hidden={section !== "Chat"} className={surface}>
              {state ? (
                <WorkspaceChat
                  user={user}
                  path={path}
                  state={state}
                  revision={messages}
                  reading={section === "Chat"}
                  offline={connection === "Offline"}
                  live={connection === "Live"}
                  presenceEnabled={presenceEnabled}
                  presence={presence}
                  typing={typing}
                  onRead={reload}
                  onDenied={onDenied}
                />
              ) : (
                !error && (
                  <div
                    className="h-28 animate-pulse rounded-xl bg-charcoal-800"
                    aria-label="Loading chat"
                    aria-busy="true"
                  />
                )
              )}
            </div>
          )}
          {section === "Activity" && feed}
        </>
      )}
    </div>
  );
}
