import { beforeEach, describe, expect, it, vi } from "vitest";

// What a brand types, and where its pages point, may name this machine, the network this Job runs in
// or the cloud's metadata server. None of them may ever be reached.
const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns/promises", () => dns);

const { assertPublicUrl, isHostPublic, publicAddresses, safeFetch } = await import("./ssrf");

const at = (...addresses: string[]) => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

beforeEach(() => {
  vi.unstubAllGlobals();
  dns.lookup.mockReset();
  dns.lookup.mockResolvedValue(at("93.184.216.34"));
});

describe("where the reader may go", () => {
  it("gives back a host's addresses when every one is public", async () => {
    dns.lookup.mockResolvedValue(at("93.184.216.34", "2606:2800:220:1::1"));
    expect(await publicAddresses("fernhill.example")).toEqual(at("93.184.216.34", "2606:2800:220:1::1"));
    expect(await isHostPublic("fernhill.example")).toBe(true);
  });

  it("refuses a host with one private address among its own, in every range the app refuses", async () => {
    for (const inside of [
      "127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "0.0.0.0", "169.254.169.254",
      "100.64.0.1", "192.0.0.170", "198.18.0.1", "224.0.0.1", "255.255.255.255",
      "::1", "::", "fd20:ce::254", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe", "2002:7f00:1::",
    ]) {
      dns.lookup.mockResolvedValue(at("93.184.216.34", inside));
      await expect(publicAddresses("fernhill.example"), inside).rejects.toThrow("host_private");
      expect(await isHostPublic("fernhill.example"), inside).toBe(false);
    }
  });

  it("refuses a private name without looking it up, and one that doesn't resolve", async () => {
    for (const name of ["localhost", "LOCALHOST.", "db.localhost", "metadata.google.internal", "metadata.google.internal.", "printer.local", ""]) {
      await expect(publicAddresses(name), name).rejects.toThrow("host_blocked");
    }
    expect(dns.lookup).not.toHaveBeenCalled();
    dns.lookup.mockResolvedValue([]);
    await expect(publicAddresses("nowhere.example")).rejects.toThrow("host_unresolved");
    dns.lookup.mockRejectedValue(new Error("ENOTFOUND"));
    expect(await isHostPublic("nowhere.example")).toBe(false);
  });

  it("opens https only, and checks each step of a redirect", async () => {
    await expect(assertPublicUrl("http://fernhill.example/")).rejects.toThrow("scheme_not_https");
    await expect(assertPublicUrl("not an address")).rejects.toThrow("invalid_url");
    expect((await assertPublicUrl("https://fernhill.example/a")).href).toBe("https://fernhill.example/a");

    const fetched: string[] = [];
    const redirectTo = (location: string) =>
      vi.stubGlobal("fetch", async (url: URL) => {
        fetched.push(url.href);
        return new Response(null, { status: 302, headers: { location } });
      });
    redirectTo("http://fernhill.example/plain");
    await expect(safeFetch("https://fernhill.example/")).rejects.toThrow("scheme_not_https");
    redirectTo("https://inside.example/");
    dns.lookup.mockImplementation(async (host: string) => (host === "inside.example" ? at("10.0.0.1") : at("93.184.216.34")));
    await expect(safeFetch("https://fernhill.example/")).rejects.toThrow("host_private");
    expect(fetched).toEqual(["https://fernhill.example/", "https://fernhill.example/"]);
  });
});
