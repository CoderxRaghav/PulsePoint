// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  MAX_WORKSPACE_REALTIME_RETRIES,
  sanitizeWorkspaceRealtimeError,
  useWorkspaceLive,
  workspaceRealtimeRetryDelay,
} from "@/components/teams/use-workspace-live";

const { createClient, auth, listen, request } = vi.hoisted(() => ({
  createClient: vi.fn(),
  auth: { currentUser: { uid: "fixture" } },
  listen: vi.fn(),
  request: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient }));
vi.mock("@/lib/firebase", () => ({ auth }));
vi.mock("firebase/auth", () => ({ onIdTokenChanged: listen }));
vi.mock("@/lib/team-client", () => ({ teamRequest: request }));

const user = { uid: "fixture", getIdTokenResult: vi.fn(), getIdToken: vi.fn() } as unknown as User;
const config = { url: "https://fixture.supabase.co", key: "sb_publishable_fixture", presence: true };
const topic = "team:team-id:epoch";
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(user.getIdTokenResult).mockResolvedValue({
    claims: { role: "authenticated" },
    token: "token",
    authTime: "2026-12-01T12:00:00Z",
    issuedAtTime: "2026-12-01T12:00:00Z",
    expirationTime: "2026-12-01T13:00:00Z",
    signInProvider: "password",
    signInSecondFactor: null,
  });
});
afterEach(cleanup);
it("opens no socket when live transport is disabled", async () => {
  const { result } = renderHook(() => useWorkspaceLive(user, null, [topic], "member", vi.fn()));
  expect(result.current.connection).toBe("Manual updates");
  expect(createClient).not.toHaveBeenCalled();
});
it("reconciles after joining, merges tabs, throttles typing and retires the previous room", async () => {
  const handlers = new Map<string, () => void>();
  let subscribed: (status: string, error?: unknown) => void = () => {};
  const channel = {
    on: vi.fn((type: string, filter: { event: string }, fn: () => void) => {
      handlers.set(type + filter.event, fn);
      return channel;
    }),
    subscribe: vi.fn((fn: (status: string, error?: unknown) => void) => {
      subscribed = fn;
    }),
    presenceState: vi.fn(),
    track: vi.fn().mockResolvedValue("ok"),
  };
  const client = {
    channel: vi.fn(() => channel),
    realtime: { setAuth: vi.fn() },
    removeAllChannels: vi.fn(),
  };
  createClient.mockReturnValue(client);
  const stop = vi.fn();
  listen.mockReturnValue(stop);
  const change = vi.fn();
  const { result, rerender, unmount } = renderHook(
    ({ room }) => useWorkspaceLive(user, config, [room], "self", change),
    { initialProps: { room: topic } },
  );
  await waitFor(() => expect(channel.subscribe).toHaveBeenCalled());
  expect(client.channel).toHaveBeenCalledWith(topic, {
    config: { private: true, presence: { key: "self", enabled: true } },
  });
  act(() => subscribed("SUBSCRIBED"));
  await waitFor(() => expect(change).toHaveBeenCalledWith("sync"));
  expect(channel.track).toHaveBeenCalledWith({ typingUntil: 0 });
  channel.presenceState.mockReturnValue({
    peer: [{ typingUntil: 0 }, { typingUntil: Date.now() + 3000 }],
  });
  act(() => handlers.get("presencesync")!());
  expect(Object.keys(result.current.presence)).toEqual(["peer"]);
  channel.presenceState.mockReturnValue({ peer: [{ typingUntil: 0 }] });
  act(() => handlers.get("presencesync")!());
  expect(result.current.presence).toEqual({ peer: 0 });
  act(() => {
    result.current.typing(true);
    result.current.typing(true);
    result.current.typing(false);
  });
  expect(channel.track).toHaveBeenCalledTimes(3);
  act(() => handlers.get("broadcastmessages")!());
  await waitFor(() => expect(change).toHaveBeenCalledWith("messages"));
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  act(() => subscribed("CHANNEL_ERROR", {
    code: "CHANNEL_AUTH_FAILED",
    message: "Denied Bearer do-not-log eyJabcdefgh.eyJabcdefgh.eyJabcdefgh alice@example.com sb_secret_do-not-log",
  }));
  expect(result.current.connection).toBe("Reconnecting");
  expect(createClient).toHaveBeenCalledTimes(1);
  const diagnostic = warning.mock.calls[0]?.[1];
  expect(diagnostic).toContain("code=CHANNEL_AUTH_FAILED");
  expect(String(diagnostic)).not.toContain("do-not-log");
  expect(String(diagnostic)).not.toContain("alice@example.com");
  warning.mockRestore();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 2100)));
  await waitFor(() => expect(client.channel).toHaveBeenCalledTimes(2));
  act(() => subscribed("SUBSCRIBED"));
  await waitFor(() => expect(result.current.connection).toBe("Live"));
  const oldMessage = handlers.get("broadcastmessages")!;
  const oldRoster = handlers.get("broadcastroster")!;
  change.mockClear();
  act(() => oldRoster());
  act(() => oldMessage());
  await waitFor(() => expect(change).toHaveBeenCalledWith("roster"));
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(change.mock.calls.some(([kind]) => kind === "messages")).toBe(false);
  rerender({ room: topic + "2" });
  await waitFor(() =>
  expect(client.channel).toHaveBeenCalledWith(topic + "2", {
    config: { private: true, presence: { key: "self", enabled: true } },
  }),
  );
  expect(client.removeAllChannels).toHaveBeenCalledTimes(3);
  expect(stop).toHaveBeenCalledTimes(3);
  unmount();
  expect(client.removeAllChannels).toHaveBeenCalledTimes(4);
});

it("sanitizes Realtime errors and bounds exponential reconnect backoff", () => {
  expect(workspaceRealtimeRetryDelay(0)).toBe(2000);
  expect(workspaceRealtimeRetryDelay(1)).toBe(4000);
  expect(workspaceRealtimeRetryDelay(4)).toBe(30000);
  expect(workspaceRealtimeRetryDelay(MAX_WORKSPACE_REALTIME_RETRIES)).toBeNull();
  expect(workspaceRealtimeRetryDelay(-1)).toBeNull();
  const diagnostic = sanitizeWorkspaceRealtimeError({
    code: "CHANNEL_ERROR",
    reason: "auth Bearer secret-value eyJabcdefgh.eyJabcdefgh.eyJabcdefgh alice@example.com AIza123456789012345678901234567890 sb_secret_private",
  });
  expect(diagnostic).toContain("code=CHANNEL_ERROR");
  expect(diagnostic).not.toMatch(/secret-value|eyJabcdefgh|alice@example.com|AIza|sb_secret/);
});

it("keeps durable live updates available while Presence and typing are disabled", async () => {
  let subscribed: (status: string) => void = () => {};
  const channel = {
    on: vi.fn(() => channel),
    subscribe: vi.fn((fn: (status: string) => void) => { subscribed = fn; }),
    presenceState: vi.fn(),
    track: vi.fn().mockResolvedValue("ok"),
  };
  const client = {
    channel: vi.fn(() => channel),
    realtime: { setAuth: vi.fn() },
    removeAllChannels: vi.fn(),
  };
  createClient.mockReturnValue(client);
  const { result } = renderHook(() => useWorkspaceLive(user, { ...config, presence: false }, [topic], "self", vi.fn()));
  await waitFor(() => expect(channel.subscribe).toHaveBeenCalled());
  act(() => subscribed("SUBSCRIBED"));
  await waitFor(() => expect(result.current.connection).toBe("Live"));
  expect(result.current.presenceEnabled).toBe(false);
  expect(channel.track).not.toHaveBeenCalled();
  expect(channel.on).not.toHaveBeenCalledWith("presence", expect.anything(), expect.anything());
  act(() => result.current.typing(true));
  expect(channel.track).not.toHaveBeenCalled();
});
