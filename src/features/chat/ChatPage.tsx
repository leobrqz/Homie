import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Plus, Send } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/Button";
import { Textarea } from "../../components/ui/Field";
import { api } from "../../lib/api";
import "./chat.css";

type ChatStatus = { available: boolean; code?: string; message?: string; model: string; effort: string };
type ChatSummary = { id: string; title: string; createdAt: string; updatedAt: string; lastMessageAt: string | null };
type ChatMessage = { id: string; role: "user" | "assistant"; content: string; status: "processing" | "completed" | "failed"; createdAt: string };

const chatStatusKey = ["aiChat", "status"] as const;
const chatListKey = ["aiChat", "list"] as const;
const messageKey = (id: string) => ["aiChat", id, "messages"] as const;

export function ChatPage() {
  const { t } = useTranslation("chat");
  const client = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState("");
  const pendingSend = useRef(new Map<string, { content: string; key: string }>());
  const status = useQuery({ queryKey: chatStatusKey, queryFn: () => api<ChatStatus>("/ai/chat/status"), refetchInterval: 10_000 });
  const chats = useQuery({ queryKey: chatListKey, queryFn: () => api<ChatSummary[]>("/ai/chats") });
  const selected = chats.data?.find((chat) => chat.id === selectedId) ?? chats.data?.[0];
  const messages = useQuery({ queryKey: messageKey(selected?.id ?? ""), queryFn: () => api<ChatMessage[]>(`/ai/chats/${encodeURIComponent(selected!.id)}/messages`), enabled: !!selected?.id });

  useEffect(() => {
    if (selected?.id && selectedId !== selected.id) setSelectedId(selected.id);
  }, [selected?.id, selectedId]);

  const createChat = useMutation({
    mutationFn: () => api<ChatSummary>("/ai/chats", { method: "POST", body: {} }),
    onSuccess: async (chat) => {
      setSelectedId(chat.id);
      await client.invalidateQueries({ queryKey: chatListKey });
      client.setQueryData(messageKey(chat.id), [] as ChatMessage[]);
    },
  });

  const sendMessage = useMutation({
    mutationFn: ({ chatId, content, key }: { chatId: string; content: string; key: string }) => api<{ assistantMessage: ChatMessage }>(`/ai/chats/${encodeURIComponent(chatId)}/messages`, {
      method: "POST",
      body: { content, idempotencyKey: key },
    }),
    onSuccess: async (_result, input) => {
      pendingSend.current.delete(input.chatId);
      setDraft("");
      await Promise.all([
        client.invalidateQueries({ queryKey: messageKey(input.chatId) }),
        client.invalidateQueries({ queryKey: chatListKey }),
      ]);
    },
    onError: (_error, input) => { void client.invalidateQueries({ queryKey: messageKey(input.chatId) }); },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || !selected || !status.data?.available || sendMessage.isPending) return;
    const previous = pendingSend.current.get(selected.id);
    const key = previous?.content === content ? previous.key : crypto.randomUUID();
    pendingSend.current.set(selected.id, { content, key });
    sendMessage.mutate({ chatId: selected.id, content, key });
  };

  const available = status.data?.available === true;
  const error = status.error ?? chats.error ?? createChat.error ?? sendMessage.error;

  return (
    <main className="chat-page">
      <header className="chat-heading">
        <div>
          <span className="chat-eyebrow">{t("eyebrow")}</span>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </div>
        <Button variant="secondary" onClick={() => createChat.mutate()} disabled={!available} busy={createChat.isPending}>
          <Plus size={16} aria-hidden="true" />{t("newChat")}
        </Button>
      </header>

      {!available && <section className="chat-runtime" role="status" aria-live="polite">
        <MessageCircle size={19} aria-hidden="true" />
        <div><strong>{t("unavailableTitle")}</strong><p>{status.data?.message ?? t(status.error ? "statusFailed" : "waiting")}</p></div>
      </section>}

      <div className="chat-layout">
        <aside className="chat-list" aria-label={t("conversationList")}>
          <h2>{t("conversations")}</h2>
          {chats.isLoading ? <p className="chat-muted" role="status">{t("loading")}</p> : null}
          {chats.data?.length ? chats.data.map((chat) => <button
            key={chat.id}
            className={`chat-list-item${selected?.id === chat.id ? " is-selected" : ""}`}
            onClick={() => setSelectedId(chat.id)}
            aria-current={selected?.id === chat.id ? "page" : undefined}
          >{chat.title}</button>) : !chats.isLoading ? <p className="chat-muted">{t("empty")}</p> : null}
        </aside>

        <section className="chat-conversation" aria-label={t("conversation")}>
          {selected ? <>
            <div className="chat-transcript" role="log" aria-live="polite" aria-relevant="additions text">
              {messages.data?.map((message) => <article className={`chat-message chat-message--${message.role}`} key={message.id}>
                <span className="chat-message-label">{message.role === "user" ? t("you") : t("assistant")}</span>
                <p>{message.content}</p>
                {message.status === "processing" && <span className="chat-muted">{t("processing")}</span>}
              </article>)}
              {!messages.data?.length && !messages.isLoading && <div className="chat-empty"><MessageCircle size={24} aria-hidden="true" /><p>{t("firstMessage")}</p></div>}
              {messages.isLoading && <p className="chat-muted" role="status">{t("loadingMessages")}</p>}
            </div>
            <form className="chat-composer" onSubmit={submit}>
              <label className="sr-only" htmlFor="chat-message">{t("messageLabel")}</label>
              <Textarea id="chat-message" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t("placeholder")} rows={3} maxLength={8000} disabled={!available || sendMessage.isPending} />
              <div className="chat-composer-footer">
                <span>{t("model", { model: status.data?.model ?? "gpt-6-luna", effort: status.data?.effort ?? "max" })}</span>
                <Button type="submit" disabled={!available || !draft.trim() || !selected} busy={sendMessage.isPending}><Send size={15} aria-hidden="true" />{t("send")}</Button>
              </div>
            </form>
          </> : <div className="chat-empty"><MessageCircle size={28} aria-hidden="true" /><p>{t(available ? "startChat" : "waiting")}</p>{available && <Button onClick={() => createChat.mutate()} busy={createChat.isPending}><Plus size={16} />{t("newChat")}</Button>}</div>}
        </section>
      </div>
      {error && <p className="chat-error" role="alert">{error instanceof Error ? error.message : t("genericError")}</p>}
    </main>
  );
}
