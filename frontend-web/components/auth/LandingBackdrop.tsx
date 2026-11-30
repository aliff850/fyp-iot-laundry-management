import Image from "next/image";

/** Shared full-bleed commercial laundry photography backdrop with black/80 scrim. */
export function LandingBackdrop() {
  return (
    <>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-20">
        <Image
          src="/branding/landing_BG.png"
          alt=""
          fill
          priority
          unoptimized
          sizes="100vw"
          className="object-cover object-center"
        />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-black/80"
      />
    </>
  );
}
