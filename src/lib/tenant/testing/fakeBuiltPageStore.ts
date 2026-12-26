import type { Region } from "@/lib/types/tenant";
import { builtPageFolder, builtPageName, type BuiltPageOwner, type BuiltPageStore } from "../builtPageStore";

/** An in-memory BuiltPageStore for tests: zips by region and name, create only, and a region can be made to fail. */
export class FakeBuiltPageStore implements BuiltPageStore {
  readonly zips = new Map<string, Uint8Array>();
  /** Regions whose bucket is set. All three by default. */
  readyIn = new Set<Region>(["us", "eu", "asia"]);
  /** Regions whose calls fail, as a bucket that can't be reached does. */
  failIn = new Set<Region>();

  private at(owner: BuiltPageOwner, name: string): string {
    if (this.failIn.has(owner.region)) throw new Error(`fake built page store: ${owner.region} is down`);
    return `${owner.region}/${name}`;
  }

  ready(region: Region): boolean {
    return this.readyIn.has(region);
  }

  async put(owner: BuiltPageOwner, draftId: string, zip: Uint8Array): Promise<void> {
    const k = this.at(owner, builtPageName(owner, draftId));
    if (this.zips.has(k)) throw new Error("fake built page store: already there");
    this.zips.set(k, zip);
  }

  async read(owner: BuiltPageOwner, draftId: string): Promise<Uint8Array | null> {
    return this.zips.get(this.at(owner, builtPageName(owner, draftId))) ?? null;
  }

  async remove(owner: BuiltPageOwner, draftId: string): Promise<void> {
    this.zips.delete(this.at(owner, builtPageName(owner, draftId)));
  }

  async removeAll(owner: BuiltPageOwner): Promise<void> {
    const folder = this.at(owner, builtPageFolder(owner));
    for (const k of [...this.zips.keys()]) if (k.startsWith(folder)) this.zips.delete(k);
  }
}
