export type BranchCreateFieldKey =
  | "name"
  | "address"
  | "city"
  | "region"
  | "postal_code"
  | "contact_phone"
  | "open_time"
  | "close_time"
  | "opening_hours"
  | "location"
  | "primary_manager_user_id";

export type BranchCreateFieldErrors = Partial<Record<BranchCreateFieldKey, string>>;

export const BRANCH_CREATE_FIELD_LABELS: Record<BranchCreateFieldKey, string> = {
  name: "Branch name",
  address: "Street address",
  city: "City",
  region: "State or region",
  postal_code: "Postal code",
  contact_phone: "Contact phone",
  open_time: "Opening time",
  close_time: "Closing time",
  opening_hours: "Opening hours",
  location: "Branch map location",
  primary_manager_user_id: "Manager",
};

export const BRANCH_CREATE_FIELD_ORDER: readonly BranchCreateFieldKey[] = [
  "name",
  "address",
  "city",
  "region",
  "postal_code",
  "contact_phone",
  "open_time",
  "close_time",
  "opening_hours",
  "location",
  "primary_manager_user_id",
];

export const BRANCH_PHONE_PATTERN = /^[+()0-9 .-]+$/;
export const BRANCH_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BranchCreateStep0Input {
  name: string;
  address: string;
  city: string;
  region: string;
  postal_code: string;
  contact_phone: string;
  opening_hours: string;
  is24Hours?: boolean;
  openTime?: string;
  closeTime?: string;
  latitude: string;
  longitude: string;
}

const REQUIRED_TEXT_RULES: readonly {
  key: "name" | "address" | "city" | "region" | "postal_code";
  label: string;
  maxLength: number;
}[] = [
  { key: "name", label: "Branch name", maxLength: 120 },
  { key: "address", label: "Street address", maxLength: 240 },
  { key: "city", label: "City", maxLength: 100 },
  { key: "region", label: "State or region", maxLength: 100 },
  { key: "postal_code", label: "Postal code", maxLength: 20 },
];

export function validateBranchCreateStep0(
  input: BranchCreateStep0Input,
): BranchCreateFieldErrors {
  const errors: BranchCreateFieldErrors = {};

  for (const rule of REQUIRED_TEXT_RULES) {
    const trimmed = input[rule.key].trim();
    if (!trimmed) {
      errors[rule.key] = `${rule.label} is required.`;
    } else if (trimmed.length > rule.maxLength) {
      errors[rule.key] = `${rule.label} cannot exceed ${rule.maxLength} characters.`;
    }
  }

  const phone = input.contact_phone.trim();
  if (!phone) {
    errors.contact_phone = "Contact phone is required.";
  } else if (phone.length < 7 || phone.length > 32 || !BRANCH_PHONE_PATTERN.test(phone)) {
    errors.contact_phone =
      "Enter a valid contact phone number (7 to 32 digits; symbols + ( ) - . allowed).";
  }

  const openingHours = input.opening_hours.trim();
  if (input.is24Hours === false) {
    const open = (input.openTime ?? "").trim();
    const close = (input.closeTime ?? "").trim();
    if (!open) {
      errors.open_time = "Opening time is required.";
    }
    if (!close) {
      errors.close_time = "Closing time is required.";
    }
    if (!errors.open_time && !errors.close_time && openingHours.length > 200) {
      errors.opening_hours = "Opening hours cannot exceed 200 characters.";
    }
  } else if (input.is24Hours === true) {
    if (!openingHours) {
      errors.opening_hours = "Opening hours is required.";
    } else if (openingHours.length > 200) {
      errors.opening_hours = "Opening hours cannot exceed 200 characters.";
    }
  } else {
    // Server FormData path where only combined opening_hours string is posted
    if (!openingHours) {
      errors.opening_hours = "Opening hours is required.";
    } else if (openingHours !== "24 Hours" && openingHours.includes("-")) {
      const [rawOpen = "", rawClose = ""] = openingHours.split("-").map((s) => s.trim());
      if (!rawOpen) errors.open_time = "Opening time is required.";
      if (!rawClose) errors.close_time = "Closing time is required.";
    } else if (openingHours.length > 200) {
      errors.opening_hours = "Opening hours cannot exceed 200 characters.";
    }
  }

  const latRaw = input.latitude.trim();
  const lngRaw = input.longitude.trim();
  if (Boolean(latRaw) !== Boolean(lngRaw)) {
    errors.location = "Pin both coordinates on the map, or clear the partial coordinate.";
  } else if (latRaw && lngRaw) {
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      errors.location = "Map coordinates are outside the valid range.";
    }
  }

  return errors;
}

export function validateBranchCreateStep1(
  primaryManagerUserId: string,
  { requireUuid = false }: { requireUuid?: boolean } = {},
): BranchCreateFieldErrors {
  const trimmed = primaryManagerUserId.trim();
  if (!trimmed) {
    return {
      primary_manager_user_id: "Select an eligible primary manager for this branch.",
    };
  }
  if (requireUuid && !BRANCH_UUID_PATTERN.test(trimmed)) {
    return {
      primary_manager_user_id: "The selected manager is invalid.",
    };
  }
  return {};
}

export function validateBranchCreateSingleField(
  key: BranchCreateFieldKey,
  step0Input: BranchCreateStep0Input,
  primaryManagerUserId: string,
): string | undefined {
  if (key === "primary_manager_user_id") {
    return validateBranchCreateStep1(primaryManagerUserId).primary_manager_user_id;
  }
  return validateBranchCreateStep0(step0Input)[key];
}

export function summarizeMissedFieldLabels(fieldErrors: BranchCreateFieldErrors): string[] {
  const labels: string[] = [];
  for (const key of BRANCH_CREATE_FIELD_ORDER) {
    if (fieldErrors[key]) {
      labels.push(BRANCH_CREATE_FIELD_LABELS[key]);
    }
  }
  return labels;
}

export function isStep0FieldError(key: BranchCreateFieldKey): boolean {
  return key !== "primary_manager_user_id";
}
