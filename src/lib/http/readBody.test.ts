import { describe, expect, it } from "vitest";
import { readRequestBytesCapped, readRequestTextCapped } from "./readBody";

const put = (body: BodyInit | null, headers: Record<string, string> = {}) => new Request("https://app.example/x", { method: "PUT", headers, body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);

/** A body sent in parts; `end` false leaves it open, as a sender that stops talking does. */
function parts(chunks: number[], end: "closes" | "hangs" | "breaks" = "closes"): ReadableStream<Uint8Array> {
  const left = [...chunks];
  return new ReadableStream({
    pull(c) {
      const n = left.shift();
      if (n !== undefined) return c.enqueue(new Uint8Array(n).fill(7));
      if (end === "closes") return c.close();
      if (end === "breaks") return c.error(new Error("gone"));
      return new Promise(() => {});
    },
  });
}

const o = { maxBytes: 10, withinMs: 50 };

describe("reading a body as bytes", () => {
  it("reads one within the limit, in whatever parts it comes", async () => {
    const r = await readRequestBytesCapped(put(parts([4, 6])), o);
    expect(r.ok && [...r.bytes]).toEqual(Array(10).fill(7));
    const long = { maxBytes: 500_000, withinMs: 5_000 };
    for (const headers of [{}, { "content-length": "300000" }, { "content-length": "5" }] as Array<Record<string, string>>) {
      const all = await readRequestBytesCapped(put(parts([70_000, 1, 1, 229_998]), headers), long);
      expect(all.ok && [all.bytes.length, all.bytes.every((b) => b === 7)]).toEqual([300_000, true]);
    }
    expect(await readRequestBytesCapped(put(null), o)).toEqual({ ok: true, bytes: new Uint8Array(0) });
  });

  it("refuses one over the limit by its Content-Length unread, and stops reading one that says nothing", async () => {
    const untouched = put(parts([11]), { "content-length": "11" });
    expect(await readRequestBytesCapped(untouched, o)).toEqual({ ok: false, why: "too_big" });
    expect(untouched.bodyUsed).toBe(false);
    expect(await readRequestBytesCapped(put(parts([6, 5, 6])), o)).toEqual({ ok: false, why: "too_big" });
  });

  it("gives up on one that stops coming, and says when one was cut short", async () => {
    expect(await readRequestBytesCapped(put(parts([3], "hangs")), o)).toEqual({ ok: false, why: "too_slow" });
    expect(await readRequestBytesCapped(put(parts([3], "breaks")), o)).toEqual({ ok: false, why: "cut_short" });
    expect(await readRequestBytesCapped(put(parts([3]), { "content-length": "9" }), o)).toEqual({ ok: false, why: "cut_short" });
  });
});

describe("reading a body as text", () => {
  it("reads one within the limit and answers null for one over it", async () => {
    expect(await readRequestTextCapped(put("café"), 10)).toBe("café");
    expect(await readRequestTextCapped(put("a longer body"), 10)).toBeNull();
  });
});
