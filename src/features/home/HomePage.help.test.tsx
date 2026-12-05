// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { HomePage } from "./HomePage";

const activityRow = {
  id: "payment-1",
  type: "payment",
  title: "Mercado da esquina",
  reason: null,
  occurredOn: "2026-12-05",
  paidOn: "2026-12-05",
  createdAt: "2026-12-05T15:00:00Z",
  createdByMemberId: "member-1",
  createdByName: "Leonardo",
  personId: "member-1",
  personName: "Leonardo",
  personRole: "payer",
  payerMemberId: "member-1",
  payerName: "Leonardo",
  itemId: null,
  quantity: null,
  unitId: null,
  unitName: null,
  categoryId: null,
  categoryName: null,
  storeId: null,
  storeName: null,
  paymentMethodId: null,
  paymentMethodName: null,
  instrumentId: null,
  instrumentName: null,
  amountCents: 12345,
  amountComplete: true,
  status: "direct",
  source: { id: "payment-1", path: "/contas?id=charge-1" },
  fieldScope: "money",
  fields: {},
};

const purchaseRow = {
  ...activityRow,
  id: "purchase-1",
  type: "purchase",
  title: "Compra",
  personRole: "buyer",
  storeId: "store-1",
  storeName: "Mercado Central",
  source: { id: "purchase-1", path: "/compras?id=purchase-1" },
  fieldScope: "purchase",
};

function responseFor(path: string, receivedCents: number) {
  if (path === "/api/local-context") {
    return {
      setupRequired: false,
      context: {
        householdId: "house-1",
        householdName: "Casa Aurora",
        timezone: "America/Sao_Paulo",
        memberId: "member-1",
        memberName: "Leonardo",
      },
    };
  }
  if (path.startsWith("/api/finance/summary")) {
    return { month: "2026-12", paidCents: 12345, receivedCents };
  }
  if (path === "/api/finance") {
    return {
      series: [],
      payments: [],
      invoiceLines: [],
      charges: [
        {
          id: "charge-1",
          title: "Conta de luz",
          status: "open",
          dueOn: "2026-12-10",
          expectedCents: 8990,
          billedCents: null,
          paidCents: 0,
        },
      ],
    };
  }
  if (path === "/api/pantry") return { shopping: [], shortages: [] };
  if (path === "/api/tasks") return { tasks: [] };
  if (path.startsWith("/api/history")) {
    return { rows: [activityRow, purchaseRow], total: 2 };
  }
  throw new Error(`Unexpected request: ${path}`);
}

async function setup(receivedCents = 5000) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    return {
      ok: true,
      status: 200,
      json: async () => responseFor(path, receivedCents),
    } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole("link", { name: /Conta de luz/ });
  await screen.findByRole("link", { name: /Mercado da esquina/ });
  return { user: userEvent.setup() };
}

beforeEach(async () => {
  await i18n.changeLanguage("pt-BR");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("HomePage", () => {
  it("stays open through the first touch event sequence and closes with Escape", async () => {
    const { user } = await setup();
    const help = screen.getByRole("button", {
      name: "Como o valor pago é calculado",
    });

    fireEvent.pointerEnter(help, { pointerType: "touch" });
    fireEvent.click(help);
    fireEvent.pointerLeave(help, { pointerType: "touch" });

    expect(screen.getByRole("tooltip").textContent).toContain(
      "Soma dos pagamentos registrados no mês",
    );
    expect(help.getAttribute("aria-expanded")).toBe("true");

    help.focus();
    fireEvent.click(help);
    expect(screen.queryByRole("tooltip")).not.toBeNull();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(help.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(help);
  });

  it("keeps hover and keyboard focus behavior on the host", async () => {
    await setup();
    const help = screen.getByRole("button", {
      name: "Como o valor pago é calculado",
    });

    fireEvent.pointerEnter(help, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip")).not.toBeNull();
    fireEvent.pointerLeave(help, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.focus(help);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
    fireEvent.blur(help);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("omits a zero income total without delaying the activity", async () => {
    await setup(0);

    await waitFor(() => expect(screen.queryByText("Entradas")).toBeNull());
    expect(screen.getByRole("link", { name: /Mercado da esquina/ })).toBeTruthy();
    expect(screen.getByText("A vencer")).toBeTruthy();
  });

  it("formats activity registration time in the household timezone", async () => {
    await setup();

    const payment = screen.getByRole("link", { name: /Mercado da esquina/ });
    expect(payment.textContent).toContain("registrado em 12:00");
  });

  it("uses the store to identify a purchase with a generic API title", async () => {
    await setup();

    const purchase = screen.getByRole("link", { name: /Mercado Central/ });
    expect(
      purchase.querySelector(".home-activity-copy strong")?.textContent,
    ).toBe("Mercado Central");
  });
});
