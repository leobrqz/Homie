// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WindowsUpdateCard } from "./WindowsUpdateCard";
import type { WindowsUpdateBridge, WindowsUpdateSnapshot } from "./windows-update-contract";

const updates = vi.hoisted(() => ({ bridge: null as unknown }));
vi.mock("./windows-update-contract", () => ({
  getWindowsUpdateBridge: () => updates.bridge,
}));

const state = (overrides: Partial<WindowsUpdateSnapshot> = {}): WindowsUpdateSnapshot => ({
  status: "idle",
  currentVersion: "0.1.4",
  availableVersion: null,
  progress: null,
  error: null,
  ...overrides,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function installBridge(bridge: WindowsUpdateBridge) {
  updates.bridge = bridge;
}

describe("Windows update settings", () => {
  afterEach(() => {
    cleanup();
    updates.bridge = null;
  });

  it("shows distinct checking and preparing/download states with useful progress announcements", async () => {
    const pendingCheck = deferred<WindowsUpdateSnapshot>();
    const pendingDownload = deferred<WindowsUpdateSnapshot>();
    let onState: ((next: WindowsUpdateSnapshot) => void) | undefined;
    const check = vi.fn(() => pendingCheck.promise);
    const download = vi.fn(() => pendingDownload.promise);
    const bridge: WindowsUpdateBridge = {
      getState: vi.fn().mockResolvedValue(state()),
      check,
      download,
      installAndRestart: vi.fn(),
      subscribe: vi.fn((listener) => { onState = listener; return () => undefined; }),
    };
    installBridge(bridge);
    render(<WindowsUpdateCard />);

    expect(screen.getByText("Atualiza o OurHome no Windows. Os dados locais da casa são preservados durante a atualização.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Verificar atualizações" }));
    expect(screen.getByRole("button", { name: "Verificando atualizações…" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Verificando");
    pendingCheck.resolve(state({ status: "available", availableVersion: "0.1.5" }));
    expect(await screen.findByText("A versão v0.1.5 está disponível.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Baixar atualização" }));
    const consent = screen.getByRole("group", { name: "Confirmar download" });
    fireEvent.click(within(consent).getByRole("button", { name: "Baixar atualização" }));
    expect(download).toHaveBeenCalledOnce();
    expect(screen.getByText("Preparando download…", { selector: "p" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Preparando download…" })).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();

    onState?.(state({ status: "downloading", availableVersion: "0.1.5", progress: { percent: 26, transferredBytes: null, totalBytes: null } }));
    expect(await screen.findByRole("progressbar")).toHaveProperty("value", 26);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("25%"));
    pendingDownload.resolve(state({ status: "downloaded", availableVersion: "0.1.5", progress: { percent: 100, transferredBytes: null, totalBytes: null } }));
    expect(await screen.findByText("Download concluído. Reinicie o OurHome para aplicar.")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Download concluído"));
  });

  it("requires explicit confirmation before restarting and prevents duplicate apply calls", async () => {
    const pendingInstall = deferred<void>();
    const installAndRestart = vi.fn(() => pendingInstall.promise);
    const bridge: WindowsUpdateBridge = {
      getState: vi.fn().mockResolvedValue(state({ status: "downloaded", availableVersion: "0.1.5", progress: { percent: 100, transferredBytes: null, totalBytes: null } })),
      check: vi.fn(),
      download: vi.fn(),
      installAndRestart,
      subscribe: vi.fn(() => () => undefined),
    };
    installBridge(bridge);
    render(<WindowsUpdateCard />);

    fireEvent.click(await screen.findByRole("button", { name: "Reiniciar e aplicar" }));
    expect(installAndRestart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reiniciar e aplicar atualização" }));
    expect(installAndRestart).toHaveBeenCalledOnce();
    expect(await screen.findByText("Preparando a atualização e reiniciando…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verificar atualizações" })).toHaveProperty("disabled", true);
    pendingInstall.resolve();
  });

  it("replaces technical update errors with a Portuguese recovery message", async () => {
    const check = vi.fn()
      .mockRejectedValueOnce(new Error("ChecksumFailedException: local package SHA256 mismatch"))
      .mockRejectedValueOnce(new Error("ETIMEDOUT request to GitHub"));
    const bridge: WindowsUpdateBridge = {
      getState: vi.fn().mockResolvedValue(state()),
      check,
      download: vi.fn(),
      installAndRestart: vi.fn(),
      subscribe: vi.fn(() => () => undefined),
    };
    installBridge(bridge);
    render(<WindowsUpdateCard />);

    fireEvent.click(screen.getByRole("button", { name: "Verificar atualizações" }));
    expect(await screen.findByText("O arquivo da atualização não passou na verificação de integridade. Verifique novamente e tente baixar outra vez.")).toBeTruthy();
    expect(screen.queryByText(/ChecksumFailedException|SHA256 mismatch/)).toBeNull();
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("verificação de integridade"));

    fireEvent.click(screen.getByRole("button", { name: "Verificar atualizações" }));
    expect(await screen.findByText("Não foi possível conectar ao GitHub. Confira sua conexão com a internet e tente novamente.")).toBeTruthy();
    expect(screen.queryByText(/ETIMEDOUT/)).toBeNull();
  });

  it("announces only through the focused status region, not the whole card", async () => {
    const bridge: WindowsUpdateBridge = {
      getState: vi.fn().mockResolvedValue(state({ status: "upToDate" })),
      check: vi.fn(),
      download: vi.fn(),
      installAndRestart: vi.fn(),
      subscribe: vi.fn(() => () => undefined),
    };
    installBridge(bridge);
    render(<WindowsUpdateCard />);

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("versão mais recente"));
    expect(document.querySelector(".windows-update-card")?.hasAttribute("aria-live")).toBe(false);
  });
});
