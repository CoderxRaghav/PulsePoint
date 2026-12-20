"use client";

import Image from "next/image";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { teamRequest } from "@/lib/team-client";
import { mergeMessages, type ChatMessage, type WorkspacePerson, type WorkspaceState } from "@/lib/workspace";

export function Avatar({ person }: { person: WorkspacePerson }) {
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-crimson/10 text-xs font-bold text-crimson">
      {person.photo && /^https?:\/\//i.test(person.photo) ? (
        <Image
          src={person.photo}
          unoptimized
          width={32}
          height={32}
          alt=""
          className="size-full object-cover"
        />
      ) : (
        person.name.slice(0, 1)
      )}
    </span>
  );
}

interface ChatProps {
  user: User;
  path: string;
  state: WorkspaceState;
  revision: number;
  offline: boolean;
  reading: boolean;
  presence: Record<string, number>;
  presenceEnabled: boolean;
  live: boolean;
  typing: (active: boolean) => void;
  onRead: () => void;
  onDenied: (error: unknown) => void;
}
interface Outgoing {
  key: string;
  body: string;
  error: string;
}
const windowLimit = 200;
const button =
  "rounded-lg border border-charcoal-700 px-3 py-1.5 text-sm hover:bg-charcoal-800 disabled:opacity-50";

export function WorkspaceChat({
  user,
  path,
  state,
  revision,
  offline,
  reading,
  presence,
  presenceEnabled,
  live,
  typing,
  onRead,
  onDenied,
}: ChatProps) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  const [older, setOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [history, setHistory] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [atBottom, setAtBottom] = useState(false);
  const [visible, setVisible] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const pane = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const pin = useRef(true);
  const paging = useRef(false);
  const anchor = useRef<{ id: string; y: number } | null>(null);
  const generation = useRef(Symbol());
  const marked = useRef("");
  const sending = useRef(false);
  const [readRetry, retryRead] = useState(0);
  const [readError, setReadError] = useState(false);
  const latestId = messages?.at(-1)?.id;

  useEffect(() => {
    if (history || paging.current) return;
    const seq = Symbol();
    generation.current = seq;
    teamRequest<ChatMessage[]>(user, path + "?view=messages")
      .then((page) => {
        if (seq !== generation.current) return;
        setMessages((current) => {
          // A disjoint latest page after a reconnect replaces the old window.
          if (!current?.length || !page.some((m) => current.some((c) => c.id === m.id))) return page;
          return mergeMessages(current, page).slice(-windowLimit);
        });
        setHasOlder(page.length === 40);
        setError("");
      })
      .catch((err) => {
        if (seq === generation.current) {
          setError(err.message);
          onDenied(err);
        }
      });
    return () => {
      generation.current = Symbol();
    };
  }, [user, path, revision, refresh, history, onDenied]);

  useLayoutEffect(() => {
    const box = pane.current;
    if (!box) return;
    if (anchor.current) {
      const item = box.querySelector('[data-message="' + anchor.current.id + '"]');
      if (item) box.scrollTop += item.getBoundingClientRect().top - anchor.current.y;
      anchor.current = null;
    } else if (pin.current) box.scrollTop = box.scrollHeight;
  }, [messages, outgoing, reading]);

  useEffect(() => {
    if (!end.current) return;
    const observer = new IntersectionObserver(([entry]) => setAtBottom(entry.isIntersecting), {
      threshold: 1,
    });
    observer.observe(end.current);
    const check = () => setVisible(document.visibilityState === "visible" && document.hasFocus());
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("blur", check);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("blur", check);
    };
  }, []);

  useEffect(() => {
    if (!reading || !latestId || history || !atBottom || !visible || offline || latestId === marked.current)
      return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        await teamRequest(user, path, "POST", { read: latestId });
        if (active) {
          marked.current = latestId;
          setReadError(false);
          onRead();
        }
      } catch (err) {
        if (active) {
          setReadError(true);
          onDenied(err);
        }
      }
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [user, path, latestId, reading, history, atBottom, visible, offline, onRead, readRetry, onDenied]);

  // Expire remote typing even when a tab closes before publishing its idle state.
  const online = presenceEnabled ? state.roster.filter((person) => Object.hasOwn(presence, person.id)) : [];
  const writers = online.filter((person) => person.id !== state.self && presence[person.id] > now);
  const expiry = Math.min(...writers.map((person) => presence[person.id]));
  useEffect(() => {
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, expiry - Date.now() + 10));
    return () => clearTimeout(timer);
  }, [expiry]);

  async function olderPage() {
    if (paging.current || sending.current || !messages?.length) return;
    paging.current = true;
    generation.current = Symbol();
    setHistory(true);
    setOlder(true);
    pin.current = false;
    try {
      const page = await teamRequest<ChatMessage[]>(user, path + "?view=messages&before=" + messages[0].id);
      const first = pane.current?.querySelector<HTMLElement>("[data-message]");
      if (first) anchor.current = { id: messages[0].id, y: first.getBoundingClientRect().top };
      setMessages((current) => mergeMessages(page, current ?? []).slice(0, windowLimit));
      setHasOlder(page.length === 40);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load older messages.");
      onDenied(err);
    } finally {
      paging.current = false;
      setOlder(false);
    }
  }

  function latest() {
    pin.current = true;
    setHistory(false);
    setMessages(null);
    setHasOlder(false);
    setRefresh((n) => n + 1);
  }

  async function send(item: Outgoing) {
    if (sending.current || paging.current || offline) return;
    sending.current = true;
    setOutgoing({ ...item, error: "" });
    typing(false);
    try {
      await teamRequest<ChatMessage>(user, path, "POST", { body: item.body, key: item.key });
      setOutgoing(null);
      // Read markers must follow the fetched history, including messages that
      // arrived before our send while this tab was reconnecting.
      generation.current = Symbol();
      latest();
    } catch (err) {
      setOutgoing({ ...item, error: err instanceof Error ? err.message : "Message delivery failed." });
      onDenied(err);
    } finally {
      sending.current = false;
    }
  }
  const scrolled = useCallback(() => {
    const box = pane.current;
    if (box) pin.current = box.scrollHeight - box.scrollTop - box.clientHeight < 36;
  }, []);

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_14rem]">
      <section aria-label="Team chat" className="min-w-0">
        <h2 className="team-heading mb-3 text-xl font-bold">Team chat</h2>
        {error && (
          <p role="alert" className="mb-2 text-sm">
            {error}{" "}
            <button className={button} onClick={history ? olderPage : () => setRefresh((n) => n + 1)}>
              Retry
            </button>
          </p>
        )}
        {history && (
          <button className={button} disabled={older} onClick={latest}>
            Return to latest messages
          </button>
        )}
        <div
          ref={pane}
          onScroll={scrolled}
          className="h-[min(48vh,28rem)] min-h-48 space-y-4 overflow-y-auto overscroll-contain rounded-xl border border-charcoal-700 bg-space-black/40 p-3 sm:p-5 [overflow-anchor:none]"
          aria-label="Chat history"
          tabIndex={0}
        >
          {hasOlder && (
            <button type="button" disabled={older} onClick={olderPage} className={button}>
              {older ? "Loading…" : "Load older messages"}
            </button>
          )}
          {messages === null && !error && (
            <div
              aria-label="Loading messages"
              aria-busy="true"
              className="h-16 animate-pulse rounded-lg bg-charcoal-800"
            />
          )}
          {messages?.length === 0 && (
            <p className="text-sm text-warm-white-muted">Start the conversation with your team.</p>
          )}
          {messages?.map((m) => (
            <article data-message={m.id} key={m.id} className="flex items-start gap-3">
              <Avatar person={m.sender} />
              <div className="min-w-0">
                <header className="flex flex-wrap items-baseline gap-x-2">
                  <strong className="break-words text-sm">{m.mine ? "You" : m.sender.name}</strong>
                  <time dateTime={m.at} className="text-xs text-warm-white-muted">
                    {new Date(m.at).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                </header>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">
                  {m.body}
                </p>
              </div>
            </article>
          ))}
          <div ref={end} className="h-px" />
        </div>
        {outgoing && (
          <div role="status" className="mt-2 rounded-lg border border-charcoal-700 p-3 text-sm">
            <p className="line-clamp-2 break-all">{outgoing.body}</p>
            {outgoing.error ? (
              <>
                {outgoing.error}{" "}
                <button disabled={offline || older} className={button} onClick={() => send(outgoing)}>
                  Retry send
                </button>
                <button
                  className={button}
                  onClick={() => {
                    setOutgoing(null);
                  }}
                >
                  Dismiss
                </button>
              </>
            ) : (
              "Sending…"
            )}
          </div>
        )}
        {readError && (
          <button className={button} onClick={() => retryRead((n) => n + 1)}>
            Retry saving read position
          </button>
        )}
        <p aria-live="polite" className="min-h-6 pt-1 text-xs text-warm-white-muted">
          {writers.length > 2
            ? writers.length + " teammates are typing…"
            : writers.length
              ? writers.map((x) => x.name).join(" and ") +
                (writers.length === 1 ? " is typing…" : " are typing…")
              : ""}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.trim() || outgoing || offline || older) return;
            void send({ key: crypto.randomUUID(), body: draft.trim(), error: "" });
            setDraft("");
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="min-w-0 flex-1 text-sm font-medium">
            Message
            <textarea
              rows={2}
              maxLength={2000}
              value={draft}
              onBlur={() => typing(false)}
              onChange={(e) => {
                setDraft(e.target.value);
                typing(Boolean(e.target.value.trim()));
              }}
              className="mt-1 block w-full rounded-xl border border-charcoal-700 bg-space-black p-3"
            />
          </label>
          <button
            disabled={offline || older || !draft.trim() || Boolean(outgoing)}
            className="rounded-xl bg-crimson px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            Send
          </button>
        </form>
        {offline && (
          <p role="status" className="mt-2 text-sm text-warm-white-muted">
            Offline. Your draft is here when you reconnect.
          </p>
        )}
      </section>
      <aside
        aria-label="Online teammates"
        className="border-t border-charcoal-700 pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5"
      >
        <h3 className="font-semibold">{live ? online.length + " online" : "Online teammates"}</h3>
        {live && presenceEnabled ? (
          <ul className="mt-3 space-y-3">
            {online.map((person) => (
              <li className="flex items-center gap-2 text-sm" key={person.id}>
                <Avatar person={person} />
                <span className="min-w-0 break-words">{person.name}</span>
                <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-label="Online" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-warm-white-muted">Presence is unavailable.</p>
        )}
      </aside>
    </div>
  );
}
