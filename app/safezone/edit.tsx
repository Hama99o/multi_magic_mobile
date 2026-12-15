/**
 * ADD OR EDIT a SafeZone item (owner, 2026-11-15: "everything doable on
 * mobile, finish 100%"). The web's drawers' fields, required ones and payload
 * (`src/screens/safezone/forms.ts`); POST to add, PUT to save an edit.
 *
 * The values live in this screen's state only, never in a cache or on disk
 * (SECURITY.md §8). Behind the same gate as every SafeZone screen (PIN window,
 * capture blocked); a lock wipes the form. Secret fields are typed hidden,
 * with an eye; the password field has the web's generator.
 *
 * A card (web PR #41, 2026-12-15): « Bank details » (the IBAN checked with
 * mod-97 and put in groups of four on leaving the field, the BIC's shape),
 * « + Add a field » rows with a secret switch, and a copy key on every field.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from "react-native";
import { useNav, useNavParams } from "@/lib/nav";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import * as Clipboard from "expo-clipboard";
import { ChevronLeft, Copy, Eye, EyeOff, Landmark, Plus, Trash2, Wand, X } from "@/components/icons";
import { DateWheels } from "@/screens/calendar/pickers";
import { Screen } from "@/components/ScreenContainer";
import { Text } from "@/components/reusables/text";
import { Button } from "@/components/reusables/button";
import { useColors, useMetrics } from "@/hooks/useColors";
import { FONTS } from "@/theme/fonts";
import { SAFEZONE_KINDS, SafeZoneError, safezoneApi, safezoneKeys, type CustomField, type SafeZoneKind } from "@/api/safezone";
import { failureMessage } from "@/api/failure";
import { useSafezoneLock } from "@/stores/safezoneLock.store";
import { SafeZoneGate } from "@/screens/safezone/SafeZoneGate";
import {
  CUSTOM_LABEL_MAX,
  CUSTOM_VALUE_MAX,
  FORM_FIELDS,
  MAX_CUSTOM_FIELDS,
  customFieldsFromItem,
  emptyForm,
  formFromItem,
  generatePassword,
  toPayload,
  validateCustomFields,
  validateForm,
  type FormField,
  type FormValues,
} from "@/screens/safezone/forms";
import { formatIban, isValidBic, isValidIban, normalizeIban } from "@/screens/safezone/bankDetails";
import { clipboardGuard } from "@/screens/safezone/clipboardGuard";
import { Toast } from "@/screens/safezone/Toast";

function useParams(): { kind: SafeZoneKind; id: number | null } | null {
  const params = useNavParams<{ kind?: string; id?: string }>();
  const kind = SAFEZONE_KINDS.find((k) => k === params.kind);
  if (!kind) return null;
  const id = params.id ? Number(params.id) : null;
  return id === null || (Number.isInteger(id) && id > 0) ? { kind, id } : null;
}

export default function SafeZoneEditScreen() {
  const router = useNav();
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const params = useParams();
  const heading = params ? t(params.id ? `safezone.form.edit.${params.kind}` : `safezone.form.add.${params.kind}`) : "";
  return (
    <Screen avoidKeyboard>
      <View style={{ flexDirection: "row", alignItems: "center", gap: metrics.space.sm, paddingVertical: metrics.space.md }}>
        <Pressable testID="safezone-form-cancel" onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t("common.cancel")} hitSlop={8} style={{ width: 32, height: 32, justifyContent: "center" }}>
          <ChevronLeft size={24} color={colors.ink} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }} numberOfLines={1}>
          {heading}
        </Text>
      </View>
      <SafeZoneGate>{params ? <Form kind={params.kind} id={params.id} /> : <Text tone="danger">{t("safezone.itemFailed")}</Text>}</SafeZoneGate>
    </Screen>
  );
}

function token(): string {
  const live = useSafezoneLock.getState().liveToken();
  if (!live) {
    useSafezoneLock.getState().lock();
    throw new Error("safezone locked");
  }
  return live;
}

function Form({ kind, id }: { kind: SafeZoneKind; id: number | null }) {
  const router = useNav();
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const lockEpoch = useSafezoneLock((s) => s.lockEpoch);
  const [values, setValues] = useState<FormValues | null>(id === null ? emptyForm(kind) : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  // A second tap lands before `busy` re-renders: the ref closes that window.
  const saving = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A card's « + » rows, their errors and which secret ones are shown.
  const [custom, setCustom] = useState<CustomField[]>([]);
  const [customErrors, setCustomErrors] = useState<Record<number, string>>({});
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "error" } | null>(null);

  // A lock wipes what was typed or loaded.
  const firstEpoch = useRef(lockEpoch);
  useEffect(() => {
    if (lockEpoch === firstEpoch.current) return;
    setValues(id === null ? emptyForm(kind) : null);
    setCustom([]);
    setShown({});
  }, [lockEpoch, id, kind]);

  const load = useCallback(() => {
    if (id === null) return;
    setFailure(null);
    try {
      safezoneApi
        .show(kind, id, token())
        .then((item) => {
          setCustom(customFieldsFromItem(item));
          setValues(formFromItem(item));
        })
        .catch((e: unknown) => setFailure(failureMessage(e, t("safezone.itemFailed"))));
    } catch (e) {
      setFailure(failureMessage(e, t("safezone.itemFailed")));
    }
  }, [kind, id, t]);
  useEffect(() => {
    if (values === null) load();
  }, [values, load]);

  if (failure && values === null) {
    return (
      <View style={{ gap: metrics.space.md }}>
        <Text testID="safezone-form-failed" tone="danger">{failure}</Text>
        <Button label={t("common.tryAgain")} block={false} onPress={load} />
      </View>
    );
  }
  if (values === null) return <ActivityIndicator testID="safezone-form-loading" style={{ marginTop: metrics.space.xl }} />;

  const set = (key: string, value: string) => {
    setValues((v) => (v ? { ...v, [key]: value } : v));
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  };

  /** The IBAN goes into groups of four on leaving it; a wrong IBAN or BIC says so at once. */
  const blur = (key: string) => {
    const v = (values[key] ?? "").trim();
    if (key === "iban" && v) {
      set("iban", formatIban(v));
      if (!isValidIban(v)) setErrors((e) => ({ ...e, iban: t("safezone.form.errors.iban") }));
    }
    if (key === "bic" && v && !isValidBic(v)) setErrors((e) => ({ ...e, bic: t("safezone.form.errors.bic") }));
  };

  /** Copy what is typed: a secret through the clearing guard, the IBAN without spaces. */
  const copyValue = async (text: string, secret: boolean) => {
    if (!text) return;
    try {
      if (secret) await clipboardGuard.copy(text);
      else await Clipboard.setStringAsync(text);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setToast({ message: secret ? t("safezone.toast.copiedSecret", { seconds: 30 }) : t("safezone.toast.copied"), tone: "ok" });
    } catch {
      setToast({ message: t("safezone.copyFailed"), tone: "error" });
    }
  };

  const setRow = (index: number, patch: Partial<CustomField>) => {
    setCustom((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    if (patch.label !== undefined || patch.value !== undefined) {
      setCustomErrors((e) => {
        if (!e[index]) return e;
        const next = { ...e };
        delete next[index];
        return next;
      });
    }
  };
  const removeRow = (index: number) => {
    setCustom((rows) => rows.filter((_, i) => i !== index));
    setCustomErrors({});
    setShown((s) => Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith("custom-"))));
  };

  const save = async () => {
    if (saving.current) return;
    const found = validateForm(kind, values);
    const foundCustom = kind === "payment_cards" ? validateCustomFields(custom) : {};
    if (Object.keys(found).length || Object.keys(foundCustom).length) {
      setErrors(Object.fromEntries(Object.entries(found).map(([k, why]) => [k, t(`safezone.form.errors.${why}`)])));
      setCustomErrors(Object.fromEntries(Object.keys(foundCustom).map((i) => [i, t("safezone.form.errors.label")])));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      return;
    }
    saving.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const payload = toPayload(kind, values, kind === "payment_cards" ? custom : undefined);
      const saved = id === null ? await safezoneApi.create(kind, payload, token()) : await safezoneApi.update(kind, id, payload, token());
      void queryClient.invalidateQueries({ queryKey: safezoneKeys.lists() });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setValues(null); // nothing typed stays in memory
      setCustom([]);
      if (id === null) router.replace({ pathname: "/safezone/item", params: { kind, id: String(saved.id) } });
      else router.back();
    } catch (e) {
      if (e instanceof SafeZoneError && e.kind === "invalid" && Object.keys(e.fields).length) {
        // The server's English for the IBAN, the BIC and the « + » rows is
        // said in the reader's words, as the web's drawer does.
        const own: Record<string, string> = { iban: "iban", bic: "bic", custom_fields: "customFields" };
        const next = Object.fromEntries(Object.entries(e.fields).map(([k, msgs]) => [k, own[k] ? t(`safezone.form.errors.${own[k]}`) : msgs.join(" ")]));
        setErrors(next);
        if (next.custom_fields) setFailure(next.custom_fields);
      } else {
        setFailure(failureMessage(e, t("safezone.form.saveFailed")));
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const isCard = kind === "payment_cards";
  const firstBank = FORM_FIELDS[kind].find((f) => f.section === "bank")?.key;
  const renderField = (field: FormField): ReactNode => (
    <FieldInput
      key={field.key}
      field={field}
      value={values[field.key] ?? ""}
      error={errors[field.key]}
      shown={Boolean(shown[field.key])}
      onToggle={() => setShown((s) => ({ ...s, [field.key]: !s[field.key] }))}
      onChange={(v) => set(field.key, v)}
      onBlur={field.key === "iban" || field.key === "bic" ? () => blur(field.key) : undefined}
      onCopy={isCard && !field.options ? () => void copyValue(field.key === "iban" ? normalizeIban(values.iban) : (values[field.key] ?? "").trim(), Boolean(field.secret)) : undefined}
      onGenerate={
        kind === "passwords" && field.key === "password"
          ? () => {
              set("password", generatePassword());
              void Haptics.selectionAsync().catch(() => undefined);
            }
          : undefined
      }
    />
  );

  return (
    <View style={{ flex: 1 }}>
    <ScrollView testID="safezone-form" contentContainerStyle={{ gap: metrics.space.md, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      {FORM_FIELDS[kind].map((field) => (
        <View key={field.key} style={{ gap: metrics.space.md }}>
          {field.key === firstBank ? <SectionTitle id="bank" /> : null}
          {isCard && field.key === "note" ? (
            <CustomFields
              rows={custom}
              errors={customErrors}
              shown={shown}
              onToggle={(i) => setShown((s) => ({ ...s, [`custom-${i}`]: !s[`custom-${i}`] }))}
              onChange={setRow}
              onRemove={removeRow}
              onAdd={() => setCustom((rows) => (rows.length >= MAX_CUSTOM_FIELDS ? rows : [...rows, { label: "", value: "", secret: false }]))}
              onCopy={(row) => void copyValue(row.value, row.secret)}
            />
          ) : null}
          {renderField(field)}
        </View>
      ))}
      {failure ? (
        <Text testID="safezone-form-failure" tone="danger" accessibilityLiveRegion="polite">
          {failure}
        </Text>
      ) : null}
      <Button testID="safezone-form-save" label={t("safezone.form.save")} busy={busy} onPress={() => void save()} />
      <Text tone="muted" variant="caption" style={{ textAlign: "center", color: colors.inkMuted }}>
        {t("safezone.form.hint")}
      </Text>
    </ScrollView>
    {toast ? <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} /> : null}
    </View>
  );
}

function SectionTitle({ id }: { id: "bank" | "custom" }) {
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  return (
    <View testID={`safezone-form-section-${id}`} style={{ flexDirection: "row", alignItems: "center", gap: metrics.space.sm, paddingTop: metrics.space.sm }}>
      {id === "bank" ? <Landmark size={18} color={colors.accent} /> : <Plus size={18} color={colors.accent} />}
      <Text variant="label" accessibilityRole="header" style={{ fontWeight: "700" }}>
        {t(`safezone.sections.${id}`)}
      </Text>
    </View>
  );
}

/**
 * « + Add a field » (web PR #41): a label and a value per row, a Secret
 * switch that types the value hidden (with an eye), a copy key and a remove
 * key. At most 30 rows, as the server allows.
 */
function CustomFields({
  rows, errors, shown, onToggle, onChange, onRemove, onAdd, onCopy,
}: {
  rows: CustomField[];
  errors: Record<number, string>;
  shown: Record<string, boolean>;
  onToggle: (index: number) => void;
  onChange: (index: number, patch: Partial<CustomField>) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
  onCopy: (row: CustomField) => void;
}) {
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const icon = { width: 44, height: 48, alignItems: "center" as const, justifyContent: "center" as const };
  const box = { flexDirection: "row" as const, alignItems: "center" as const, borderWidth: 1, borderRadius: metrics.radius.md, backgroundColor: colors.surface, paddingLeft: metrics.space.md };
  const input = { flex: 1, minHeight: 48, paddingVertical: metrics.space.sm, color: colors.ink, fontSize: 16 };
  return (
    <View style={{ gap: metrics.space.md }}>
      <SectionTitle id="custom" />
      {rows.map((row, i) => {
        const hidden = row.secret && !shown[`custom-${i}`];
        const name = row.label.trim() || t("safezone.form.custom.value");
        return (
          <View key={i} testID={`safezone-form-custom-${i}`} style={{ gap: metrics.space.xs, padding: metrics.space.sm, borderRadius: metrics.radius.md, borderWidth: 1, borderColor: errors[i] ? colors.danger : colors.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: metrics.space.xs }}>
              <View style={[box, { flex: 1, borderColor: errors[i] ? colors.danger : colors.border }]}>
                <TextInput
                  testID={`safezone-form-custom-${i}-label`}
                  value={row.label}
                  onChangeText={(v) => onChange(i, { label: v })}
                  placeholder={t("safezone.form.custom.label")}
                  placeholderTextColor={colors.inkMuted}
                  maxLength={CUSTOM_LABEL_MAX}
                  accessibilityLabel={t("safezone.form.custom.label")}
                  style={input}
                />
              </View>
              <Pressable
                testID={`safezone-form-custom-${i}-secret`}
                onPress={() => onChange(i, { secret: !row.secret })}
                accessibilityRole="switch"
                accessibilityState={{ checked: row.secret }}
                accessibilityLabel={t("safezone.form.custom.secret")}
                accessibilityHint={t("safezone.form.custom.secretHint")}
                style={{ minHeight: 40, paddingHorizontal: metrics.space.sm, justifyContent: "center", borderRadius: 999, borderWidth: 1, borderColor: row.secret ? colors.accent : colors.border, backgroundColor: row.secret ? colors.accent : "transparent" }}
              >
                <Text variant="caption" tone={row.secret ? "onAccent" : "default"}>{t("safezone.form.custom.secret")}</Text>
              </Pressable>
              <Pressable testID={`safezone-form-custom-${i}-remove`} onPress={() => onRemove(i)} accessibilityRole="button" accessibilityLabel={t("safezone.form.custom.remove")} style={{ width: 40, height: 48, alignItems: "center", justifyContent: "center" }}>
                <Trash2 size={18} color={colors.danger} />
              </Pressable>
            </View>
            <View style={[box, { borderColor: colors.border }]}>
              <TextInput
                testID={`safezone-form-custom-${i}-value`}
                value={row.value}
                onChangeText={(v) => onChange(i, { value: v })}
                placeholder={t("safezone.form.custom.value")}
                placeholderTextColor={colors.inkMuted}
                secureTextEntry={hidden}
                maxLength={CUSTOM_VALUE_MAX}
                autoCapitalize={row.secret ? "none" : "sentences"}
                autoCorrect={!row.secret}
                autoComplete={row.secret ? "off" : undefined}
                importantForAutofill={row.secret ? "no" : undefined}
                accessibilityLabel={name}
                style={input}
              />
              {row.secret ? (
                <Pressable testID={`safezone-form-custom-${i}-reveal`} onPress={() => onToggle(i)} accessibilityRole="button" accessibilityLabel={hidden ? t("safezone.reveal", { field: name }) : t("safezone.hide", { field: name })} style={icon}>
                  {hidden ? <Eye size={20} color={colors.accent} /> : <EyeOff size={20} color={colors.accent} />}
                </Pressable>
              ) : null}
              <Pressable testID={`safezone-form-custom-${i}-copy`} onPress={() => onCopy(row)} accessibilityRole="button" accessibilityLabel={t("safezone.copy", { field: name })} style={icon}>
                <Copy size={20} color={colors.accent} />
              </Pressable>
            </View>
            {errors[i] ? (
              <Text testID={`safezone-form-custom-${i}-error`} tone="danger" variant="caption" accessibilityLiveRegion="polite">
                {errors[i]}
              </Text>
            ) : null}
          </View>
        );
      })}
      {rows.length < MAX_CUSTOM_FIELDS ? (
        <Pressable
          testID="safezone-form-custom-add"
          onPress={onAdd}
          accessibilityRole="button"
          accessibilityLabel={t("safezone.form.custom.add")}
          style={{ flexDirection: "row", alignItems: "center", gap: metrics.space.sm, alignSelf: "flex-start", minHeight: 44, paddingHorizontal: metrics.space.md, borderRadius: 999, borderWidth: 1, borderStyle: "dashed", borderColor: colors.accent }}
        >
          <Plus size={18} color={colors.accent} />
          <Text variant="label" tone="accent">{t("safezone.form.custom.add")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function FieldInput({
  field, value, error, shown, onToggle, onChange, onBlur, onCopy, onGenerate,
}: {
  field: FormField;
  value: string;
  error?: string;
  shown: boolean;
  onToggle: () => void;
  onChange: (v: string) => void;
  onBlur?: () => void;
  /** A card's fields each have a copy key (web PR #41). */
  onCopy?: () => void;
  onGenerate?: () => void;
}) {
  const colors = useColors();
  const metrics = useMetrics();
  const { t } = useTranslation();
  const label = t(`safezone.field.${field.key}`);

  if (field.options) {
    const optionLabel = (v: string) => t(field.key === "card_type" ? `safezone.cardTypes.${v}` : `safezone.identityTypes.${v}`);
    return (
      <View style={{ gap: metrics.space.xs }}>
        <Text variant="label">{label}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: metrics.space.sm }} accessibilityRole="radiogroup">
          {field.options.map((v) => {
            const on = value === v;
            return (
              <Pressable
                key={v}
                testID={`safezone-form-option-${field.key}-${v}`}
                onPress={() => onChange(v)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={{ paddingHorizontal: metrics.space.md, minHeight: 40, justifyContent: "center", borderRadius: 999, borderWidth: 1, borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accent : "transparent" }}
              >
                <Text variant="label" tone={on ? "onAccent" : "default"}>{optionLabel(v)}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  if (field.date) return <DateField field={field} value={value} label={label} error={error} onChange={onChange} />;

  const hidden = Boolean(field.secret) && !shown;
  return (
    <View style={{ gap: metrics.space.xs }}>
      <Text variant="label">
        {label}
        {field.required ? <Text tone="danger"> *</Text> : null}
      </Text>
      <View style={{ flexDirection: "row", alignItems: field.multiline ? "flex-start" : "center", gap: metrics.space.xs, borderWidth: 1, borderColor: error ? colors.danger : colors.border, borderRadius: metrics.radius.md, backgroundColor: colors.surface, paddingLeft: metrics.space.md }}>
        <TextInput
          testID={`safezone-form-field-${field.key}`}
          value={value}
          onChangeText={onChange}
          onBlur={onBlur}
          // The card's expiry, as the web's drawer asks for it, in the reader's language.
          placeholder={field.key === "expiry_date" ? t("safezone.form.expiryPlaceholder") : undefined}
          placeholderTextColor={colors.inkMuted}
          secureTextEntry={field.secret ? hidden : undefined}
          maxLength={field.maxLength}
          multiline={field.multiline}
          keyboardType={field.keyboard ?? "default"}
          autoCapitalize={field.capitals ? "characters" : field.keyboard || field.secret ? "none" : "sentences"}
          autoCorrect={!field.secret && !field.keyboard && !field.capitals}
          // No keyboard learning, no autofill suggestions for a secret.
          autoComplete={field.secret ? "off" : undefined}
          importantForAutofill={field.secret ? "no" : undefined}
          accessibilityLabel={label}
          style={{ flex: 1, minHeight: field.multiline ? 96 : 48, paddingVertical: metrics.space.sm, color: colors.ink, fontSize: 16, fontFamily: field.mono && !hidden ? FONTS.mono : undefined, textAlignVertical: field.multiline ? "top" : "center" }}
        />
        {onGenerate ? (
          <Pressable testID="safezone-form-generate" onPress={onGenerate} accessibilityRole="button" accessibilityLabel={t("safezone.form.generate")} style={{ width: 44, height: 48, alignItems: "center", justifyContent: "center" }}>
            <Wand size={20} color={colors.accent} />
          </Pressable>
        ) : null}
        {field.secret ? (
          <Pressable testID={`safezone-form-reveal-${field.key}`} onPress={onToggle} accessibilityRole="button" accessibilityLabel={shown ? t("safezone.hide", { field: label }) : t("safezone.reveal", { field: label })} style={{ width: 44, height: 48, alignItems: "center", justifyContent: "center" }}>
            {shown ? <EyeOff size={20} color={colors.accent} /> : <Eye size={20} color={colors.accent} />}
          </Pressable>
        ) : null}
        {onCopy ? (
          <Pressable testID={`safezone-form-copy-${field.key}`} onPress={onCopy} accessibilityRole="button" accessibilityLabel={t("safezone.copy", { field: label })} style={{ width: 44, height: 48, alignItems: "center", justifyContent: "center" }}>
            <Copy size={20} color={colors.accent} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text testID={`safezone-form-error-${field.key}`} tone="danger" variant="caption" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * An identity's date on the Calendar's date wheels (`DateWheels`, as the
 * contact's birthday), not typed as YYYY-MM-DD (audit 2026-11-16, P2). Empty
 * until tapped; a tap opens the wheels on today; × clears it.
 */
function DateField({ field, value, label, error, onChange }: { field: FormField; value: string; label: string; error?: string; onChange: (v: string) => void }) {
  const colors = useColors();
  const metrics = useMetrics();
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const shownDate = valid ? new Date(`${value}T12:00:00`).toLocaleDateString(i18n.language, { day: "numeric", month: "long", year: "numeric" }) : value;
  const maxYear = new Date().getFullYear() + (field.futureYears ?? 0);
  return (
    <View style={{ gap: metrics.space.xs }}>
      <Text variant="label">{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: error ? colors.danger : colors.border, borderRadius: metrics.radius.md, backgroundColor: colors.surface, paddingLeft: metrics.space.md }}>
        <Pressable
          testID={`safezone-form-date-${field.key}`}
          onPress={() => {
            if (!valid) onChange(today());
            setOpen((o) => !o || !valid);
          }}
          accessibilityRole="button"
          accessibilityLabel={value ? `${label}: ${shownDate}` : t("safezone.form.pickDate", { field: label })}
          accessibilityState={{ expanded: open }}
          style={{ flex: 1, minHeight: 48, justifyContent: "center" }}
        >
          <Text tone={value ? "default" : "accent"}>{value ? shownDate : t("safezone.form.pickDate", { field: label })}</Text>
        </Pressable>
        {value ? (
          <Pressable
            testID={`safezone-form-date-${field.key}-clear`}
            onPress={() => {
              setOpen(false);
              onChange("");
            }}
            accessibilityRole="button"
            accessibilityLabel={t("safezone.form.clearDate", { field: label })}
            style={{ width: 44, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            <X size={18} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>
      {open && valid ? (
        <View style={{ paddingVertical: metrics.space.sm }}>
          <DateWheels testID={`safezone-form-wheels-${field.key}`} value={value} onChange={onChange} label={label} maxYear={maxYear} />
        </View>
      ) : null}
      {error ? (
        <Text testID={`safezone-form-error-${field.key}`} tone="danger" variant="caption" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
