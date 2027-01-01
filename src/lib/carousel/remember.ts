/**
 * Remembers the last few answers that can't change, such as a stored file's size, so a slide drawn
 * again with every word somebody types doesn't read the same files each time. `find` gives null when
 * it couldn't find out this time, and then nothing is remembered.
 */
export function rememberer<T>(most: number) {
  const known = new Map<string, T>();
  return async (key: string, find: () => Promise<{ keep: T } | null>): Promise<T | null> => {
    if (known.has(key)) return known.get(key)!;
    const found = await find();
    if (!found) return null;
    if (known.size >= most) known.delete(known.keys().next().value!);
    known.set(key, found.keep);
    return found.keep;
  };
}
