import { describe, expect, it, vi } from "vitest";
import {
  createQuickShopping,
  quickShoppingPayload,
} from "./quick-shopping-capture-contract";

describe("quick shopping capture", () => {
  it("builds a trimmed free-description payload", () => {
    expect(quickShoppingPayload("  Café moído  ")).toEqual({
      description: "Café moído",
    });
  });

  it("posts the exact free-description contract and returns the created row", async () => {
    const created = { id: "shopping-1" };
    const request = vi.fn().mockResolvedValue(created);

    await expect(createQuickShopping("  Aveia  ", request)).resolves.toBe(created);
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/pantry/shopping", {
      body: { description: "Aveia" },
    });
  });

  it("passes API failures through to the form error handler", async () => {
    const failure = new Error("Lista indisponível");
    const request = vi.fn().mockRejectedValue(failure);

    await expect(createQuickShopping("Arroz", request)).rejects.toBe(failure);
  });
});
