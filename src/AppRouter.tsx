import { lazy, Suspense } from "react";
import { Link, Route, Routes } from "react-router-dom";

import HomePage from "./App";
import "./Auth.css";
import {
  areAnyAccountFeaturesEnabled,
  isAdminFeaturesEnabled,
  isAuthEnabled,
  isEmployerFeaturesEnabled,
} from "./config/features";

// Account features live in their own chunk. It is only requested when a
// corresponding feature flag is enabled and its route is visited.
const AccountAppRouter = lazy(() => import("./account/AccountAppRouter"));

const authEnabled = isAuthEnabled();
const employerEnabled = isEmployerFeaturesEnabled();
const adminEnabled = isAdminFeaturesEnabled();
const anyAccountFeaturesEnabled = areAnyAccountFeaturesEnabled();

function UnavailablePage({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <main className="auth-shell" data-theme="light">
      <header className="auth-header">
        <Link to="/" className="auth-wordmark" aria-label="MuvFwd home">
          muv<span>fwd</span><b>.</b>
        </Link>
      </header>

      <section className="auth-content">
        <div className="auth-heading">
          <span className="auth-eyebrow">
            <span className="auth-eyebrow-dot" />
            {eyebrow}
          </span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>

        <div className="auth-placeholder-panel">
          <Link to="/" className="auth-secondary-link">
            ← Return to job discovery
          </Link>
        </div>
      </section>

      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} MuvFwd</span>
        <span>YOUR NEXT MOVE STARTS SOMEWHERE.</span>
      </footer>
    </main>
  );
}

function AccountFeatureUnavailable() {
  return (
    <UnavailablePage
      eyebrow="COMING SOON"
      title="This feature isn't available yet."
      description="Accounts and employer tools are still being built. You can keep exploring jobs without an account."
    />
  );
}

function renderAccountApp() {
  return (
    <Suspense fallback={null}>
      <AccountAppRouter />
    </Suspense>
  );
}

function AppRouter() {
  return (
    <Routes>
      {/* Public job discovery */}
      <Route path="/" element={<HomePage />} />

      {/* Legacy auth URLs open the public account placeholder (or the real
          modal when AUTH_ENABLED is turned back on). */}
      <Route path="/login" element={<HomePage />} />
      <Route path="/signup" element={<HomePage />} />
      <Route path="/signup/job-seeker" element={<HomePage />} />
      <Route path="/signup/employer" element={<HomePage />} />

      {/* Account, employer, and admin routes are gated by feature flags. */}
      <Route
        path="/forgot-password"
        element={authEnabled ? renderAccountApp() : <AccountFeatureUnavailable />}
      />
      <Route
        path="/auth/callback"
        element={authEnabled ? renderAccountApp() : <AccountFeatureUnavailable />}
      />
      <Route
        path="/app"
        element={authEnabled ? renderAccountApp() : <AccountFeatureUnavailable />}
      />
      <Route
        path="/signup/employer/company"
        element={
          employerEnabled ? renderAccountApp() : <AccountFeatureUnavailable />
        }
      />
      <Route
        path="/employer"
        element={
          employerEnabled ? renderAccountApp() : <AccountFeatureUnavailable />
        }
      />
      <Route
        path="/admin"
        element={adminEnabled ? renderAccountApp() : <AccountFeatureUnavailable />}
      />

      {/* Unknown routes: keep the existing 404 layout when account tooling is
          enabled, otherwise show the simple public launch page. */}
      <Route
        path="*"
        element={
          anyAccountFeaturesEnabled ? (
            renderAccountApp()
          ) : (
            <UnavailablePage
              eyebrow="404"
              title="Page not found."
              description="We couldn't find the page you're looking for."
            />
          )
        }
      />
    </Routes>
  );
}

export default AppRouter;
