import { describe, expect, it } from "vitest";
import {
  coordinateDesktopApply,
  DesktopControlDecoder,
  DESKTOP_CONTROL_PREFIX,
  writeDesktopControlFrame,
} from "./desktop-control.js";

describe("native desktop control protocol", () => {
  it("decodes frames split across reads and multiple frames in one read", () => {
    const decoder = new DesktopControlDecoder();
    expect(decoder.push(`${DESKTOP_CONTROL_PREFIX} ST`)).toEqual([]);
    expect(decoder.push(`OP\r\n${DESKTOP_CONTROL_PREFIX} PING\n`)).toEqual([
      `${DESKTOP_CONTROL_PREFIX} STOP`,
      `${DESKTOP_CONTROL_PREFIX} PING`,
    ]);
    expect(() => decoder.finish()).not.toThrow();
  });

  it("rejects oversized and incomplete frames instead of buffering indefinitely", () => {
    const decoder = new DesktopControlDecoder();
    expect(() => decoder.push("x".repeat(4097))).toThrow(/size limit/i);
    const partial = new DesktopControlDecoder();
    partial.push(`${DESKTOP_CONTROL_PREFIX} STO`);
    expect(() => partial.finish()).toThrow(/incomplete/i);
  });

  it("writes only versioned single-line protocol frames", () => {
    const writes: string[] = [];
    writeDesktopControlFrame((text) => writes.push(text), "READY 127.0.0.1 3031");
    expect(writes).toEqual([`${DESKTOP_CONTROL_PREFIX} READY 127.0.0.1 3031\n`]);
    expect(() => writeDesktopControlFrame(() => undefined, "READY\nother" )).toThrow(/invalid/i);
  });

  it("acknowledges apply only after the updater accepts it and waits for host exit", async () => {
    const frames: string[] = [];
    let waitedForHostExit = false;
    const started = await coordinateDesktopApply(
      () => undefined,
      (frame) => frames.push(frame),
      async () => { waitedForHostExit = true; },
    );

    expect(started).toBe(true);
    expect(frames).toEqual(["APPLY_STARTED"]);
    expect(waitedForHostExit).toBe(true);
  });

  it("sends an encoded apply failure without asking the host to exit", async () => {
    const frames: string[] = [];
    let waitedForHostExit = false;
    const started = await coordinateDesktopApply(
      () => { throw new Error("updater refused"); },
      (frame) => frames.push(frame),
      async () => { waitedForHostExit = true; },
    );

    expect(started).toBe(false);
    expect(frames).toHaveLength(1);
    const [frame] = frames;
    expect(frame?.startsWith("APPLY_FAILED ")).toBe(true);
    expect(Buffer.from(frame!.slice("APPLY_FAILED ".length), "base64").toString("utf8")).toBe("updater refused");
    expect(waitedForHostExit).toBe(false);
  });

});
