export function supportsTarget(rules, target) {
  if (!Array.isArray(rules) || rules.length === 0 || rules.includes("any")) return true;
  if (rules.some((rule) => typeof rule === "string" && rule.startsWith("!") && rule.slice(1) === target)) return false;
  const allowed = rules.filter((rule) => typeof rule === "string" && !rule.startsWith("!"));
  return allowed.length === 0 || allowed.includes(target);
}

export function optionalPackageDisposition(packageRoot, osRules, cpuRules) {
  if (!packageRoot) return "skip";
  if (!supportsTarget(osRules, "win32") || !supportsTarget(cpuRules, "x64")) return "skip";
  return "include";
}
