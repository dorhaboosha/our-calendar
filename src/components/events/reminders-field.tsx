"use client";

import {
  Button,
  CloseButton,
  Field,
  Flex,
  HStack,
  Input,
  NativeSelect,
  Text,
} from "@chakra-ui/react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  type ReminderUnit,
  UNITS,
  describeMinutesBefore,
  minutesOf,
  presetsFor,
} from "@/modules/reminders/display";
import { MAX_REMINDERS } from "@/modules/reminders/times";

type Props = {
  /** Minutes before, sorted. */
  value: number[];
  onChange: (next: number[]) => void;
  isAllDay: boolean;
  disabled?: boolean;
  /** The select's label; "תזכורות" by default. */
  label?: string;
};

/**
 * Choosing one's reminders (spec 4.7): a select to add one (a ready-made time, or "זמן
 * אחר…" for a number and a unit), and the chosen ones, each with a button to remove it.
 * Rendered as items of a grid the parent provides: the select takes one cell (in the
 * event form, beside the repeat choice, so the form doesn't grow on a phone), and the
 * rest take whole rows.
 */
export function RemindersField({ value, onChange, isAllDay, disabled = false, label }: Props) {
  const t = useTranslations();
  const translate = (key: string, values?: Record<string, string | number>) => t(key, values);
  const [custom, setCustom] = useState<{ amount: string; unit: ReminderUnit } | null>(null);
  const [customInvalid, setCustomInvalid] = useState(false);
  const full = value.length >= MAX_REMINDERS;
  const describe = (minutes: number) => describeMinutesBefore(minutes, isAllDay, translate);
  const choices = presetsFor(isAllDay).filter((minutes) => !value.includes(minutes));

  const add = (minutes: number) =>
    onChange([...new Set([...value, minutes])].sort((a, b) => a - b));

  function choose(choice: string) {
    if (choice === "custom") {
      setCustom({ amount: "", unit: isAllDay ? "days" : "hours" });
      setCustomInvalid(false);
    } else if (choice !== "") {
      add(Number(choice));
    }
  }

  function addCustom() {
    if (!custom || disabled) return;
    const minutes = minutesOf(custom.amount, custom.unit);
    if (minutes === null) {
      setCustomInvalid(true);
      return;
    }
    add(minutes);
    setCustom(null);
  }

  return (
    <>
      <Field.Root disabled={disabled || full}>
        <Field.Label>{label ?? t("reminders.label")}</Field.Label>
        <NativeSelect.Root>
          {/* Always shows "add": a choice is added at once, and the list shows it. */}
          <NativeSelect.Field value="" onChange={(e) => choose(e.target.value)}>
            <option value="">{t("reminders.add")}</option>
            {choices.map((minutes) => (
              <option key={minutes} value={minutes}>
                {describe(minutes)}
              </option>
            ))}
            <option value="custom">{t("reminders.custom")}</option>
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
        {full && <Field.HelperText>{t("reminders.max")}</Field.HelperText>}
      </Field.Root>

      {custom && !full && (
        <Field.Root gridColumn="1 / -1" invalid={customInvalid} disabled={disabled}>
          <HStack gap="2" align="stretch" w="full">
            <Input
              aria-label={t("reminders.amount")}
              type="number"
              inputMode="numeric"
              min={1}
              w="20"
              autoFocus
              value={custom.amount}
              onChange={(e) => {
                setCustom({ ...custom, amount: e.target.value });
                setCustomInvalid(false);
              }}
              onKeyDown={(e) => {
                // Enter adds the time; it must not submit the event form around it.
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCustom();
                }
              }}
            />
            <NativeSelect.Root flex="1">
              <NativeSelect.Field
                aria-label={t("reminders.unit")}
                value={custom.unit}
                onChange={(e) => setCustom({ ...custom, unit: e.target.value as ReminderUnit })}
              >
                {UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`reminders.units.${unit}`)}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
            <Button variant="outline" onClick={addCustom} disabled={disabled}>
              {t("reminders.addCustom")}
            </Button>
            {/* Not just "ביטול": the event form has its own. */}
            <Button
              variant="ghost"
              aria-label={t("reminders.cancelCustomLabel")}
              disabled={disabled}
              onClick={() => setCustom(null)}
            >
              {t("reminders.cancelCustom")}
            </Button>
          </HStack>
          {customInvalid && <Field.ErrorText>{t("reminders.customInvalid")}</Field.ErrorText>}
        </Field.Root>
      )}

      {value.length > 0 && (
        <Flex
          as="ul"
          gridColumn="1 / -1"
          wrap="wrap"
          gap="2"
          listStyleType="none"
          m="0"
          p="0"
          aria-label={label ?? t("reminders.label")}
        >
          {value.map((minutes) => (
            // A chip: the time, and a small ✕ whose button still takes 44 px on a phone.
            <HStack
              as="li"
              key={minutes}
              gap="0"
              ps="3"
              pe="1"
              borderWidth="1px"
              borderRadius="full"
              bg="bg.muted"
            >
              <Text fontSize="sm">{describe(minutes)}</Text>
              <CloseButton
                size="xs"
                variant="ghost"
                borderRadius="full"
                aria-label={t("reminders.remove", { label: describe(minutes) })}
                disabled={disabled}
                onClick={() => onChange(value.filter((each) => each !== minutes))}
              />
            </HStack>
          ))}
        </Flex>
      )}
    </>
  );
}

/** Under the reminders in the event's details: who gets them, and for an all-day event, from when. */
export function RemindersHelp({ isAllDay }: { isAllDay: boolean }) {
  const t = useTranslations();
  return (
    <Text fontSize="sm" color="fg.muted">
      {t(isAllDay ? "reminders.allDayHelp" : "reminders.help")}
    </Text>
  );
}
