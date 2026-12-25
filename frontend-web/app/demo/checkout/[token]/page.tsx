import type { Metadata } from "next";
import { PublicDemoCheckoutClient } from "@/components/demo/PublicDemoCheckoutClient";
import { getPublicDemoCheckout } from "@/lib/demo-checkout";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Demo Checkout",
  referrer: "no-referrer",
};

interface DemoCheckoutPageProps {
  params: Promise<{ token: string }>;
}

export default async function PublicDemoCheckoutPage({
  params,
}: DemoCheckoutPageProps) {
  const { token } = await params;
  const result = await getPublicDemoCheckout(token);

  if (result.kind === "ready") {
    return (
      <div data-theme="light" className="min-h-screen bg-canvas text-ink">
        <PublicDemoCheckoutClient
          token={token}
          initialCheckout={result.checkout}
        />
      </div>
    );
  }

  const isNotFound = result.kind === "not_found";

  return (
    <main
      data-theme="light"
      className="flex min-h-screen w-full items-center justify-center bg-canvas px-4 py-6 text-ink"
    >
      <section className="w-full max-w-md space-y-4 rounded-xl border border-line bg-surface p-6 text-center">
        <h1 className="text-lg font-extrabold tracking-tight text-ink">
          {isNotFound ? "Checkout Not Found" : "Checkout Unavailable"}
        </h1>
        <p className="text-sm text-muted">
          {isNotFound
            ? "This QR checkout session does not exist or has been removed. Select a program on the machine terminal to generate a new code."
            : result.message}
        </p>
      </section>
    </main>
  );
}
