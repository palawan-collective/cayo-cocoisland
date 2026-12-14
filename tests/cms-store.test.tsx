import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CmsProvider, DRAFT_KEY, RECOVERY_KEY, loadInitialContent, useCms, type CmsApi } from "@/cms/store";
import { defaultContent } from "@/cms/defaults";
import { kv } from "@/cms/idb";

function Harness({ onApi }: { onApi: (api: CmsApi) => void }) {
  const api = useCms();
  onApi(api);
  return <div data-testid="name">{api.content.site.name}</div>;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CMS drafts", () => {
  it("does not let a pending autosave restore a discarded draft", async () => {
    vi.useFakeTimers();
    let resolveWrite!: () => void;
    const set = vi.spyOn(kv, "set").mockImplementation(
      () =>
        new Promise<IDBValidKey>((resolve) => {
          resolveWrite = () => resolve(1);
        }),
    );
    const del = vi.spyOn(kv, "del").mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));

    let api!: CmsApi;
    render(
      <CmsProvider initial={structuredClone(defaultContent())} source="published">
        <Harness onApi={(next) => (api = next)} />
      </CmsProvider>,
    );

    act(() => api.update((draft) => void (draft.site.name = "Unsaved draft")));
    expect(screen.getByTestId("name")).toHaveTextContent("Unsaved draft");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0][0]).toBe(DRAFT_KEY);
    expect((set.mock.calls[0][1] as ReturnType<typeof defaultContent>).site.name).toBe("Unsaved draft");

    let discard!: Promise<void>;
    act(() => {
      discard = api.discardDraft();
    });
    await act(async () => {
      resolveWrite();
      await discard;
    });

    expect(del).toHaveBeenCalledWith(DRAFT_KEY);
    expect(screen.getByTestId("name")).toHaveTextContent("Cayo Coco");
    expect(api.canUndo).toBe(false);
    expect(api.source).toBe("published");
    expect(set).toHaveBeenCalledTimes(1);

    // No late timer may recreate the draft after discard.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(set).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("name")).toHaveTextContent("Cayo Coco");
  });

  it("supports undo and redo without stale history controls", () => {
    vi.spyOn(kv, "set").mockResolvedValue(1);
    let api!: CmsApi;
    render(
      <CmsProvider initial={structuredClone(defaultContent())} source="published">
        <Harness onApi={(next) => (api = next)} />
      </CmsProvider>,
    );
    expect(api.canUndo).toBe(false);
    act(() => api.update((draft) => void (draft.site.name = "First edit")));
    expect(api.canUndo).toBe(true);
    act(() => api.undo());
    expect(screen.getByTestId("name")).toHaveTextContent("Cayo Coco");
    expect(api.canRedo).toBe(true);
    act(() => api.redo());
    expect(screen.getByTestId("name")).toHaveTextContent("First edit");
    expect(api.canUndo).toBe(true);
    expect(api.canRedo).toBe(false);
  });
});

describe("startup recovery", () => {
  it("clears a malformed local draft and falls back to valid published content", async () => {
    const published = structuredClone(defaultContent());
    published.site.name = "Published site";
    vi.spyOn(kv, "get").mockResolvedValue({ pages: "broken", site: null } as never);
    const del = vi.spyOn(kv, "del").mockResolvedValue(undefined);
    const set = vi.spyOn(kv, "set");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify(published), { status: 200, headers: { "content-type": "application/json" } })),
    );
    const result = await loadInitialContent();
    expect(set).toHaveBeenCalledWith(RECOVERY_KEY, expect.objectContaining({ reason: expect.stringContaining("validated") }));
    expect(del).toHaveBeenCalledWith(DRAFT_KEY);
    expect(result.source).toBe("published");
    expect(result.content.site.name).toBe("Published site");
  });

  it("uses the built-in content when both draft and published sources are unusable", async () => {
    vi.spyOn(kv, "get").mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not json", { status: 200 })));
    const result = await loadInitialContent();
    expect(result.source).toBe("default");
    expect(result.content.pages.some((p) => p.slug === "/")).toBe(true);
  });
});
