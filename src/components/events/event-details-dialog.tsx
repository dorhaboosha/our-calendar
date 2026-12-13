"use client";

import {
  Box,
  Button,
  CloseButton,
  DataList,
  Dialog,
  Grid,
  HStack,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { setMyRemindersAction } from "@/app/(app)/reminder-actions";
import { appConfig, getUserConfig } from "@/config/app.config";
import { describeRepeat, describeWhen, summarizeRepeat } from "@/modules/events/display";
import type { CalendarEvent } from "@/modules/events/events";
import { isLocalDate, toLocal } from "@/modules/events/time";
import { SHARED_OWNER } from "@/modules/events/validation";
import { dialogFromMdUp } from "./dialog-styles";
import { RemindersField, RemindersHelp } from "./reminders-field";

type Props = {
  /** With the signed-in user's own reminders, as the calendar loads them. */
  event: CalendarEvent & { reminders?: number[] };
  /** The event's color in the calendar (its owner's). */
  color: string;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
  /** The user's reminders for the event were saved (for a series: every occurrence). */
  /** For the event with this id (the dialog may have moved on to another meanwhile). */
  onRemindersSaved: (eventId: string, reminders: number[]) => void;
};

/** What clicking an event opens: its details, with "edit" and "delete". */
export function EventDetailsDialog({
  event,
  color,
  onEdit,
  onDelete,
  onClose,
  onRemindersSaved,
}: Props) {
  const t = useTranslations();
  // One's own reminders (spec 4.7), saved at each change: they aren't part of the event,
  // so changing them needs no "edit" and no choice of occurrences.
  const [reminders, setReminders] = useState(event.reminders ?? []);
  const [savingReminders, setSavingReminders] = useState(false);
  const [remindersError, setRemindersError] = useState<string | null>(null);

  async function saveReminders(next: number[]) {
    const before = reminders;
    setReminders(next);
    setSavingReminders(true);
    setRemindersError(null);
    try {
      const result = await setMyRemindersAction(event.id, next);
      if (result.ok) {
        setReminders(result.minutesBefore);
        onRemindersSaved(event.id, result.minutesBefore);
      } else {
        setReminders(before);
        setRemindersError(result.message);
      }
    } catch {
      setReminders(before);
      setRemindersError(t("reminders.saveFailed"));
    } finally {
      setSavingReminders(false);
    }
  }

  const when = describeWhen(event, appConfig.timeZone, appConfig.intlLocale);
  const userName = (key: string) => getUserConfig(key)?.displayName ?? key;
  const owner = event.owner === SHARED_OWNER ? t("common.shared") : userName(event.owner);
  const repeat = event.recurrence && repeatText(event.recurrence);

  // In the occurrence's place in the series (it may have been moved since).
  function repeatText({ rrule, originalStart }: NonNullable<CalendarEvent["recurrence"]>) {
    const seriesIsAllDay = isLocalDate(originalStart);
    const startDate = seriesIsAllDay
      ? originalStart
      : toLocal(new Date(originalStart), appConfig.timeZone).date;
    return describeRepeat(
      summarizeRepeat(rrule, startDate, seriesIsAllDay, appConfig.timeZone, appConfig.intlLocale),
      (key, values) => t(key, values),
      appConfig.intlLocale,
    );
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(details) => !details.open && onClose()}
      // As in the event form: focus leaving doesn't close it, only a click outside or
      // Escape. Opened from the bell's list, focus may still move as the list goes.
      onFocusOutside={(event) => event.preventDefault()}
      size={{ base: "full", md: "md" }}
      placement="center"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content css={dialogFromMdUp}>
            <Dialog.Header>
              <HStack gap="3" align="start">
                {/* The owner's color, as in the calendar; the owner is also written below. */}
                <Box flexShrink="0" w="4" h="4" mt="1.5" borderRadius="sm" bg={color} />
                <Dialog.Title overflowWrap="anywhere">{event.title}</Dialog.Title>
              </HStack>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="5">
                <Stack gap="0.5">
                  <Text fontWeight="medium">{when.dates}</Text>
                  {/* Left to right, as on a clock: right to left would read "11:00–10:00". */}
                  {when.times && (
                    <Text dir="ltr" alignSelf="start">
                      {when.times}
                    </Text>
                  )}
                  {event.isAllDay && <Text color="fg.muted">{t("eventDetails.allDay")}</Text>}
                  {repeat && <Text color="fg.muted">{repeat}</Text>}
                </Stack>

                <DataList.Root orientation="horizontal" gap="3">
                  <DataList.Item>
                    <DataList.ItemLabel>{t("eventDetails.owner")}</DataList.ItemLabel>
                    <DataList.ItemValue>{owner}</DataList.ItemValue>
                  </DataList.Item>
                  <DataList.Item>
                    <DataList.ItemLabel>{t("eventDetails.category")}</DataList.ItemLabel>
                    <DataList.ItemValue>{t(`categories.${event.category}`)}</DataList.ItemValue>
                  </DataList.Item>
                  {event.location && (
                    <DataList.Item>
                      <DataList.ItemLabel>{t("eventDetails.location")}</DataList.ItemLabel>
                      <DataList.ItemValue overflowWrap="anywhere">
                        {event.location}
                      </DataList.ItemValue>
                    </DataList.Item>
                  )}
                  {event.description && (
                    <DataList.Item>
                      <DataList.ItemLabel>{t("eventDetails.description")}</DataList.ItemLabel>
                      <DataList.ItemValue whiteSpace="pre-wrap" overflowWrap="anywhere">
                        {event.description}
                      </DataList.ItemValue>
                    </DataList.Item>
                  )}
                </DataList.Root>

                <Stack gap="2">
                  <Grid templateColumns="1fr" gap="2">
                    <RemindersField
                      value={reminders}
                      onChange={saveReminders}
                      isAllDay={event.isAllDay}
                      disabled={savingReminders}
                      label={t("reminders.mine")}
                    />
                  </Grid>
                  {remindersError ? (
                    <Text fontSize="sm" color="fg.error" role="alert">
                      {remindersError}
                    </Text>
                  ) : (
                    <RemindersHelp isAllDay={event.isAllDay} />
                  )}
                </Stack>

                <Text fontSize="sm" color="fg.muted">
                  {t("eventDetails.createdBy", { name: userName(event.createdBy) })}
                  {/* Every change raises the version, so 1 means never edited. */}
                  {event.version > 1 &&
                    ` · ${t("eventDetails.updatedBy", { name: userName(event.updatedBy) })}`}
                </Text>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" colorPalette="red" onClick={onDelete}>
                {t("eventDetails.delete")}
              </Button>
              <Button onClick={onEdit}>{t("eventDetails.edit")}</Button>
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" aria-label={t("eventDetails.close")} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
