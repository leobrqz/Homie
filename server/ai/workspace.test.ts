import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { ensureAiChatRoot } from "./workspace.js";

describe("portable chat workspace bootstrap", () => {
  let root = "";

  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  it("creates the per-install instruction and MCP configuration without overwriting user files", async () => {
    root = await mkdtemp(join(tmpdir(), "ourhome-chat-"));
    const first = await ensureAiChatRoot(root);
    const agents = await readFile(join(first.root, "AGENTS.md"), "utf8");
    const instructions = await readFile(join(first.root, "INSTRUCTIONS.md"), "utf8");
    const config = await readFile(join(first.root, ".codex", "config.toml"), "utf8");
    expect(agents).toContain("INSTRUCTIONS.md");
    expect(instructions).toContain("Acabou os tomate tudo");
    expect(instructions).toContain("Preciso comprar duas caixas de leite");
    expect(instructions).toContain("centavos inteiros");
    expect(config).toContain('model = "gpt-6-luna"');
    expect(config).toContain('model_reasoning_effort = "max"');
    expect(config).toContain('approval_policy = "never"');
    expect(config).toContain('sandbox_mode = "danger-full-access"');
    expect(config).toContain("shell_tool = false");
    expect(config).toContain("mcp_servers.ourhome");
    await mkdir(join(first.workspaceBase, "conversation-one"), { recursive: true });
    await writeFile(join(first.root, "AGENTS.md"), "personalizado", "utf8");
    await ensureAiChatRoot(root);
    expect(await readFile(join(first.root, "AGENTS.md"), "utf8")).toBe("personalizado");
  });
});
