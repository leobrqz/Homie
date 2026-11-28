type WindowState = { count: number; expiresAt: number };
export type RateLimitResult = { allowed: boolean; retryAfterMs: number; remaining: number };

export class MobileRateLimiter {
  private readonly windows = new Map<string, WindowState>();

  constructor(
    private readonly globalMax = 300,
    private readonly pairingMax = 5,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 2048,
  ) {}

  consume(scope: "global" | "pairing", address: string): RateLimitResult {
    const key = `${scope}:${address}`;
    const currentTime = this.now();
    const max = scope === "pairing" ? this.pairingMax : this.globalMax;
    const previous = this.windows.get(key);
    const current = !previous || previous.expiresAt <= currentTime
      ? { count: 0, expiresAt: currentTime + this.windowMs }
      : previous;
    current.count += 1;
    this.windows.set(key, current);
    this.prune(currentTime);
    return {
      allowed: current.count <= max,
      remaining: Math.max(0, max - current.count),
      retryAfterMs: Math.max(0, current.expiresAt - currentTime),
    };
  }

  private prune(currentTime: number): void {
    for (const [key, state] of this.windows) {
      if (state.expiresAt <= currentTime) this.windows.delete(key);
    }
    if (this.windows.size <= this.maxKeys) return;
    const oldestFirst = [...this.windows.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt);
    for (const [key] of oldestFirst.slice(0, this.windows.size - this.maxKeys))
      this.windows.delete(key);
  }
}
