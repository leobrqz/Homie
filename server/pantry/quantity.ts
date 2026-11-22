import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import type { ConversionRow } from "./db-types.js";

export const SCALE = 1_000_000n;
export function scaled(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * SCALE + BigInt((fraction + "000000").slice(0, 6));
}
export function decimal(value: bigint | null | undefined): string | null {
  if (value == null) return null;
  const fraction = value % SCALE;
  return `${value / SCALE}${fraction === 0n ? "" : `.${fraction.toString().padStart(6, "0").replace(/0+$/, "")}`}`;
}
export function toSqlInteger(value: bigint): number {
  if (
    value > BigInt(Number.MAX_SAFE_INTEGER) ||
    value < BigInt(Number.MIN_SAFE_INTEGER)
  ) {
    throw new ApiError(
      400,
      "quantity_out_of_range",
      "Quantidade excede o limite seguro",
    );
  }
  return Number(value);
}
export function toBase(
  ctx: RouteContext,
  householdId: string,
  itemId: string,
  unitId: string,
  value: bigint,
  baseUnitId: string,
): bigint {
  if (unitId === baseUnitId) return value;
  const conversion = ctx.db
    .prepare(
      "SELECT unit_id, factor FROM pantry_conversions WHERE household_id=? AND item_id=? AND unit_id=?",
    )
    .get(householdId, itemId, unitId) as ConversionRow | undefined;
  if (!conversion)
    throw new ApiError(
      400,
      "invalid_conversion",
      "Unidade sem conversão cadastrada",
    );
  const product = value * BigInt(conversion.factor);
  if (product % SCALE !== 0n)
    throw new ApiError(
      400,
      "inexact_conversion",
      "A conversão excede seis casas decimais",
    );
  return product / SCALE;
}
export function fromBase(
  ctx: RouteContext,
  householdId: string,
  itemId: string,
  unitId: string,
  value: bigint,
  baseUnitId: string,
): bigint {
  if (unitId === baseUnitId) return value;
  const conversion = ctx.db
    .prepare(
      "SELECT unit_id, factor FROM pantry_conversions WHERE household_id=? AND item_id=? AND unit_id=?",
    )
    .get(householdId, itemId, unitId) as ConversionRow | undefined;
  if (!conversion)
    throw new ApiError(
      400,
      "invalid_conversion",
      "Unidade sem conversão cadastrada",
    );
  const numerator = value * SCALE;
  const factor = BigInt(conversion.factor);
  if (numerator % factor !== 0n)
    throw new ApiError(
      400,
      "inexact_conversion",
      "A conversão excede seis casas decimais",
    );
  return numerator / factor;
}
