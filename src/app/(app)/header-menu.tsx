"use client";

import { Box, IconButton, Menu, Portal } from "@chakra-ui/react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";
import { useSignOut } from "./sign-out-button";

type Props = {
  label: string;
  /** Who is signed in, and their color. */
  signedInAs: string;
  color: string;
  links: { href: string; label: string }[];
  signOutLabel: string;
};

/** The header's menu on a phone: what the wide header shows in full. */
export function HeaderMenu({ label, signedInAs, color, links, signOutLabel }: Props) {
  const pathname = usePathname();
  const { signOut, pending } = useSignOut();

  return (
    <Menu.Root positioning={{ placement: "bottom-end" }} lazyMount unmountOnExit>
      <Menu.Trigger asChild>
        <IconButton aria-label={label} variant="ghost" size="sm">
          <MenuIcon />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="12rem">
            <Menu.ItemGroup>
              <Menu.ItemGroupLabel display="flex" alignItems="center" gap="2" fontSize="md">
                <Box w="3" h="3" borderRadius="full" bg={color} aria-hidden />
                {signedInAs}
              </Menu.ItemGroupLabel>
              <Menu.Separator />
              {links.map((link) => {
                const current = pathname === link.href;
                return (
                  <Menu.Item key={link.href} value={link.href} asChild minH="11" fontSize="md">
                    <NextLink
                      href={link.href}
                      aria-current={current ? "page" : undefined}
                      style={{ fontWeight: current ? 600 : undefined }}
                    >
                      {link.label}
                    </NextLink>
                  </Menu.Item>
                );
              })}
              {/* Stays open meanwhile: if it fails, it can be tried again. */}
              <Menu.Item
                value="sign-out"
                minH="11"
                fontSize="md"
                closeOnSelect={false}
                disabled={pending}
                onSelect={signOut}
              >
                {signOutLabel}
              </Menu.Item>
            </Menu.ItemGroup>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

function MenuIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      focusable="false"
      aria-hidden
    >
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}
