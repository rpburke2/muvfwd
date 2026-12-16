/**
 * Pure state and copy for the temporary "coming soon" dialogs.
 *
 * This module deliberately has no React, network, or storage dependencies so
 * the modal contract can be tested without a browser.
 */

export const SAVED_JOBS_TITLE = "Saved jobs are coming.";
export const SAVED_JOBS_MESSAGE =
  "We're still building saved jobs. You'll be able to create an account and " +
  "keep track of opportunities when this feature launches.";
export const ACCOUNT_TITLE = "Accounts are coming soon.";
export const ACCOUNT_MESSAGE =
  "We're still building account access. Registration and login aren't " +
  "available yet.";

export type ComingSoonDialogKind = "saved-jobs" | "account";

export interface ComingSoonState {
  readonly dialog: ComingSoonDialogKind | null;
}

export const CLOSED_COMING_SOON: ComingSoonState = { dialog: null };

export type ComingSoonAction =
  | { readonly type: "open-saved-jobs" }
  | { readonly type: "open-account" }
  | { readonly type: "close" };

export function comingSoonReducer(
  _state: ComingSoonState,
  action: ComingSoonAction,
): ComingSoonState {
  switch (action.type) {
    case "open-saved-jobs":
      return { dialog: "saved-jobs" };
    case "open-account":
      return { dialog: "account" };
    case "close":
      return CLOSED_COMING_SOON;
    default:
      return _state;
  }
}

/**
 * Escape always dismisses the dialog, regardless of which control has focus.
 */
export function dismissComingSoonOnEscape(
  key: string,
  onClose: () => void,
): boolean {
  if (key !== "Escape") return false;

  onClose();
  return true;
}
