import type { Metadata } from "next";
import "./globals.css";
import { SessionCleanup } from "@/components/auth/SessionCleanup";
import { ActionToastProvider } from "@/components/workspace/common/ActionToastContext";
import { PwaLaunchScreen } from "@/components/workspace/common/PwaLaunchScreen";

export const metadata: Metadata = {
  applicationName: "SpinSense Operator",
  title: { default: "SpinSense Operator", template: "SpinSense Operator | %s" },
  description: "Laundry operations, fuel monitoring and incident response for your team.",
  referrer: "strict-origin-when-cross-origin",
  appleWebApp: {
    capable: true,
    title: "SpinSense Operator",
    statusBarStyle: "black-translucent",
    startupImage: ["/branding/apple-startup-1170x2532.png"],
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
        <PwaLaunchScreen />
        <SessionCleanup />
        <ActionToastProvider>{children}</ActionToastProvider>
      </body>
    </html>
  );
}
