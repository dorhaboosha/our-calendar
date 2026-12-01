"use client";

import {
  Box,
  CloseButton,
  IconButton,
  Link,
  Popover,
  Portal,
  Spinner,
  Stack,
  Text,
} from "@chakra-ui/react";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { markNotificationsReadAction } from "@/app/(app)/notification-actions";
import { openEventHref, requestOpenEvent } from "@/components/calendar/open-event";
import { appConfig } from "@/config/app.config";
import { describeNotification } from "@/modules/notifications/display";
import type { NotificationItem, OpenEvent } from "@/modules/notifications/notifications";

type Loaded = { unread: number; notifications: NotificationItem[] };

/**
 * The bell in the header (spec 4.6): how many notifications are unread, and the list.
 * It loads on open and when the app comes back (like the calendar, spec 4.5); opening
 * the list marks what it shows as read. A notification opens its event in the calendar.
 */
export function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const t = useTranslations();
  const format = useFormatter();
  const pathname = usePathname();
  const router = useRouter();
  const [unread, setUnread] = useState(initialUnread);
  const [list, setList] = useState<NotificationItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  // Closing after a notification was chosen leaves focus to the event's details.
  const [restoreFocus, setRestoreFocus] = useState(true);
  const [now, setNow] = useState(() => new Date());
  // Whether the list is open, for a load that ends after a change of it.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const markRead = useCallback(async (loaded: Loaded) => {
    const latest = loaded.notifications[0];
    if (loaded.unread === 0 || !latest) return;
    setUnread(0);
    try {
      await markNotificationsReadAction(latest.at);
    } catch {
      // Not marked: they show as new again next time.
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/notifications", { cache: "no-store" });
      if (!response.ok) throw new Error(`GET /api/notifications: ${response.status}`);
      const loaded = (await response.json()) as Loaded;
      setList(loaded.notifications);
      setUnread(loaded.unread);
      setNow(new Date());
      setFailed(false);
      // Loaded while the list is open: what it now shows is read.
      if (openRef.current) await markRead(loaded);
    } catch {
      setFailed(true);
    }
  }, [markRead]);

  // On return to the app and when back online, like the calendar. No retries: the
  // connection notice already says when the app can't reach the server.
  useEffect(() => {
    const onVisibility = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", load);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", load);
    };
  }, [load]);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setRestoreFocus(true);
      load();
    } else {
      // Read now: no longer shown as new the next time the list opens.
      setList((items) => items?.map((item) => ({ ...item, unread: false })) ?? null);
    }
  }

  // A chosen notification opens its event once the list has closed. Opened at once,
  // the event's window would take the click on the list for a click outside it, and
  // close.
  const chosen = useRef<OpenEvent | null>(null);

  function choose(target: OpenEvent, event: MouseEvent) {
    // A new tab or window (Ctrl, Cmd, Shift, a middle click): the browser's own way.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    chosen.current = target;
    setRestoreFocus(false);
    onOpenChange(false);
  }

  function onExitComplete() {
    const target = chosen.current;
    chosen.current = null;
    if (!target) return;
    // The calendar on screen opens it itself: it reads links only when it opens.
    // Elsewhere, the link goes to the calendar.
    if (pathname === "/") requestOpenEvent(target);
    else router.push(openEventHref(target));
  }

  // The name says what the badge shows, so a voice command or screen reader matches it.
  const label =
    unread > 9
      ? t("notifications.bellMany")
      : unread > 0
        ? t("notifications.bellUnread", { count: unread })
        : t("notifications.bell");

  return (
    <Popover.Root
      open={open}
      onOpenChange={(details) => onOpenChange(details.open)}
      positioning={{ placement: "bottom-end" }}
      restoreFocus={restoreFocus}
      onExitComplete={onExitComplete}
      lazyMount
      unmountOnExit
    >
      <Popover.Trigger asChild>
        <IconButton aria-label={label} variant="ghost" size="sm" position="relative">
          <BellIcon />
          {unread > 0 && (
            <Box
              as="span"
              aria-hidden
              data-testid="notification-count"
              position="absolute"
              top="0.5"
              insetEnd="0.5"
              display="flex"
              alignItems="center"
              justifyContent="center"
              minW="18px"
              h="18px"
              px="1"
              borderRadius="full"
              bg="red.600"
              color="white"
              fontSize="11px"
              fontWeight="bold"
              lineHeight="1"
            >
              {unread > 9 ? "9+" : unread}
            </Box>
          )}
        </IconButton>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="min(24rem, calc(100vw - 2rem))" aria-label={t("notifications.title")}>
            <Popover.Header display="flex" alignItems="center" justifyContent="space-between">
              <Popover.Title fontWeight="semibold">{t("notifications.title")}</Popover.Title>
              <Popover.CloseTrigger asChild position="static">
                <CloseButton size="sm" aria-label={t("notifications.close")} />
              </Popover.CloseTrigger>
            </Popover.Header>
            <Popover.Body maxH="min(28rem, 70vh)" overflowY="auto" px="2" pt="0">
              {list === null ? (
                failed ? (
                  <Text color="fg.error" p="2">
                    {t("notifications.loadFailed")}
                  </Text>
                ) : (
                  <Stack align="center" p="4">
                    <Spinner size="sm" />
                    <Text srOnly>{t("notifications.loading")}</Text>
                  </Stack>
                )
              ) : list.length === 0 ? (
                <Text color="fg.muted" p="2">
                  {t("notifications.empty")}
                </Text>
              ) : (
                <Stack as="ul" gap="1" listStyleType="none" m="0" p="0">
                  {list.map((item) => {
                    const text = describeNotification(item, (key, values) => t(key, values), {
                      timeZone: appConfig.timeZone,
                      locale: appConfig.intlLocale,
                    });
                    const content = (
                      <Stack gap="0.5" w="full" textAlign="start">
                        <Text fontSize="sm" fontWeight="semibold">
                          {text.headline}
                          {item.unread && (
                            <Text as="span" color="fg.error" fontWeight="bold">
                              {` · ${t("notifications.new")}`}
                            </Text>
                          )}
                        </Text>
                        <Text fontWeight="medium" overflowWrap="anywhere">
                          {text.title}
                        </Text>
                        <Text fontSize="sm" color="fg.muted">
                          {text.summary}
                        </Text>
                        <Text fontSize="xs" color="fg.muted">
                          {format.relativeTime(new Date(item.at), now)}
                        </Text>
                      </Stack>
                    );
                    return (
                      <Box
                        as="li"
                        key={item.id}
                        borderRadius="md"
                        bg={item.unread ? "bg.muted" : undefined}
                      >
                        {item.open ? (
                          <Link
                            asChild
                            display="flex"
                            w="full"
                            p="2"
                            borderRadius="md"
                            color="inherit"
                            textDecoration="none"
                            _hover={{ bg: "bg.subtle" }}
                          >
                            <NextLink
                              href={openEventHref(item.open)}
                              onClick={(event) => choose(item.open!, event)}
                            >
                              {content}
                            </NextLink>
                          </Link>
                        ) : (
                          <Box p="2">{content}</Box>
                        )}
                      </Box>
                    );
                  })}
                </Stack>
              )}
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

function BellIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      aria-hidden
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}
