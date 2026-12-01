// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AndroidUpdateCard } from "./AndroidUpdateCard";
import { androidUpdater, type AndroidDownloadProgress, type AndroidUpdateCheck } from "../../lib/android-updater";
import { publishUpdateResult, resetUpdateSnapshotForTests } from "./android-update-store";
import i18n, { changeAppLanguage } from "../../i18n";

vi.mock("../../lib/android-updater", () => ({
  androidUpdater: {
    checkForUpdate: vi.fn(),
    downloadUpdate: vi.fn(),
    cancelDownload: vi.fn(),
    installUpdate: vi.fn(),
    addListener: vi.fn(),
  },
}));

const nativeUpdater = vi.mocked(androidUpdater);
const available: AndroidUpdateCheck = {
  status: "available",
  currentVersion: "0.1.0",
  currentVersionCode: 1001,
  latestVersion: "0.1.1",
  latestVersionCode: 1002,
  downloaded: false,
  message: "A versão 0.1.1 está disponível.",
};

let progressListener: ((progress: AndroidDownloadProgress) => void) | undefined;

describe("AndroidUpdateCard", () => {
  beforeEach(async () => {
    await changeAppLanguage("pt-BR");
    localStorage.clear();
    resetUpdateSnapshotForTests();
    progressListener = undefined;
    vi.clearAllMocks();
    nativeUpdater.addListener.mockImplementation(async (_event, listener) => {
      progressListener = listener;
      return { remove: vi.fn().mockResolvedValue(undefined) };
    });
  });
  afterEach(async () => {
    cleanup();
    await changeAppLanguage("pt-BR");
  });

  it("checks manually and displays a stable update offer", async () => {
    nativeUpdater.checkForUpdate.mockResolvedValue(available);
    render(<AndroidUpdateCard />);
    await userEvent.click(screen.getByRole("button", { name: "Verificar agora" }));
    expect(await screen.findByText("Versão 0.1.1 disponível")).toBeTruthy();
    expect(screen.getByText("Instalada 0.1.0 · Mais recente 0.1.1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Baixar versão 0.1.1" })).toBeTruthy();
    expect(nativeUpdater.checkForUpdate).toHaveBeenCalledOnce();
  });

  it("shows download progress, allows cancellation, and does not offer installation", async () => {
    let finishDownload: ((value: { status: "cancelled" }) => void) | undefined;
    nativeUpdater.downloadUpdate.mockImplementation(() => new Promise((resolve) => { finishDownload = resolve; }));
    nativeUpdater.cancelDownload.mockResolvedValue(undefined);
    publishUpdateResult(available);
    render(<AndroidUpdateCard />);
    await act(async () => { await Promise.resolve(); });
    await userEvent.click(screen.getByRole("button", { name: "Baixar versão 0.1.1" }));
    expect(await screen.findByText("Baixando atualização")).toBeTruthy();
    await act(async () => { progressListener?.({ receivedBytes: 50, totalBytes: 100 }); });
    expect(screen.getByText("50%")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancelar download" }));
    expect(nativeUpdater.cancelDownload).toHaveBeenCalledOnce();
    await act(async () => { finishDownload?.({ status: "cancelled" }); });
    expect(await screen.findByText(/Download cancelado/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Instalar atualização" })).toBeNull();
  });

  it("keeps the completed download announcement mounted after progress ends", async () => {
    nativeUpdater.downloadUpdate.mockResolvedValue({ ...available, downloaded: true });
    publishUpdateResult(available);
    render(<AndroidUpdateCard />);
    await userEvent.click(screen.getByRole("button", { name: /Baixar vers/ }));
    expect(await screen.findByRole("button", { name: /Instalar atualiza/ })).toBeTruthy();
    expect(screen.getByText(i18n.t("android.downloadComplete", { ns: "updates" })).getAttribute("aria-live")).toBe("polite");
  });

  it("renders a clear public-signature mismatch without a download action", async () => {
    nativeUpdater.checkForUpdate.mockResolvedValue({ ...available, status: "signature_mismatch", message: "Esta instalação usa uma assinatura diferente das versões públicas. Instale uma versão release compatível manualmente." });
    render(<AndroidUpdateCard />);
    await userEvent.click(screen.getByRole("button", { name: "Verificar agora" }));
    expect(await screen.findByText("Assinatura incompatível")).toBeTruthy();
    expect(screen.getByText(i18n.t("android.signatureMessage", { ns: "updates" }))).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Baixar versão/ })).toBeNull();
  });

  it("shows readable network errors and leaves manual retry available", async () => {
    nativeUpdater.checkForUpdate.mockRejectedValue(Object.assign(new Error("private native detail"), { code: "update_network_or_integrity_error" }));
    render(<AndroidUpdateCard />);
    await userEvent.click(screen.getByRole("button", { name: "Verificar agora" }));
    expect(await screen.findByText(i18n.t("android.checkErrorTitle", { ns: "updates" }))).toBeTruthy();
    expect(screen.getByText(i18n.t("errors.updateNetwork", { ns: "errors" }))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verificar agora" })).toBeTruthy();
  });

  it("keeps a prior update offer visible when a later check fails", async () => {
    publishUpdateResult(available);
    nativeUpdater.checkForUpdate.mockRejectedValue(Object.assign(new Error("private native detail"), { code: "update_metadata_error" }));
    render(<AndroidUpdateCard />);
    await userEvent.click(screen.getByRole("button", { name: "Verificar agora" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Versão 0.1.1 disponível")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Baixar versão 0.1.1" })).toBeTruthy();
  });

  it("keeps download and install actions available when those operations fail", async () => {
    nativeUpdater.downloadUpdate.mockRejectedValueOnce(Object.assign(new Error("private native detail"), { code: "update_network_or_integrity_error" }));
    nativeUpdater.installUpdate.mockRejectedValueOnce(Object.assign(new Error("private native detail"), { code: "update_metadata_error" }));
    publishUpdateResult(available);
    render(<AndroidUpdateCard />);
    await userEvent.click(screen.getByRole("button", { name: "Baixar versão 0.1.1" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Baixar versão 0.1.1" })).toBeTruthy();

    act(() => publishUpdateResult({ ...available, downloaded: true }));
    await userEvent.click(screen.getByRole("button", { name: "Instalar atualização" }));
    expect((await screen.findByRole("alert")).textContent).toBe(i18n.t("errors.updateMetadata", { ns: "errors" }));
    expect(screen.getByRole("button", { name: "Instalar atualização" })).toBeTruthy();
  });

  it("asks Android for unknown-app permission before opening its installer", async () => {
    publishUpdateResult({ ...available, downloaded: true });
    nativeUpdater.installUpdate.mockResolvedValue({ status: "permission_required" });
    render(<AndroidUpdateCard />);
    await userEvent.click(screen.getByRole("button", { name: "Instalar atualização" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/Permita que o OurHome instale aplicativos/);
    expect(nativeUpdater.installUpdate).toHaveBeenCalledOnce();
  });

  it("persists the automatic-check preference from Settings", async () => {
    render(<AndroidUpdateCard />);
    const option = screen.getByRole("checkbox", { name: /Verificar automaticamente/ });
    expect((option as HTMLInputElement).checked).toBe(true);
    fireEvent.click(option);
    expect(localStorage.getItem("ourhome.androidUpdates.autoCheck.v1")).toBe("false");
  });
});
