/** Donor portal addresses, shared by server and browser code. */

/** The donor sign-in page: the same screen as staff sign-in, flipped to its donor side. */
export const DONOR_LOGIN_URL = "/login?as=donor";
export const STAFF_LOGIN_URL = "/login";
export const DONOR_HOME_URL = "/my";
export const DONOR_NEW_DONATION_URL = "/my/donations/new";
export const DONOR_REGISTER_URL = "/donor/register";
export const DONOR_FORGOT_URL = "/donor/forgot-password";

export const donorDonationUrl = (id: string) => `${DONOR_HOME_URL}/donations/${encodeURIComponent(id)}`;

/** Whether an auth-screen address belongs to the donor side (decides which way the page is flipped). */
export function isDonorAuthPath(pathname: string, as: string | null): boolean {
  return pathname.startsWith("/donor/") || (pathname === "/login" && as === "donor");
}
