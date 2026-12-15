// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWorkspaceLive } from "@/components/teams/use-workspace-live";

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
const config = { url: "https://fixture.supabase.co", key: "sb_publishable_fixture" };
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
  let subscribed: (status: string) => void = () => {};
  const channel = {
    on: vi.fn((type: string, filter: { event: string }, fn: () => void) => {
      handlers.set(type + filter.event, fn);
      return channel;
    }),
    subscribe: vi.fn((fn: (status: string) => void) => {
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
  expect(client.channel).toHaveBeenCalledWith(topic, { config: { private: true } });
  act(() => subscribed("SUBSCRIBED"));
  await waitFor(() => expect(change).toHaveBeenCalledWith("sync"));
  expect(channel.track).toHaveBeenCalledWith({ member: "self", typingUntil: 0 });
  channel.presenceState.mockReturnValue({
    tab1: [{ member: "peer", typingUntil: 0 }],
    tab2: [{ member: "peer", typingUntil: Date.now() + 3000 }],
  });
  act(() => handlers.get("presencesync")!());
  expect(Object.keys(result.current.presence)).toEqual(["peer"]);
  channel.presenceState.mockReturnValue({ tab1: [{ member: "peer", typingUntil: 0 }] });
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
  vi.useFakeTimers();
  try {
    act(() => {
      subscribed("CHANNEL_ERROR");
      subscribed("SUBSCRIBED");
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(client.channel).toHaveBeenCalledTimes(1);
    expect(result.current.connection).toBe("Live");
  } finally {
    vi.useRealTimers();
  }
  rerender({ room: topic + "2" });
  await waitFor(() =>
    expect(client.channel).toHaveBeenCalledWith(topic + "2", { config: { private: true } }),
  );
  expect(client.removeAllChannels).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
  unmount();
  expect(client.removeAllChannels).toHaveBeenCalledTimes(2);
});
