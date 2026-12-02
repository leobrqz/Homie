import { describe, expect, it } from "vitest";
import { classifyCodexTurnFailure } from "./codex-runtime.js";

describe("Codex turn error classification", () => {
  it("uses local provider error codes before text and recognizes quota variants", () => {
    expect(classifyCodexTurnFailure({ codexErrorInfo: "rateLimitExceeded", message: "different diagnostic" }).code).toBe("codex_usage_limit");
    expect(classifyCodexTurnFailure({ codexErrorInfo: "sessionBudgetExceeded", message: "" }).code).toBe("codex_usage_limit");
    expect(classifyCodexTurnFailure({ codexErrorInfo: "unauthorized", message: "" }).code).toBe("codex_login_required");
    expect(classifyCodexTurnFailure({ codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 503 } }, message: "" }).code).toBe("codex_connection_failed");
  });

  it("includes only a future reset for an exhausted rate limit window", () => {
    const reset = Date.now() + 60_000;
    const blocked = classifyCodexTurnFailure({ codexErrorInfo: "rateLimitExceeded", rateLimits: { primary: { usedPercent: 100, resetsAt: reset } } });
    expect(blocked.code).toBe("codex_usage_limit");
    expect(blocked.retryAt).toBe(reset);
    const openWindow = classifyCodexTurnFailure({ codexErrorInfo: "rateLimitExceeded", rateLimits: { primary: { usedPercent: 99, resetsAt: reset } } });
    expect(openWindow.retryAt).toBeUndefined();
    const expiredWindow = classifyCodexTurnFailure({ codexErrorInfo: "usageLimitExceeded", rateLimits: { primary: { usedPercent: 100, resetsAt: Date.now() - 1_000 } } });
    expect(expiredWindow.retryAt).toBeUndefined();
  });

  it("uses fallback text only when the provider code is not recognized", () => {
    expect(classifyCodexTurnFailure({ codexErrorInfo: "other", message: "Usage limit reached" }).code).toBe("codex_usage_limit");
    expect(classifyCodexTurnFailure({ codexErrorInfo: "other", message: "unexpected failure" }).code).toBe("codex_execution_failed");
  });
});
