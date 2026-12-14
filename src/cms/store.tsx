import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defaultContent } from "./defaults";
import { kv } from "./idb";
import type { SiteContent } from "./types";
import { migrate } from "./validation";

export { migrate } from "./validation";

export type ContentSource = "draft" | "published" | "default";
export type SaveState = "idle" | "saving" | "saved" | "error";

export const DRAFT_KEY = "content-draft";
/** Last-resort copy of a draft that could not be loaded or that was reset after a crash. */
export const RECOVERY_KEY = "content-draft-recovery";
/** Upload this file next to index.html to publish admin changes to every visitor. */
export const PUBLISHED_FILE = "site-content.json";

export type RecoverySnapshot = { at: string; reason: string; raw: unknown };
export type InitialContent = { content: SiteContent; source: ContentSource; notice?: string };

const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);

export async function loadPublished(): Promise<InitialContent> {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(PUBLISHED_FILE, { cache: "no-store", signal: ctrl.signal });
    if (res.ok) {
      let raw: unknown;
      try {
        raw = await res.json();
      } catch {
        return { content: defaultContent(), source: "default", notice: `The published ${PUBLISHED_FILE} is not valid JSON, so the built-in site is being shown.` };
      }
      const content = migrate(raw);
      if (content) return { content, source: "published" };
      return { content: defaultContent(), source: "default", notice: `The published ${PUBLISHED_FILE} failed validation, so the built-in site is being shown. Your published file has not been changed.` };
    }
  } catch {
    /* not published yet, offline, or opened from file:// */
  } finally {
    clearTimeout(timeout);
  }
  return { content: defaultContent(), source: "default" };
}

export async function getRecovery(): Promise<RecoverySnapshot | undefined> {
  return kv.get<RecoverySnapshot>(RECOVERY_KEY);
}

export async function clearRecovery() {
  await kv.del(RECOVERY_KEY).catch(() => undefined);
}

async function preserveRecovery(raw: unknown, reason: string) {
  const snapshot: RecoverySnapshot = { at: new Date().toISOString(), reason, raw };
  try {
    await kv.set(RECOVERY_KEY, snapshot);
    return true;
  } catch {
    return false;
  }
}

export async function loadInitialContent(): Promise<InitialContent> {
  const raw = await withTimeout(kv.get<SiteContent>(DRAFT_KEY), 1500).catch(() => undefined);
  if (raw !== undefined) {
    const draft = migrate(raw);
    if (draft) return { content: draft, source: "draft" };
    // Keep a recoverable copy before removing a broken draft from the active slot.
    const preserved = await preserveRecovery(raw, "The local draft could not be validated.");
    if (preserved) await kv.del(DRAFT_KEY).catch(() => undefined);
    const published = await loadPublished();
    return {
      ...published,
      notice: preserved
        ? "A damaged local draft was moved to a recovery copy. The rest of the site is safe to use; download that copy from Admin → Publish & settings → Recovery."
        : "A local draft could not be read and could not be backed up. It has been left untouched so you can try recovery in another browser session.",
    };
  }
  return loadPublished();
}

/** Used by the top-level recovery screen when a render error occurs. */
export async function clearDraft() {
  const raw = await kv.get<unknown>(DRAFT_KEY);
  if (raw !== undefined) await preserveRecovery(raw, "The editor was reset after a loading problem.");
  await kv.del(DRAFT_KEY).catch(() => undefined);
}

/** Restore a valid recovery snapshot into the active draft slot; returns null if it is unusable. */
export async function restoreRecovery(): Promise<SiteContent | null> {
  const snapshot = await getRecovery();
  if (!snapshot) return null;
  const content = migrate(snapshot.raw);
  if (!content) return null;
  await kv.set(DRAFT_KEY, content);
  return content;
}

export type CmsApi = {
  content: SiteContent;
  source: ContentSource;
  notice?: string;
  saveState: SaveState;
  update: (mutate: (draft: SiteContent) => void) => void;
  replace: (next: SiteContent) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  discardDraft: () => Promise<void>;
};

const CmsContext = createContext<CmsApi | null>(null);

export function CmsProvider({ initial, source: initialSource, notice, children }: { initial: SiteContent; source: ContentSource; notice?: string; children: ReactNode }) {
  const [content, setContent] = useState(initial);
  const [source, setSource] = useState<ContentSource>(initialSource);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  const ref = useRef(initial);
  const past = useRef<SiteContent[]>([]);
  const future = useRef<SiteContent[]>([]);
  const lastSnap = useRef(0);
  const dirty = useRef(false);
  const discarding = useRef(false);
  const lastPublished = useRef<SiteContent | null>(initialSource === "published" ? initial : null);
  const saveTimer = useRef<number | undefined>(undefined);
  const saveVersion = useRef(0);
  const pendingWrites = useRef(new Set<Promise<unknown>>());

  const commit = useCallback((next: SiteContent, snapshot: boolean) => {
    if (discarding.current) return;
    if (snapshot) {
      past.current.push(ref.current);
      if (past.current.length > 80) past.current.shift();
    }
    future.current = [];
    ref.current = next;
    dirty.current = true;
    setHistoryCounts({ undo: past.current.length, redo: 0 });
    setContent(next);
  }, []);

  const update = useCallback(
    (mutate: (draft: SiteContent) => void) => {
      if (discarding.current) return;
      const draft = structuredClone(ref.current);
      mutate(draft);
      draft.updatedAt = new Date().toISOString();
      const now = Date.now();
      const snapshot = now - lastSnap.current > 800; // typing bursts become one undo step
      lastSnap.current = now;
      commit(draft, snapshot);
    },
    [commit],
  );

  const replace = useCallback(
    (next: SiteContent) => {
      if (discarding.current) return;
      lastSnap.current = 0;
      commit(next, true);
    },
    [commit],
  );

  const travel = useCallback((from: SiteContent[], to: SiteContent[]) => {
    if (discarding.current) return;
    const target = from.pop();
    if (!target) return;
    to.push(ref.current);
    ref.current = target;
    dirty.current = true;
    lastSnap.current = 0;
    setHistoryCounts({ undo: past.current.length, redo: future.current.length });
    setContent(target);
  }, []);
  const undo = useCallback(() => travel(past.current, future.current), [travel]);
  const redo = useCallback(() => travel(future.current, past.current), [travel]);

  useEffect(() => {
    if (!dirty.current || discarding.current) return;
    const version = ++saveVersion.current;
    setSaveState("saving");
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = undefined;
      const write = kv.set(DRAFT_KEY, ref.current);
      pendingWrites.current.add(write);
      write
        .then(() => {
          if (version !== saveVersion.current) return;
          dirty.current = false;
          setSaveState("saved");
          setSource("draft");
        })
        .catch(() => {
          if (version === saveVersion.current) setSaveState("error");
        })
        .finally(() => pendingWrites.current.delete(write));
    }, 450);
    return () => {
      if (saveTimer.current !== undefined) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = undefined;
      }
    };
  }, [content]);

  const discardDraft = useCallback(async () => {
    if (discarding.current) return;
    discarding.current = true;
    saveVersion.current += 1; // ignore completion of any older write
    if (saveTimer.current !== undefined) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
    }
    dirty.current = false;
    setSaveState("saving");
    try {
      // Let already-started IndexedDB writes finish before deleting, so they cannot recreate the draft afterwards.
      await Promise.allSettled(Array.from(pendingWrites.current));
      await kv.del(DRAFT_KEY).catch(() => undefined);
      const result = await loadPublished();
      if (result.source === "published") lastPublished.current = result.content;
      // If the published file is briefly unreachable, keep the last valid published
      // content instead of replacing the editor with factory defaults.
      const restored = result.source === "published" ? result.content : lastPublished.current ?? result.content;
      const restoredSource: ContentSource = result.source === "published" || lastPublished.current ? "published" : result.source;
      past.current = [];
      future.current = [];
      ref.current = restored;
      setHistoryCounts({ undo: 0, redo: 0 });
      setContent(restored);
      setSource(restoredSource);
      setSaveState("idle");
    } finally {
      discarding.current = false;
    }
  }, []);

  const api = useMemo<CmsApi>(
    () => ({ content, source, notice, saveState, update, replace, undo, redo, canUndo: historyCounts.undo > 0, canRedo: historyCounts.redo > 0, discardDraft }),
    [content, source, notice, saveState, update, replace, undo, redo, discardDraft, historyCounts],
  );
  return <CmsContext.Provider value={api}>{children}</CmsContext.Provider>;
}

export function useCms() {
  const ctx = useContext(CmsContext);
  if (!ctx) throw new Error("useCms must be used inside <CmsProvider>");
  return ctx;
}

export const useSite = () => useCms().content.site;
