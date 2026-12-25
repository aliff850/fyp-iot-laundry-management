import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { SessionCleanup } from "@/components/auth/SessionCleanup";
import { ActionToastProvider } from "@/components/workspace/common/ActionToastContext";
import { PwaLaunchScreen } from "@/components/workspace/common/PwaLaunchScreen";
import { ThemeProvider } from "@/components/workspace/common/ThemeProvider";
import {
  normalizeAppTheme,
  THEME_COOKIE_NAME,
  THEME_STORAGE_KEY,
} from "@/lib/theme";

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

const THEME_INIT_SCRIPT = `(function(){try{var k="${THEME_STORAGE_KEY}";var s=window.localStorage.getItem(k);if(s==="dark"||s==="light"){document.documentElement.dataset.theme=s;return;}var m=document.cookie.match(/(?:^|;\\s*)${THEME_COOKIE_NAME}=(dark|light)/);if(m){document.documentElement.dataset.theme=m[1];return;}}catch(e){}document.documentElement.dataset.theme="light";})();`;

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const cookieStore = await cookies();
  const initialTheme = normalizeAppTheme(cookieStore.get(THEME_COOKIE_NAME)?.value);

  return (
    <html lang="en" data-theme={initialTheme} className="h-full" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="relative min-h-screen bg-canvas font-sans text-sm leading-normal text-ink antialiased">
        <ThemeProvider initialTheme={initialTheme}>
          <PwaLaunchScreen />
          <SessionCleanup />
          <ActionToastProvider>{children}</ActionToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
