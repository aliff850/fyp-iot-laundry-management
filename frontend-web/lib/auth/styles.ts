import { buttonClasses } from "@/components/ui/Button";
import { inputClasses } from "@/components/ui/Input";

export const primaryButton = buttonClasses({ variant: "primary", size: "md" });

export const secondaryButton = buttonClasses({ variant: "secondary", size: "md" });

export const textLink =
  "inline-flex min-h-11 sm:min-h-9 items-center gap-2 rounded-lg text-sm text-muted underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";

export const inputClass = inputClasses({ size: "md" });
