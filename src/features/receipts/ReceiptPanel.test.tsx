// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeAppLanguage } from "../../i18n";
import { api, apiBinary } from "../../lib/api";
import type { ReceiptDto } from "../../../shared/receipts";
import { ReceiptPanel } from "./ReceiptPanel";
import { formatReceiptSize } from "./format";

vi.mock("../../lib/api", () => ({
  api: vi.fn(),
  apiBinary: vi.fn(),
}));

const apiMock = vi.mocked(api);
const apiBinaryMock = vi.mocked(apiBinary);
const receipt: ReceiptDto = {
  id: "receipt-1",
  scope: "payment",
  recordId: "payment-1",
  fileName: "statement.pdf",
  mimeType: "application/pdf",
  sizeBytes: 1536,
  createdAt: "2026-01-01T12:00:00.000Z",
  createdByMemberId: "member-1",
};

function renderPanel() {
  return render(<ReceiptPanel scope="payment" recordId="payment-1" />);
}

describe("ReceiptPanel", () => {
  beforeEach(async () => {
    await changeAppLanguage("en");
    apiMock.mockReset();
    apiBinaryMock.mockReset();
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  });

  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    await changeAppLanguage("pt-BR");
  });

  it("lists attached files with localized size and download/remove actions", async () => {
    apiMock.mockResolvedValue([receipt]);
    renderPanel();

    expect(await screen.findByText("statement.pdf")).toBeTruthy();
    expect(screen.getByText("1.5 kB - PDF")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download statement.pdf" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove statement.pdf" })).toBeTruthy();
  });

  it("uploads a file and refreshes the list", async () => {
    apiMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce([receipt]);
    renderPanel();
    const file = new File(["pdf"], "statement.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText("Attach file"), file);

    expect(await screen.findByText("Receipt attached.")).toBeTruthy();
    expect(await screen.findByText("statement.pdf")).toBeTruthy();
    expect(apiMock).toHaveBeenCalledWith(
      "/api/receipts/payment/payment-1",
      expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
    );
  });

  it("confirms and removes a file, then refreshes the list", async () => {
    apiMock
      .mockResolvedValueOnce([receipt])
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([]);
    renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "Remove statement.pdf" }));

    expect(window.confirm).toHaveBeenCalledWith("Remove 'statement.pdf' from this record?");
    expect(await screen.findByText("Receipt removed.")).toBeTruthy();
    expect(await screen.findByText("No receipts attached.")).toBeTruthy();
  });

  it("shows a localized API error without exposing the server message", async () => {
    apiMock
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(Object.assign(new Error("detalhe interno"), { code: "invalid_input" }));
    renderPanel();
    const file = new File(["pdf"], "statement.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText("Attach file"), file);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Some information is invalid. Review the fields and try again.",
    );
    expect(screen.queryByText("detalhe interno")).toBeNull();
  });

  it("formats byte sizes according to the active locale", async () => {
    const english = formatReceiptSize(1536, "en-US");
    const portuguese = formatReceiptSize(1536, "pt-BR");
    expect(english).toMatch(/1\.5/);
    expect(portuguese).toMatch(/1,5/);
  });
});
