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
  const rooms = [...new Set(topics)].sort().join(",");
  const failures = useRef(0);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let changeTimer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Set<WorkspaceChange>();
    const changed = (kind: WorkspaceChange) => {
      if (!active) return;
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
      if (!active || retryTimer) return;
      setConnection(navigator.onLine ? "Reconnecting" : "Offline");
      setPresence({});
      room.current = null;
      retryTimer = setTimeout(
        () => retry((n) => n + 1),
        Math.min(60000, 2000 * 2 ** Math.min(failures.current++, 5)),
      );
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
        const channel = current.channel(topic, { config: { private: true } });
        for (const event of events) channel.on("broadcast", { event }, () => changed(event));
        if (self)
          channel.on("presence", { event: "sync" }, () => {
            if (!active) return;
            const people: Record<string, number> = Object.create(null);
            for (const metas of Object.values(
              channel.presenceState<{ member: string; typingUntil: number }>(),
            )) {
              for (const meta of metas) {
                if (typeof meta.member !== "string") continue;
                const until = Number.isFinite(meta.typingUntil)
                  ? Math.min(meta.typingUntil, Date.now() + 6000)
                  : 0;
                people[meta.member] = Math.max(people[meta.member] ?? 0, until);
              }
            }
            setPresence(people);
          });
        channel.subscribe((status) => {
          if (!active) return;
          if (status === "SUBSCRIBED") {
            joined.add(topic);
            if (self) {
              room.current = channel;
              lastTyping.current = 0;
              void channel
                .track({ member: self, typingUntil: 0 })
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
          } else {
            joined.delete(topic);
            reconnect();
            changed("roster");
          }
        });
      }
      stopToken = onIdTokenChanged(firebase, async (currentUser) => {
        if (!active) return;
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
      room.current = null;
      clearTimeout(retryTimer);
      clearTimeout(changeTimer);
      stopToken?.();
      if (client) void client.removeAllChannels();
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [user, url, key, rooms, self, attempt]);

  function typing(isTyping: boolean) {
    if (!room.current || !self) return;
    const now = Date.now();
    if (isTyping ? now - lastTyping.current < 3000 : lastTyping.current === 0) return;
    lastTyping.current = isTyping ? now : 0;
    void room.current.track({ member: self, typingUntil: isTyping ? now + 5200 : 0 }).catch(() => {});
  }

  return { connection, presence, typing };
}
