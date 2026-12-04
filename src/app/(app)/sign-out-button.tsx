"use client";

import { Button } from "@chakra-ui/react";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Signing out, for the button and the phone menu. */
export function useSignOut() {
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    // On failure stay put, so the button can be tried again: going to /login while the
    // session is still valid would only bounce back, looking signed out when it isn't.
    let signedOut = false;
    try {
      signedOut = !(await authClient.signOut()).error;
    } catch {}
    if (!signedOut) {
      setPending(false);
      return;
    }
    // A full page load, not a client navigation: it drops everything the signed-in
    // pages kept in memory (Next.js keeps visited pages mounted in the background,
    // and the calendar would keep asking for events without a session).
    window.location.replace("/login");
  }

  return { signOut, pending };
}

export function SignOutButton({ label }: { label: string }) {
  const { signOut, pending } = useSignOut();

  return (
    <Button onClick={signOut} loading={pending} variant="outline" size="sm">
      {label}
    </Button>
  );
}
