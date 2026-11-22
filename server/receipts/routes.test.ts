import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import type { RouteContext } from "../core/context.js";
import { registerReceiptRoutes } from "./routes.js";

const boundary = "receipt-test-boundary";
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.alloc(4),
  Buffer.from("IHDR"),
  Buffer.alloc(12),
  Buffer.from("IDATx"),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from("IEND"),
  Buffer.alloc(4),
]);
function multipart(file: Buffer, name = "evidência.png", mime = "image/png") {
  return Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`,
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
}

describe("receipt routes", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof openDatabase>;
  beforeEach(async () => {
    db = openDatabase(":memory:");
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES('h1','Casa','America/Sao_Paulo','2024-01-01')",
    ).run();
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES('h2','Outra','America/Sao_Paulo','2024-01-01')",
    ).run();
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES('m1','h1','Ana','2024-01-01'),('m2','h2','Bia','2024-01-01')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_purchases(id,household_id,occurred_on,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('p1','h1','2024-01-01','key','hash','2024-01-01','m1'),('p2','h2','2024-01-01','key2','hash','2024-01-01','m2')",
    ).run();
    app = Fastify();
    const context: RouteContext = {
      db,
      requireActor: () => ({
        householdId: "h1",
        memberId: "m1",
        timezone: "America/Sao_Paulo",
      }),
    };
    registerReceiptRoutes(app, context);
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
    db.close();
  });
  const send = (recordId = "p1", file = png, name?: string, mime?: string) =>
    app.inject({
      method: "POST",
      url: `/api/receipts/purchase/${recordId}`,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipart(file, name, mime),
    });

  it("scopes listing and upload to the authenticated household, deduplicates, downloads safely and audits removal", async () => {
    expect(
      (await app.inject({ url: "/api/receipts/purchase/p2" })).statusCode,
    ).toBe(404);
    expect((await send("p2")).statusCode).toBe(404);
    const uploaded = await send();
    expect(uploaded.statusCode).toBe(201);
    const receipt = uploaded.json();
    expect((await send()).json().id).toBe(receipt.id);
    expect(
      (await app.inject({ url: "/api/receipts/purchase/p1" })).json(),
    ).toHaveLength(1);
    const download = await app.inject({
      url: `/api/receipts/purchase/p1/${receipt.id}/download`,
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers["x-content-type-options"]).toBe("nosniff");
    expect(download.headers["content-disposition"]).toContain(
      "filename*=UTF-8''",
    );
    expect(download.rawPayload).toEqual(png);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/receipts/purchase/p1/${receipt.id}`,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          url: `/api/receipts/purchase/p1/${receipt.id}/download`,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        db
          .prepare("SELECT action FROM household_audit WHERE target_id=?")
          .all(receipt.id) as { action: string }[]
      ).map((r) => r.action),
    ).toEqual(["uploaded", "removed"]);
  });

  it("rejects mismatched content and files over the explicit 10 MiB cap", async () => {
    expect((await send("p1", Buffer.from("not a png"))).statusCode).toBe(415);
    const large = await send(
      "p1",
      Buffer.alloc(10 * 1024 * 1024 + 1, 1),
      "too-large.png",
    );
    expect(large.statusCode).toBe(413);
  });
});
