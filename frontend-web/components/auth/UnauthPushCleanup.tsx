"use client";

import { useEffect } from "react";
import { clearWorkspaceNotificationsStorage } from "@/components/workspace/notifications/notificationLogic";
import { unsubscribeBrowserPush } from "@/components/workspace/notifications/pushClient";

/** Clear cached notification state and browser push subscription on unauthenticated or revoked views. */
export function UnauthPushCleanup() {
  useEffect(() => {
    try {
      clearWorkspaceNotificationsStorage();
      void unsubscribeBrowserPush();
    } catch {
      // Blocked browser storage cannot preserve protected state.
    }
  }, []);
  return null;
}
