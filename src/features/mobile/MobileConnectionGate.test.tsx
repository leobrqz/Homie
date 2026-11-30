// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileConnectionGate } from "./MobileConnectionGate";
import { mobileConnectionStatus, pairMobileDevice } from "../../lib/api";

vi.mock("../../lib/api", () => ({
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
const authorized = { paired: true, online: true, authorized: true };
const offline = { paired: true, online: false, authorized: false };
const revoked = { paired: true, online: true, authorized: false };
const pairingQr = JSON.stringify({
  version: 1,
  baseUrl: "https://192.168.1.10:3031",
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
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { cleanup(); vi.useRealTimers(); });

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
