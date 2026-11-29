/**
 * Where a share from another app lands on a cold start
 * (`app/+native-intent.tsx`): a moment of "Opening…" while
 * `ShareIntentBridge` reads what arrived and sends it on — to Contacts or to
 * Pages.
 *
 * NEVER A SILENT DROP (owner, 2026-11-29: a PDF shared from the Urssaf app on
 * iOS opened this screen, then went home with nothing saved and nothing
 * said). When nothing arrives, the person is told, then sent home:
 * - at once, when the share module reports an error, or when the
 *   extension's link says it captured nothing (`failed=N&received=0`,
 *   `stores/shareFailures.store.ts`);
 * - otherwise after `GIVE_UP_MS`.
 * A share waiting for a sign-in HAS arrived: it goes home quietly and the
 * bridge acts once he is signed in.
 */
import { useEffect, useRef } from "react";
import { ActivityIndicator, Alert, View } from "react-native";
import { useNav } from "@/lib/nav";
import { useTranslation } from "react-i18next";
import { Screen } from "@/components/ScreenContainer";
import { Text } from "@/components/reusables/text";
import { useShareIntentContext } from "@/lib/shareIntent";
import { useShareFailures } from "@/stores/shareFailures.store";

export const GIVE_UP_MS = 4000;

export default function ShareLanding() {
  const router = useNav();
  const { t } = useTranslation();
  const { hasShareIntent, error } = useShareIntentContext();
  const nothingCaptured = useShareFailures((s) => s.failed > 0 && s.received === 0);
  const done = useRef(false);
  const waiting = useRef(hasShareIntent);
  waiting.current = hasShareIntent;

  const leave = (say: boolean) => {
    if (done.current) return;
    done.current = true;
    if (say) {
      useShareFailures.getState().take();
      Alert.alert(t("common.shareFailedTitle"), t("common.shareFailed"));
    }
    router.replace("/");
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;

  useEffect(() => {
    if (error || (nothingCaptured && !hasShareIntent)) leaveRef.current(true);
  }, [error, nothingCaptured, hasShareIntent]);

  useEffect(() => {
    const timer = setTimeout(() => leaveRef.current(!waiting.current), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Screen>
      <View testID="share-landing" style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
        <ActivityIndicator />
        <Text tone="muted">{t("common.shareOpening")}</Text>
      </View>
    </Screen>
  );
}
