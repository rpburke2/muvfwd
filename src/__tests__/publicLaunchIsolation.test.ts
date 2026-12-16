import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  ADMIN_FEATURES_ENABLED,
  AUTH_ENABLED,
  EMPLOYER_FEATURES_ENABLED,
  areAnyAccountFeaturesEnabled,
  isAdminFeaturesEnabled,
  isAuthEnabled,
  isEmployerFeaturesEnabled,
} from "../config/features.js";

function readSource(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

const appSource = readSource("../App.tsx");
const mainSource = readSource("../main.tsx");
const routerSource = readSource("../AppRouter.tsx");
const accountRouterSource = readSource("../account/AccountAppRouter.tsx");
const accountControlsSource = readSource("../account/AccountControls.tsx");

test("all account-related feature flags are off for public launch", () => {
  assert.equal(AUTH_ENABLED, false);
  assert.equal(EMPLOYER_FEATURES_ENABLED, false);
  assert.equal(ADMIN_FEATURES_ENABLED, false);
  assert.equal(isAuthEnabled(), false);
  assert.equal(isEmployerFeaturesEnabled(), false);
  assert.equal(isAdminFeaturesEnabled(), false);
  assert.equal(areAnyAccountFeaturesEnabled(), false);
});

test("the public entry point never statically imports account services", () => {
  assert.match(mainSource, /import AppRouter from "\.\/AppRouter"/);
  assert.doesNotMatch(appSource, /from\s+["']\.\/lib\/supabase["']/);
  assert.doesNotMatch(appSource, /from\s+["']\.\/account\/AccountControls["']/);
  assert.doesNotMatch(appSource, /from\s+["']\.\/account\/AccountAppRouter["']/);
  assert.doesNotMatch(appSource, /from\s+["']@supabase\//);
  assert.doesNotMatch(mainSource, /supabase/i);
});

test("account UI and routers are lazy-loaded behind feature guards", () => {
  assert.match(
    routerSource,
    /lazy\(\(\) => import\("\.\/account\/AccountAppRouter"\)\)/,
  );
  assert.doesNotMatch(routerSource, /from\s+["']\.\/account\/AccountAppRouter["']/);
  assert.doesNotMatch(routerSource, /from\s+["']\.\/lib\/supabase["']/);
  assert.doesNotMatch(routerSource, /from\s+["']\.\/EmployerOnboarding["']/);
  assert.doesNotMatch(routerSource, /from\s+["']\.\/AdminDashboard["']/);

  assert.match(appSource, /import\("\.\/account\/AccountControls"\)/);
  assert.match(appSource, /AUTH_ENABLED/);
});

test("account, employer, and admin routes are gated or unavailable", () => {
  for (const path of [
    "/forgot-password",
    "/auth/callback",
    "/app",
    "/signup/employer/company",
    "/employer",
    "/admin",
  ]) {
    assert.match(routerSource, new RegExp(`path="${path}"`));
  }

  assert.match(
    routerSource,
    /path="\/forgot-password"[\s\S]*?authEnabled \? renderAccountApp\(\) : <AccountFeatureUnavailable \/>/,
  );
  assert.match(
    routerSource,
    /path="\/signup\/employer\/company"[\s\S]*?employerEnabled \? renderAccountApp\(\) : <AccountFeatureUnavailable \/>/,
  );
  assert.match(
    routerSource,
    /path="\/admin"[\s\S]*?adminEnabled \? renderAccountApp\(\) : <AccountFeatureUnavailable \/>/,
  );
});

test("existing account, employer, and admin implementation is preserved", () => {
  assert.match(accountRouterSource, /supabase\.auth\.resetPasswordForEmail/);
  assert.match(accountRouterSource, /supabase\.auth\.updateUser/);
  assert.match(accountRouterSource, /supabase\.auth\.signOut/);
  assert.match(accountRouterSource, /EmployerCompanySetupPage/);
  assert.match(accountRouterSource, /AdminDashboard/);
  assert.match(accountRouterSource, /JobSeekerProfilePage/);

  assert.match(accountControlsSource, /signInWithPassword/);
  assert.match(accountControlsSource, /supabase\.auth\.signUp/);
  assert.match(accountControlsSource, /supabase\.auth\.resend/);
  assert.match(accountControlsSource, /export function AccountMenu/);
  assert.match(accountControlsSource, /export function AuthModal/);

  assert.match(readSource("../EmployerOnboarding.tsx"), /create_employer_company/);
  assert.match(readSource("../AdminDashboard.tsx"), /is_platform_admin/);
  assert.match(readSource("../lib/supabase.ts"), /createClient/);
});
