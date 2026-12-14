const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/**
 * Deep-merges plain objects without allowing prototype-polluting keys. Arrays are
 * replaced. Explicit values of the wrong type are preserved so validation can
 * reject them rather than silently restoring a factory default.
 */
export function mergeDeep(base: unknown, over: unknown): unknown {
  if (Array.isArray(base)) return over === undefined ? base : over;
  if (base && typeof base === "object") {
    if (over === undefined) return base;
    if (!over || typeof over !== "object" || Array.isArray(over)) return over;
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const key of Object.keys(over as Record<string, unknown>)) {
      if (UNSAFE_KEYS.has(key)) continue;
      const baseValue = (base as Record<string, unknown>)[key];
      const overValue = (over as Record<string, unknown>)[key];
      out[key] = key in base ? mergeDeep(baseValue, overValue) : overValue;
    }
    return out;
  }
  return over === undefined ? base : over;
}
