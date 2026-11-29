/**
 * How many shared files the iOS share extension could NOT capture, read from
 * the link it opens the app with (`…?nonce=…&failed=N&received=M#file`, written by our
 * `patches/expo-share-intent+8.0.1.patch`). The extension has no words of
 * its own in the person's language, so it only counts; the app says it
 * (`app/share.tsx` when nothing arrived, `ShareIntentBridge` when some did).
 *
 * Rule (CLAUDE.md, "Sharing into the app"): a share never fails in silence.
 */
import { create } from "zustand";

export interface ShareMarker {
  failed: number;
  /** Files the extension DID capture; null when the link does not say. */
  received: number | null;
}

interface State extends ShareMarker {
  set: (marker: ShareMarker) => void;
  /** Read once, then cleared: one message per share. */
  take: () => number;
}

export const useShareFailures = create<State>((set, get) => ({
  failed: 0,
  received: null,
  set: (marker) => set(marker),
  take: () => {
    const failed = get().failed;
    if (failed) set({ failed: 0, received: null });
    return failed;
  },
}));

/** `failed=N&received=M` in the extension's link; 0 and null when absent. */
export function markerFromShareLink(link: string): ShareMarker {
  const failed = /[?&]failed=(\d+)/.exec(link);
  const received = /[?&]received=(\d+)/.exec(link);
  return { failed: failed ? Number(failed[1]) : 0, received: received ? Number(received[1]) : null };
}
