import { useCallback, useEffect, useRef, useState } from "react";
import { forBrand } from "@/lib/productScreens/forBrand";
import { SCREEN_DENSITY, type ScreenSize, type WaitingScreen } from "@/lib/productScreens/sizes";
import { KEEP_WORDS, SHOW_WORDS as W } from "@/lib/productScreens/words";
import type { Taken } from "./taken";

const AT = "/api/admin/screens";
const LOOKS_EVERY_MS = 3_000;
const SAYS: Record<string, string> = { bad_link: W.badLink, too_many_waiting: W.tooMany, rate_limited: W.tooFast, other_brand: KEEP_WORDS.otherBrand };

/** "stillpoint.example/prices", as people say it. */
export const pageOf = (url: string): string => {
  const { host, pathname } = new URL(url);
  return (host.replace(/^www\./, "") + pathname).replace(/\/$/, "");
};

/** The pages somebody gave a link to, whose pictures wait on the server until they're kept, binned or a day old. */
export function useLinkScreens(on: boolean, brandId: string) {
  const [screens, setScreens] = useState<WaitingScreen[]>([]);
  /** Dealt with here, and maybe still on its way out there. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const res = await fetch(AT, { headers: forBrand(brandId) }).catch(() => null);
    const out = res?.ok ? ((await res.json().catch(() => null)) as { screens?: WaitingScreen[] } | null) : null;
    if (here.current && out?.screens) setScreens(out.screens);
  }, [brandId]);
  useEffect(() => {
    if (on) void load();
  }, [on, load]);
  const waiting = screens.filter(({ id }) => !gone.has(id));
  const taking = waiting.some(({ state }) => state === "taking");
  useEffect(() => {
    if (!taking) return;
    const timer = setInterval(() => void load(), LOOKS_EVERY_MS);
    return () => clearInterval(timer);
  }, [taking, load]);

  const leave = (key: string) => setGone((now) => new Set(now).add(key));
  const forget = async (id: string, size?: ScreenSize) => void (await fetch([AT, id, size].filter(Boolean).join("/"), { method: "DELETE", headers: forBrand(brandId) }).catch(() => null));

  return {
    taking: waiting.filter(({ state }) => state === "taking"),
    failed: waiting.filter(({ state }) => state === "failed"),
    pictures: waiting.flatMap(({ id, url, title, sizes }): Taken[] =>
      sizes
        .map((size) => ({ size, key: `${id}/${size}` }))
        .filter(({ key }) => !gone.has(key))
        .map(({ size, key }) => {
          const name = title || pageOf(url);
          return { key, brandId, src: `${AT}/${key}`, title: size === "phone" ? W.onPhone(name) : name, density: SCREEN_DENSITY[size], forget: () => forget(id, size) };
        }),
    ),
    leave,
    /** Takes away a page that gave no picture. */
    clear: (id: string) => {
      leave(id);
      void forget(id);
    },
    /** Has a page's pictures taken, or says in words why not. */
    ask: async (url: string): Promise<string | null> => {
      const res = await fetch(AT, { method: "POST", headers: { ...forBrand(brandId), "content-type": "application/json" }, body: JSON.stringify({ url }) }).catch(() => null);
      const out = (await res?.json().catch(() => null)) as { error?: string; id?: string; url?: string } | null;
      if (!out?.id || !out.url) return SAYS[out?.error ?? ""] ?? W.notStarted;
      // It's on its way, and looked for from now on, even when the first look doesn't get through.
      const asked: WaitingScreen = { id: out.id, url: out.url, at: new Date().toISOString(), title: "", sizes: [], state: "taking" };
      setScreens((now) => [asked, ...now]);
      await load();
      return null;
    },
  };
}
