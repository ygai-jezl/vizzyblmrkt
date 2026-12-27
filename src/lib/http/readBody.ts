/**
 * Read a request body as UTF-8 text, stopping as soon as it exceeds `maxBytes`,
 * so a public endpoint never buffers an unbounded body. A declared
 * Content-Length over the cap is refused before reading. Returns null when the
 * body is too large.
 */
export async function readRequestTextCapped(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export type CappedBytes = { ok: true; bytes: Uint8Array } | { ok: false; why: "too_big" | "too_slow" | "cut_short" };

/**
 * Read a request body as bytes, the same way, and give up once `withinMs` has passed: a sender that
 * trickles its body can't hold the reader for longer. A body shorter than its Content-Length, or one
 * whose sender went away, is `cut_short`. The bytes go into one array as they come: kept apart, a
 * body sent a byte at a time takes hundreds of times its size.
 */
export async function readRequestBytesCapped(req: Request, o: { maxBytes: number; withinMs: number }): Promise<CappedBytes> {
  const length = req.headers.get("content-length");
  const declared = length === null ? null : Number(length);
  if (declared !== null && Number.isFinite(declared) && declared > o.maxBytes) return { ok: false, why: "too_big" };
  if (!req.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = req.body.getReader();
  const giveUp = () => void reader.cancel().catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), o.withinMs);
  });
  // As long as the body says it is, or doubled as it comes.
  let bytes = new Uint8Array(declared !== null && Number.isInteger(declared) && declared > 0 ? declared : Math.min(64_000, o.maxBytes));
  let total = 0;
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), late]);
      if (next === "late") {
        giveUp();
        return { ok: false, why: "too_slow" };
      }
      if (next.done) break;
      const after = total + next.value.byteLength;
      if (after > o.maxBytes) {
        giveUp();
        return { ok: false, why: "too_big" };
      }
      if (after > bytes.length) {
        const more = new Uint8Array(Math.min(o.maxBytes, Math.max(after, bytes.length * 2)));
        more.set(bytes.subarray(0, total));
        bytes = more;
      }
      bytes.set(next.value, total);
      total = after;
    }
  } catch {
    return { ok: false, why: "cut_short" };
  } finally {
    clearTimeout(timer);
  }
  if (declared !== null && Number.isFinite(declared) && total < declared) return { ok: false, why: "cut_short" };
  return { ok: true, bytes: bytes.subarray(0, total) };
}
