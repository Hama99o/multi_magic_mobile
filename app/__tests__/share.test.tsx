/**
 * The share landing never drops a share in silence (owner, 2026-11-29): a
 * PDF shared from the Urssaf app on iOS opened "Opening what you shared…",
 * then went home four seconds later with nothing saved and nothing said.
 * The intent had arrived EMPTY (the extension's copy failed), so the bridge
 * never saw anything to route.
 *
 * Now: an empty arrival is SAID, then home; a share that is waiting for a
 * sign-in still goes home quietly, because it is not lost; and the
 * extension's own failure marker (`failed=N` on its link,
 * `patches/expo-share-intent+8.0.1.patch`) is read and said.
 */
import { Alert } from "react-native";
import { act, render, screen } from "@testing-library/react-native";
import i18n from "@/i18n";
import { redirectSystemPath } from "../+native-intent";
import { markerFromShareLink, useShareFailures } from "@/stores/shareFailures.store";
import ShareLanding, { GIVE_UP_MS } from "../share";

const mockReplace = jest.fn();
jest.mock("@/lib/nav", () => ({ useNav: () => ({ replace: mockReplace, push: jest.fn() }) }));
const mockContext: { current: { hasShareIntent: boolean; error: string | null } } = { current: { hasShareIntent: false, error: null } };
jest.mock("@/lib/shareIntent", () => ({
  getShareExtensionKey: () => "multimagicShareKey",
  useShareIntentContext: () => ({ isReady: true, ...mockContext.current }),
}));

const FAILED = "We couldn’t receive the shared file. Try again, or save it to Files and add it from Pages.";

beforeEach(async () => {
  jest.useFakeTimers();
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  mockReplace.mockClear();
  mockContext.current = { hasShareIntent: false, error: null };
  useShareFailures.getState().set({ failed: 0, received: null });
  await i18n.changeLanguage("en");
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("the landing", () => {
  it("shows that it is opening the share", () => {
    render(<ShareLanding />);
    expect(screen.getByText("Opening what you shared…")).toBeTruthy();
  });

  it("nothing arrived: says so, then goes home — never a silent drop", () => {
    render(<ShareLanding />);
    expect(Alert.alert).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(GIVE_UP_MS));
    expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), FAILED);
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("says it in French on a French phone", async () => {
    await i18n.changeLanguage("fr");
    render(<ShareLanding />);
    act(() => jest.advanceTimersByTime(GIVE_UP_MS));
    const [, body] = (Alert.alert as jest.Mock).mock.calls[0] as [string, string];
    expect(body).not.toBe(FAILED);
    expect(body).toMatch(/Fichiers/);
  });

  it("a share waiting for a sign-in is not lost: home, quietly, the bridge acts after sign-in", () => {
    mockContext.current = { hasShareIntent: true, error: null };
    render(<ShareLanding />);
    act(() => jest.advanceTimersByTime(GIVE_UP_MS));
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("the share module's own error is said at once, without waiting", () => {
    mockContext.current = { hasShareIntent: false, error: "file type is Invalid" };
    render(<ShareLanding />);
    expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), FAILED);
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("the extension's failure marker with nothing received is said at once", () => {
    useShareFailures.getState().set({ failed: 1, received: 0 });
    render(<ShareLanding />);
    expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), FAILED);
    expect(mockReplace).toHaveBeenCalledWith("/");
    expect(useShareFailures.getState().failed).toBe(0); // said once, then cleared
  });

  it("a PARTLY failed share waits for what did arrive (the bridge says the rest)", () => {
    useShareFailures.getState().set({ failed: 1, received: 2 });
    render(<ShareLanding />);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("says it once, even if both the marker and the timer fire", () => {
    useShareFailures.getState().set({ failed: 1, received: 0 });
    render(<ShareLanding />);
    act(() => jest.advanceTimersByTime(GIVE_UP_MS));
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });
});

describe("the extension's failure marker on its link", () => {
  it.each([
    ["multimagic://dataUrl=multimagicShareKey?nonce=AB-12&failed=2&received=0#file", { failed: 2, received: 0 }],
    ["multimagic://dataUrl=multimagicShareKey?failed=1&received=3&nonce=AB#file", { failed: 1, received: 3 }],
    ["multimagic://dataUrl=multimagicShareKey?nonce=AB#file", { failed: 0, received: null }],
    ["multimagic://dataUrl=multimagicShareKey#media", { failed: 0, received: null }],
  ])("%s → %o", (link, marker) => {
    expect(markerFromShareLink(link)).toEqual(marker);
  });

  it("is kept when the link is routed to the landing", () => {
    expect(redirectSystemPath({ path: "multimagic://dataUrl=multimagicShareKey?nonce=X&failed=1&received=0#file", initial: true })).toBe("/share");
    expect(useShareFailures.getState()).toMatchObject({ failed: 1, received: 0 });
  });

  it("a link with no marker clears an old one", () => {
    useShareFailures.getState().set({ failed: 3, received: 0 });
    redirectSystemPath({ path: "multimagic://dataUrl=multimagicShareKey?nonce=X#file", initial: true });
    expect(useShareFailures.getState().failed).toBe(0);
  });
});
