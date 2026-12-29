import { localWordsScore } from "./text";
import type { FamilyResume, IndexKind, NearestHit, RankedChunk, ReaderKind, SearchChunkDoc, SearchManifest, SearchStore, StoredSearchManifest } from "./types";
import { readIndexKind, readReaderKind, SEARCH_KINDS, shownToPeople, storedKindsFor } from "./types";

/**
 * An in-memory search index for tests (the fake Firestore has no pipelines). One shared map of
 * brands, so a test can check that one brand's store never sees another's. Text search uses the
 * same stand-in the emulator does; search by meaning is a dot product over unit vectors. As the real
 * store does, people's search keeps only chunks people may find, and the readers' nearest only the
 * statuses asked for, each record once.
 */
export class MemorySearchIndex {
  readonly chunks = new Map<string, Map<string, SearchChunkDoc>>();
  readonly manifests = new Map<string, Map<string, StoredSearchManifest>>();
  /** Each brand's note to read its family again on its next check (FamilyResume). */
  readonly resumes = new Map<string, FamilyResume>();

  private brandChunks(tenantId: string) {
    let m = this.chunks.get(tenantId);
    if (!m) this.chunks.set(tenantId, (m = new Map()));
    return m;
  }

  private brandManifests(tenantId: string) {
    let m = this.manifests.get(tenantId);
    if (!m) this.manifests.set(tenantId, (m = new Map()));
    return m;
  }

  storeFor(ctx: { tenantId: string }): SearchStore {
    const tenantId = ctx.tenantId;
    const chunks = () => this.brandChunks(tenantId);
    const manifests = () => this.brandManifests(tenantId);
    const resumes = this.resumes;
    const key = (sourceKey: string, n: number) => `${sourceKey}#${n}`;
    // As the real store does: a kind stored under an alias reads as today's kind, and the stored
    // sourceKey stays; a filter matches the kinds and their aliases.
    const manifestOut = (m: StoredSearchManifest): SearchManifest | null => {
      const kind = readIndexKind(m.kind);
      return kind ? { ...m, kind } : null;
    };
    // No kinds: every one of SEARCH_KINDS, never a people kind or a named kind, which come only when named.
    const kindMatches = (c: SearchChunkDoc, kinds?: IndexKind[]) => storedKindsFor(kinds?.length ? kinds : SEARCH_KINDS).includes(c.kind) && readIndexKind(c.kind) !== null;
    // Only called on chunks kindMatches kept, whose kind reads as one of today's.
    const ranked = (id: string, c: SearchChunkDoc): RankedChunk => ({
      id,
      sourceKey: c.sourceKey,
      kind: readIndexKind(c.kind) as IndexKind,
      ref: c.ref,
      chunk: c.chunk,
      title: c.title,
      text: c.text,
      url: c.url,
      ...(c.status ? { status: c.status } : {}),
    });
    const dot = (c: SearchChunkDoc, vector: number[]) => (c.embedding ?? []).reduce((sum, v, i) => sum + v * (vector[i] ?? 0), 0);

    return {
      async getManifest(sourceKey) {
        const m = manifests().get(sourceKey);
        return m ? manifestOut(m) : null;
      },
      async listManifests() {
        return [...manifests().values()].map(manifestOut).filter((m): m is SearchManifest => m !== null);
      },
      async putSource(manifest, list, previousChunks) {
        for (const c of list) if (c.tenantId !== tenantId || c.sourceKey !== manifest.sourceKey) throw new Error("search_index_wrong_source");
        for (const c of list) chunks().set(key(c.sourceKey, c.chunk), { ...c });
        for (let n = list.length; n < previousChunks; n++) chunks().delete(key(manifest.sourceKey, n));
        manifests().set(manifest.sourceKey, { ...manifest });
      },
      async putManifest(manifest) {
        manifests().set(manifest.sourceKey, { ...manifest });
      },
      async stampManifest(sourceKey, fields) {
        const m = manifests().get(sourceKey);
        if (m) manifests().set(sourceKey, { ...m, ...fields });
      },
      async setStatus(sourceKey, status) {
        const m = manifests().get(sourceKey);
        if (!m) return;
        const apply = <T extends { status?: unknown }>(x: T): T => {
          const { status: _old, ...rest } = x;
          return (status ? { ...rest, status } : rest) as T;
        };
        for (let n = 0; n < m.chunks; n++) {
          const c = chunks().get(key(sourceKey, n));
          if (c) chunks().set(key(sourceKey, n), apply(c));
        }
        manifests().set(sourceKey, apply(m));
      },
      async vectorOf(sourceKey) {
        return chunks().get(key(sourceKey, 0))?.embedding ?? null;
      },
      async removeSource(sourceKey) {
        const m = manifests().get(sourceKey);
        for (let n = 0; n < (m?.chunks ?? 0); n++) chunks().delete(key(sourceKey, n));
        manifests().delete(sourceKey);
      },
      async words(query, opts) {
        return [...chunks().entries()]
          .filter(([, c]) => kindMatches(c, opts.kinds) && shownToPeople(c.status))
          .map(([id, c]) => ({ id, c, s: localWordsScore(query, c) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s || a.id.localeCompare(b.id))
          .slice(0, opts.limit)
          .map((x) => ranked(x.id, x.c));
      },
      async meaning(vector, opts) {
        return [...chunks().entries()]
          .filter(([, c]) => c.embedding && kindMatches(c, opts.kinds) && shownToPeople(c.status))
          .map(([id, c]) => ({ id, c, d: dot(c, vector) }))
          .sort((a, b) => b.d - a.d || a.id.localeCompare(b.id))
          .slice(0, opts.limit)
          .map((x) => ranked(x.id, x.c));
      },
      async nearest(kinds, vector, opts) {
        const best = new Map<string, NearestHit>();
        for (const c of chunks().values()) {
          if (!c.embedding || !kinds.length || !kindMatches(c, kinds) || !c.status || !opts.statuses.includes(c.status)) continue;
          const score = Math.max(0, Math.min(1, dot(c, vector)));
          if ((best.get(c.sourceKey)?.score ?? -1) < score) best.set(c.sourceKey, { sourceKey: c.sourceKey, kind: readReaderKind(c.kind) as ReaderKind, ref: c.ref, status: c.status, score });
        }
        return [...best.values()].sort((a, b) => b.score - a.score || a.sourceKey.localeCompare(b.sourceKey)).slice(0, Math.max(1, Math.min(opts.limit, 50)));
      },
      async size() {
        return chunks().size;
      },
      async clear() {
        const n = chunks().size;
        chunks().clear();
        manifests().clear();
        resumes.delete(tenantId);
        return n;
      },
      async familyResume() {
        const r = resumes.get(tenantId);
        return r ? { ...r } : null;
      },
      async setFamilyResume(resume) {
        if (resume) resumes.set(tenantId, { ...resume });
        else resumes.delete(tenantId);
      },
    };
  }
}
