import { Box, Center, Spinner } from "@chakra-ui/react";
import { getTranslations } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { ConnectionNotice } from "@/components/connection/connection-notice";
import { requireUser } from "@/modules/auth/current-user";
import { exportNeedsAction } from "@/modules/google-export/connection";
import { exportWhenDue } from "@/modules/google-export/trigger";
import { countUnread } from "@/modules/notifications/notifications";
import { remindersWhenDue } from "@/modules/reminders/wake";
import { AppHeader } from "./app-header";

// Every page in the (app) group requires a signed-in user.
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <Center minH="100vh">
          <Spinner size="lg" />
        </Center>
      }
    >
      <SignedIn>{children}</SignedIn>
    </Suspense>
  );
}

// Reads the session (request-time data), so it renders behind the Suspense boundary.
// Children render only after the check passes; without a session requireUser redirects.
async function SignedIn({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const [exportNeedsAttention, unreadNotifications, t] = await Promise.all([
    exportNeedsAction(user.id),
    countUnread(user.id),
    getTranslations("connection"),
  ]);
  // Export retries that came due run when someone uses the app (and every 30 minutes);
  // so do reminders, in case a wake from QStash was lost.
  exportWhenDue();
  remindersWhenDue();
  return (
    // On a phone a column, so the calendar can fill what is left of the screen (page.tsx).
    <Box
      minH={{ base: "100dvh", md: "100vh" }}
      display={{ base: "flex", md: "block" }}
      flexDirection="column"
    >
      <AppHeader
        displayName={user.displayName}
        color={user.color}
        exportNeedsAction={exportNeedsAttention}
        unreadNotifications={unreadNotifications}
      />
      <ConnectionNotice text={t("notice")} />
      {children}
    </Box>
  );
}
