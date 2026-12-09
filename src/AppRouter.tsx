
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { Moon, Sun, Eye, EyeOff } from "lucide-react";
import { supabase } from "./lib/supabase";
import HomePage from "./App";
import "./Auth.css";

type Theme = "light" | "dark";

function getSavedTheme(): Theme {
  try {
    return window.localStorage.getItem("muvfwd-theme") === "dark"
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

function Brand() {
  return (
    <Link to="/" className="auth-wordmark" aria-label="MuvFwd home">
      muv<span>fwd</span><b>.</b>
    </Link>
  );
}

function AuthLayout({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const [theme, setTheme] = useState<Theme>(getSavedTheme);

  function toggleTheme() {
    setTheme((current) => {
      const next = current === "light" ? "dark" : "light";

      try {
        window.localStorage.setItem("muvfwd-theme", next);
      } catch {
        // The page still works if browser storage is unavailable.
      }

      return next;
    });
  }

  return (
    <main className="auth-shell" data-theme={theme}>
      <header className="auth-header">
        <Brand />

        <div className="auth-header-actions">
          <button
            className="auth-theme-toggle"
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
          >
            {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
          </button>

          <Link to="/" className="auth-back-link">
            <span aria-hidden="true">←</span> Back to job discovery
          </Link>
        </div>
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

        {children}
      </section>

      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} MuvFwd</span>
        <span>YOUR NEXT MOVE STARTS SOMEWHERE.</span>
      </footer>
    </main>
  );
}

function SignupPage() {
  return (
    <AuthLayout
      eyebrow="GET STARTED"
      title="What's your next move?"
      description="Let's get you set up. Choose how you plan to use MuvFwd. You can add the other experience to your account later."
    >
      <div className="account-choice-grid">
        <Link to="/signup/job-seeker" className="account-choice-card seeker-card">
          <div className="account-choice-top">
            <span className="account-choice-icon seeker-icon" aria-hidden="true">
              ↗
            </span>
            <span className="account-choice-arrow" aria-hidden="true">→</span>
          </div>

          <div className="account-choice-copy">
            <span className="account-choice-label">FOR YOUR CAREER</span>
            <h2>I'm looking<br />for a job.</h2>
            <p>
              Discover opportunities, build your career profile, and keep
              track of the jobs that interest you.
            </p>
          </div>

          <span className="account-choice-action">
            CREATE A JOB SEEKER ACCOUNT <span aria-hidden="true">↗</span>
          </span>
        </Link>

        <Link to="/signup/employer" className="account-choice-card employer-card">
          <div className="account-choice-top">
            <span className="account-choice-icon employer-icon" aria-hidden="true">
              +
            </span>
            <span className="account-choice-arrow" aria-hidden="true">→</span>
          </div>

          <div className="account-choice-copy">
            <span className="account-choice-label">FOR YOUR TEAM</span>
            <h2>I'm hiring.</h2>
            <p>
              Set up your company presence, prepare to manage your hiring
              team, and reach technology-focused candidates.
            </p>
          </div>

          <span className="account-choice-action">
            CREATE AN EMPLOYER ACCOUNT <span aria-hidden="true">↗</span>
          </span>
        </Link>
      </div>

      <div className="auth-existing-account">
        Already have an account? <Link to="/login">Sign in</Link>
      </div>

      <p className="auth-privacy-note">
        <span aria-hidden="true">◇</span>
        Your account information stays private. You choose what to share.
      </p>
    </AuthLayout>
  );
}

function JobSeekerSignupPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setPasswordError("");
    setNotice("");

    const form = event.currentTarget;
    const data = new FormData(form);

    const firstName = String(data.get("firstName") ?? "").trim();
    const lastName = String(data.get("lastName") ?? "").trim();
    const email = String(data.get("email") ?? "").trim().toLowerCase();
    const password = String(data.get("password") ?? "");
    const confirmPassword = String(data.get("confirmPassword") ?? "");

    if (!firstName || !lastName) {
      setPasswordError("Please enter your first and last name.");
      return;
    }

    if (password.length < 10) {
      setPasswordError("Your password must be at least 10 characters.");
      return;
    }

    if (password.length > 128) {
      setPasswordError("Your password must be 128 characters or fewer.");
      return;
    }

    if (password !== confirmPassword) {
      setPasswordError("Those passwords don't match. Please try again.");
      return;
    }

    setIsSubmitting(true);

    try {
      const { data: signupData, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          data: {
            first_name: firstName,
            last_name: lastName,
          },
        },
      });

      if (error) {
        throw error;
      }

      // Supabase can return an empty identities array when an email
      // already belongs to an account. Keep the response generic.
      if (
        signupData.user &&
        signupData.user.identities?.length === 0
      ) {
        setNotice(
          "We couldn't create an account with those details. If you already registered, try signing in or resetting your password."
        );
        return;
      }

      form.reset();

      if (signupData.session) {
        setNotice(
          "Your account has been created and you're signed in. Email confirmation is not required by the current Supabase configuration. Your profile setup is the next step."
        );
      } else {
        setNotice(
          "Your account is almost ready. Check your email for a confirmation link from Supabase. Once you confirm your email, you can return to MuvFwd and sign in."
        );
      }
    } catch {
      setPasswordError(
        "We couldn't create your account right now. Please check your information and try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="JOB SEEKER REGISTRATION"
      title="Let's move your career forward."
      description="Start with the basics. You can build out your career profile after your account is set up."
    >
      <div className="auth-form-panel">
        <div className="auth-form-intro">
          <span className="auth-form-step">STEP 01 <span>OF 02</span></span>
          <h2>Create your account</h2>
          <p>
            Use an email address you can access. We'll use it for account
            verification and important updates.
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-form-row">
            <label className="auth-field">
              <span>First name</span>
              <input
                type="text"
                name="firstName"
                autoComplete="given-name"
                placeholder="First name"
                maxLength={80}
                required
                disabled={isSubmitting}
              />
            </label>

            <label className="auth-field">
              <span>Last name</span>
              <input
                type="text"
                name="lastName"
                autoComplete="family-name"
                placeholder="Last name"
                maxLength={80}
                required
                disabled={isSubmitting}
              />
            </label>
          </div>

          <label className="auth-field">
            <span>Email address</span>
            <input
              type="email"
              name="email"
              autoComplete="email"
              placeholder="you@example.com"
              maxLength={254}
              required
              disabled={isSubmitting}
            />
          </label>

          <label className="auth-field">
            <span>Password</span>
            <div className="auth-password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                name="password"
                autoComplete="new-password"
                placeholder="At least 10 characters"
                minLength={10}
                maxLength={128}
                required
                disabled={isSubmitting}
              />
              <button
                className="auth-password-toggle"
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                disabled={isSubmitting}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            <small>Use at least 10 characters.</small>
          </label>

          <label className="auth-field">
            <span>Confirm password</span>
            <div className="auth-password-wrap">
              <input
                type={showConfirmPassword ? "text" : "password"}
                name="confirmPassword"
                autoComplete="new-password"
                placeholder="Enter your password again"
                minLength={10}
                maxLength={128}
                required
                disabled={isSubmitting}
              />
              <button
                className="auth-password-toggle"
                type="button"
                onClick={() => setShowConfirmPassword((value) => !value)}
                aria-label={
                  showConfirmPassword ? "Hide password" : "Show password"
                }
                disabled={isSubmitting}
              >
                {showConfirmPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>

          {passwordError && (
            <p className="auth-form-error" role="alert">
              {passwordError}
            </p>
          )}

          <label className="auth-consent">
            <input
              type="checkbox"
              name="terms"
              required
              disabled={isSubmitting}
            />
            <span>
              I agree to the <Link to="/terms">Terms of Service</Link> and
              acknowledge the <Link to="/privacy">Privacy Policy</Link>.
            </span>
          </label>

          <button
            className="auth-submit-button"
            type="submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? "CREATING ACCOUNT..." : "CREATE ACCOUNT"}
            <span aria-hidden="true">{isSubmitting ? "…" : "↗"}</span>
          </button>

          {notice && (
            <p className="auth-form-notice" role="status">
              {notice}
            </p>
          )}
        </form>

        <div className="auth-form-bottom">
          Already have an account? <Link to="/login">Sign in</Link>
        </div>
      </div>

      <div className="auth-form-back">
        <Link to="/signup" className="auth-secondary-link">
          ← Choose a different account type
        </Link>
      </div>

      <p className="auth-privacy-note">
        <span aria-hidden="true">◇</span>
        Your profile is private by default. You control what you share.
      </p>
    </AuthLayout>
  );
}

function SignupFlowPlaceholder({
  type,
}: {
  type: "job seeker" | "employer";
}) {
  const isSeeker = type === "job seeker";

  return (
    <AuthLayout
      eyebrow={isSeeker ? "JOB SEEKER REGISTRATION" : "EMPLOYER REGISTRATION"}
      title={isSeeker ? "Let's move your career forward." : "Let's build your team."}
      description={
        isSeeker
          ? "Your job seeker account setup will begin here."
          : "Your company and employer account setup will begin here."
      }
    >
      <div className="auth-placeholder-panel">
        <span className="auth-placeholder-symbol" aria-hidden="true">
          {isSeeker ? "↗" : "+"}
        </span>
        <h2>Coming up next.</h2>
        <p>
          This is where we'll build your {type} registration experience.
          No account has been created yet.
        </p>
        <Link to="/signup" className="auth-secondary-link">
          ← Choose a different account type
        </Link>
      </div>
    </AuthLayout>
  );
}

function SimpleAuthPlaceholder({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <AuthLayout eyebrow={eyebrow} title={title} description={description}>
      <div className="auth-placeholder-panel">{children}</div>
    </AuthLayout>
  );
}

function AuthCallbackPage() {
  const [status, setStatus] = useState<
    "checking" | "confirmed" | "failed"
  >("checking");

  useEffect(() => {
    let isActive = true;

    async function checkConfirmation() {
      const params = new URLSearchParams(window.location.search);
      const authError = params.get("error_code");

      if (authError) {
        if (isActive) {
          setStatus("failed");
        }
        return;
      }

      const { data, error } = await supabase.auth.getSession();

      if (!isActive) {
        return;
      }

      if (!error && data.session) {
        setStatus("confirmed");
      } else {
        setStatus("failed");
      }
    }

    checkConfirmation();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (isActive && event === "SIGNED_IN" && session) {
        setStatus("confirmed");
      }
    });

    return () => {
      isActive = false;
      subscription.unsubscribe();
    };
  }, []);

  return (
    <AuthLayout
      eyebrow="SECURE SIGN-IN"
      title={
        status === "confirmed"
          ? "You're confirmed."
          : status === "failed"
            ? "Let's try that again."
            : "Confirming your account."
      }
      description={
        status === "confirmed"
          ? "Your email has been confirmed and your MuvFwd account is ready for the next step."
          : status === "failed"
            ? "We couldn't confirm your account with that link. It may have expired or already been used."
            : "We're checking your confirmation link. This should only take a moment."
      }
    >
      <div className="auth-placeholder-panel">
        {status === "checking" && (
          <p role="status">Verifying your confirmation...</p>
        )}

        {status === "confirmed" && (
          <>
            <span className="auth-placeholder-symbol" aria-hidden="true">
              ✓
            </span>
            <h2>Email confirmed</h2>
            <p>
              Your account is verified. Sign in to continue when your account
              dashboard is available.
            </p>
            <Link to="/login" className="auth-secondary-link">
              Continue to sign in →
            </Link>
          </>
        )}

        {status === "failed" && (
          <>
            <span className="auth-placeholder-symbol" aria-hidden="true">
              !
            </span>
            <h2>Confirmation unsuccessful</h2>
            <p>
              You can return to MuvFwd and try signing in. If your link expired,
              we'll add a way to request another confirmation email.
            </p>
            <Link to="/login" className="auth-secondary-link">
              Go to sign in →
            </Link>
          </>
        )}
      </div>
    </AuthLayout>
  );
}

function AppRouter() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />

      <Route path="/signup" element={<SignupPage />} />

      <Route
        path="/signup/job-seeker"
        element={<JobSeekerSignupPage />}
      />

      <Route
        path="/signup/employer"
        element={<SignupFlowPlaceholder type="employer" />}
      />

      <Route
        path="/login"
        element={
          <SimpleAuthPlaceholder
            eyebrow="YOUR ACCOUNT"
            title="Welcome back."
            description="Sign-in will be built here."
          >
            <p>
              Already have a MuvFwd account? Your sign-in form is coming next.
            </p>

            <Link to="/signup" className="auth-secondary-link">
              Create an account →
            </Link>

            <Link to="/forgot-password" className="auth-secondary-link">
              Forgot your password?
            </Link>
          </SimpleAuthPlaceholder>
        }
      />

      <Route
        path="/forgot-password"
        element={
          <SimpleAuthPlaceholder
            eyebrow="ACCOUNT RECOVERY"
            title="Let's get you back in."
            description="Password recovery will be built here."
          />
        }
      />

      <Route
        path="/auth/callback"
        element={<AuthCallbackPage />}
      />

      <Route
        path="/app"
        element={
          <SimpleAuthPlaceholder
            eyebrow="YOUR ACCOUNT"
            title="Your MuvFwd account."
            description="Your authenticated dashboard will be built here."
          />
        }
      />

      <Route
        path="*"
        element={
          <SimpleAuthPlaceholder
            eyebrow="404"
            title="Page not found."
            description="We couldn't find the page you're looking for."
          />
        }
      />
    </Routes>
  );
}

export default AppRouter;
