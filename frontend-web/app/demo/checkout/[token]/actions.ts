"use server";

import {
  confirmPublicDemoCheckoutApi,
  getPublicDemoCheckout,
  type DemoCheckoutConfirmResult,
  type DemoCheckoutLoadResult,
} from "@/lib/demo-checkout";

export async function fetchPublicDemoCheckoutAction(
  token: string,
): Promise<DemoCheckoutLoadResult> {
  return getPublicDemoCheckout(token);
}

export async function confirmPublicDemoCheckoutAction(
  token: string,
): Promise<DemoCheckoutConfirmResult> {
  return confirmPublicDemoCheckoutApi(token);
}
