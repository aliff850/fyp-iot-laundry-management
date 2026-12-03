import { describe, expect, it, vi } from "vitest";
import { runSignOutWithCleanup } from "@/components/auth/useSignOutAction";

describe("SignOut transition handling", () => {
  it("dispatches server action synchronously inside startTransition after async push cleanup", async () => {
    const events: string[] = [];
    let transitionDepth = 0;

    await runSignOutWithCleanup(
      async () => {
        await Promise.resolve();
        events.push("cleanup_done");
      },
      () => {
        events.push("storage_cleared");
      },
      (callback) => {
        transitionDepth += 1;
        try {
          callback();
        } finally {
          transitionDepth -= 1;
        }
      },
      () => {
        events.push(`dispatch_in_transition:${transitionDepth}`);
      },
    );

    expect(events).toEqual([
      "storage_cleared",
      "cleanup_done",
      "dispatch_in_transition:1",
    ]);
  });

  it("still dispatches server action inside startTransition if push cleanup rejects", async () => {
    const dispatchedInTransition: boolean[] = [];

    await expect(
      runSignOutWithCleanup(
        async () => {
          throw new Error("Push cleanup failed");
        },
        () => {},
        (callback) => {
          dispatchedInTransition.push(true);
          callback();
        },
        vi.fn(),
      ),
    ).rejects.toThrow("Push cleanup failed");

    expect(dispatchedInTransition).toEqual([true]);
  });
});
