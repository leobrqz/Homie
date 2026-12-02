export const CHAT_AUDIO_MODEL = "gpt-transcribe";
export const CHAT_AUDIO_TRANSCRIPTION_URL = "https://api.openai.com/v1/audio/transcriptions";
export const CHAT_AUDIO_TIMEOUT_MS = 60_000;

export class ChatAudioError extends Error {
  constructor(readonly code: "chat_audio_unavailable" | "chat_audio_transcription_failed") {
    super(code);
    this.name = "ChatAudioError";
  }
}

export function isChatAudioTranscriptionAvailable(): boolean {
  return Boolean(process.env.OURHOME_AUDIO_OPENAI_API_KEY?.trim());
}

export async function transcribeChatAudio(input: {
  bytes: Buffer;
  fileName: string;
  mimeType: string;
  apiKey?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}): Promise<string> {
  const apiKey = input.apiKey ?? process.env.OURHOME_AUDIO_OPENAI_API_KEY;
  if (!apiKey?.trim()) throw new ChatAudioError("chat_audio_unavailable");
  try {
    const form = new FormData();
    form.set("model", CHAT_AUDIO_MODEL);
    form.set("response_format", "json");
    form.set("file", new Blob([new Uint8Array(input.bytes)], { type: input.mimeType }), input.fileName);
    const response = await (input.fetcher ?? fetch)(CHAT_AUDIO_TRANSCRIPTION_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey.trim()}` },
      body: form,
      signal: input.signal ?? AbortSignal.timeout(CHAT_AUDIO_TIMEOUT_MS),
      redirect: "error",
    });
    if (!response.ok) throw new Error("provider response rejected");
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || typeof (result as { text?: unknown }).text !== "string")
      throw new Error("provider response invalid");
    const text = (result as { text: string }).text.trim();
    if (!text) throw new Error("provider returned an empty transcript");
    return text;
  } catch {
    throw new ChatAudioError("chat_audio_transcription_failed");
  }
}
