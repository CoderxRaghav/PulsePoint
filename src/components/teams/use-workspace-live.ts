"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { onIdTokenChanged, type User } from "firebase/auth";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { auth } from "@/lib/firebase";
import { teamRequest } from "@/lib/team-client";
import type { RealtimeConfig } from "@/lib/workspace";

type Connection = "Manual updates" | "Connecting" | "Live" | "Reconnecting" | "Offline";
export type WorkspaceChange = "messages" | "reads" | "tasks" | "roster" | "sync";
const events: WorkspaceChange[] = ["messages", "reads", "tasks", "roster"];
export const MAX_WORKSPACE_REALTIME_RETRIES = 5;

export function workspaceRealtimeRetryDelay(failureCount: number): number | null {
  if (!Number.isInteger(failureCount) || failureCount < 0 || failureCount >= MAX_WORKSPACE_REALTIME_RETRIES)
    return null;
  return Math.min(30_000, 2_000 * 2 ** failureCount);
}

export function sanitizeWorkspaceRealtimeError(error: unknown): string {
  const value = typeof error === "object" && error !== null ? error as Record<string, unknown> : {};
  const code = typeof value.code === "string" ? value.code : typeof value.status === "string" ? value.status : "";
  const reason = typeof value.reason === "string" ? value.reason : typeof value.message === "string" ? value.message : "";
  const safeCode = /^[A-Za-z0-9_.:-]{1,48}$/.test(code) ? code : "";
  const safeReason = reason
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted-token]")
    .replace(/\b(?:sb_(?:publishable|secret)_[A-Za-z0-9_-]+|AIza[A-Za-z0-9_-]{30,})\b/g, "[redacted-key]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, "[redacted-id]")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  return [safeCode && `code=${safeCode}`, safeReason && `reason=${safeReason}`].filter(Boolean).join(" ") || "reason=unspecified";
}

export function useWorkspaceLive(
  user: User | null,
  config: RealtimeConfig | null,
  topics: string[],
  self: string | null,
  onChange: (event: WorkspaceChange) => void,
) {
  const [connection, setConnection] = useState<Connection>("Manual updates");
  const [presence, setPresence] = useState<Record<string, number>>({});
  const [attempt, retry] = useState(0);
  const room = useRef<RealtimeChannel | null>(null);
  const lastTyping = useRef(0);
  const notify = useEffectEvent(onChange);
  const key = config?.key;
  const url = config?.url;
  const presenceEnabled = config?.presence === true;
  const rooms = [...new Set(topics)].sort().join(",");
  const failures = useRef(0);
  const generationRef = useRef<symbol | null>(null);

  useEffect(() => {
    const generation = Symbol("workspace-live");
    generationRef.current = generation;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let changeTimer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Set<WorkspaceChange>();
    const changed = (kind: WorkspaceChange) => {
      if (!active || generationRef.current !== generation) return;
      if (kind === "roster") {
        pending.clear();
        notify("roster");
        retireForRoster();
        return;
      }
      pending.add(kind);
      if (changeTimer) return;
      changeTimer = setTimeout(() => {
        changeTimer = undefined;
        for (const event of pending) notify(event);
        pending.clear();
      }, 180);
    };
    const firebase = auth;
    let stopToken: (() => void) | undefined;
    let client: SupabaseClient | undefined;
    function reconnect() {
      if (!active || generationRef.current !== generation || retryTimer) return;
      const delay = workspaceRealtimeRetryDelay(failures.current++);
      setConnection(!navigator.onLine ? "Offline" : delay === null ? "Manual updates" : "Reconnecting");
      setPresence({});
      room.current = null;
      const retiring = client;
      client = undefined;
      void retiring?.removeAllChannels();
      if (delay !== null && navigator.onLine) retryTimer = setTimeout(() => retry((n) => n + 1), delay);
    }
    function retireForRoster() {
      if (generationRef.current !== generation) return;
      generationRef.current = null;
      clearTimeout(changeTimer);
      changeTimer = undefined;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      room.current = null;
      setPresence({});
      const retiring = client;
      client = undefined;
      void retiring?.removeAllChannels();
      retry((n) => n + 1);
    }
    async function start() {
      setPresence({});
      if (!navigator.onLine) {
        setConnection("Offline");
        return;
      }
      if (!firebase || !user || !key || !url || !rooms) {
        setConnection("Manual updates");
        return;
      }
      setConnection("Connecting");
      const list = rooms.split(",");
      let token = await user.getIdTokenResult();
      if (!active) return;
      if (token.claims.role !== "authenticated") {
        await teamRequest(user, "/api/teams/" + list[0].split(":")[1] + "/workspace", "POST", {
          prepareRealtime: true,
        });
        token = await user.getIdTokenResult(true);
      }
      if (!active || firebase.currentUser?.uid !== user.uid) return;
      if (token.claims.role !== "authenticated") {
        setConnection("Manual updates");
        return;
      }
      const current = createClient(url, key, {
        accessToken: async () => (firebase.currentUser?.uid === user.uid ? user.getIdToken() : null),
      });
      client = current;
      await current.realtime.setAuth(token.token);
      if (!active) return;
      const joined = new Set<string>();
      for (const topic of list) {
        const channel = current.channel(topic, {
          config: {
            private: true,
            ...(self && presenceEnabled ? { presence: { key: self, enabled: true } } : {}),
          },
        });
        for (const event of events) channel.on("broadcast", { event }, () => changed(event));
        if (self && presenceEnabled)
          channel.on("presence", { event: "sync" }, () => {
            if (!active || generationRef.current !== generation) return;
            const people: Record<string, number> = Object.create(null);
            for (const [member, metas] of Object.entries(
              channel.presenceState<{ typingUntil?: number }>(),
            )) {
              for (const meta of metas) {
                const typingUntil = meta.typingUntil;
                const until = typeof typingUntil === "number" && Number.isFinite(typingUntil)
                  ? Math.min(typingUntil, Date.now() + 6000)
                  : 0;
                people[member] = Math.max(people[member] ?? 0, until);
              }
            }
            setPresence(people);
          });
        channel.subscribe((status, error) => {
          if (!active || generationRef.current !== generation) return;
          if (status === "SUBSCRIBED") {
            joined.add(topic);
            if (self && presenceEnabled) {
              room.current = channel;
              lastTyping.current = 0;
              void channel
                .track({ typingUntil: 0 })
                .then((result) => {
                  if (result !== "ok") reconnect();
                })
                .catch(reconnect);
            }
            if (joined.size === list.length) {
              clearTimeout(retryTimer);
              retryTimer = undefined;
              failures.current = 0;
              setConnection("Live");
              changed("sync");
            }
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            joined.delete(topic);
            console.warn("[Workspace Realtime] channel subscription failed", sanitizeWorkspaceRealtimeError(error));
            reconnect();
          }
        });
      }
      stopToken = onIdTokenChanged(firebase, async (currentUser) => {
        if (!active || generationRef.current !== generation) return;
        if (currentUser?.uid !== user.uid) {
          active = false;
          clearTimeout(changeTimer);
          clearTimeout(retryTimer);
          room.current = null;
          setPresence({});
          setConnection("Manual updates");
          await current.removeAllChannels();
          return;
        }
        try {
          await current.realtime.setAuth(await currentUser.getIdToken());
        } catch {
          reconnect();
        }
      });
    }
    const online = () => {
      changed("sync");
      retry((n) => n + 1);
    };
    const offline = () => {
      setConnection("Offline");
      setPresence({});
      room.current = null;
    };
    const visible = () => {
      if (document.visibilityState === "visible") changed("sync");
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    void start().catch(reconnect);
    return () => {
      active = false;
      if (generationRef.current === generation) generationRef.current = null;
      room.current = null;
      clearTimeout(retryTimer);
      clearTimeout(changeTimer);
      stopToken?.();
      if (client) void client.removeAllChannels();
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [user, url, key, presenceEnabled, rooms, self, attempt]);

  function typing(isTyping: boolean) {
    if (!room.current || !self || !presenceEnabled) return;
    const now = Date.now();
    if (isTyping ? now - lastTyping.current < 3000 : lastTyping.current === 0) return;
    lastTyping.current = isTyping ? now : 0;
    void room.current.track({ typingUntil: isTyping ? now + 5200 : 0 }).catch(() => {});
  }

  return { connection, presence, presenceEnabled, typing };
}
