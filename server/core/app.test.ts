import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";

describe("local household context", () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    app = buildApp({ databasePath: ":memory:" });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
  });

  it("bootstraps the house and first resident without credentials", async () => {
    const before = await app.inject({ method: "GET", url: "/api/local-context" });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({ setupRequired: true, context: null });

    const setup = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: {
        householdName: "Casa",
        memberName: "Ana",
        timezone: "America/Sao_Paulo",
      },
    });
    expect(setup.statusCode).toBe(200);
    const initial = setup.json().context as { householdId: string; memberId: string };
    const catalog = await app.inject({ method: "GET", url: "/api/catalog", headers: { "x-ourhome-member-id": initial.memberId } });
    expect(catalog.json().filter((entry: { kind: string }) => entry.kind === "unit").map((entry: { name: string }) => entry.name)).toEqual(["caixa", "g", "kg", "litro", "ml", "unidade"]);
    expect(catalog.json().find((entry: { name: string }) => entry.name === "Crédito")).toMatchObject({ kind: "payment_method", paymentMode: "invoice" });
    expect(setup.json()).toMatchObject({
      setupRequired: false,
      context: {
        householdName: "Casa",
        memberName: "Ana",
        timezone: "America/Sao_Paulo",
      },
    });
    const duplicate = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { householdName: "Outra", memberName: "Bia" },
    });
    expect(duplicate.statusCode).toBe(409);

    const context = await app.inject({
      method: "GET",
      url: "/api/local-context",
      headers: { "x-ourhome-member-id": initial.memberId },
    });
    expect(context.json().context.memberId).toBe(initial.memberId);
    expect(context.json().context.householdId).toBe(initial.householdId);
    expect((await app.inject({ method: "GET", url: "/api/session" })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/auth/setup", payload: {} })).statusCode).toBe(404);
  });

  it("seeds the initial catalog in the selected setup language", async () => {
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "Home", memberName: "Sam", locale: "en" } });
    const catalog = await app.inject({ method: "GET", url: "/api/catalog", headers: { "x-ourhome-member-id": setup.json().context.memberId } });
    expect(catalog.json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "category", name: "Food" }),
      expect.objectContaining({ kind: "unit", name: "box" }),
      expect.objectContaining({ kind: "payment_method", name: "Credit", paymentMode: "invoice" }),
    ]));
    expect(catalog.json().some((entry: { name: string }) => entry.name === "Alimentação")).toBe(false);
  });

  it("selects an active resident and records that resident as the actor", async () => {
    const setup = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { householdName: "Casa", memberName: "Ana" },
    });
    const anaId = setup.json().context.memberId as string;
    const missingActor = await app.inject({
      method: "POST",
      url: "/api/members",
      payload: { name: "Não persistir sem ator" },
    });
    expect(missingActor.statusCode).toBe(400);
    expect(missingActor.json().error.code).toBe("invalid_actor");
    const emptyActor = await app.inject({
      method: "POST",
      url: "/api/members",
      headers: { "x-ourhome-member-id": "" },
      payload: { name: "Não persistir com ator vazio" },
    });
    expect(emptyActor.statusCode).toBe(400);
    expect(emptyActor.json().error.code).toBe("invalid_actor");
    const repeatedActor = await app.inject({
      method: "POST",
      url: "/api/members",
      headers: { "x-ourhome-member-id": [anaId, anaId] },
      payload: { name: "Não persistir com header repetido" },
    });
    expect(repeatedActor.statusCode).toBe(400);
    expect(repeatedActor.json().error.code).toBe("invalid_actor");
    const resident = await app.inject({
      method: "POST",
      url: "/api/members",
      headers: { "x-ourhome-member-id": anaId },
      payload: { name: "Bia" },
    });
    expect(resident.statusCode).toBe(200);
    const biaId = resident.json().id as string;
    const residentList = await app.inject({
      method: "GET",
      url: "/api/members",
      headers: { "x-ourhome-member-id": anaId },
    });
    expect(residentList.json()).toHaveLength(2);

    const selected = await app.inject({
      method: "GET",
      url: "/api/local-context",
      headers: { "x-ourhome-member-id": biaId },
    });
    expect(selected.json().context.memberId).toBe(biaId);
    const task = await app.inject({
      method: "POST",
      url: "/api/tasks",
      headers: { "x-ourhome-member-id": biaId },
      payload: { title: "Tarefa de Bia" },
    });
    expect(task.statusCode).toBe(201);
    expect(task.json().createdByMemberId).toBe(biaId);

    const invalidActor = await app.inject({
      method: "POST",
      url: "/api/tasks",
      headers: { "x-ourhome-member-id": "resident-from-another-house" },
      payload: { title: "Não deve persistir" },
    });
    expect(invalidActor.statusCode).toBe(400);
    expect(invalidActor.json().error.code).toBe("invalid_actor");
    const missingTaskActor = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { title: "Não deve persistir sem ator" },
    });
    expect(missingTaskActor.statusCode).toBe(400);
    const multipleActors = await app.inject({
      method: "POST",
      url: "/api/tasks",
      headers: { "x-ourhome-member-id": `${anaId}, ${biaId}` },
      payload: { title: "Não deve persistir com atores ambíguos" },
    });
    expect(multipleActors.statusCode).toBe(400);
    const tasks = await app.inject({ method: "GET", url: "/api/tasks", headers: { "x-ourhome-member-id": anaId } });
    expect(tasks.json().tasks).toHaveLength(1);

    await app.inject({
      method: "PATCH",
      url: `/api/members/${biaId}`,
      headers: { "x-ourhome-member-id": anaId },
      payload: { archived: true },
    });
    const fallback = await app.inject({
      method: "GET",
      url: "/api/local-context",
      headers: { "x-ourhome-member-id": biaId },
    });
    expect(fallback.json().context.memberId).toBe(anaId);
    const archivedSelection = await app.inject({
      method: "POST",
      url: "/api/tasks",
      headers: { "x-ourhome-member-id": biaId },
      payload: { title: "Morador arquivado" },
    });
    expect(archivedSelection.statusCode).toBe(400);
    const finalTasks = await app.inject({
      method: "GET",
      url: "/api/tasks",
      headers: { "x-ourhome-member-id": anaId },
    });
    expect(finalTasks.json().tasks).toHaveLength(1);
  });

  it("accepts the actual Vite loopback origin forwarded by the proxy and rejects cross-origin writes", async () => {
    const setup = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { householdName: "Casa", memberName: "Ana" },
    });
    expect(setup.statusCode).toBe(200);
    const actor = setup.json().context.memberId as string;
    const proxiedHeaders = {
      host: "127.0.0.1:3031",
      origin: "http://localhost:5174",
      "x-forwarded-host": "localhost:5174",
      "x-forwarded-proto": "http",
      "x-ourhome-member-id": actor,
    };
    const sameOrigin = await app.inject({
      method: "POST",
      url: "/api/members",
      headers: proxiedHeaders,
      payload: { name: "Bia" },
    });
    expect(sameOrigin.statusCode).toBe(200);

    const crossOrigin = await app.inject({
      method: "POST",
      url: "/api/members",
      headers: {
        ...proxiedHeaders,
        origin: "http://attacker.test",
      },
      payload: { name: "Intruso" },
    });
    expect(crossOrigin.statusCode).toBe(403);
    expect(crossOrigin.json().error.code).toBe("origin_denied");
  });

  it("refuses to build an API on non-loopback interfaces", () => {
    expect(() => buildApp({ databasePath: ":memory:", host: "0.0.0.0" })).toThrow(/interface local/i);
  });
});
