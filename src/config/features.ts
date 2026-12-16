/**
 * Public-launch feature availability.
 *
 * Account-related functionality is kept in the codebase and can be reactivated
 * by flipping these flags. Employer and admin routes also require AUTH_ENABLED
 * because they depend on authenticated sessions.
 */
export const AUTH_ENABLED = false;
export const EMPLOYER_FEATURES_ENABLED = false;
export const ADMIN_FEATURES_ENABLED = false;

export function isAuthEnabled(): boolean {
  return AUTH_ENABLED;
}

export function isEmployerFeaturesEnabled(): boolean {
  return AUTH_ENABLED && EMPLOYER_FEATURES_ENABLED;
}

export function isAdminFeaturesEnabled(): boolean {
  return AUTH_ENABLED && ADMIN_FEATURES_ENABLED;
}

export function areAnyAccountFeaturesEnabled(): boolean {
  return (
    isAuthEnabled() ||
    isEmployerFeaturesEnabled() ||
    isAdminFeaturesEnabled()
  );
}
