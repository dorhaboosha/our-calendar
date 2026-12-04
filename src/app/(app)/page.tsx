import { Box, Heading, Skeleton } from "@chakra-ui/react";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { CalendarView } from "@/components/calendar/calendar-view";
import { appConfig } from "@/config/app.config";
import { requireUser } from "@/modules/auth/current-user";
import { SHARED_OWNER } from "@/modules/events/validation";
import { getSharedColor, listCalendarUsers } from "@/modules/users/users";

// The page itself reads no data, so it renders at once on navigation; data parts
// stream in behind their own Suspense boundaries.
export default function HomePage() {
  const t = useTranslations();

  return (
    // On a phone the calendar fills what is left of the screen below the header, so only
    // the calendar scrolls, not the page too. On a very low screen the page still does.
    <Box
      as="main"
      flex="1 0 {sizes.lg}"
      position="relative"
      w="full"
      maxW="6xl"
      mx="auto"
      px={{ md: "6" }}
      py={{ md: "6" }}
    >
      <Box position={{ base: "absolute", md: "static" }} inset="0" p={{ base: "3", md: "0" }}>
        <Heading size="2xl" srOnly>
          {t("home.title")}
        </Heading>
        {/* The owner filter chips above the calendar double as its color legend. */}
        <Suspense fallback={<Skeleton h={{ base: "full", md: "xl" }} />}>
          <Calendar />
        </Suspense>
      </Box>
    </Box>
  );
}

/** The calendar, with each owner's current color and the category labels. */
async function Calendar() {
  const t = await getTranslations();
  const user = await requireUser();
  const [users, sharedColor] = await Promise.all([listCalendarUsers(), getSharedColor()]);
  const ownerColors: Record<string, string> = {
    ...Object.fromEntries(users.map((user) => [user.configKey, user.color])),
    [SHARED_OWNER]: sharedColor,
  };
  const categoryLabels = Object.fromEntries(
    appConfig.categories.map((category) => [category.key, t(`categories.${category.key}`)]),
  );
  return (
    <CalendarView
      ownerColors={ownerColors}
      categoryLabels={categoryLabels}
      goToDateLabel={t("home.goToDate")}
      newEventLabel={t("eventForm.newEvent")}
      currentUserKey={user.configKey}
    />
  );
}
