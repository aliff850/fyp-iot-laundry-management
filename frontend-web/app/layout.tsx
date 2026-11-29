import type { Metadata } from "next";
import "./globals.css";
import { SessionCleanup } from "@/components/auth/SessionCleanup";
import { ActionToastProvider } from "@/components/workspace/common/ActionToastContext";

export const metadata: Metadata = {
  applicationName: "SpinSense Operator",
  title: { default: "SpinSense Operator", template: "SpinSense Operator | %s" },
  description: "Laundry operations, fuel monitoring and incident response for your team.",
  referrer: "strict-origin-when-cross-origin",
  appleWebApp: {
    capable: true,
    title: "SpinSense Operator",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [{ url: "/branding/spinsense.svg", type: "image/svg+xml" }],
    shortcut: "/branding/spinsense.svg",
    apple: "/branding/apple-touch-icon.png",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full scheme-dark">
      <body className="relative min-h-screen bg-canvas font-sans text-sm leading-normal text-ink antialiased">
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
        >
          <div
            className="absolute inset-0 bg-cover bg-center bg-no-repeat"
            style={{ backgroundImage: "url('/branding/BG.png')" }}
          />
          <div className="absolute inset-0 bg-black/70" />
        </div>
        <SessionCleanup />
        <ActionToastProvider>{children}</ActionToastProvider>
      </body>
    </html>
  );
}
