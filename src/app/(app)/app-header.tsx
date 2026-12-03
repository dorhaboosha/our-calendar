import { Box, HStack, Heading, Link, Text } from "@chakra-ui/react";
import NextLink from "next/link";
import { getTranslations } from "next-intl/server";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { HeaderMenu } from "./header-menu";
import { NavLinks } from "./nav-links";
import { SignOutButton } from "./sign-out-button";

type Props = {
  displayName: string;
  color: string;
  /** The user's Google export waits for them (access revoked, or calendar deleted). */
  exportNeedsAction: boolean;
  /** How many notifications the user hasn't read yet. */
  unreadNotifications: number;
};

export async function AppHeader({
  displayName,
  color,
  exportNeedsAction,
  unreadNotifications,
}: Props) {
  const t = await getTranslations();
  const links = [
    { href: "/", label: t("header.home") },
    { href: "/settings", label: t("header.settings") },
  ];
  const signedInAs = t("header.signedInAs", { name: displayName });
  const exportLink = exportNeedsAction && (
    <Link asChild color="fg.error" fontWeight="medium">
      <NextLink href="/settings#google-export">{t("header.exportNeedsAction")}</NextLink>
    </Link>
  );

  // On a phone: one row that stays at the top, with a menu for the rest. It needs its own
  // solid background: an iPhone then paints the status bar's area in that color, instead
  // of blurring what scrolls under it.
  return (
    <Box
      as="header"
      borderBottomWidth="1px"
      px={{ base: "4", md: "6" }}
      py={{ base: "1", md: "3" }}
      position={{ base: "sticky", md: "static" }}
      top="0"
      zIndex="docked"
      bg="bg"
    >
      <HStack justify="space-between" maxW="6xl" mx="auto" columnGap="4" rowGap="0" wrap="wrap">
        <HStack gap="6">
          <Link asChild color="fg" gap="2" _hover={{ textDecoration: "none" }}>
            <NextLink href="/">
              {/* The logo, next to the name that says it (spec 8.1). */}
              {/* eslint-disable-next-line @next/next/no-img-element -- a small SVG, nothing to optimize */}
              <img src="/logo.svg" alt="" width={28} height={28} />
              <Heading size="lg">{t("app.name")}</Heading>
            </NextLink>
          </Link>
          <Box hideBelow="md">
            <NavLinks label={t("header.nav")} links={links} />
          </Box>
        </HStack>
        <HStack gap={{ base: "1", md: "3" }}>
          {exportLink && <Box hideBelow="md">{exportLink}</Box>}
          <HStack gap="2" hideBelow="md">
            <Box w="3" h="3" borderRadius="full" bg={color} aria-hidden />
            <Text>{signedInAs}</Text>
          </HStack>
          <NotificationBell initialUnread={unreadNotifications} />
          <Box hideBelow="md">
            <SignOutButton label={t("header.signOut")} />
          </Box>
          <Box hideFrom="md">
            <HeaderMenu
              label={t("header.menu")}
              signedInAs={signedInAs}
              color={color}
              links={links}
              signOutLabel={t("header.signOut")}
            />
          </Box>
        </HStack>
        {exportLink && (
          <Box hideFrom="md" w="full">
            {exportLink}
          </Box>
        )}
      </HStack>
    </Box>
  );
}
