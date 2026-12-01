export const DESKTOP_CONTROL_PREFIX = "OURHOME_CONTROL/1";
const MAX_FRAME_LENGTH = 4096;

/** Line framed, versioned stdin/stdout protocol used by the native Windows launcher. */
export class DesktopControlDecoder {
  private buffered = "";

  push(chunk: string): string[] {
    this.buffered += chunk;
    if (this.buffered.length > MAX_FRAME_LENGTH && !this.buffered.includes("\n")) {
      throw new Error("Desktop launcher control frame exceeded its size limit.");
    }
    const frames: string[] = [];
    let newline = this.buffered.indexOf("\n");
    while (newline >= 0) {
      const frame = this.buffered.slice(0, newline).replace(/\r$/, "");
      this.buffered = this.buffered.slice(newline + 1);
      if (frame.length > MAX_FRAME_LENGTH) throw new Error("Desktop launcher control frame exceeded its size limit.");
      if (frame) frames.push(frame);
      newline = this.buffered.indexOf("\n");
    }
    if (this.buffered.length > MAX_FRAME_LENGTH) throw new Error("Desktop launcher control frame exceeded its size limit.");
    return frames;
  }

  finish(): void {
    if (this.buffered.trim()) throw new Error("Desktop launcher closed with an incomplete control frame.");
    this.buffered = "";
  }
}

export function writeDesktopControlFrame(write: (text: string) => void, frame: string): void {
  if (!/^[A-Z][A-Z0-9_]*(?: [^\r\n]*)?$/.test(frame)) throw new Error("Invalid desktop control frame.");
  write(`${DESKTOP_CONTROL_PREFIX} ${frame}\n`);
}

/** Starts Velopack only after the host is ready to exit, and reports whether it accepted the apply request. */
export async function coordinateDesktopApply(
  startUpdate: () => void,
  sendFrame: (frame: string) => void,
  waitForHostExit: () => Promise<void>,
): Promise<boolean> {
  try {
    startUpdate();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha desconhecida ao iniciar a atualização.";
    const encoded = Buffer.from(message, "utf8").subarray(0, 2048).toString("base64");
    sendFrame(`APPLY_FAILED ${encoded}`);
    return false;
  }

  sendFrame("APPLY_STARTED");
  await waitForHostExit();
  return true;
}
