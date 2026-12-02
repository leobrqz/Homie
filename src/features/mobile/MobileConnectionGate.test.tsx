// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileConnectionGate } from "./MobileConnectionGate";
import i18n, { changeAppLanguage } from "../../i18n";
import { cancelMobileDiscovery, discoverMobileComputers, isNativeApp, mobileConnectionStatus, pairMobileDevice, type MobileDiscoveryCandidate } from "../../lib/api";

vi.mock("../../lib/api", () => ({
  cancelMobileDiscovery: vi.fn().mockResolvedValue(undefined),
  discoverMobileComputers: vi.fn(),
  isNativeApp: vi.fn().mockReturnValue(false),
  mobileConnectionStatus: vi.fn(),
  pairMobileDevice: vi.fn(),
}));
vi.mock("@capacitor-mlkit/barcode-scanning", () => ({
  BarcodeFormat: { QrCode: "QR_CODE" },
  BarcodeScanner: { scan: vi.fn() },
}));
vi.mock("../updates/AndroidUpdateCard", () => ({
  AndroidUpdateCard: () => <section aria-label="Atualizações do aplicativo">Atualizações do OurHome</section>,
}));

const status = vi.mocked(mobileConnectionStatus);
const pair = vi.mocked(pairMobileDevice);
const discover = vi.mocked(discoverMobileComputers);
const cancelDiscovery = vi.mocked(cancelMobileDiscovery);
const native = vi.mocked(isNativeApp);
const authorized = { paired: true, online: true, authorized: true };
const offline = { paired: true, online: false, authorized: false };
const revoked = { paired: true, online: true, authorized: false };
const pairingQr = JSON.stringify({
  version: 1,
  baseUrl: "https://192.168.1.10:3032",
  code: "one-time-code",
  certificateSha256: "a".repeat(64),
  suggestedDeviceLabel: "Celular",
  expiresAt: "2030-01-01T00:00:00.000Z",
});

function SensitiveChild() {
  const client = useQueryClient();
  return <section>Conteúdo privado: {client.getQueryData<string>(["sensitive"])}</section>;
}

function setup(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const view = render(
    <QueryClientProvider client={client}>
      <MobileConnectionGate><SensitiveChild /></MobileConnectionGate>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

describe("MobileConnectionGate", () => {
  beforeEach(() => { vi.clearAllMocks(); native.mockReturnValue(false); });
  afterEach(async () => { cleanup(); vi.useRealTimers(); await changeAppLanguage("pt-BR"); });

  it("updates the mounted Android pairing gate when language changes", async () => {
    status.mockResolvedValue({ paired: false, online: false, authorized: false });
    setup();
    expect(await screen.findByRole("heading", { name: "Conecte esta casa" })).toBeTruthy();
    await act(async () => { await changeAppLanguage("en"); });
    expect(await screen.findByRole("heading", { name: "Connect this home" })).toBeTruthy();
    expect(localStorage.getItem("ourhome.language")).toBe("en");
  });

  it("keeps the language panel in the initial connection-check footer", async () => {
    status.mockReturnValue(new Promise(() => undefined));
    setup();

    const boot = document.querySelector(".boot");
    expect(screen.getByRole("status").textContent).toContain("Conferindo conexão");
    expect(boot?.lastElementChild?.classList.contains("language-panel")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Idioma" }));
    expect(screen.getByRole("button", { name: "Português (Brasil)" })).toBeTruthy();
  });

  it("shows the offline state and retries into the authorized app", async () => {
    status.mockResolvedValueOnce(offline).mockResolvedValueOnce(authorized);
    setup();
    expect(await screen.findByRole("heading", { name: "Computador indisponível" })).toBeTruthy();
    expect(screen.queryByText(/Conteúdo privado/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText(/Conteúdo privado/)).toBeTruthy();
  });

  it("mounts children after an authorized status", async () => {
    status.mockResolvedValue(authorized);
    setup();
    expect(await screen.findByText(/Conteúdo privado/)).toBeTruthy();
  });

  it("opens recovery settings from the offline banner after an authorized session", async () => {
    vi.useFakeTimers();
    status.mockResolvedValueOnce(authorized).mockResolvedValueOnce(offline);
    setup();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText(/Conteúdo privado/)).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByText(/Sem conexão com o computador/).getAttribute("role")).toBe("status");
    fireEvent.click(screen.getByRole("button", { name: "Configurações do aplicativo" }));
    expect(screen.getByRole("heading", { name: "Configurações de recuperação" })).toBeTruthy();
    expect(screen.queryByText(/Conteúdo privado/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Voltar para conexão" }));
    expect(screen.getByText(/Conteúdo privado/)).toBeTruthy();
  });

  it("clears cached data and unmounts children immediately when authorization is revoked", async () => {
    vi.useFakeTimers();
    status.mockResolvedValueOnce(authorized).mockResolvedValueOnce(revoked);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["sensitive"], "segredo em cache");
    setup(client);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText(/segredo em cache/)).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByRole("heading", { name: "Pareie este aparelho novamente" })).toBeTruthy();
    expect(screen.queryByText(/Conteúdo privado/)).toBeNull();
    expect(screen.queryByText(/segredo em cache/)).toBeNull();
    expect(client.getQueryData(["sensitive"])).toBeUndefined();
    expect(screen.getByRole("button", { name: "Ler novo QR" })).toBeTruthy();
  });

  it("lets a revoked device paste a new QR and pair again", async () => {
    status.mockResolvedValueOnce(authorized).mockResolvedValueOnce(revoked).mockResolvedValueOnce(authorized);
    pair.mockResolvedValue(undefined);
    vi.useFakeTimers();
    setup();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByRole("heading", { name: "Pareie este aparelho novamente" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ler novo QR" }));
    fireEvent.change(screen.getByLabelText("QR de pareamento"), { target: { value: pairingQr } });
    fireEvent.click(screen.getByRole("button", { name: /Conectar ao computador/ }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText(/Conteúdo privado/)).toBeTruthy();
    expect(pair).toHaveBeenCalledOnce();
  });

  it("presents accessible scanner and paste pairing for an unpaired device", async () => {
    status.mockResolvedValue({ paired: false, online: false, authorized: false });
    setup();
    expect(await screen.findByRole("heading", { name: "Conecte esta casa" })).toBeTruthy();
    expect(screen.getByLabelText("QR de pareamento")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ler QR com a câmera/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Conectar ao computador/ })).toBeTruthy();
  });

  it("finds LAN candidates, shows their address, and uses the existing QR reader to continue", async () => {
    native.mockReturnValue(true);
    discover.mockResolvedValue([
      { address: "192.168.1.23", port: 3032, name: "Casa da Ana" },
      { address: "192.168.1.24", port: 3032, name: "Casa de campo" },
    ]);
    status.mockResolvedValue({ paired: false, online: false, authorized: false });
    const scan = vi.mocked((await import("@capacitor-mlkit/barcode-scanning")).BarcodeScanner.scan);
    scan.mockResolvedValue({ barcodes: [{ rawValue: pairingQr }] } as never);
    setup();

    expect(await screen.findByText("Casa da Ana")).toBeTruthy();
    expect(screen.getByText("192.168.1.23")).toBeTruthy();
    expect(screen.getByText("Casa de campo")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: i18n.t("mobile.open.camera.for.pairing", { ns: "mobile", name: "Casa da Ana", address: "192.168.1.23" }) }));
    expect(await screen.findByLabelText("QR de pareamento")).toHaveProperty("value", pairingQr);
    expect(pair).not.toHaveBeenCalled();
    expect(discover).toHaveBeenCalledOnce();
  });

  it("offers an empty state and refreshes discovery without overlapping scans", async () => {
    native.mockReturnValue(true);
    discover.mockResolvedValue([]);
    status.mockResolvedValue({ paired: false, online: false, authorized: false });
    setup();

    expect(await screen.findByText(/Nenhum computador encontrado na rede Wi-Fi ou Ethernet local/)).toBeTruthy();
    expect(screen.getByText(/A busca automática encontra PCs apenas na mesma rede Wi-Fi ou Ethernet local; ela não descobre computadores pela Tailscale/)).toBeTruthy();
    expect(screen.getByText(/ative o listener do PC no endereço IP Tailscale e escaneie o QR gerado nesse endereço/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Buscar computadores novamente" }));
    expect(discover).toHaveBeenCalledTimes(2);
  });

  it("shows discovery failures with a recovery instruction", async () => {
    native.mockReturnValue(true);
    discover.mockRejectedValueOnce(new Error("discovery failed"));
    status.mockResolvedValue({ paired: false, online: false, authorized: false });
    setup();

    expect((await screen.findByRole("alert")).textContent).toMatch(/Wi-Fi ou Ethernet/);
  });

  it("cancels a pending discovery when the pairing screen unmounts", async () => {
    native.mockReturnValue(true);
    let finishDiscovery: ((hosts: MobileDiscoveryCandidate[]) => void) | undefined;
    discover.mockImplementationOnce(() => new Promise((resolve) => { finishDiscovery = resolve; }));
    status.mockResolvedValue({ paired: false, online: false, authorized: false });
    const view = setup();

    await waitFor(() => expect(discover).toHaveBeenCalledOnce());
    view.unmount();
    expect(cancelDiscovery).toHaveBeenCalledOnce();
    await act(async () => { finishDiscovery?.([]); await Promise.resolve(); });
  });

  it("opens limited recovery settings from the unpaired screen and returns to pairing", async () => {
    status.mockResolvedValue({ paired: false, online: false, authorized: false });
    setup();
    expect(await screen.findByRole("heading", { name: "Conecte esta casa" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: /Configurações do aplicativo/ }));
    expect(screen.getByRole("heading", { name: "Configurações de recuperação" })).toBeTruthy();
    expect(screen.getByText("Atualizações do OurHome")).toBeTruthy();
    expect(screen.queryByText(/Conteúdo privado/)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Voltar para conexão" }));
    expect(screen.getByRole("heading", { name: "Conecte esta casa" })).toBeTruthy();
  });

  it("opens and closes recovery settings from the initial offline screen", async () => {
    status.mockResolvedValue(offline);
    setup();
    expect(await screen.findByRole("heading", { name: "Computador indisponível" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: /Configurações do aplicativo/ }));
    expect(screen.getByRole("heading", { name: "Configurações de recuperação" })).toBeTruthy();
    expect(screen.queryByText(/Conteúdo privado/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Voltar para conexão" }));
    expect(screen.getByRole("heading", { name: "Computador indisponível" })).toBeTruthy();
  });

  it("opens and closes recovery settings from the revoked screen", async () => {
    status.mockResolvedValue(revoked);
    setup();
    expect(await screen.findByRole("heading", { name: "Pareie este aparelho novamente" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: /Configurações do aplicativo/ }));
    expect(screen.getByRole("heading", { name: "Configurações de recuperação" })).toBeTruthy();
    expect(screen.queryByText(/Conteúdo privado/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Voltar para conexão" }));
    expect(screen.getByRole("heading", { name: "Pareie este aparelho novamente" })).toBeTruthy();
  });

  it("starts QR pairing from recovery settings without mounting house data", async () => {
    status.mockResolvedValue(offline);
    setup();
    await screen.findByRole("heading", { name: "Computador indisponível" });
    await userEvent.click(screen.getByRole("button", { name: /Configurações do aplicativo/ }));
    await userEvent.click(screen.getByRole("button", { name: "Ler novo QR de conexão" }));
    expect(screen.getByRole("heading", { name: "Conecte esta casa" })).toBeTruthy();
    expect(screen.queryByText(/Conteúdo privado/)).toBeNull();
  });
});
