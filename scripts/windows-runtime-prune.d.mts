export function supportsTarget(rules: unknown, target: string): boolean;
export function optionalPackageDisposition(
  packageRoot: string | null,
  osRules: unknown,
  cpuRules: unknown,
): "include" | "skip";
