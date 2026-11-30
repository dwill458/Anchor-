const consumed = new Set<string>();

/**
 * True exactly once per app launch for each key. Used to skip transition-settle
 * waits on the very first load, when there is no navigation animation to wait out.
 */
export function consumeColdStart(key: string): boolean {
  if (consumed.has(key)) return false;
  consumed.add(key);
  return true;
}

/** Test helper: make the next consumeColdStart(key) true again. */
export function resetColdStartForTests(): void {
  consumed.clear();
}
