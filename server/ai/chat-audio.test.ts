import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAT_AUDIO_MODEL, CHAT_AUDIO_TIMEOUT_MS, CHAT_AUDIO_TRANSCRIPTION_URL, ChatAudioError, transcribeChatAudio } from "./chat-audio.js";

describe("optional OpenAI chat audio transcription", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts only the validated audio bytes and selected model, with an abort deadline", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(_url).toBe(CHAT_AUDIO_TRANSCRIPTION_URL);
      expect(init?.method).toBe("POST");
      expect(init?.redirect).toBe("error");
      expect(init?.headers).toEqual({ Authorization: "Bearer test-secret" });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect((init?.signal as AbortSignal).aborted).toBe(false);
      const form = init?.body as FormData;
      expect(form.get("model")).toBe(CHAT_AUDIO_MODEL);
      expect(form.get("response_format")).toBe("json");
      expect(form.get("file")).toBeInstanceOf(File);
      expect(form.has("prompt")).toBe(false);
      expect(form.has("text")).toBe(false);
      return new Response(JSON.stringify({ text: "recognized speech" }), { status: 200 });
    });
    expect(CHAT_AUDIO_TIMEOUT_MS).toBe(60_000);
    await expect(transcribeChatAudio({ bytes: Buffer.from("validated-audio"), fileName: "voice.webm", mimeType: "audio/webm", apiKey: "test-secret", fetcher })).resolves.toBe("recognized speech");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("reports missing configuration and hides provider response details", async () => {
    await expect(transcribeChatAudio({ bytes: Buffer.from("audio"), fileName: "voice.ogg", mimeType: "audio/ogg", apiKey: "" }))
      .rejects.toMatchObject({ code: "chat_audio_unavailable" });
    const fetcher = vi.fn(async () => new Response("sensitive provider body", { status: 401 }));
    try {
      await transcribeChatAudio({ bytes: Buffer.from("audio"), fileName: "voice.ogg", mimeType: "audio/ogg", apiKey: "test-secret", fetcher });
      throw new Error("Expected transcription to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ChatAudioError);
      expect(error).toMatchObject({ code: "chat_audio_transcription_failed" });
      expect((error as Error).message).not.toContain("sensitive provider body");
    }
  });
});
