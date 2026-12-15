/**
 * SafeZone's vault (`docs/design/safezone/SPEC.md` §C.2): Passwords, Cards
 * and IDs, behind the PIN. Every row comes from `safezoneApi.list`, so it
 * holds no secret (`SECURITY.md` §0). Leaving this screen locks the vault.
 */
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, TextInput, View } from "react-native";
import { useNav } from "@/lib/nav";
import { useTranslation } from "react-i18next";
import { useInfiniteQuery, type InfiniteData, type UseInfiniteQueryResult } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Check, ChevronRight, Copy, Lock, Plus, Search, ShieldCheck, TriangleAlert, X } from "@/components/icons";
import { Screen } from "@/components/ScreenContainer";
import { Text } from "@/components/reusables/text";
import { LoadFailure } from "@/components/LoadFailure";
import { useColors, useMetrics } from "@/hooks/useColors";
import { SAFEZONE_KINDS, safezoneApi, safezoneKeys, type CardRow, type SafeZoneKind, type SafeZonePage, type SafeZoneRow } from "@/api/safezone";
import { failureMessage } from "@/api/failure";
import { clipboardGuard } from "@/screens/safezone/clipboardGuard";
import { ibanTail, normalizeIban } from "@/screens/safezone/bankDetails";
import { Toast } from "@/screens/safezone/Toast";
import { useSafezoneLock } from "@/stores/safezoneLock.store";
import { SafeZoneGate } from "@/screens/safezone/SafeZoneGate";
import { cardExpiry, choiceLabel, isExpired, rowDate, rowSubtitle } from "@/screens/safezone/display";
import { KIND_ICONS, Tile } from "@/screens/safezone/Tile";
import { APP_COLORS } from "@/theme/appColors";
import Animated, { FadeInDown } from "react-native-reanimated";
import { secureScreen } from "@/screens/safezone/secureScreen";
import { HealthPanel } from "@/screens/safezone/HealthPanel";
import { AppHeader } from "@/components/shell/AppHeader";

const SEARCH_DELAY_MS = 300;

export default function SafeZoneScreen() {
  return (
    <Screen measure header={<AppHeader app="safezone" />}>
      <VaultActions />
      <SafeZoneGate>
        <Vault />
      </SafeZoneGate>
    </Screen>
  );
}

/** The app's own row, under the shared header: only once the vault is open. */
function VaultActions() {
  const metrics = useMetrics();
  const unlocked = useSafezoneLock((s) => s.status.kind === "unlocked");
  if (!unlocked) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: metrics.space.sm, paddingVertical: metrics.space.xs }}>
      <SettingsButton />
      <LockButton />
    </View>
  );
}

/** The PIN's settings (change it, turn it off), as the web's profile card (audit #27). */
function SettingsButton() {
  const router = useNav();
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const unlocked = useSafezoneLock((s) => s.status.kind === "unlocked");
  if (!unlocked) return null;
  return (
    <Pressable testID="safezone-settings" onPress={() => router.push("/safezone/settings")} accessibilityRole="button" accessibilityLabel={t("safezone.settings.title")} style={{ width: metrics.touch, height: metrics.touch, alignItems: "center", justifyContent: "center" }}>
      <ShieldCheck size={22} color={colors.ink} />
    </Pressable>
  );
}

function LockButton() {
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const unlocked = useSafezoneLock((s) => s.status.kind === "unlocked");
  if (!unlocked) return null;
  return (
    <Pressable testID="safezone-lock" onPress={() => useSafezoneLock.getState().lock()} accessibilityRole="button" accessibilityLabel={t("safezone.lockNow")} style={{ width: metrics.touch, height: metrics.touch, alignItems: "center", justifyContent: "center" }}>
      <Lock size={22} color={colors.ink} />
    </Pressable>
  );
}

function Vault() {
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const [kind, setKind] = useState<SafeZoneKind>("passwords");
  // The password health report (audit #28), the web's Security tab.
  const [health, setHealth] = useState(false);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const id = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [typed]);

  const list = useInfiniteQuery({
    queryKey: safezoneKeys.list(kind, search),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const token = useSafezoneLock.getState().liveToken();
      if (!token) {
        useSafezoneLock.getState().lock();
        throw new Error("safezone locked");
      }
      return safezoneApi.list(kind, { token, page: pageParam, search });
    },
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
    retry: false,
  });

  return (
    <View style={{ flex: 1, gap: metrics.space.md }}>
      {!secureScreen.available() ? (
        <View testID="safezone-no-capture-block" style={{ flexDirection: "row", gap: metrics.space.sm, alignItems: "center" }}>
          <TriangleAlert size={18} color={colors.danger} />
          <Text tone="danger" variant="caption" style={{ flex: 1 }}>
            {t("safezone.noCapture")}
          </Text>
        </View>
      ) : null}
      <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: colors.surface, borderRadius: metrics.radius.md, padding: metrics.space.xs }}>
        {SAFEZONE_KINDS.map((k) => {
          const on = !health && k === kind;
          return (
            <Pressable
              key={k}
              testID={`safezone-tab-${k}`}
              onPress={() => {
                setKind(k);
                setHealth(false);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={{ flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: metrics.radius.sm, backgroundColor: on ? colors.accent : "transparent" }}
            >
              <Text variant="label" tone={on ? "onAccent" : "default"} numberOfLines={1}>
                {t(`safezone.tabs.${k}`)}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          testID="safezone-tab-health"
          onPress={() => setHealth(true)}
          accessibilityRole="tab"
          accessibilityState={{ selected: health }}
          style={{ flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: metrics.radius.sm, backgroundColor: health ? colors.accent : "transparent" }}
        >
          <Text variant="label" tone={health ? "onAccent" : "default"} numberOfLines={1}>
            {t("safezone.tabs.health")}
          </Text>
        </Pressable>
      </View>
      {health ? <HealthPanel /> : <Lists kind={kind} list={list} search={search} typed={typed} setTyped={setTyped} />}
    </View>
  );
}

function Lists({ kind, list, search, typed, setTyped }: { kind: SafeZoneKind; list: VaultList; search: string; typed: string; setTyped: (v: string) => void }) {
  const router = useNav();
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const rows = list.data?.pages.flatMap((p) => p.rows) ?? [];
  // A quick copy's answer, under the list (never inside a recycled cell).
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "error" } | null>(null);
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: metrics.space.sm, borderWidth: 1, borderColor: colors.border, borderRadius: metrics.radius.md, paddingHorizontal: metrics.space.md }}>
        <Search size={18} color={colors.inkMuted} />
        <TextInput
          testID="safezone-search"
          value={typed}
          onChangeText={setTyped}
          placeholder={t("safezone.search")}
          placeholderTextColor={colors.inkMuted}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel={t("safezone.search")}
          style={{ flex: 1, minHeight: 44, color: colors.ink, fontSize: 16 }}
        />
        {typed ? (
          <Pressable testID="safezone-search-clear" onPress={() => setTyped("")} accessibilityRole="button" accessibilityLabel={t("safezone.clearSearch")} hitSlop={8}>
            <X size={18} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>
      <LoadFailure error={list.error} loadFailed={t("safezone.loadFailed")} hasData={Boolean(list.data)} updatedAt={list.dataUpdatedAt} onRetry={() => void list.refetch()} testID="safezone-load-failed" />
      {list.isPending && !list.error ? <ActivityIndicator testID="safezone-loading" style={{ marginTop: metrics.space.xl }} /> : null}
      <FlatList
        testID="safezone-list"
        data={rows}
        keyExtractor={(r) => `${r.kind}-${r.id}`}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        ListEmptyComponent={list.data ? <EmptyState kind={kind} searching={Boolean(search)} /> : null}
        ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator /> : null}
        renderItem={({ item }) => <Row row={item} onToast={setToast} />}
        // Pull to refresh, as every other list in the app (audit P2).
        refreshControl={<RefreshControl refreshing={list.isRefetching && !list.isFetchingNextPage} onRefresh={() => void list.refetch()} tintColor={colors.inkMuted} />}
        contentContainerStyle={{ paddingBottom: 96, gap: metrics.space.sm }}
      />
      {/* Add (owner, 2026-11-15: "everything doable on mobile"): the kind on screen. */}
      <Pressable
        testID="safezone-add"
        onPress={() => router.push({ pathname: "/safezone/edit", params: { kind } })}
        accessibilityRole="button"
        accessibilityLabel={t("safezone.add")}
        style={{ position: "absolute", right: 0, bottom: metrics.space.lg, width: 56, height: 56, borderRadius: 28, backgroundColor: APP_COLORS.safezone, alignItems: "center", justifyContent: "center", elevation: 4, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 3 } }}
      >
        <Plus size={26} color="#04161a" />
      </Pressable>
      {toast ? <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} /> : null}
    </>
  );
}

type VaultList = UseInfiniteQueryResult<InfiniteData<SafeZonePage>>;

function rowTitle(row: SafeZoneRow, t: (key: string) => string): string {
  if (row.kind === "passwords") return row.title || row.link || t("safezone.noTitle");
  if (row.kind === "payment_cards") return row.name || t("safezone.noTitle");
  return choiceLabel("type", row.type, t) || t("safezone.noTitle");
}

function EmptyState({ kind, searching }: { kind: SafeZoneKind; searching: boolean }) {
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const Icon = searching ? Search : KIND_ICONS[kind];
  return (
    <Animated.View entering={FadeInDown.duration(260)} style={{ alignItems: "center", gap: metrics.space.sm, paddingVertical: metrics.space.xl * 1.5, paddingHorizontal: metrics.space.lg }}>
      <View testID="safezone-empty-art" style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: `${colors.accent}1f`, alignItems: "center", justifyContent: "center", marginBottom: metrics.space.sm }}>
        <Icon size={40} color={colors.accent} />
      </View>
      <Text testID="safezone-empty-title" variant="title" style={{ textAlign: "center", fontSize: 20 }}>
        {searching ? t("safezone.noMatch") : t(`safezone.emptyTitle.${kind}`)}
      </Text>
      {searching ? null : (
        <Text testID="safezone-empty" tone="muted" style={{ textAlign: "center" }}>
          {t(`safezone.empty.${kind}`)}
        </Text>
      )}
      {searching ? <View testID="safezone-empty" /> : null}
    </Animated.View>
  );
}

type ShowToast = (toast: { message: string; tone: "ok" | "error" }) => void;

function Row({ row, onToast }: { row: SafeZoneRow; onToast: ShowToast }) {
  const router = useNav();
  const colors = useColors();
  const metrics = useMetrics();
  const { t, i18n } = useTranslation();
  const card = row.kind === "payment_cards" ? cardExpiry(row.expiry) : null;
  const date = rowDate(row, i18n.language);
  const [pressed, setPressed] = useState(false);
  const title = rowTitle(row, t);
  const expired = row.kind === "identities" && isExpired(row.expiresAt);
  // Weak, Fair or Strong, as the web's badge (danger / muted / success; the app has no warning tone).
  const strength = row.kind === "passwords" ? row.strength : null;
  // One card for the row and its quick copies (the web's tile): the border is
  // the wrapper's, so the copy keys sit inside it, beside the row's button.
  return (
    <View style={{ borderRadius: metrics.radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
    <Pressable
      testID={`safezone-row-${row.kind}-${row.id}`}
      onPress={() => router.push({ pathname: "/safezone/item", params: { kind: row.kind, id: String(row.id) } })}
      accessibilityRole="button"
      accessibilityLabel={t("safezone.open", { name: title })}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: metrics.space.md,
        minHeight: 68,
        paddingHorizontal: metrics.space.md,
        paddingVertical: metrics.space.sm,
        opacity: pressed ? 0.8 : 1,
      }}
    >
      <Tile kind={row.kind} site={row.kind === "passwords" ? row.link || row.title || "" : ""} testID={`safezone-tile-${row.kind}-${row.id}`} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={{ fontWeight: "600" }}>{title}</Text>
        <Text tone="muted" variant="caption" numberOfLines={1}>
          {rowSubtitle(row, t)}
        </Text>
      </View>
      {card ? (
        <Text tone={card === "expired" ? "danger" : "muted"} variant="caption" testID={`safezone-card-expiry-${row.id}`} style={card === "soon" ? { fontWeight: "600" } : undefined}>
          {card === "expired" ? t("safezone.expired") : t("safezone.expiresSoon")}
        </Text>
      ) : null}
      {expired ? (
        <Text tone="danger" variant="caption" testID={`safezone-expired-${row.id}`}>
          {t("safezone.expired")}
        </Text>
      ) : null}
      {strength ? (
        <Text tone={strength === "weak" ? "danger" : "muted"} variant="caption" testID={`safezone-strength-${row.id}`} style={strength === "strong" ? { color: colors.success } : undefined}>
          {t(`safezone.strength.${strength}`)}
        </Text>
      ) : null}
      {date ? (
        <Text tone="muted" variant="caption" testID={`safezone-date-${row.kind}-${row.id}`}>
          {date}
        </Text>
      ) : null}
      <ChevronRight size={18} color={colors.inkMuted} />
    </Pressable>
    {row.kind === "payment_cards" ? <QuickCopy row={row} onToast={onToast} /> : null}
    </View>
  );
}

/**
 * The card's number and IBAN, copied from the list (web PR #41's tile). The
 * row holds their last four only (`?masked=1`), so the record is fetched at
 * the tap, the one value copied and the rest dropped (SECURITY.md §0): the
 * number through the clearing guard, like any secret; the IBAN, which the
 * item shows openly, as a plain copy without spaces.
 *
 * Inside a recycled FlatList cell: no layout or transform animation, and a
 * fixed height whatever the state (the spinner takes the icon's place).
 */
function QuickCopy({ row, onToast }: { row: CardRow; onToast: ShowToast }) {
  const metrics = useMetrics();
  const { t } = useTranslation();
  const [busy, setBusy] = useState<"number" | "iban" | null>(null);
  const [done, setDone] = useState<"number" | "iban" | null>(null);
  // A recycled cell shows another card: nothing of the last one's state stays.
  useEffect(() => {
    setBusy(null);
    setDone(null);
  }, [row.id]);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(null), 2_000);
    return () => clearTimeout(id);
  }, [done]);
  const iban = ibanTail(row.ibanLast4);
  if (!row.last4 && !iban) return null;

  const copy = async (what: "number" | "iban") => {
    if (busy) return;
    setBusy(what);
    try {
      const token = useSafezoneLock.getState().liveToken();
      if (!token) {
        useSafezoneLock.getState().lock();
        throw new Error("safezone locked");
      }
      const full = await safezoneApi.show("payment_cards", row.id, token);
      const raw = full.fields.find((f) => f.key === (what === "number" ? "card_number" : "iban"))?.value ?? "";
      const text = what === "number" ? raw.replace(/\s+/g, "") : normalizeIban(raw);
      if (!text) throw new Error("nothing to copy");
      if (what === "number") await clipboardGuard.copy(text);
      else await Clipboard.setStringAsync(text);
      setDone(what);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onToast({ message: what === "number" ? t("safezone.toast.copiedSecret", { seconds: 30 }) : t("safezone.toast.copied"), tone: "ok" });
    } catch (e) {
      onToast({ message: failureMessage(e, t("safezone.copyFailed")), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    // Under the title, past the tile; a narrow phone wraps the second key
    // under the first rather than cutting its last four.
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: metrics.space.sm, paddingBottom: metrics.space.sm, paddingRight: metrics.space.md, paddingLeft: 44 + metrics.space.md * 2 }}>
      {row.last4 ? (
        <Chip testID={`safezone-quick-number-${row.id}`} caption={`•••• ${row.last4}`} label={t("safezone.quickCopy.number")} busy={busy === "number"} done={done === "number"} onPress={() => void copy("number")} />
      ) : null}
      {iban ? (
        <Chip testID={`safezone-quick-iban-${row.id}`} caption={`${t("safezone.field.iban")} ${iban}`} label={t("safezone.quickCopy.iban")} busy={busy === "iban"} done={done === "iban"} onPress={() => void copy("iban")} />
      ) : null}
    </View>
  );
}

function Chip({ testID, caption, label, busy, done, onPress }: { testID: string; caption: string; label: string; busy: boolean; done: boolean; onPress: () => void }) {
  const colors = useColors();
  const metrics = useMetrics();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      hitSlop={4}
      style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: metrics.space.sm + 2, borderRadius: 999, borderWidth: 1, borderColor: done ? colors.accent : colors.border, backgroundColor: colors.ground, opacity: pressed ? 0.7 : 1 }}
    >
      <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
        {busy ? <ActivityIndicator size="small" /> : done ? <Check size={16} color={colors.accent} /> : <Copy size={16} color={colors.accent} />}
      </View>
      <Text variant="caption" numberOfLines={1} style={{ flexShrink: 1, fontVariant: ["tabular-nums"] }}>
        {caption}
      </Text>
    </Pressable>
  );
}
