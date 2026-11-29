import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SpinSense Operator",
    short_name: "SpinSense Operator",
    description: "Organization-isolated laundry operations and LPG safety console",
    start_url: "/branches",
    scope: "/",
    display: "standalone",
    background_color: "#171719",
    theme_color: "#14243a",
    icons: [
      {
        src: "/branding/icon-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/branding/icon-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/branding/PWA_LOGO.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
