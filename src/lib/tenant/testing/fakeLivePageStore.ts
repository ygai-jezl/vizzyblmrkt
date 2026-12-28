import { listOf, type LiveFile, type LiveHost, type LivePageStore, type ReadHost } from "../livePageStore";

/** An in-memory LivePageStore for tests: files put once, host files written over the one read, and each kind of call can be made to fail. */
export class FakeLivePageStore implements LivePageStore {
  readonly files = new Map<string, Map<string, LiveFile>>();
  readonly hosts = new Map<string, { host: LiveHost; generation: number }>();
  /** When each copy was put, for the daily pass. */
  readonly putAt = new Map<string, number>();
  isReady = true;
  now = 0;
  /** Calls that fail, as storage that can't be reached does. */
  failing = new Set<"putFiles" | "removeFiles" | "readHost" | "writeHost" | "removeHost">();
  /** Runs just before a host file is written, once: someone else getting in between. */
  beforeWrite: (() => Promise<unknown>) | null = null;
  writes = 0;
  private count = 0;

  private may(call: "putFiles" | "removeFiles" | "readHost" | "writeHost" | "removeHost"): void {
    if (this.failing.has(call)) throw new Error(`fake live page store: ${call} failed`);
  }

  ready(): boolean {
    return this.isReady;
  }

  async putFiles(liveId: string, files: ReadonlyMap<string, LiveFile>): Promise<void> {
    this.may("putFiles");
    if (this.files.has(liveId)) throw new Error("fake live page store: already there");
    listOf(files);
    this.files.set(liveId, new Map(files));
    this.putAt.set(liveId, this.now);
  }

  async removeFiles(liveId: string): Promise<void> {
    this.may("removeFiles");
    this.files.delete(liveId);
    this.putAt.delete(liveId);
  }

  async readHost(name: string): Promise<ReadHost> {
    this.may("readHost");
    const h = this.hosts.get(name);
    return { host: h ? structuredClone(h.host) : null, generation: String(h?.generation ?? 0) };
  }

  async writeHost(name: string, host: LiveHost, generation: string): Promise<boolean> {
    this.may("writeHost");
    const before = this.beforeWrite;
    this.beforeWrite = null;
    await before?.();
    if (String(this.hosts.get(name)?.generation ?? 0) !== generation) return false;
    this.writes += 1;
    this.hosts.set(name, { host: structuredClone(host), generation: ++this.count });
    return true;
  }

  async removeHost(name: string): Promise<void> {
    this.may("removeHost");
    this.hosts.delete(name);
  }

  async listFiles(start: string): Promise<Array<{ liveId: string; at: number }>> {
    return [...this.putAt].filter(([liveId]) => liveId.startsWith(start)).map(([liveId, at]) => ({ liveId, at }));
  }

  async listHosts(start: string): Promise<string[]> {
    return [...this.hosts.keys()].filter((name) => name.startsWith(start));
  }

  /** The words of a file live at an address, as a visitor would get it, or null. */
  text(name: string, idea: string, path = "index.html"): string | null {
    const live = this.hosts.get(name)?.host.pages[idea]?.live;
    const f = live ? this.files.get(live)?.get(path) : undefined;
    return f ? new TextDecoder().decode(f.data) : null;
  }
}
