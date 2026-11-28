import { api } from "../../lib/api";

export function quickShoppingPayload(name: string) {
  return { description: name.trim() };
}

type ShoppingRequester = (
  path: string,
  options: { body: unknown },
) => Promise<unknown>;

export function createQuickShopping(
  name: string,
  request: ShoppingRequester = api,
) {
  return request("/api/pantry/shopping", {
    body: quickShoppingPayload(name),
  });
}
