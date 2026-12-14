import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import { clearDraft, getRecovery } from "@/cms/store";
import { downloadBlob } from "@/cms/idb";

export function RecoveryScreen({ onReset, detail }: { onReset?: () => void; detail?: string }) {
  const [backupAt, setBackupAt] = useState("");
  useEffect(() => {
    let live = true;
    getRecovery().then((snapshot) => live && setBackupAt(snapshot?.at ?? ""));
    return () => {
      live = false;
    };
  }, []);
  const reset = async () => {
    await clearDraft();
    onReset?.();
    window.location.reload();
  };
  const download = async () => {
    const snapshot = await getRecovery();
    if (!snapshot) return;
    downloadBlob(new Blob([JSON.stringify(snapshot.raw, null, 2)], { type: "application/json" }), "cayo-coco-draft-recovery.json");
    setBackupAt(snapshot.at);
  };
  return (
    <main className="grid min-h-screen place-items-center bg-[#f4ece0] px-5 py-16 text-[#1f1a15]">
      <div className="w-full max-w-lg rounded-2xl border border-[#e3d7c5] bg-white p-7 shadow-xl">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#3d5a47]">Cayo Coco</p>
        <h1 className="mt-3 font-serif text-3xl">We couldn’t load the website</h1>
        <p className="mt-3 leading-relaxed text-[#5c5248]">
          This browser may have an outdated or damaged local draft. Resetting it will not change the published website. A recovery copy of the draft is kept in this browser before the editor reloads.
        </p>
        {detail ? <p className="mt-3 rounded-md bg-[#f4ece0] p-3 text-sm text-[#5c5248]">{detail}</p> : null}
        {backupAt ? <p className="mt-3 text-sm text-[#5c5248]">Recovery copy saved {new Date(backupAt).toLocaleString()}.</p> : null}
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={reset} className="rounded-md bg-[#3d5a47] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#2e4537]">
            Reset local draft & reload
          </button>
          {backupAt ? (
            <button type="button" onClick={download} className="rounded-md border border-[#cdbfa9] px-4 py-2.5 text-sm font-semibold hover:bg-[#f4ece0]">
              Download recovery copy
            </button>
          ) : null}
          <a href="#/" className="rounded-md border border-[#cdbfa9] px-4 py-2.5 text-sm font-semibold hover:bg-[#f4ece0]">
            Go to the home page
          </a>
        </div>
      </div>
    </main>
  );
}

type Props = { children: ReactNode };
type State = { error: Error | null };

/** Last line of defence: malformed data or an unexpected render bug must not leave a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Site render failed", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <RecoveryScreen
          detail={import.meta.env.DEV ? this.state.error.message : undefined}
          onReset={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}
