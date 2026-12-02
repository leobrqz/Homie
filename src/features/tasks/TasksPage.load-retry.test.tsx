import "../../i18n";
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import i18n from "../../i18n";
import { TasksPage } from "./TasksPage";

function response(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await i18n.changeLanguage("pt-BR");
});

describe("TasksPage load recovery", () => {
  it("retries task loading from the error state without requiring a page refresh", async () => {
    let taskRequests = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/tasks") {
        taskRequests += 1;
        if (taskRequests === 1) throw new Error("temporary network error");
        return response({ tasks: [], routines: [], activities: [] });
      }
      if (path === "/api/members" || path === "/api/catalog") return response([]);
      if (path === "/api/local-context") return response({ setupRequired: false, context: { householdId: "home", householdName: "Casa", timezone: "America/Sao_Paulo", memberId: "member", memberName: "Ana" } });
      throw new Error("Unexpected test request: " + path);
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><TasksPage /></MemoryRouter></QueryClientProvider>);

    expect(await screen.findByText(i18n.t("page.loadError", { ns: "tasks" }))).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: i18n.t("page.retry", { ns: "tasks" }) }));
    expect(await screen.findByRole("heading", { name: i18n.t("page.title", { ns: "tasks" }) })).toBeTruthy();
    expect(taskRequests).toBe(2);
  });
});
