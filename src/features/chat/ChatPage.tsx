import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, MessageCircle, Plus, Send, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router";
import ReactMarkdown from "react-markdown";
import type { TFunction } from "i18next";
import { getAppLocale } from "../../i18n";
import { Button } from "../../components/ui/Button";
import { Textarea } from "../../components/ui/Field";
import { api, getActiveMemberId } from "../../lib/api";
import { sendChatMessageStream } from "./chat-stream";
import "./chat.css";

type ChatStatus = { available: boolean; code?: string; message?: string; model: string; effort: string };
type ChatSummary = { id: string; title: string; createdAt: string; updatedAt: string; lastMessageAt: string | null };
type ChatMessage = { id: string; role: "user" | "assistant"; content: string; status: "processing" | "completed" | "failed"; createdAt: string; idempotencyKey?: string | null };
type LocalUserMessage = ChatMessage & { role: "user"; memberId: string; chatId: string; idempotencyKey: string; knownServerIds: string[] };
type StreamState = { memberId: string; chatId: string; key: string; content: string };

const chatStatusKey = ["aiChat", "status"] as const;
const chatListKey = (memberId: string) => ["aiChat", memberId, "list"] as const;
const messageKey = (memberId: string, id: string) => ["aiChat", memberId, id, "messages"] as const;
const messageScope = (memberId: string, chatId: string, key: string) => JSON.stringify([memberId, chatId, key]);
const chatScope = (memberId: string, chatId: string) => JSON.stringify([memberId, chatId]);

export function ChatPage() {
  const { t } = useTranslation("chat");
  const { activeMemberId } = useOutletContext<{ activeMemberId: string }>();
  const client = useQueryClient();
  const activeMemberRef = useRef(activeMemberId);
  activeMemberRef.current = activeMemberId;
  const [selection, setSelection] = useState({ memberId: activeMemberId, chatId: "" });
  const selectedId = selection.memberId === activeMemberId ? selection.chatId : "";
  const [draftState, setDraftState] = useState({ memberId: activeMemberId, chatId: "", value: "" });
  const [historyOpen, setHistoryOpen] = useState(false);
  const pendingSend = useRef(new Map<string, { content: string; key: string }>());
  const [localUserMessages, setLocalUserMessages] = useState<Record<string, LocalUserMessage>>({});
  const [streamState, setStreamState] = useState<Record<string, StreamState>>({});
  const [sendErrors, setSendErrors] = useState<Record<string, Error>>({});
  const [scrollRequest, setScrollRequest] = useState<{ scope: string; revision: number } | null>(null);
  const scrollRevision = useRef(0);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const inFlightMembers = useRef(new Set<string>());
  const [inFlightMemberIds, setInFlightMemberIds] = useState<string[]>([]);
  const activeChatRef = useRef({ memberId: activeMemberId, chatId: "" });
  const status = useQuery({ queryKey: chatStatusKey, queryFn: () => api<ChatStatus>("/ai/chat/status"), refetchInterval: 10_000 });
  const chats = useQuery({ queryKey: chatListKey(activeMemberId), queryFn: () => api<ChatSummary[]>("/ai/chats"), enabled: Boolean(activeMemberId) });
  const selected = chats.data?.find((chat) => chat.id === selectedId) ?? chats.data?.[0];
  const selectedChatId = selected?.id ?? "";
  const draft = draftState.memberId === activeMemberId && draftState.chatId === selectedChatId ? draftState.value : "";
  activeChatRef.current = { memberId: activeMemberId, chatId: selected?.id ?? "" };
  const messages = useQuery({
    queryKey: messageKey(activeMemberId, selected?.id ?? ""),
    queryFn: () => api<ChatMessage[]>(`/ai/chats/${encodeURIComponent(selected!.id)}/messages`),
    enabled: Boolean(activeMemberId && selected?.id),
  });

  useEffect(() => {
    setSelection({ memberId: activeMemberId, chatId: "" });
    setDraftState({ memberId: activeMemberId, chatId: "", value: "" });
  }, [activeMemberId]);

  useLayoutEffect(() => {
    if (!scrollRequest || !selectedChatId || chatScope(activeMemberId, selectedChatId) !== scrollRequest.scope) return;
    const transcript = transcriptRef.current;
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
    setScrollRequest(null);
  }, [activeMemberId, selectedChatId, scrollRequest]);

  useEffect(() => {
    if (selected?.id && selectedId !== selected.id)
      setSelection({ memberId: activeMemberId, chatId: selected.id });
  }, [activeMemberId, selected?.id, selectedId]);

  const createChat = useMutation({
    mutationFn: (memberId: string) => {
      if (getActiveMemberId() !== memberId)
        throw new Error("O morador ativo mudou. Tente criar a conversa novamente.");
      return api<ChatSummary>("/ai/chats", { method: "POST", body: {} });
    },
    onSuccess: async (chat, memberId) => {
      if (activeMemberRef.current === memberId)
        setSelection({ memberId, chatId: chat.id });
      await client.invalidateQueries({ queryKey: chatListKey(memberId) });
      client.setQueryData(messageKey(memberId, chat.id), [] as ChatMessage[]);
    },
  });

  const releaseMember = (memberId: string) => {
    if (!inFlightMembers.current.has(memberId)) return;
    const next = new Set(inFlightMembers.current);
    next.delete(memberId);
    inFlightMembers.current = next;
    setInFlightMemberIds([...next]);
  };

  const sendMessage = useMutation({
    mutationFn: ({ memberId, chatId, content, key }: { memberId: string; chatId: string; content: string; key: string }) => {
      if (getActiveMemberId() !== memberId)
        throw new Error("O morador ativo mudou. Confira o histórico antes de reenviar.");
      const scope = messageScope(memberId, chatId, key);
      setStreamState((current) => ({ ...current, [scope]: { memberId, chatId, key, content: "" } }));
      return sendChatMessageStream(chatId, { content, idempotencyKey: key }, {
        memberId,
        onDelta: (delta) => {
          const current = activeChatRef.current;
          if (current.memberId === memberId && current.chatId === chatId)
            setStreamState((streams) => {
              const stream = streams[scope];
              return stream ? { ...streams, [scope]: { ...stream, content: stream.content + delta } } : streams;
            });
        },
      });
    },
    onSuccess: async (result, input) => {
      const scope = messageScope(input.memberId, input.chatId, input.key);
      const conversationScope = chatScope(input.memberId, input.chatId);
      if (pendingSend.current.get(conversationScope)?.key === input.key) pendingSend.current.delete(conversationScope);
      setSendErrors((errors) => { const next = { ...errors }; delete next[conversationScope]; return next; });
      const canonicalUser: ChatMessage = {
        id: result.userMessageId,
        role: "user",
        content: input.content,
        status: "completed",
        createdAt: new Date().toISOString(),
        idempotencyKey: input.key,
      };
      const canonicalMessages = [canonicalUser, ...(result.assistantMessage ? [result.assistantMessage] : [])];
      client.setQueryData<ChatMessage[]>(messageKey(input.memberId, input.chatId), (current) => {
        const rows = current ?? [];
        const merged = [...rows];
        for (const canonical of canonicalMessages) {
          const existingIndex = merged.findIndex((row) => row.id === canonical.id
            || (canonical.role === "user" && row.role === "user" && row.idempotencyKey === input.key));
          if (existingIndex >= 0) merged[existingIndex] = { ...merged[existingIndex], ...canonical };
          else merged.push(canonical);
        }
        return merged;
      });
      setStreamState((streams) => { const next = { ...streams }; delete next[scope]; return next; });
      setLocalUserMessages((messages) => { const next = { ...messages }; delete next[scope]; return next; });
      releaseMember(input.memberId);
      await Promise.all([
        client.invalidateQueries({ queryKey: messageKey(input.memberId, input.chatId) }),
        client.invalidateQueries({ queryKey: chatListKey(input.memberId) }),
      ]);
    },
    onError: (error, input) => {
      const scope = messageScope(input.memberId, input.chatId, input.key);
      const conversationScope = chatScope(input.memberId, input.chatId);
      setStreamState((streams) => { const next = { ...streams }; delete next[scope]; return next; });
      setLocalUserMessages((messages) => messages[scope] ? { ...messages, [scope]: { ...messages[scope], status: "failed" } } : messages);
      setSendErrors((errors) => ({ ...errors, [conversationScope]: error instanceof Error ? error : new Error(t("genericError")) }));
      if (activeMemberRef.current === input.memberId && activeChatRef.current.chatId === input.chatId)
        setDraftState((current) => current.memberId === input.memberId && current.chatId === input.chatId && current.value.length === 0
          ? { memberId: input.memberId, chatId: input.chatId, value: input.content }
          : current);
      releaseMember(input.memberId);
      void client.invalidateQueries({ queryKey: messageKey(input.memberId, input.chatId) });
    },
  });

  const sendingForActiveMember = inFlightMemberIds.includes(activeMemberId);
  const available = status.data?.available === true;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || !selected || !status.data?.available || inFlightMembers.current.has(activeMemberId)) return;
    const scope = chatScope(activeMemberId, selected.id);
    const previous = pendingSend.current.get(scope);
    const key = previous?.content === content ? previous.key : crypto.randomUUID();
    pendingSend.current.set(scope, { content, key });
    setSendErrors((errors) => { const next = { ...errors }; delete next[scope]; return next; });
    const keyScope = messageScope(activeMemberId, selected.id, key);
    setLocalUserMessages((messages) => ({
      ...messages,
      [keyScope]: {
        id: `local-${key}`,
        idempotencyKey: key,
        memberId: activeMemberId,
        chatId: selected.id,
        role: "user",
        content,
        status: "processing",
        createdAt: new Date().toISOString(),
        knownServerIds: (client.getQueryData<ChatMessage[]>(messageKey(activeMemberId, selected.id)) ?? []).map((message) => message.id),
      },
    }));
    setDraftState({ memberId: activeMemberId, chatId: selected.id, value: "" });
    const inFlight = new Set(inFlightMembers.current);
    inFlight.add(activeMemberId);
    inFlightMembers.current = inFlight;
    setInFlightMemberIds([...inFlight]);
    setScrollRequest({ scope, revision: ++scrollRevision.current });
    sendMessage.mutate({ memberId: activeMemberId, chatId: selected.id, content, key });
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    if (!draft.trim() || !selected || !available || inFlightMembers.current.has(activeMemberId)) return;
    event.currentTarget.form?.requestSubmit();
  };

  const error = status.error ?? chats.error
    ?? (createChat.variables === activeMemberId ? createChat.error : null)
    ?? (selected ? sendErrors[chatScope(activeMemberId, selected.id)] : null);
  const rawServerMessages = messages.data ?? [];
  const pendingLegacyMessage = Object.values(localUserMessages).find((message) =>
    message.memberId === activeMemberId && message.chatId === selected?.id && message.status === "processing",
  );
  const legacyHistoryPending = Boolean(pendingLegacyMessage && !rawServerMessages.some((message) => message.idempotencyKey));
  const serverMessages = legacyHistoryPending
    ? rawServerMessages.filter((message) => pendingLegacyMessage!.knownServerIds.includes(message.id))
    : rawServerMessages;
  useEffect(() => {
    const canonicalKeys = new Set((messages.data ?? [])
      .filter((message) => message.role === "user" && typeof message.idempotencyKey === "string")
      .map((message) => message.idempotencyKey as string));
    if (!canonicalKeys.size) return;
    setLocalUserMessages((current) => {
      let changed = false;
      const next = { ...current };
      for (const [scope, message] of Object.entries(current)) {
        if (message.memberId === activeMemberId && message.chatId === selected?.id && canonicalKeys.has(message.idempotencyKey)) {
          delete next[scope];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [activeMemberId, selected?.id, messages.data]);
  const localMessages = Object.values(localUserMessages).filter((message) =>
    message.memberId === activeMemberId && message.chatId === selected?.id
      && !serverMessages.some((row) => row.role === "user" && row.idempotencyKey === message.idempotencyKey),
  );
  const transcriptMessages = [...serverMessages, ...localMessages];
  const selectedStream = Object.values(streamState).find((stream) => stream.memberId === activeMemberId && stream.chatId === selected?.id);
  const streamAlreadyCompleted = selectedStream && serverMessages.some((message) =>
    message.role === "user" && message.idempotencyKey === selectedStream.key && message.status === "completed",
  );

  return (
    <main className="chat-page">
      <header className="chat-heading">
        <div>
          <h1>{t("title")}</h1>
        </div>
        <Button variant="secondary" onClick={() => createChat.mutate(activeMemberId)} disabled={!available || !activeMemberId} busy={createChat.isPending && createChat.variables === activeMemberId}>
          <Plus size={16} aria-hidden="true" />{t("newChat")}
        </Button>
      </header>

      {!available && <section className="chat-runtime" role="status" aria-live="polite">
        <MessageCircle size={19} aria-hidden="true" />
        <div><strong>{t("unavailableTitle")}</strong><p>{status.data?.code ? errorText({ code: status.data.code }, t) : t(status.error ? "statusFailed" : "waiting")}</p></div>
      </section>}

      <div className={`chat-layout${historyOpen ? " history-open" : ""}`}>
        <aside className="chat-list" aria-label={t("conversationList")}>
          <div className="chat-list-heading">
          <h2>{t("conversations")}</h2>
          <button className="chat-history-close" aria-label={t("closeHistory")} onClick={() => setHistoryOpen(false)}><X size={18} /></button>
          </div>
          {chats.isLoading ? <p className="chat-muted" role="status">{t("loading")}</p> : null}
          {chats.data?.length ? chats.data.map((chat) => <button
            key={chat.id}
            className={`chat-list-item${selected?.id === chat.id ? " is-selected" : ""}`}
            onClick={() => { setSelection({ memberId: activeMemberId, chatId: chat.id }); setHistoryOpen(false); }}
            aria-current={selected?.id === chat.id ? "page" : undefined}
          >{chat.title}</button>) : !chats.isLoading ? <p className="chat-muted">{t("empty")}</p> : null}
        </aside>

        <section className="chat-conversation" aria-label={t("conversation")}>
          <button className="chat-history-toggle" onClick={() => setHistoryOpen(true)} aria-label={t("openHistory")}><History size={16} />{t("conversations")}</button>
          {selected ? <>
            <div className="chat-transcript" ref={transcriptRef} role="log" aria-live="polite" aria-relevant="additions text">
              {transcriptMessages.map((message) => <article className={`chat-message chat-message--${message.role}`} key={message.role === "user" && message.idempotencyKey ? `user-${message.idempotencyKey}` : message.id}>
                <span className="chat-message-label">{message.role === "user" ? t("you") : t("assistant")}</span>
                {message.role === "assistant" ? <div className="chat-markdown"><ReactMarkdown skipHtml>{message.content}</ReactMarkdown></div> : <p>{message.content}</p>}
                {message.role === "assistant" && message.status === "processing" && <span className="chat-muted">{t("processing")}</span>}
              </article>)}
              {selectedStream && !streamAlreadyCompleted && <article className="chat-message chat-message--assistant" aria-live="polite"><span className="chat-message-label">{t("assistant")}</span><div className="chat-markdown">{selectedStream.content ? <ReactMarkdown skipHtml>{selectedStream.content}</ReactMarkdown> : <span className="chat-muted">{t("processing")}</span>}</div></article>}
              {!transcriptMessages.length && !messages.isLoading && <div className="chat-empty"><MessageCircle size={24} aria-hidden="true" /><p>{t("firstMessage")}</p></div>}
              {messages.isLoading && <p className="chat-muted" role="status">{t("loadingMessages")}</p>}
            </div>
            <form className="chat-composer" onSubmit={submit}>
              <label className="sr-only" htmlFor="chat-message">{t("messageLabel")}</label>
              <Textarea id="chat-message" value={draft} onChange={(event) => setDraftState({ memberId: activeMemberId, chatId: selected.id, value: event.target.value })} onKeyDown={onComposerKeyDown} placeholder={t("placeholder")} rows={3} maxLength={8000} disabled={!available} />
              <div className="chat-composer-footer">
                <span>{t("model", { model: status.data?.model ?? "gpt-6-luna", effort: status.data?.effort ?? "max" })}</span>
                <Button type="submit" disabled={!available || !draft.trim() || !selected} busy={sendingForActiveMember}><Send size={15} aria-hidden="true" />{t("send")}</Button>
              </div>
              {error && <div className="chat-error" role="alert">
                <p>{errorText(error as Error & { code?: string; retryAt?: string; causeCode?: string }, t)}</p>
                {(error as Error & { code?: string }).code === "chat_retry_ambiguous" && <button type="button" onClick={() => { if (selected) pendingSend.current.delete(chatScope(activeMemberId, selected.id)); }}>{t("errors.unlockRetry")}</button>}
              </div>}
            </form>
          </> : <div className="chat-empty"><MessageCircle size={28} aria-hidden="true" /><p>{t(available ? "startChat" : "waiting")}</p>{available && <Button onClick={() => createChat.mutate(activeMemberId)} busy={createChat.isPending && createChat.variables === activeMemberId}><Plus size={16} />{t("newChat")}</Button>}</div>}
        </section>
      </div>
      {!selected && error && <p className="chat-error" role="alert">{errorText(error as Error & { code?: string; retryAt?: string }, t)}</p>}
    </main>
  );
}

function errorText(error: { code?: string; retryAt?: string; causeCode?: string } | undefined, t: TFunction<"chat">): string {
  const code = error?.code;
  if (!code) return t("genericError");
  const base = code;
  const key = ({
    codex_usage_limit: "errors.usageLimit",
    codex_login_required: "errors.loginRequired",
    codex_account_missing: "errors.loginRequired",
    codex_cli_unavailable: "errors.installRequired",
    codex_runtime_unavailable: "errors.runtimeFailed",
    codex_startup_timeout: "errors.connectionFailed",
    codex_connection_failed: "errors.connectionFailed",
    codex_execution_failed: "errors.executionFailed",
    codex_model_unavailable: "errors.installRequired",
    codex_configuration_mismatch: "errors.runtimeFailed",
    request_failed: "errors.connectionFailed",
    codex_turn_failed: "errors.executionFailed",
    chat_turn_in_progress: "errors.executionFailed",
    chat_retry_ambiguous: "errors.retryAmbiguous",
    portable_host_required: "errors.runtimeFailed",
  } as Record<string, string>)[base];
  const retryAt = error?.retryAt && Number.isFinite(Date.parse(error.retryAt))
    ? new Intl.DateTimeFormat(getAppLocale(), { dateStyle: "short", timeStyle: "short" }).format(new Date(error.retryAt))
    : undefined;
  if (base === "codex_usage_limit" && retryAt) return t("errors.usageLimitAt", { retryAt });
  if (base === "chat_retry_ambiguous" && error?.causeCode) {
    const causeKey = ({
      codex_usage_limit: retryAt ? "errors.usageLimitAt" : "errors.usageLimit",
      codex_login_required: "errors.loginRequired",
      codex_connection_failed: "errors.connectionFailed",
      codex_execution_failed: "errors.executionFailed",
    } as Record<string, string>)[error.causeCode];
    const cause = causeKey ? retryAt && error.causeCode === "codex_usage_limit" ? t(causeKey, { retryAt }) : t(causeKey) : "";
    return [cause, t("errors.retryAmbiguous")].filter(Boolean).join(" ");
  }
  return retryAt ? t(key ?? "genericError", { retryAt }) : t(key ?? "genericError");
}
