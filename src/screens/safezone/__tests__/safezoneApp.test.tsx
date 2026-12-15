/**
 * SafeZone, screen by screen, at the HTTP layer (`docs/design/safezone/`):
 * the real API functions, the real lock store, a server that answers in
 * PLAINTEXT (as the deployed one does), and the rule that no secret reaches
 * the screen unless someone asked to see it.
 *
 * What this cannot see: FLAG_SECURE actually blacking a screenshot, the iOS
 * app-switcher snapshot, the system clipboard of a real phone. Those are for
 * the device pass (SECURITY.md §9).
 */
import MockAdapter from "axios-mock-adapter";
import { Alert, AppState, type AppStateStatus } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { ReactElement } from "react";
import i18n from "@/i18n";
import { http, __resetTokenCache } from "@/api/http";
import { __resetFingerprintCache } from "@/lib/fingerprint";
import { testQueryClient } from "@/__tests__/queryClient";
import { useSafezoneLock } from "@/stores/safezoneLock.store";
import { clipboardGuard } from "../clipboardGuard";
import SafeZone from "../../../../app/safezone";
import SafeZoneItem from "../../../../app/safezone/item";
import SafeZoneEdit from "../../../../app/safezone/edit";

const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: () => mockParams.current,
  useFocusEffect: (cb: () => void) => jest.requireActual("react").useEffect(cb, [cb]),
}));
jest.mock("@/lib/cable", () => require("@/__tests__/screenMocks").cable);
const mockHaptic: string[] = [];
jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(async (kind: string) => void mockHaptic.push(`notify:${kind}`)),
  selectionAsync: jest.fn(async () => void mockHaptic.push("select")),
  impactAsync: jest.fn(async () => void mockHaptic.push("impact")),
  NotificationFeedbackType: { Success: "success", Error: "error", Warning: "warning" },
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
}));
jest.mock("expo-clipboard", () => {
  const board = { text: "" };
  return {
    __board: board,
    setStringAsync: jest.fn(async (v: string) => {
      board.text = v;
      return true;
    }),
    getStringAsync: jest.fn(async () => board.text),
  };
});
jest.mock("expo-screen-capture", () => ({
  preventScreenCaptureAsync: jest.fn(async () => undefined),
  allowScreenCaptureAsync: jest.fn(async () => undefined),
}));

const clip = jest.requireMock("expo-clipboard") as { __board: { text: string }; setStringAsync: jest.Mock };
const capture = jest.requireMock("expo-screen-capture") as Record<"preventScreenCaptureAsync" | "allowScreenCaptureAsync", jest.Mock>;
const BASE = "/api/v1/safezone_app";
const SECRET = "hunter2-very-secret";
let mock: MockAdapter;
let appState: ((s: AppStateStatus) => void)[] = [];
let client: QueryClient;

const status = (over: Record<string, unknown> = {}) => ({ enabled: true, locked_out: false, locked_until: null, attempts_left: 5, ...over });
const password = { id: 11, title: "Mail", username: "qa-user", email: "qa@example.test", link: "mail.example.test", updated_at: "2026-11-10T10:00:00Z", note: "work", password: SECRET };
const card = { id: 21, name: "Visa", card_type: "credit_card", card_number: "4111 1111 1111 4242", expiry_date: "12/29", cvv: "987", code: "5555", updated_at: "2026-11-09T10:00:00Z" };
const list = (root: string, rows: unknown[]) => ({ [root]: rows, meta: { pagy: { page: 1, pages: 1 } } });

function renderScreen(element: ReactElement) {
  client = testQueryClient();
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

function typePin(pin: string) {
  for (const d of pin) fireEvent.press(screen.getByTestId(`safezone-pin-key-${d}`));
}

/** No text node on screen holds, or contains, any of the plaintext secrets. */
function assertNoSecretOnScreen() {
  for (const s of [SECRET, "4111 1111 1111 4242", "987", "5555"]) {
    expect(screen.queryAllByText(new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toHaveLength(0);
  }
}

beforeEach(async () => {
  mock = new MockAdapter(http);
  __resetTokenCache();
  __resetFingerprintCache();
  await i18n.changeLanguage("en");
  useSafezoneLock.getState().reset();
  await clipboardGuard.clearNow();
  clip.__board.text = "";
  clip.setStringAsync.mockClear();
  capture.preventScreenCaptureAsync.mockClear();
  capture.allowScreenCaptureAsync.mockClear();
  mockParams.current = {};
  appState = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, fn) => {
    appState.push(fn as (s: AppStateStatus) => void);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  mock.onGet(`${BASE}/passwords`).reply(200, list("passwords", [password]));
  mock.onGet(`${BASE}/payment_cards`).reply(200, list("payment_cards", [card]));
  mock.onGet(`${BASE}/identities`).reply(200, list("identities", []));
  let renewals = 0;
  mock.onPost(`${BASE}/pin/refresh`).reply(() => [200, { unlock_token: `tok-r${++renewals}`, expires_in: 120 }]);
  await jest.requireMock("expo-secure-store").deleteItemAsync("safezone_unlock");
});
afterEach(() => {
  mock.restore();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function unlockVault() {
  mock.onGet(`${BASE}/pin`).reply(200, status());
  mock.onPost(`${BASE}/pin/unlock`).reply(200, { unlock_token: "tok", expires_in: 120 });
  renderScreen(<SafeZone />);
  await screen.findByTestId("safezone-unlock");
  typePin("482913");
  await screen.findByTestId("safezone-row-passwords-11");
}

describe("the gate", () => {
  // Device D13 shots, 2026-11-14 (main 2456ee5): on the PIN pad "Forgot your
  // PIN?" was off the screen at 360 dp and under the gesture bar at 411 dp. A
  // fixed stack on a phone-height screen clips; the pad now scrolls, with room
  // under its last line for the system's gesture bar.
  // Mobbin check 2026-11-14 (SPEC §C.5): Starling, Crypto.com and One put the
  // link right under the dots, above the keys, so it is on screen however
  // short the phone. Ours sat under the keys and went below the fold at 360
  // and 411 dp.
  it("'Forgot your PIN?' sits under the dots, above the keys, and is never dimmed", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status());
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    const order: string[] = [];
    const walk = (n: unknown): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      const node = n as { props?: { testID?: string }; children?: unknown };
      if (node.props?.testID) order.push(node.props.testID);
      walk(node.children);
    };
    walk(screen.toJSON());
    const dots = order.indexOf("safezone-pin-dots"), forgot = order.indexOf("safezone-forgot"), key1 = order.indexOf("safezone-pin-key-1");
    expect(dots).toBeGreaterThanOrEqual(0);
    expect(forgot).toBeGreaterThan(dots);
    expect(forgot).toBeLessThan(key1);
    expect(screen.getByTestId("safezone-pin").props.style?.opacity ?? 1).toBe(1);
  });

  it("the PIN pad scrolls, so 'Forgot your PIN?' can always be reached", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status());
    renderScreen(<SafeZone />);
    const unlock = await screen.findByTestId("safezone-unlock");
    expect(unlock.props.contentContainerStyle).toBeDefined();
    const style = Object.assign({}, ...[unlock.props.contentContainerStyle].flat());
    expect(style.paddingBottom).toBeGreaterThanOrEqual(24);
    expect(screen.getByTestId("safezone-forgot")).toBeTruthy();
  });

  it("no PIN yet: the vault refuses to open and offers to set one", async () => {
    mock.onGet(`${BASE}/pin`).replyOnce(200, status({ enabled: false })).onGet(`${BASE}/pin`).reply(200, status());
    mock.onPost(`${BASE}/pin/enable`).reply((config) => {
      expect(JSON.parse(config.data as string)).toEqual({ current_password: "account-pw", pin: "246810", pin_confirmation: "246810" });
      return [200, status()];
    });
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-setup");
    expect(screen.queryByTestId("safezone-list")).toBeNull();
    fireEvent.changeText(screen.getByTestId("safezone-setup-pin"), "246810");
    fireEvent.changeText(screen.getByTestId("safezone-setup-again"), "246810");
    fireEvent.changeText(screen.getByTestId("safezone-setup-password"), "account-pw");
    fireEvent.press(screen.getByTestId("safezone-setup-save"));
    // The server sends no token on enable: the PIN is asked for next.
    await screen.findByTestId("safezone-unlock");
  });

  it("two different PINs are refused before anything is sent", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status({ enabled: false }));
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-setup");
    fireEvent.changeText(screen.getByTestId("safezone-setup-pin"), "246810");
    fireEvent.changeText(screen.getByTestId("safezone-setup-again"), "246811");
    fireEvent.changeText(screen.getByTestId("safezone-setup-password"), "pw");
    fireEvent.press(screen.getByTestId("safezone-setup-save"));
    expect(await screen.findByText("The two PINs are different.")).toBeTruthy();
    expect(mock.history.post).toHaveLength(0);
  });

  it("six digits unlock; the list shows no secret even from a plaintext server", async () => {
    await unlockVault();
    expect(JSON.parse(mock.history.post[0].data as string)).toEqual({ pin: "482913" });
    expect(mock.history.get.find((r) => r.url === `${BASE}/passwords`)?.params).toMatchObject({ masked: 1 });
    expect(screen.getByText("Mail")).toBeTruthy();
    expect(screen.getByText("qa-user")).toBeTruthy();
    // The module is in this build: no "cannot block" warning
    // (its absence is secureScreen.absent.test.tsx).
    expect(screen.queryByTestId("safezone-no-capture-block")).toBeNull();
    assertNoSecretOnScreen();
    fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
    expect(await screen.findByText("•••• 4242 · Credit card · 12/29")).toBeTruthy();
    assertNoSecretOnScreen();
  });

  it("each row carries its date, as the web's: a login and a card when last changed", async () => {
    await unlockVault();
    expect(screen.getByTestId("safezone-date-passwords-11")).toHaveTextContent(new Date("2026-11-10T10:00:00Z").toLocaleDateString("en", { day: "numeric", month: "short" }));
    fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
    await screen.findByText("•••• 4242 · Credit card · 12/29");
    expect(screen.getByTestId("safezone-date-payment_cards-21")).toHaveTextContent(new Date("2026-11-09T10:00:00Z").toLocaleDateString("en", { day: "numeric", month: "short" }));
    expect(screen.queryByTestId("safezone-card-expiry-21")).toBeNull();
  });

  it.each([
    ["strong", "Strong"],
    ["fair", "Fair"],
    ["weak", "Weak"],
  ])("a password row says how strong it is, from the server's password_strength (%s)", async (strength, label) => {
    // The masked list carries password_strength next to password_weak (multi-magic-83, 26ce8e01).
    mock.resetHandlers();
    mock.onGet(`${BASE}/passwords`).reply(200, list("passwords", [{ ...password, password: null, password_weak: strength === "weak", password_strength: strength }]));
    mock.onGet(`${BASE}/payment_cards`).reply(200, list("payment_cards", [card]));
    mock.onGet(`${BASE}/identities`).reply(200, list("identities", []));
    mock.onPost(`${BASE}/pin/refresh`).reply(200, { unlock_token: "tok-r", expires_in: 120 });
    await unlockVault();
    expect(screen.getByTestId("safezone-strength-11")).toHaveTextContent(label);
    expect(screen.queryAllByTestId(/^safezone-(weak|strength)-11$/)).toHaveLength(1); // one badge, never two
  });

  it("the dots are cleared the moment the PIN is sent", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status());
    mock.onPost(`${BASE}/pin/unlock`).reply(403, { error: "wrong_pin", attempts_left: 3 });
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    typePin("12345");
    expect(screen.getByTestId("safezone-pin-dots").props.accessibilityLabel).toBe("5 of 6 digits entered");
    typePin("6");
    expect(screen.getByTestId("safezone-pin-dots").props.accessibilityLabel).toBe("0 of 6 digits entered");
    expect(await screen.findByText("Wrong PIN. 3 tries left.")).toBeTruthy();
  });

  it("a lockout disables the pad until the server's time", async () => {
    const until = new Date(Date.now() + 7 * 60_000).toISOString();
    mock.onGet(`${BASE}/pin`).reply(200, status());
    mock.onPost(`${BASE}/pin/unlock`).reply(423, { error: "pin_locked_out", locked_until: until });
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    typePin("111111");
    await screen.findByTestId("safezone-locked-out");
    expect(screen.getByTestId("safezone-locked-out-left").props.children).toMatch(/Try again in [67]:\d\d\./);
    typePin("222222");
    expect(mock.history.post).toHaveLength(1);
  });

  it("too many tries (429) says so and pauses the pad", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status());
    mock.onPost(`${BASE}/pin/unlock`).reply(429, {});
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    typePin("111111");
    expect(await screen.findByText("Too many tries. Wait a minute, then try again.")).toBeTruthy();
    typePin("222222");
    expect(mock.history.post).toHaveLength(1);
  });

  it("the server saying no PIN at unlock goes to Set a PIN", async () => {
    mock.onGet(`${BASE}/pin`).replyOnce(200, status());
    mock.onPost(`${BASE}/pin/unlock`).reply(422, { error: "pin_not_enabled" });
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    typePin("111111");
    await screen.findByTestId("safezone-setup");
  });

  it("the 429 pause lifts after 60 s and the pad works again", async () => {
    jest.useFakeTimers();
    mock.onGet(`${BASE}/pin`).reply(200, status());
    mock.onPost(`${BASE}/pin/unlock`).replyOnce(429, {}).onPost(`${BASE}/pin/unlock`).reply(200, { unlock_token: "tok", expires_in: 120 });
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    typePin("111111");
    await screen.findByTestId("safezone-pin-notice");
    act(() => jest.advanceTimersByTime(59_000));
    typePin("222222");
    expect(mock.history.post).toHaveLength(1);
    act(() => jest.advanceTimersByTime(1_000));
    expect(screen.queryByTestId("safezone-pin-notice")).toBeNull();
    typePin("333333");
    const unlocks = () => mock.history.post.filter((r) => r.url?.endsWith("/pin/unlock"));
    await waitFor(() => expect(unlocks()).toHaveLength(2));
    expect(JSON.parse(unlocks()[1].data as string)).toEqual({ pin: "333333" });
  });

  it("the lockout counts down to 0, then asks the server again and gives the pad back", async () => {
    jest.useFakeTimers();
    const until = new Date(Date.now() + 3_000).toISOString();
    mock
      .onGet(`${BASE}/pin`).replyOnce(200, status({ locked_out: true, locked_until: until, attempts_left: 0 }))
      .onGet(`${BASE}/pin`).reply(200, status());
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-locked-out");
    expect(screen.getByTestId("safezone-locked-out-left").props.children).toBe("Too many wrong PINs. Try again in 0:03.");
    act(() => jest.advanceTimersByTime(1_000));
    expect(screen.getByTestId("safezone-locked-out-left").props.children).toBe("Too many wrong PINs. Try again in 0:02.");
    act(() => jest.advanceTimersByTime(2_000));
    await screen.findByTestId("safezone-unlock");
    expect(mock.history.get.filter((r) => r.url === `${BASE}/pin`)).toHaveLength(2);
  });

  it("after the PIN is turned on, nothing on screen still holds it or the password", async () => {
    mock.onGet(`${BASE}/pin`).replyOnce(200, status({ enabled: false })).onGet(`${BASE}/pin`).reply(200, status());
    mock.onPost(`${BASE}/pin/enable`).reply(200, status());
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-setup");
    fireEvent.changeText(screen.getByTestId("safezone-setup-pin"), "246810");
    fireEvent.changeText(screen.getByTestId("safezone-setup-again"), "246810");
    fireEvent.changeText(screen.getByTestId("safezone-setup-password"), "account-pw");
    fireEvent.press(screen.getByTestId("safezone-setup-save"));
    await screen.findByTestId("safezone-unlock");
    // The form is gone (its state with it), and no field anywhere holds them.
    expect(screen.queryByTestId("safezone-setup")).toBeNull();
    expect(screen.queryByDisplayValue("246810")).toBeNull();
    expect(screen.queryByDisplayValue("account-pw")).toBeNull();
  });

  it("blocks screen capture while open, and allows it again on leaving", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status());
    const view = renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    expect(capture.preventScreenCaptureAsync).toHaveBeenCalledWith("safezone");
    view.unmount();
    expect(capture.allowScreenCaptureAsync).toHaveBeenCalledWith("safezone");
  });
});

describe("locking", () => {
  // The web's window (owner, TestFlight 1.2.0, 2026-11-15: "it is asking each
  // time the password, not same as web"): a hidden tab stays unlocked until
  // its token expires, so the background no longer locks.
  it("the background keeps the vault open; back inside the window, the token is renewed at once", async () => {
    await unlockVault();
    act(() => appState.forEach((fn) => fn("background")));
    expect(useSafezoneLock.getState().status).toEqual({ kind: "unlocked" });
    const before = mock.history.post.filter((r) => r.url?.endsWith("/pin/refresh")).length;
    act(() => appState.forEach((fn) => fn("active")));
    await waitFor(() => expect(mock.history.post.filter((r) => r.url?.endsWith("/pin/refresh")).length).toBe(before + 1));
    expect(screen.getByTestId("safezone-list")).toBeTruthy();
  });

  it("back after the window has passed, it asks for the PIN", async () => {
    await unlockVault();
    act(() => appState.forEach((fn) => fn("background")));
    act(() => useSafezoneLock.setState({ expiresAt: Date.now() - 1 }));
    act(() => appState.forEach((fn) => fn("active")));
    await screen.findByTestId("safezone-unlock");
  });

  it("the app switcher (inactive) covers the vault", async () => {
    await unlockVault();
    act(() => appState.forEach((fn) => fn("inactive")));
    expect(screen.getByTestId("safezone-cover")).toBeTruthy();
    act(() => appState.forEach((fn) => fn("active")));
    expect(screen.queryByTestId("safezone-cover")).toBeNull();
  });

  it("the padlock locks at once", async () => {
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-lock"));
    await screen.findByTestId("safezone-unlock");
  });

  it("leaving SafeZone stops renewing but keeps the token: back inside the window, no PIN", async () => {
    await unlockVault();
    screen.unmount();
    expect(useSafezoneLock.getState().status).toEqual({ kind: "unlocked" });
    const renewed = mock.history.post.filter((r) => r.url?.endsWith("/pin/refresh")).length;
    renderScreen(<SafeZone />);
    expect(await screen.findByTestId("safezone-list")).toBeTruthy();
    expect(screen.queryByTestId("safezone-unlock")).toBeNull();
    expect(mock.history.post.filter((r) => r.url?.endsWith("/pin/refresh")).length).toBeGreaterThan(renewed);
  });

  it("an expired token locks the open vault on the next tick", async () => {
    // Fake BEFORE the gate mounts: its 5 s interval is set up then.
    jest.useFakeTimers();
    await unlockVault();
    act(() => useSafezoneLock.setState({ expiresAt: Date.now() - 1 }));
    act(() => jest.advanceTimersByTime(5_000));
    expect(screen.getByTestId("safezone-unlock")).toBeTruthy();
  });

  it("while SafeZone is open the token is renewed at once and every 60 s, touch or not (3 min idle stays open)", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    await unlockVault();
    const renewals = () => mock.history.post.filter((r) => r.url?.endsWith("/pin/refresh")).length;
    await waitFor(() => expect(renewals()).toBe(1));
    await act(async () => { jest.advanceTimersByTime(60_000); });
    await waitFor(() => expect(renewals()).toBe(2));
    await act(async () => { jest.advanceTimersByTime(120_000); });
    await waitFor(() => expect(renewals()).toBe(4));
    expect(useSafezoneLock.getState().status).toEqual({ kind: "unlocked" });
    expect(screen.getByTestId("safezone-list")).toBeTruthy();
  });

  it("a cold start inside the window opens the vault without the PIN; outside, it asks", async () => {
    const SecureStore = jest.requireMock("expo-secure-store");
    mock.onGet(`${BASE}/pin`).reply(200, status());
    await SecureStore.setItemAsync("safezone_unlock", JSON.stringify({ token: "tok", expiresAt: Date.now() + 60_000 }));
    renderScreen(<SafeZone />);
    expect(await screen.findByTestId("safezone-list")).toBeTruthy();
    screen.unmount();
    useSafezoneLock.getState().reset(); // a new process: memory empty
    await SecureStore.setItemAsync("safezone_unlock", JSON.stringify({ token: "tok", expiresAt: Date.now() - 1 }));
    renderScreen(<SafeZone />);
    expect(await screen.findByTestId("safezone-unlock")).toBeTruthy();
  });

  it("back from the background, an overdue clipboard clear runs", async () => {
    await unlockVault();
    const due = jest.spyOn(clipboardGuard, "clearIfDue");
    act(() => appState.forEach((fn) => fn("active")));
    expect(due).toHaveBeenCalled();
  });

  it("the server saying locked mid-list locks the vault", async () => {
    mock.onGet(`${BASE}/identities`).reply(403, { error: "safezone_pin_locked" });
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-tab-identities"));
    await screen.findByTestId("safezone-unlock");
  });
});

describe("the item: reveal and copy", () => {
  async function openItem(kind = "passwords", id = "11") {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind, id };
    mock.onGet(`${BASE}/passwords/11`).reply(200, password);
    mock.onGet(`${BASE}/payment_cards/21`).reply(200, card);
    renderScreen(<SafeZoneItem />);
    await screen.findByTestId("safezone-item-title");
  }

  // Mobbin (1Password): the item opens on its tile and name; a copy answers
  // with a tinted row, a success haptic and a short toast that says the
  // clipboard clears in 30 s (D12).
  it("opens on the item's tile and name", async () => {
    await openItem();
    expect(screen.getByTestId("safezone-item-tile")).toHaveTextContent("M");
    expect(screen.getByTestId("safezone-item-title")).toHaveTextContent("Mail");
  });

  it("a copy of a secret answers with a success haptic and a toast: clears in 30 s", async () => {
    mockHaptic.splice(0);
    await openItem();
    fireEvent.press(screen.getByTestId("safezone-field-password-copy"));
    expect(await screen.findByTestId("safezone-toast")).toHaveTextContent(/30/);
    expect(mockHaptic).toContain("notify:success");
  });

  it("shows the plain fields and masks the secret", async () => {
    await openItem();
    expect(screen.getByTestId("safezone-item-title")).toHaveTextContent("Mail");
    expect(screen.getByTestId("header-title")).toHaveTextContent("Mail");
    expect(screen.getByTestId("safezone-field-username-value")).toHaveTextContent("qa-user");
    expect(screen.getByTestId("safezone-field-password-value").props.children).toBe("••••••••");
    assertNoSecretOnScreen();
  });

  it("reveal fetches again, shows it, and hides it after 20 s", async () => {
    jest.useFakeTimers();
    await openItem();
    const before = mock.history.get.length;
    fireEvent.press(screen.getByTestId("safezone-field-password-reveal"));
    await waitFor(() => expect(screen.getByTestId("safezone-field-password-value").props.children).toBe(SECRET));
    expect(mock.history.get.length).toBe(before + 1);
    // The token in use, renewed on entry (the web's window): never a stale one.
    expect(mock.history.get.at(-1)?.headers?.["X-Safezone-Unlock"]).toMatch(/^tok/);
    act(() => jest.advanceTimersByTime(19_000));
    expect(screen.getByTestId("safezone-field-password-value").props.children).toBe(SECRET);
    act(() => jest.advanceTimersByTime(1_000));
    expect(screen.getByTestId("safezone-field-password-value").props.children).toBe("••••••••");
    assertNoSecretOnScreen();
  });

  it("the countdown under a revealed secret runs down, then the value is masked", async () => {
    jest.useFakeTimers();
    await openItem();
    fireEvent.press(screen.getByTestId("safezone-field-password-reveal"));
    await waitFor(() => expect(screen.getByTestId("safezone-field-password-value").props.children).toBe(SECRET));
    const timer = () => screen.getByTestId("safezone-field-password-timer");
    expect(timer().props.accessibilityLabel).toBe("Hidden again in 20 seconds");
    act(() => jest.advanceTimersByTime(5_000));
    expect(timer().props.accessibilityLabel).toBe("Hidden again in 15 seconds");
    act(() => jest.advanceTimersByTime(10_000));
    expect(timer().props.accessibilityLabel).toBe("Hidden again in 5 seconds");
    act(() => jest.advanceTimersByTime(5_000));
    expect(screen.queryByTestId("safezone-field-password-timer")).toBeNull();
    expect(screen.getByTestId("safezone-field-password-value").props.children).toBe("••••••••");
  });

  it("copying a plain field is a plain copy: not fetched again, not cleared", async () => {
    jest.useFakeTimers();
    await openItem();
    const gets = mock.history.get.length;
    fireEvent.press(screen.getByTestId("safezone-field-username-copy"));
    await waitFor(() => expect(clip.__board.text).toBe("qa-user"));
    expect(await screen.findByText("Copied")).toBeTruthy();
    expect(mock.history.get.length).toBe(gets);
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(clip.__board.text).toBe("qa-user");
  });

  it("one field at a time: revealing the CVV hides the number", async () => {
    await openItem("payment_cards", "21");
    fireEvent.press(screen.getByTestId("safezone-field-card_number-reveal"));
    await waitFor(() => expect(screen.getByTestId("safezone-field-card_number-value").props.children).toBe("4111 1111 1111 4242"));
    fireEvent.press(screen.getByTestId("safezone-field-cvv-reveal"));
    await waitFor(() => expect(screen.getByTestId("safezone-field-cvv-value").props.children).toBe("987"));
    expect(screen.getByTestId("safezone-field-card_number-value").props.children).toBe("••••••••");
  });

  it("copy puts the secret on the clipboard and takes it off after 30 s", async () => {
    jest.useFakeTimers();
    await openItem();
    fireEvent.press(screen.getByTestId("safezone-field-password-copy"));
    await waitFor(() => expect(clip.__board.text).toBe(SECRET));
    expect(await screen.findByText("Copied. Cleared from the clipboard in 30 s.")).toBeTruthy();
    assertNoSecretOnScreen();
    await act(async () => {
      jest.advanceTimersByTime(29_000);
    });
    expect(clip.__board.text).toBe(SECRET);
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    await act(async () => undefined);
    expect(clip.__board.text).toBe("");
  });

  it("locking wipes a revealed secret and clears the clipboard", async () => {
    await openItem("payment_cards", "21");
    fireEvent.press(screen.getByTestId("safezone-field-cvv-copy"));
    await waitFor(() => expect(clip.__board.text).toBe("987"));
    fireEvent.press(screen.getByTestId("safezone-field-card_number-reveal"));
    await waitFor(() => expect(screen.getByTestId("safezone-field-card_number-value").props.children).toBe("4111 1111 1111 4242"));
    act(() => useSafezoneLock.getState().lock());
    await screen.findByTestId("safezone-unlock");
    assertNoSecretOnScreen();
    await waitFor(() => expect(clip.__board.text).toBe(""));
  });

  it("an expired token asks for the PIN before revealing", async () => {
    await openItem();
    useSafezoneLock.setState({ expiresAt: Date.now() - 1 });
    fireEvent.press(screen.getByTestId("safezone-field-password-reveal"));
    await screen.findByTestId("safezone-unlock");
    assertNoSecretOnScreen();
  });

  it("the site opens in the browser, with https added", async () => {
    const { Linking } = jest.requireActual("react-native") as typeof import("react-native");
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    await openItem();
    fireEvent.press(screen.getByTestId("safezone-field-link-open"));
    expect(open).toHaveBeenCalledWith("https://mail.example.test");
  });
});

// Audit 2026-11-16 #26: safezoneApi.remove existed and nothing called it. A
// hard delete (the server keeps no trash; SECURITY.md §10): a confirmation
// that names the item, then back to the list, refreshed.
describe("delete an item", () => {
  const { router } = jest.requireMock("expo-router") as { router: { back: jest.Mock } };
  type Button = { text?: string; style?: string; onPress?: () => void };
  let alert: jest.SpyInstance;
  beforeEach(() => {
    router.back.mockClear();
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  });
  const press = (style: string) => {
    const buttons = alert.mock.calls[0][2] as Button[];
    act(() => buttons.find((b) => b.style === style)!.onPress?.());
  };
  async function openItem() {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind: "passwords", id: "11" };
    mock.onGet(`${BASE}/passwords/11`).reply(200, password);
    renderScreen(<SafeZoneItem />);
    await screen.findByTestId("safezone-item-title");
    return jest.spyOn(client, "invalidateQueries");
  }

  it("asks first, naming the item and saying it cannot be undone; then deletes, refreshes the list and goes back", async () => {
    mock.onDelete(`${BASE}/passwords/11`).reply(204);
    const invalidate = await openItem();
    fireEvent.press(screen.getByTestId("safezone-item-delete"));
    expect(alert.mock.calls[0][0]).toBe("Delete “Mail”?");
    expect(alert.mock.calls[0][1]).toMatch(/cannot be undone/);
    expect(mock.history.delete).toHaveLength(0);
    press("destructive");
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(mock.history.delete[0].url).toBe(`${BASE}/passwords/11`);
    expect(mock.history.delete[0].headers?.["X-Safezone-Unlock"]).toMatch(/^tok/); // the window may have been renewed
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["safezone", "list"] });
  });

  it("Cancel deletes nothing", async () => {
    await openItem();
    fireEvent.press(screen.getByTestId("safezone-item-delete"));
    press("cancel");
    expect(mock.history.delete).toHaveLength(0);
    expect(router.back).not.toHaveBeenCalled();
  });

  it("a failed delete says so and stays on the item", async () => {
    mock.onDelete(`${BASE}/passwords/11`).networkError();
    await openItem();
    fireEvent.press(screen.getByTestId("safezone-item-delete"));
    press("destructive");
    expect(await screen.findByTestId("safezone-item-error")).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
  });
});

// Audit 2026-11-16, SafeZone P2 polish.
describe("polish (audit P2)", () => {
  const HIDDEN_ROWS = { includeHiddenElements: true };
  const identity = { id: 31, type: "passport", document_number: "P1234567", issued_at: "2020-03-04", expires_at: "2030-03-03", updated_at: "2026-11-08T10:00:00Z" };
  const openItem = async (kind: string, id: string) => {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind, id };
    mock.onGet(`${BASE}/passwords/11`).reply(200, password);
    mock.onGet(`${BASE}/payment_cards/21`).reply(200, card);
    mock.onGet(`${BASE}/identities/31`).reply(200, identity);
    mock.onGet(`${BASE}/identities/32`).reply(200, { ...identity, id: 32, type: null });
    renderScreen(<SafeZoneItem />);
    await screen.findByTestId("safezone-item-title");
  };

  it("the vault list refreshes on a pull", async () => {
    await unlockVault();
    const before = mock.history.get.filter((r) => r.url === `${BASE}/passwords`).length;
    const list = screen.getByTestId("safezone-list");
    expect(list.props.refreshControl).toBeTruthy();
    await act(async () => list.props.refreshControl.props.onRefresh());
    await waitFor(() => expect(mock.history.get.filter((r) => r.url === `${BASE}/passwords`).length).toBe(before + 1));
  });

  it("copying a choice copies the words on screen, not the server's value", async () => {
    await openItem("payment_cards", "21");
    fireEvent.press(screen.getByTestId("safezone-field-card_type-copy"));
    await waitFor(() => expect(clip.__board.text).toBe("Credit card"));
  });

  it("an identity without a type is Untitled, never a raw key", async () => {
    await openItem("identities", "32");
    expect(screen.getByTestId("safezone-item-title")).toHaveTextContent("Untitled");
    expect(screen.queryByText(/safezone\./)).toBeNull();
  });

  it("the item says when it was last updated", async () => {
    await openItem("passwords", "11");
    expect(screen.getByTestId("safezone-item-updated")).toHaveTextContent(/Updated .*2026/);
  });

  it("the card's expiry placeholder is translated", async () => {
    await i18n.changeLanguage("fr");
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind: "payment_cards" };
    renderScreen(<SafeZoneEdit />);
    await screen.findByTestId("safezone-form");
    expect(screen.getByTestId("safezone-form-field-expiry_date").props.placeholder).toBe("MM/AA");
  });

  it("an identity's dates are picked on the Calendar's wheels, not typed", async () => {
    mock.onPost(`${BASE}/identities`).reply(201, { ...identity, id: 41 });
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind: "identities" };
    renderScreen(<SafeZoneEdit />);
    await screen.findByTestId("safezone-form");
    expect(screen.queryByTestId("safezone-form-field-issued_at")).toBeNull();
    fireEvent.press(screen.getByTestId("safezone-form-date-issued_at"));
    expect(screen.getByTestId("safezone-form-wheels-issued_at")).toBeTruthy();
    fireEvent.press(screen.getByTestId("safezone-form-wheels-issued_at-year-2020", HIDDEN_ROWS));
    fireEvent.changeText(screen.getByTestId("safezone-form-field-document_number"), "X1");
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    await waitFor(() => expect(mock.history.post.some((r) => r.url === `${BASE}/identities`)).toBe(true));
    const body = JSON.parse(mock.history.post.find((r) => r.url === `${BASE}/identities`)!.data as string);
    expect(body.identity.issued_at).toMatch(/^2020-\d{2}-\d{2}$/);
    expect(body.identity.expires_at).toBe("");
  });

  it("a picked date can be cleared", async () => {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind: "identities", id: "31" };
    mock.onGet(`${BASE}/identities/31`).reply(200, identity);
    renderScreen(<SafeZoneEdit />);
    await screen.findByTestId("safezone-form");
    expect(screen.getByTestId("safezone-form-date-expires_at")).toHaveTextContent(/2030/);
    fireEvent.press(screen.getByTestId("safezone-form-date-expires_at-clear"));
    expect(screen.queryByTestId("safezone-form-date-expires_at-clear")).toBeNull();
  });
});

it("French: the pad and the vault speak French", async () => {
  await i18n.changeLanguage("fr");
  mock.onGet(`${BASE}/pin`).reply(200, status());
  renderScreen(<SafeZone />);
  expect(await screen.findByText("Saisissez votre code SafeZone")).toBeTruthy();
  expect(screen.getByTestId("safezone-pin-dots").props.accessibilityLabel).toBe("0 chiffres saisis sur 6");
});

// Owner, TestFlight 1.2.0 (2026-11-15): "the design is uglier and not animated
// and not well ui ux". The pad feels like a lock screen: a light tap per key,
// a shake + error haptic + red dots on a wrong PIN, a success haptic on unlock.
describe("the PIN pad feels like a lock screen", () => {
  beforeEach(() => void mockHaptic.splice(0));

  it("each key taps lightly; a wrong PIN shakes the dots red with an error haptic, then clears them", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status());
    mock.onPost(`${BASE}/pin/unlock`).reply(403, { error: "wrong_pin", attempts_left: 4 });
    renderScreen(<SafeZone />);
    await screen.findByTestId("safezone-unlock");
    typePin("123456");
    expect(mockHaptic.filter((h) => h === "select").length).toBe(6);
    expect(await screen.findByTestId("safezone-pin-dots-wrong")).toBeTruthy();
    expect(mockHaptic).toContain("notify:error");
    expect(screen.getByTestId("safezone-pin-dots").props.accessibilityLabel).toMatch(/0 of 6/);
  });

  it("the right PIN opens with a success haptic", async () => {
    await unlockVault();
    expect(mockHaptic).toContain("notify:success");
  });
});

describe("the vault list reads like a password manager (Mobbin: 1Password)", () => {
  it("a login shows its site's initial on a coloured tile, asking no third party for an icon", async () => {
    await unlockVault();
    expect(screen.getByTestId("safezone-tile-passwords-11")).toHaveTextContent("M");
    expect(mock.history.get.every((r) => !/favicon|s2\/favicons|icon\.horse|clearbit/i.test(String(r.url)))).toBe(true);
  });

  it("an empty kind shows a picture, a title and a line, not just a sentence", async () => {
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-tab-identities"));
    expect(await screen.findByTestId("safezone-empty-art")).toBeTruthy();
    expect(screen.getByTestId("safezone-empty-title")).toHaveTextContent("No documents yet");
    expect(screen.getByTestId("safezone-empty")).toBeTruthy();
  });
});

// Add and edit (owner, 2026-11-15: "everything doable on mobile, finish 100%"),
// with the web's fields, required ones and payload (forms.test.ts).
describe("add and edit an item", () => {
  const { router } = jest.requireMock("expo-router") as { router: { push: jest.Mock; back: jest.Mock; replace: jest.Mock } };
  beforeEach(() => {
    router.push.mockClear();
    router.back.mockClear();
    router.replace.mockClear();
  });
  const openForm = async (params: Record<string, string>) => {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = params;
    mock.onGet(`${BASE}/passwords/11`).reply(200, password);
    mock.onGet(`${BASE}/payment_cards/21`).reply(200, card);
    renderScreen(<SafeZoneEdit />);
    await screen.findByTestId("safezone-form");
  };

  it("+ on the list opens a new form for the kind on screen", async () => {
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
    fireEvent.press(screen.getByTestId("safezone-add"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/safezone/edit", params: { kind: "payment_cards" } });
  });

  it("a new login: the title is asked for, then the web's payload is POSTed and the item opens", async () => {
    mock.onPost(`${BASE}/passwords`).reply(201, { id: 41, title: "Bank", username: "qa-2", password: "x" });
    await openForm({ kind: "passwords" });
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    expect(await screen.findByTestId("safezone-form-error-title")).toHaveTextContent("Required");
    expect(mock.history.post.filter((r) => r.url === `${BASE}/passwords`)).toHaveLength(0);
    fireEvent.changeText(screen.getByTestId("safezone-form-field-title"), "Bank");
    fireEvent.changeText(screen.getByTestId("safezone-form-field-username"), "qa-2");
    fireEvent.press(screen.getByTestId("safezone-form-generate"));
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith({ pathname: "/safezone/item", params: { kind: "passwords", id: "41" } }));
    const body = JSON.parse(mock.history.post.find((r) => r.url === `${BASE}/passwords`)!.data as string);
    expect(body.password).toMatchObject({ title: "Bank", username: "qa-2" });
    expect(body.password.password).toHaveLength(20);
  });

  it("the generated password stays hidden until the eye shows it", async () => {
    await openForm({ kind: "passwords" });
    fireEvent.press(screen.getByTestId("safezone-form-generate"));
    expect(screen.getByTestId("safezone-form-field-password").props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByTestId("safezone-form-reveal-password"));
    expect(screen.getByTestId("safezone-form-field-password").props.secureTextEntry).toBe(false);
  });

  it("Edit opens the card prefilled; saving PUTs the change and goes back", async () => {
    mock.onPut(`${BASE}/payment_cards/21`).reply(200, { ...card, name: "Visa work" });
    await openForm({ kind: "payment_cards", id: "21" });
    expect(screen.getByTestId("safezone-form-field-name").props.value).toBe("Visa");
    expect(screen.getByTestId("safezone-form-field-card_number").props.secureTextEntry).toBe(true);
    fireEvent.changeText(screen.getByTestId("safezone-form-field-name"), "Visa work");
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(JSON.parse(mock.history.put[0].data as string).payment_card).toMatchObject({ name: "Visa work", card_number: "4111 1111 1111 4242" });
  });

  it("an item page has an Edit key that opens its form", async () => {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind: "passwords", id: "11" };
    mock.onGet(`${BASE}/passwords/11`).reply(200, password);
    renderScreen(<SafeZoneItem />);
    fireEvent.press(await screen.findByTestId("safezone-item-edit"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/safezone/edit", params: { kind: "passwords", id: "11" } });
  });

  it("a lock while editing wipes the form and asks for the PIN", async () => {
    mock.onGet(`${BASE}/pin`).reply(200, status());
    await openForm({ kind: "passwords", id: "11" });
    expect(screen.getByTestId("safezone-form-field-password").props.value).toBe(SECRET);
    act(() => useSafezoneLock.getState().lock());
    await screen.findByTestId("safezone-unlock");
    expect(screen.queryByDisplayValue(SECRET)).toBeNull();
  });

  it("a server refusal (422) shows its message on the field", async () => {
    mock.onPost(`${BASE}/identities`).reply(422, { document_number: ["has already been taken"] });
    await openForm({ kind: "identities" });
    fireEvent.changeText(screen.getByTestId("safezone-form-field-document_number"), "X1");
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    expect(await screen.findByTestId("safezone-form-error-document_number")).toHaveTextContent("has already been taken");
  });
});

// Audit #28: the web's Security tab (`pages/safezone/security/Index.tsx`): the
// totals, the weak passwords and the groups that share one, from
// `GET /passwords/health`. Each entry opens its item. The report is a fact
// about the secrets, so it stays in the screen's state, out of React Query.
describe("password health", () => {
  const router = jest.requireMock("expo-router").router as { push: jest.Mock };
  const report = {
    total: 4, weak_count: 1, reused_count: 2,
    weak: [{ id: 11, title: "Mail" }],
    reused: [{ count: 2, entries: [{ id: 12, title: "Bank" }, { id: 13, title: null }] }],
  };

  it("the Health tab shows the totals, the weak and the reused, each opening its item", async () => {
    mock.onGet(`${BASE}/passwords/health`).reply(200, report);
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-tab-health"));
    expect(await screen.findByTestId("safezone-health-total")).toHaveTextContent("4");
    expect(screen.getByTestId("safezone-health-weak-count")).toHaveTextContent("1");
    expect(screen.getByTestId("safezone-health-reused-count")).toHaveTextContent("2");
    expect(screen.getByText("Used by 2 logins")).toBeTruthy();
    expect(screen.getByTestId("safezone-health-reused-13")).toHaveTextContent("Untitled");
    // The add button and the search belong to the lists, not the report.
    expect(screen.queryByTestId("safezone-add")).toBeNull();
    expect(screen.queryByTestId("safezone-search")).toBeNull();
    const call = mock.history.get.find((r) => r.url === `${BASE}/passwords/health`);
    expect(call?.headers?.["X-Safezone-Unlock"]).toMatch(/^tok/);
    router.push.mockClear();
    fireEvent.press(screen.getByTestId("safezone-health-weak-11"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/safezone/item", params: { kind: "passwords", id: "11" } });
    fireEvent.press(screen.getByTestId("safezone-health-reused-12"));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: "/safezone/item", params: { kind: "passwords", id: "12" } });
    // Never in the query cache.
    expect(client.getQueryCache().getAll().some((q) => JSON.stringify(q.queryKey).includes("health"))).toBe(false);
  });

  it("a healthy vault says so", async () => {
    mock.onGet(`${BASE}/passwords/health`).reply(200, { total: 3, weak_count: 0, reused_count: 0, weak: [], reused: [] });
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-tab-health"));
    expect(await screen.findByText("All your passwords look healthy")).toBeTruthy();
  });

  it("a failed report says so and retries", async () => {
    mock.onGet(`${BASE}/passwords/health`).replyOnce(500).onGet(`${BASE}/passwords/health`).reply(200, report);
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-tab-health"));
    fireEvent.press(await screen.findByTestId("safezone-health-retry"));
    expect(await screen.findByTestId("safezone-health-total")).toHaveTextContent("4");
  });

  it("French", async () => {
    await i18n.changeLanguage("fr");
    mock.onGet(`${BASE}/passwords/health`).reply(200, report);
    await unlockVault();
    fireEvent.press(screen.getByTestId("safezone-tab-health"));
    expect(await screen.findByText("Utilisé par 2 identifiants")).toBeTruthy();
  });
});

// Web PR #41 (owner, 2026-12-15): a card's bank details, its « + » rows, a copy
// on every field, and a quick copy of the number and the IBAN on the list.
// Invented values only (a published example IBAN).
describe("a card's bank details", () => {
  const IBAN = "FR7630006000011234567890189";
  const bankCard = {
    ...card,
    account_holder: "Test Holder", bank_name: "Example Bank", iban: IBAN, bic: "BNPAFRPP",
    pin: "4321", online_banking_id: "client-0042", online_banking_password: "bank-pass-secret", bank_phone: "+33100000000",
    custom_fields: [
      { label: "Locker", value: "B12", secret: false },
      { label: "Safe code", value: "safe-code-secret", secret: true },
    ],
  };
  const { router } = jest.requireMock("expo-router") as { router: { back: jest.Mock; replace: jest.Mock } };
  beforeEach(() => {
    router.back.mockClear();
    router.replace.mockClear();
  });

  async function openCard() {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = { kind: "payment_cards", id: "21" };
    mock.onGet(`${BASE}/payment_cards/21`).reply(200, bankCard);
    renderScreen(<SafeZoneItem />);
    await screen.findByTestId("safezone-item-title");
  }
  async function openCardForm(params: Record<string, string> = { kind: "payment_cards", id: "21" }) {
    useSafezoneLock.getState().unlocked({ token: "tok", expiresIn: 120 });
    mockParams.current = params;
    mock.onGet(`${BASE}/payment_cards/21`).reply(200, bankCard);
    renderScreen(<SafeZoneEdit />);
    await screen.findByTestId("safezone-form");
  }

  it("the item has a « Bank details » section: the IBAN in groups of four, the secrets masked", async () => {
    await openCard();
    expect(screen.getByTestId("safezone-section-bank")).toHaveTextContent(/Bank details/);
    expect(screen.getByTestId("safezone-field-iban-value")).toHaveTextContent("FR76 3000 6000 0112 3456 7890 189");
    expect(screen.getByTestId("safezone-field-bank_name-value")).toHaveTextContent("Example Bank");
    for (const key of ["pin", "online_banking_id", "online_banking_password"]) {
      expect(screen.getByTestId(`safezone-field-${key}-value`).props.children).toBe("••••••••");
    }
    for (const s of ["4321", "client-0042", "bank-pass-secret", "safe-code-secret"]) expect(screen.queryAllByText(new RegExp(s))).toHaveLength(0);
  });

  it("the IBAN is copied without spaces, with a toast", async () => {
    await openCard();
    fireEvent.press(screen.getByTestId("safezone-field-iban-copy"));
    await waitFor(() => expect(clip.__board.text).toBe(IBAN));
    expect(await screen.findByTestId("safezone-toast")).toHaveTextContent("Copied to the clipboard");
  });

  it("the card PIN is revealed on demand and copied through the clearing guard", async () => {
    await openCard();
    fireEvent.press(screen.getByTestId("safezone-field-pin-reveal"));
    await waitFor(() => expect(screen.getByTestId("safezone-field-pin-value")).toHaveTextContent("4321"));
    fireEvent.press(screen.getByTestId("safezone-field-online_banking_password-copy"));
    await waitFor(() => expect(clip.__board.text).toBe("bank-pass-secret"));
    expect(clipboardGuard.pendingUntil()).not.toBeNull();
  });

  it("the « + » rows show their own labels; a secret one is masked and revealed on demand", async () => {
    await openCard();
    expect(screen.getByTestId("safezone-section-custom")).toHaveTextContent(/Other fields/);
    expect(screen.getByTestId("safezone-field-custom-0")).toHaveTextContent(/Locker/);
    expect(screen.getByTestId("safezone-field-custom-0-value")).toHaveTextContent("B12");
    expect(screen.getByTestId("safezone-field-custom-1")).toHaveTextContent(/Safe code/);
    expect(screen.getByTestId("safezone-field-custom-1-value").props.children).toBe("••••••••");
    fireEvent.press(screen.getByTestId("safezone-field-custom-1-reveal"));
    await waitFor(() => expect(screen.getByTestId("safezone-field-custom-1-value")).toHaveTextContent("safe-code-secret"));
  });

  it("the billing code is called that, not « Card PIN » (the web's label)", async () => {
    await openCard();
    expect(screen.getByTestId("safezone-field-code")).toHaveTextContent(/Billing code/);
    expect(screen.getByTestId("safezone-field-pin")).toHaveTextContent(/Card PIN/);
  });

  it("the form prefills the bank details; a wrong IBAN is refused on the field and nothing is sent", async () => {
    mock.onPut(`${BASE}/payment_cards/21`).reply(200, bankCard);
    await openCardForm();
    expect(screen.getByTestId("safezone-form-section-bank")).toHaveTextContent(/Bank details/);
    expect(screen.getByTestId("safezone-form-field-iban").props.value).toBe("FR76 3000 6000 0112 3456 7890 189");
    expect(screen.getByTestId("safezone-form-field-pin").props.secureTextEntry).toBe(true);
    fireEvent.changeText(screen.getByTestId("safezone-form-field-iban"), "FR76 3000 6000 0112 3456 7890 188");
    fireEvent.changeText(screen.getByTestId("safezone-form-field-bic"), "BNPA");
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    expect(await screen.findByTestId("safezone-form-error-iban")).toHaveTextContent(/not valid/);
    expect(screen.getByTestId("safezone-form-error-bic")).toHaveTextContent(/8 or 11/);
    expect(mock.history.put).toHaveLength(0);
  });

  it("the IBAN goes into groups of four when the field is left", async () => {
    await openCardForm({ kind: "payment_cards" });
    fireEvent.changeText(screen.getByTestId("safezone-form-field-iban"), "de89370400440532013000");
    fireEvent(screen.getByTestId("safezone-form-field-iban"), "blur");
    expect(screen.getByTestId("safezone-form-field-iban").props.value).toBe("DE89 3704 0044 0532 0130 00");
  });

  it("« + Add a field » adds a row; a secret row types hidden; saving sends custom_fields and the IBAN without spaces", async () => {
    mock.onPut(`${BASE}/payment_cards/21`).reply(200, bankCard);
    await openCardForm();
    expect(screen.getByTestId("safezone-form-custom-0-label").props.value).toBe("Locker");
    expect(screen.getByTestId("safezone-form-custom-1-value").props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByTestId("safezone-form-custom-add"));
    fireEvent.changeText(screen.getByTestId("safezone-form-custom-2-label"), "Branch");
    fireEvent.changeText(screen.getByTestId("safezone-form-custom-2-value"), "0042");
    fireEvent.press(screen.getByTestId("safezone-form-custom-2-secret"));
    expect(screen.getByTestId("safezone-form-custom-2-value").props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByTestId("safezone-form-custom-0-remove"));
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    const body = JSON.parse(mock.history.put[0].data as string).payment_card;
    expect(body.iban).toBe(IBAN);
    expect(body.custom_fields).toEqual([
      { label: "Safe code", value: "safe-code-secret", secret: true },
      { label: "Branch", value: "0042", secret: true },
    ]);
  });

  it("a « + » value without a label is refused on its row", async () => {
    await openCardForm({ kind: "payment_cards" });
    fireEvent.changeText(screen.getByTestId("safezone-form-field-name"), "Test card");
    fireEvent.press(screen.getByTestId("safezone-form-custom-add"));
    fireEvent.changeText(screen.getByTestId("safezone-form-custom-0-value"), "orphan");
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    expect(await screen.findByTestId("safezone-form-custom-0-error")).toHaveTextContent(/label/i);
    expect(mock.history.post.filter((r) => r.url === `${BASE}/payment_cards`)).toHaveLength(0);
  });

  it("every form field has a copy key: the IBAN copies without spaces", async () => {
    await openCardForm();
    fireEvent.press(screen.getByTestId("safezone-form-copy-iban"));
    await waitFor(() => expect(clip.__board.text).toBe(IBAN));
    fireEvent.press(screen.getByTestId("safezone-form-copy-bank_name"));
    await waitFor(() => expect(clip.__board.text).toBe("Example Bank"));
    fireEvent.press(screen.getByTestId("safezone-form-custom-0-copy"));
    await waitFor(() => expect(clip.__board.text).toBe("B12"));
  });

  it("a double tap on Save sends one request", async () => {
    let posts = 0;
    mock.onPost(`${BASE}/payment_cards`).reply(() => {
      posts++;
      return new Promise((resolve) => setTimeout(() => resolve([201, { ...bankCard, id: 22 }]), 50));
    });
    await openCardForm({ kind: "payment_cards" });
    fireEvent.changeText(screen.getByTestId("safezone-form-field-name"), "Test card");
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(posts).toBe(1);
  });

  it("a server refusal of the IBAN (422) is said in the reader's words", async () => {
    mock.onPut(`${BASE}/payment_cards/21`).reply(422, { iban: ["is not a valid IBAN (check the digits: the checksum does not match)"] });
    await openCardForm();
    fireEvent.press(screen.getByTestId("safezone-form-save"));
    expect(await screen.findByTestId("safezone-form-error-iban")).toHaveTextContent(/not valid/);
  });

  it("French: the section and the new fields speak French", async () => {
    await i18n.changeLanguage("fr");
    await openCard();
    expect(screen.getByTestId("safezone-section-bank")).toHaveTextContent(/Coordonnées bancaires/);
    expect(screen.getByTestId("safezone-field-account_holder")).toHaveTextContent(/Titulaire du compte/);
    expect(screen.getByTestId("safezone-field-code")).toHaveTextContent(/Code de facturation/);
  });

  describe("the list's quick copy", () => {
    beforeEach(() => {
      mock.onGet(`${BASE}/payment_cards`).reply(200, list("payment_cards", [bankCard]));
      mock.onGet(`${BASE}/payment_cards/21`).reply(200, bankCard);
    });

    it("a card row offers its number and its IBAN, by their last four only", async () => {
      await unlockVault();
      fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
      expect(await screen.findByTestId("safezone-quick-number-21")).toHaveTextContent("•••• 4242");
      expect(screen.getByTestId("safezone-quick-iban-21")).toHaveTextContent("IBAN •••• 0189");
      assertNoSecretOnScreen();
      expect(screen.queryAllByText(new RegExp(IBAN))).toHaveLength(0);
    });

    it("the number is fetched at the tap, copied without spaces through the clearing guard, with a toast", async () => {
      await unlockVault();
      fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
      fireEvent.press(await screen.findByTestId("safezone-quick-number-21"));
      await waitFor(() => expect(clip.__board.text).toBe("4111111111114242"));
      expect(clipboardGuard.pendingUntil()).not.toBeNull();
      expect(await screen.findByTestId("safezone-toast")).toHaveTextContent(/30/);
      assertNoSecretOnScreen();
    });

    it("the IBAN is copied without spaces", async () => {
      await unlockVault();
      fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
      fireEvent.press(await screen.findByTestId("safezone-quick-iban-21"));
      await waitFor(() => expect(clip.__board.text).toBe(IBAN));
      expect(await screen.findByTestId("safezone-toast")).toHaveTextContent("Copied to the clipboard");
    });

    it("offline, the copy says it failed and copies nothing", async () => {
      mock.onGet(`${BASE}/payment_cards/21`).networkError();
      await unlockVault();
      fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
      fireEvent.press(await screen.findByTestId("safezone-quick-iban-21"));
      expect(await screen.findByTestId("safezone-toast-error")).toBeTruthy();
      expect(clip.__board.text).toBe("");
    });

    it("a card with neither shows no quick copy", async () => {
      mock.onGet(`${BASE}/payment_cards`).reply(200, list("payment_cards", [{ ...card, card_number: null, iban: null }]));
      await unlockVault();
      fireEvent.press(screen.getByTestId("safezone-tab-payment_cards"));
      await screen.findByTestId("safezone-row-payment_cards-21");
      expect(screen.queryByTestId("safezone-quick-number-21")).toBeNull();
      expect(screen.queryByTestId("safezone-quick-iban-21")).toBeNull();
    });
  });
});
