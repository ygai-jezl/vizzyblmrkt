import { useCallback, useEffect, useRef, useState } from "react";
import { forBrand } from "@/lib/productScreens/forBrand";
import { SCREEN_DENSITY, type ScreenSize, type WaitingScreen } from "@/lib/productScreens/sizes";
import { KEEP_WORDS, SHOW_WORDS as W } from "@/lib/productScreens/words";
import type { Taken } from "./taken";

const AT = "/api/admin/screens";
const LOOKS_EVERY_MS = 3_000;
/** About a minute of looks that don't get through, and then it says so. */
const GIVES_UP_AFTER = 20;
const SAYS: Record<string, string> = { bad_link: W.badLink, too_many_waiting: W.tooMany, rate_limited: W.tooFast, other_brand: KEEP_WORDS.otherBrand };
const errorIn = async (res: Response | null) => ((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? "";

/** "stillpoint.example/prices", as people say it. */
export const pageOf = (url: string): string => {
  const { host, pathname } = new URL(url);
  return (host.replace(/^www\./, "") + pathname).replace(/\/$/, "");
};

/** The pages somebody gave a link to, whose pictures wait on the server until they're kept, binned or a day old. */
export function useLinkScreens(on: boolean, brandId: string) {
  /** Null until the server has said. */
  const [screens, setScreens] = useState<WaitingScreen[] | null>(null);
  /** Dealt with here, and maybe still on its way out there. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  /** Why it stopped looking. */
  const [trouble, setTrouble] = useState<string | null>(null);
  const misses = useRef(0);
  /** Looks are numbered as they start. One that comes back after a later one, or after a change made here, knows less. */
  const started = useRef(0);
  const heard = useRef(0);
  const passOver = () => (heard.current = ++started.current);
  useEffect(() => () => void passOver(), []);

  const load = useCallback(async () => {
    const mine = ++started.current;
    const res = await fetch(AT, { headers: forBrand(brandId) }).catch(() => null);
    const out = res?.ok ? ((await res.json().catch(() => null)) as { screens?: WaitingScreen[] } | null) : null;
    if (mine < heard.current) return;
    heard.current = mine;
    if (out?.screens) {
      misses.current = 0;
      setScreens(out.screens);
    } else if (res?.status === 409) setTrouble(KEEP_WORDS.otherBrand);
    else if (++misses.current >= GIVES_UP_AFTER) setTrouble(W.cantLook);
  }, [brandId]);
  const lookAgain = useCallback(() => {
    misses.current = 0;
    setTrouble(null);
    void load();
  }, [load]);
  useEffect(() => {
    if (on) lookAgain();
  }, [on, lookAgain]);

  const waiting = (screens ?? []).filter(({ id }) => !gone.has(id));
  const looking = on && !trouble && (!screens || waiting.some(({ state }) => state === "taking"));
  useEffect(() => {
    if (!looking) return;
    const timer = setInterval(() => void load(), LOOKS_EVERY_MS);
    return () => clearInterval(timer);
  }, [looking, load]);

  const leave = (key: string) => setGone((now) => new Set(now).add(key));
  /** Or says in words why it's still there. */
  const forget = async (id: string, size?: ScreenSize): Promise<string | null> => {
    const res = await fetch([AT, id, size].filter(Boolean).join("/"), { method: "DELETE", headers: forBrand(brandId) }).catch(() => null);
    return res?.ok ? null : (SAYS[await errorIn(res)] ?? KEEP_WORDS.notBinned);
  };

  return {
    trouble,
    lookAgain,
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
      if (!res?.ok) return SAYS[await errorIn(res)] ?? W.notStarted;
      const out = (await res.json().catch(() => null)) as { id: string; url: string } | null;
      if (!out) return W.notStarted;
      // It's on its way, and looked for from now on, even when the first look doesn't get through.
      passOver();
      setScreens((now) => [{ id: out.id, url: out.url, at: new Date().toISOString(), title: "", sizes: [], state: "taking" }, ...(now ?? []).filter(({ id }) => id !== out.id)]);
      lookAgain();
      return null;
    },
  };
}
