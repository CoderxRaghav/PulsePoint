// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkspaceChat } from "@/components/teams/workspace-chat";
import { mergeMessages, type ChatMessage } from "@/lib/workspace";
const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/team-client", () => ({ teamRequest: request }));
const user = { uid: "firebase-member" } as User;
const props = {
  user,
  path: "/workspace",
  state: { self: "m1", topic: null, unread: 0, realtime: null, roster: [] },
  offline: false,
  reading: true,
  revision: 0,
  presence: {},
  presenceEnabled: false,
  live: false,
  typing: vi.fn(),
  onRead: vi.fn(),
  onDenied: vi.fn(),
};
const saved: ChatMessage = {
  id: "41",
  body: "<script>demo</script>",
  key: null,
  mine: true,
  at: "2026-12-01T12:00:00Z",
  sender: { name: "Aman", photo: null },
};
beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  request.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("retries an ambiguous send with the original key and renders plain text once", async () => {
  let attempts = 0;
  request.mockImplementation(async (_user: string, _url: string, method?: string) => {
    if (method !== "POST") return attempts >= 2 ? [saved] : [];
    if (++attempts === 1) throw new Error("Timed out");
    return saved;
  });
  render(<WorkspaceChat {...props} />);
  await screen.findByText("Start the conversation with your team.");
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: saved.body } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry send" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry send" })).toBeNull());
  const sends = request.mock.calls.filter((c) => c[2] === "POST");
  expect(sends).toHaveLength(2);
  expect(sends[0][3]).toEqual(sends[1][3]);
  expect(await screen.findAllByText(saved.body)).toHaveLength(1);
  expect(document.querySelector("article script")).toBeNull();
});
it("merges overlapping pages and orders large IDs without number conversion", () => {
  const early = { ...saved, id: "9007199254740992" },
    late = { ...saved, id: "9007199254740993" };
  expect(mergeMessages([late], [early, late]).map((m) => m.id)).toEqual([early.id, late.id]);
});

it("waits for fetched history before marking a newly sent message read", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    disconnect() {}
  });
  let resolveHistory!: (messages: ChatMessage[]) => void;
  const history = new Promise<ChatMessage[]>(resolve => { resolveHistory = resolve; });
  request.mockImplementation((_user: unknown, _url: string, method?: string) => {
    return method === "POST" ? Promise.resolve(saved) : history;
  });
  render(<WorkspaceChat {...props} />);
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: saved.body } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(request.mock.calls.filter(c => c[2] !== "POST")).toHaveLength(2));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
  expect(request.mock.calls.filter(c => c[3]?.read)).toHaveLength(0);
  await act(async () => resolveHistory([{ ...saved, id: "40", mine: false, body: "Missed message" }, saved]));
  await screen.findByText("Missed message");
  await waitFor(() => expect(request.mock.calls.some(c => c[3]?.read === "41")).toBe(true));
});
