"use client";

import {
  Alert,
  Button,
  Checkbox,
  CloseButton,
  Dialog,
  Field,
  Fieldset,
  Flex,
  Grid,
  Input,
  NativeSelect,
  Portal,
  Stack,
  Textarea,
} from "@chakra-ui/react";
import { useTranslations } from "next-intl";
import { type FormEvent, useRef, useState } from "react";
import { createEventAction, updateEventAction } from "@/app/(app)/event-actions";
import { appConfig } from "@/config/app.config";
import type { CalendarEvent, OccurrenceTarget } from "@/modules/events/events";
import {
  type EventFormValues,
  NO_REPEAT,
  type RepeatFormValues,
  timingChanged,
  toEventInput,
  withAllDay,
  withFrequency,
  withRepeatEnd,
  withStart,
  withWeekday,
} from "@/modules/events/form";
import { FREQUENCIES, WEEKDAYS } from "@/modules/events/recurrence";
import {
  DESCRIPTION_MAX,
  LOCATION_MAX,
  REPEAT_COUNT_MAX,
  SHARED_OWNER,
  TITLE_MAX,
} from "@/modules/events/validation";
import type { EventField } from "@/modules/events/validation";
import { dialogFromMdUp } from "./dialog-styles";
import { RemindersField } from "./reminders-field";

type Props = {
  initialValues: EventFormValues;
  /** The event being edited, at the version that was loaded; absent for a new event. */
  editing?: { id: string; version: number };
  /**
   * Editing a series: which occurrences, and the occurrence the edit was made from.
   * "this" has no repeat choices of its own, and keeps the series' owner. For "all",
   * initialValues are the series' own.
   */
  target?: OccurrenceTarget;
  /**
   * Some occurrences this edit is for were changed on their own: changing the times or
   * the days drops those changes, so the form warns first.
   */
  hasChangedOccurrences?: boolean;
  onClose: () => void;
  /** Called with the saved event after a successful save, before the dialog closes. */
  onSaved: (event: CalendarEvent) => void;
  /**
   * Called when the save was refused because the event was changed or deleted
   * meanwhile, so the calendar can reload it. The form stays open with the message.
   */
  onStale: () => void;
};

/**
 * The form for a new event, or for editing one. Rendered only while open, so every
 * opening starts from fresh values. Full screen on phones, a dialog on larger screens.
 * On phones it is tight enough for an event that doesn't repeat to fit without scrolling.
 */
export function EventFormDialog({
  initialValues,
  editing,
  target,
  hasChangedOccurrences = false,
  onClose,
  onSaved,
  onStale,
}: Props) {
  const t = useTranslations();
  const [values, setValues] = useState(initialValues);
  // A new event's reminders, for the user creating it (spec 4.7). An existing event's
  // are changed in its details instead: they aren't part of the event.
  const [reminders, setReminders] = useState<number[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<EventField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  // On a touch screen, a focused field opens the keyboard over half the form.
  const [isTouch] = useState(() => window.matchMedia("(pointer: coarse)").matches);

  function set<K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFormError(null);
    try {
      // One occurrence has no repeat choices of its own.
      const input = toEventInput(scope === "this" ? { ...values, repeat: NO_REPEAT } : values);
      const result = editing
        ? await updateEventAction(editing.id, editing.version, input, target)
        : await createEventAction(input, reminders);
      if (result.ok) {
        onSaved(result.event);
        onClose();
        return;
      }
      if ("fieldErrors" in result) {
        setFieldErrors(result.fieldErrors);
      } else {
        setFieldErrors({});
        setFormError(result.message);
        onStale();
      }
    } catch {
      setFormError(t("eventForm.saveFailed"));
    } finally {
      setPending(false);
    }
  }

  const owners = [
    ...appConfig.users.map((user) => ({ value: user.key, label: user.displayName })),
    { value: SHARED_OWNER, label: t("common.shared") },
  ];

  const { repeat } = values;
  const isWeekly = repeat.frequency === "weekly" || repeat.frequency === "biweekly";
  const scope = target?.scope;
  const oneOccurrence = scope === "this";
  const dropsChanges =
    hasChangedOccurrences && !oneOccurrence && timingChanged(initialValues, values);
  const title = !editing
    ? t("eventForm.createTitle")
    : scope === "this"
      ? t("eventForm.editThisTitle")
      : scope === "following"
        ? t("eventForm.editFollowingTitle")
        : scope === "all"
          ? t("eventForm.editAllTitle")
          : t("eventForm.editTitle");

  const field = (name: EventField) => ({ invalid: Boolean(fieldErrors[name]) });
  const error = (name: EventField) =>
    fieldErrors[name] && <Field.ErrorText>{fieldErrors[name]}</Field.ErrorText>;

  return (
    <Dialog.Root
      open
      onOpenChange={(details) => !details.open && onClose()}
      // Focus leaving the window doesn't close it, only a click outside or Escape: the
      // window it replaced returns focus to the calendar as it closes, just after this
      // one opens, which would close this one at once.
      onFocusOutside={(event) => event.preventDefault()}
      initialFocusEl={isTouch ? () => contentRef.current : undefined}
      size={{ base: "full", md: "lg" }}
      placement="center"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content ref={contentRef} css={dialogFromMdUp}>
            <Dialog.Header px={{ mdDown: "4" }} pt={{ mdDown: "3" }} pb={{ mdDown: "2" }}>
              <Dialog.Title>{title}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body px={{ mdDown: "4" }} pt={{ mdDown: "1" }} pb={{ mdDown: "2" }}>
              <form id="event-form" onSubmit={submit} noValidate>
                <Stack gap={{ base: "2", md: "4" }}>
                  {formError && (
                    <Alert.Root status="error">
                      <Alert.Indicator />
                      <Alert.Title>{formError}</Alert.Title>
                    </Alert.Root>
                  )}

                  <Field.Root required {...field("title")}>
                    <Field.Label>{t("eventForm.title")}</Field.Label>
                    <Input
                      value={values.title}
                      onChange={(e) => set("title", e.target.value)}
                      maxLength={TITLE_MAX}
                      autoFocus={!isTouch}
                    />
                    {error("title")}
                  </Field.Root>

                  <Grid templateColumns="1fr 1fr" gap="4">
                    <Field.Root {...field("owner")} disabled={oneOccurrence}>
                      <Field.Label>{t("eventForm.owner")}</Field.Label>
                      <NativeSelect.Root>
                        <NativeSelect.Field
                          value={values.owner}
                          onChange={(e) => set("owner", e.target.value)}
                        >
                          {owners.map((owner) => (
                            <option key={owner.value} value={owner.value}>
                              {owner.label}
                            </option>
                          ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                      {oneOccurrence && (
                        <Field.HelperText>{t("eventForm.ownerOfSeries")}</Field.HelperText>
                      )}
                      {error("owner")}
                    </Field.Root>

                    <Field.Root {...field("category")}>
                      <Field.Label>{t("eventForm.category")}</Field.Label>
                      <NativeSelect.Root>
                        <NativeSelect.Field
                          value={values.category}
                          onChange={(e) => set("category", e.target.value)}
                        >
                          {appConfig.categories.map((category) => (
                            <option key={category.key} value={category.key}>
                              {t(`categories.${category.key}`)}
                            </option>
                          ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                      {error("category")}
                    </Field.Root>
                  </Grid>

                  <Checkbox.Root
                    my={{ mdDown: "-1" }}
                    checked={values.isAllDay}
                    onCheckedChange={(details) =>
                      setValues((current) => withAllDay(current, details.checked === true))
                    }
                  >
                    <Checkbox.HiddenInput />
                    <Checkbox.Control />
                    <Checkbox.Label>{t("eventForm.allDay")}</Checkbox.Label>
                  </Checkbox.Root>

                  <Grid templateColumns={values.isAllDay ? "1fr" : "1fr 1fr"} gap="4">
                    <Field.Root required {...field("startDate")}>
                      <Field.Label>{t("eventForm.startDate")}</Field.Label>
                      <Input
                        type="date"
                        value={values.startDate}
                        onChange={(e) =>
                          setValues((current) =>
                            withStart(current, e.target.value, current.startTime),
                          )
                        }
                      />
                      {error("startDate")}
                    </Field.Root>
                    {/* "All day" hides the times rather than disabling them. */}
                    {!values.isAllDay && (
                      <Field.Root required {...field("startTime")}>
                        <Field.Label>{t("eventForm.startTime")}</Field.Label>
                        <Input
                          type="time"
                          value={values.startTime}
                          onChange={(e) =>
                            setValues((current) =>
                              withStart(current, current.startDate, e.target.value),
                            )
                          }
                        />
                        {error("startTime")}
                      </Field.Root>
                    )}
                  </Grid>

                  <Grid templateColumns={values.isAllDay ? "1fr" : "1fr 1fr"} gap="4">
                    <Field.Root required {...field("endDate")}>
                      <Field.Label>
                        {values.isAllDay ? t("eventForm.lastDay") : t("eventForm.endDate")}
                      </Field.Label>
                      <Input
                        type="date"
                        value={values.endDate}
                        onChange={(e) => set("endDate", e.target.value)}
                      />
                      {error("endDate")}
                    </Field.Root>
                    {!values.isAllDay && (
                      <Field.Root required {...field("endTime")}>
                        <Field.Label>{t("eventForm.endTime")}</Field.Label>
                        <Input
                          type="time"
                          value={values.endTime}
                          onChange={(e) => set("endTime", e.target.value)}
                        />
                        {error("endTime")}
                      </Field.Root>
                    )}
                  </Grid>

                  {/* A new event's reminders beside the repeat choice: on a phone, the
                      form still fits the screen. One occurrence has neither. */}
                  {!oneOccurrence && (
                    <Grid templateColumns={!editing ? "1fr 1fr" : "1fr"} gap="4">
                      <Field.Root {...field("repeatFrequency")}>
                        <Field.Label>{t("eventForm.repeat.label")}</Field.Label>
                        <NativeSelect.Root>
                          <NativeSelect.Field
                            value={repeat.frequency}
                            onChange={(e) =>
                              setValues((current) =>
                                withFrequency(
                                  current,
                                  e.target.value as RepeatFormValues["frequency"],
                                ),
                              )
                            }
                          >
                            {(["none", ...FREQUENCIES] as const).map((frequency) => (
                              <option key={frequency} value={frequency}>
                                {t(`eventForm.repeat.${frequency}`)}
                              </option>
                            ))}
                          </NativeSelect.Field>
                          <NativeSelect.Indicator />
                        </NativeSelect.Root>
                        {error("repeatFrequency")}
                      </Field.Root>
                      {!editing && (
                        <RemindersField
                          value={reminders}
                          onChange={setReminders}
                          isAllDay={values.isAllDay}
                          disabled={pending}
                        />
                      )}
                    </Grid>
                  )}

                  {!oneOccurrence && isWeekly && (
                    <Fieldset.Root invalid={Boolean(fieldErrors.repeatWeekdays)}>
                      <Fieldset.Legend>{t("eventForm.repeat.weekdays")}</Fieldset.Legend>
                      <Flex wrap="wrap" columnGap="4" rowGap="2">
                        {WEEKDAYS.map((day) => (
                          <Checkbox.Root
                            key={day}
                            checked={repeat.weekdays.includes(day)}
                            onCheckedChange={(details) =>
                              setValues((current) =>
                                withWeekday(current, day, details.checked === true),
                              )
                            }
                          >
                            <Checkbox.HiddenInput />
                            <Checkbox.Control />
                            <Checkbox.Label>{t(`weekdays.${day}`)}</Checkbox.Label>
                          </Checkbox.Root>
                        ))}
                      </Flex>
                      {fieldErrors.repeatWeekdays && (
                        <Fieldset.ErrorText>{fieldErrors.repeatWeekdays}</Fieldset.ErrorText>
                      )}
                    </Fieldset.Root>
                  )}

                  {!oneOccurrence && repeat.frequency !== "none" && (
                    <Grid templateColumns={repeat.end === "never" ? "1fr" : "1fr 1fr"} gap="4">
                      <Field.Root>
                        <Field.Label>{t("eventForm.repeat.end")}</Field.Label>
                        <NativeSelect.Root>
                          <NativeSelect.Field
                            value={repeat.end}
                            onChange={(e) =>
                              setValues((current) =>
                                withRepeatEnd(current, e.target.value as RepeatFormValues["end"]),
                              )
                            }
                          >
                            {(["never", "until", "count"] as const).map((end) => (
                              <option key={end} value={end}>
                                {t(`eventForm.repeat.${end}`)}
                              </option>
                            ))}
                          </NativeSelect.Field>
                          <NativeSelect.Indicator />
                        </NativeSelect.Root>
                      </Field.Root>
                      {repeat.end === "until" && (
                        <Field.Root required {...field("repeatUntil")}>
                          <Field.Label>{t("eventForm.repeat.untilDate")}</Field.Label>
                          <Input
                            type="date"
                            value={repeat.until}
                            onChange={(e) =>
                              setValues((current) => ({
                                ...current,
                                repeat: { ...current.repeat, until: e.target.value },
                              }))
                            }
                          />
                          {error("repeatUntil")}
                        </Field.Root>
                      )}
                      {repeat.end === "count" && (
                        <Field.Root required {...field("repeatCount")}>
                          <Field.Label>{t("eventForm.repeat.countLabel")}</Field.Label>
                          <Input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={REPEAT_COUNT_MAX}
                            value={repeat.count}
                            onChange={(e) =>
                              setValues((current) => ({
                                ...current,
                                repeat: { ...current.repeat, count: e.target.value },
                              }))
                            }
                          />
                          {error("repeatCount")}
                        </Field.Root>
                      )}
                    </Grid>
                  )}

                  {dropsChanges && (
                    <Alert.Root status="warning">
                      <Alert.Indicator />
                      <Alert.Title>{t("eventForm.dropsChanges")}</Alert.Title>
                    </Alert.Root>
                  )}

                  <Field.Root {...field("location")}>
                    <Field.Label>
                      {t("eventForm.location")}{" "}
                      <Field.RequiredIndicator fallback={t("eventForm.optional")} />
                    </Field.Label>
                    <Input
                      value={values.location}
                      onChange={(e) => set("location", e.target.value)}
                      maxLength={LOCATION_MAX}
                    />
                    {error("location")}
                  </Field.Root>

                  <Field.Root {...field("description")}>
                    <Field.Label>
                      {t("eventForm.description")}{" "}
                      <Field.RequiredIndicator fallback={t("eventForm.optional")} />
                    </Field.Label>
                    <Textarea
                      value={values.description}
                      onChange={(e) => set("description", e.target.value)}
                      maxLength={DESCRIPTION_MAX}
                      rows={3}
                      // On a phone, two lines (with the padding and borders), to leave room
                      // under the buttons.
                      h={{ mdDown: "calc(2lh + 1rem + 2px)" }}
                    />
                    {error("description")}
                  </Field.Root>
                </Stack>
              </form>
            </Dialog.Body>
            {/* On a phone, clear of the bar and the rounded corners at the bottom of an
                iPhone's screen. */}
            <Dialog.Footer px={{ mdDown: "4" }} pb={{ mdDown: "12" }}>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                {t("eventForm.cancel")}
              </Button>
              <Button
                type="submit"
                form="event-form"
                loading={pending}
                loadingText={t("common.saving")}
              >
                {t("common.save")}
              </Button>
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" aria-label={t("eventForm.close")} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
