export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isMessageId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    (value.length < 19 || value <= "9223372036854775807")
  );
}

export interface WorkspacePerson {
  name: string;
  photo: string | null;
}
export interface RosterMember extends WorkspacePerson {
  id: string;
}
export interface RealtimeConfig {
  url: string;
  key: string;
  presence: boolean;
}
export interface WorkspaceState {
  realtime: RealtimeConfig | null;
  topic: string | null;
  self: string;
  roster: RosterMember[];
  unread: number;
}
export interface InboxRow {
  team_id: string;
  topic: string | null;
  unread: number;
}
export interface ChatMessage {
  id: string;
  key: string | null;
  at: string;
  sender: WorkspacePerson;
  body: string;
  mine: boolean;
}
export interface Activity {
  id: string;
  at: string;
  actor: string;
  action:
    | "created"
    | "updated"
    | "assigned"
    | "status"
    | "deleted"
    | "joined"
    | "removed"
    | "left"
    | "archived"
    | "leadership";
  title: string | null;
  target: string | null;
  status: string | null;
}

export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]) {
  const unique = new Map([...current, ...incoming].map((message) => [message.id, message]));
  return [...unique.values()].sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
}
