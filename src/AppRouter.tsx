
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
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

      if (signupData.user && signupData.user.identities?.length === 0) {
        setNotice(
          "We couldn't create an account with those details. If you already registered, try signing in or resetting your password.",
        );
        return;
      }

      form.reset();

      if (signupData.session) {
        setNotice(
          "Your account has been created and you're signed in. Your profile setup is the next step.",
        );
      } else {
        setNotice(
          "Your account is almost ready. Check your email for a confirmation link from Supabase. Once you confirm your email, you can return to MuvFwd and sign in.",
        );
      }
    } catch {
      setPasswordError(
        "We couldn't create your account right now. Please check your information and try again.",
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

function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const redirectTo =
    (location.state as { from?: string } | null)?.from ?? "/app";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");

    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim().toLowerCase();
    const password = String(data.get("password") ?? "");

    if (!email || !password) {
      setErrorMessage("Enter your email address and password.");
      return;
    }

    setIsSubmitting(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setErrorMessage(
          "We couldn't sign you in with those details. Check your email and password, or reset your password if needed.",
        );
        return;
      }

      navigate(redirectTo, { replace: true });
    } catch {
      setErrorMessage(
        "We couldn't sign you in right now. Please try again in a moment.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="YOUR ACCOUNT"
      title="Welcome back."
      description="Sign in to pick up where you left off."
    >
      <div className="auth-form-panel">
        <div className="auth-form-intro">
          <h2>Sign in to MuvFwd</h2>
          <p>Use the email address and password associated with your account.</p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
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
                autoComplete="current-password"
                placeholder="Enter your password"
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
          </label>

          <div className="auth-form-back">
            <Link to="/forgot-password" className="auth-secondary-link">
              Forgot your password?
            </Link>
          </div>

          {errorMessage && (
            <p className="auth-form-error" role="alert">
              {errorMessage}
            </p>
          )}

          <button
            className="auth-submit-button"
            type="submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? "SIGNING IN..." : "SIGN IN"}
            <span aria-hidden="true">{isSubmitting ? "…" : "↗"}</span>
          </button>
        </form>

        <div className="auth-form-bottom">
          Don't have an account? <Link to="/signup">Create one</Link>
        </div>
      </div>

      <p className="auth-privacy-note">
        <span aria-hidden="true">◇</span>
        Your account information stays private. You choose what to share.
      </p>
    </AuthLayout>
  );
}

function ForgotPasswordPage() {
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setErrorMessage("");

    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim().toLowerCase();

    if (!email) {
      setErrorMessage("Enter the email address associated with your account.");
      return;
    }

    setIsSubmitting(true);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/callback?flow=recovery`,
      });

      if (error) {
        throw error;
      }

      setNotice(
        "If an account exists for that email address, you'll receive a password reset link shortly. Check your inbox.",
      );
      form.reset();
    } catch {
      setErrorMessage(
        "We couldn't process that request right now. Please try again later.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="ACCOUNT RECOVERY"
      title="Let's get you back in."
      description="Enter the email address associated with your account. We'll send you a link to reset your password."
    >
      <div className="auth-form-panel">
        <div className="auth-form-intro">
          <h2>Reset your password</h2>
          <p>
            For your security, we'll show the same confirmation message
            whether or not an account exists for that address.
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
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

          {errorMessage && (
            <p className="auth-form-error" role="alert">
              {errorMessage}
            </p>
          )}

          <button
            className="auth-submit-button"
            type="submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? "SENDING LINK..." : "SEND RESET LINK"}
            <span aria-hidden="true">{isSubmitting ? "…" : "↗"}</span>
          </button>

          {notice && (
            <p className="auth-form-notice" role="status">
              {notice}
            </p>
          )}
        </form>

        <div className="auth-form-bottom">
          Remember your password? <Link to="/login">Sign in</Link>
        </div>
      </div>
    </AuthLayout>
  );
}

function PasswordRecoveryForm() {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const navigate = useNavigate();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setNotice("");

    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password") ?? "");
    const confirmPassword = String(data.get("confirmPassword") ?? "");

    if (password.length < 10) {
      setErrorMessage("Your password must be at least 10 characters.");
      return;
    }

    if (password.length > 128) {
      setErrorMessage("Your password must be 128 characters or fewer.");
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("Those passwords don't match. Please try again.");
      return;
    }

    setIsSubmitting(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });

      if (error) {
        throw error;
      }

      setNotice("Your password has been updated successfully.");
      form.reset();

      window.setTimeout(() => {
        navigate("/app", { replace: true });
      }, 1200);
    } catch {
      setErrorMessage(
        "We couldn't update your password. Your reset link may have expired. Please request a new one.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-form-panel">
      <div className="auth-form-intro">
        <h2>Choose a new password</h2>
        <p>
          Create a new password for your MuvFwd account. Use at least 10
          characters.
        </p>
      </div>

      <form className="auth-form" onSubmit={handleSubmit}>
        <label className="auth-field">
          <span>New password</span>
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
          <span>Confirm new password</span>
          <div className="auth-password-wrap">
            <input
              type={showConfirmPassword ? "text" : "password"}
              name="confirmPassword"
              autoComplete="new-password"
              placeholder="Enter your new password again"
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

        {errorMessage && (
          <p className="auth-form-error" role="alert">
            {errorMessage}
          </p>
        )}

        <button
          className="auth-submit-button"
          type="submit"
          disabled={isSubmitting}
        >
          {isSubmitting ? "UPDATING PASSWORD..." : "UPDATE PASSWORD"}
          <span aria-hidden="true">{isSubmitting ? "…" : "↗"}</span>
        </button>

        {notice && (
          <p className="auth-form-notice" role="status">
            {notice}
          </p>
        )}
      </form>
    </div>
  );
}

function AuthCallbackPage() {
  const [status, setStatus] = useState<
    "checking" | "confirmed" | "recovery" | "failed"
  >("checking");

  useEffect(() => {
    let isActive = true;
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("error_code");
    const isRecovery = params.get("flow") === "recovery";

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isActive || !session) {
        return;
      }

      if (event === "PASSWORD_RECOVERY") {
        setStatus("recovery");
      } else if (event === "SIGNED_IN" && !isRecovery) {
        setStatus("confirmed");
      }
    });

    async function checkSession() {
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

      if (error || !data.session) {
        setStatus("failed");
        return;
      }

      setStatus(isRecovery ? "recovery" : "confirmed");
    }

    checkSession();

    return () => {
      isActive = false;
      subscription.unsubscribe();
    };
  }, []);

  return (
    <AuthLayout
      eyebrow={status === "recovery" ? "ACCOUNT RECOVERY" : "SECURE SIGN-IN"}
      title={
        status === "confirmed"
          ? "You're confirmed."
          : status === "recovery"
            ? "Let's reset your password."
            : status === "failed"
              ? "Let's try that again."
              : "Confirming your account."
      }
      description={
        status === "confirmed"
          ? "Your email has been confirmed and your MuvFwd account is ready for the next step."
          : status === "recovery"
            ? "Your reset link is valid. Choose a new password for your account."
            : status === "failed"
              ? "We couldn't verify that link. It may have expired or already been used."
              : "We're checking your link. This should only take a moment."
      }
    >
      {status === "checking" && (
        <div className="auth-placeholder-panel">
          <p role="status">Verifying your link...</p>
        </div>
      )}

      {status === "confirmed" && (
        <div className="auth-placeholder-panel">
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
        </div>
      )}

      {status === "recovery" && <PasswordRecoveryForm />}

      {status === "failed" && (
        <div className="auth-placeholder-panel">
          <span className="auth-placeholder-symbol" aria-hidden="true">
            !
          </span>
          <h2>Link unsuccessful</h2>
          <p>
            Your link may have expired or already been used. You can return
            to MuvFwd and request another password reset if needed.
          </p>
          <Link to="/forgot-password" className="auth-secondary-link">
            Request another reset link →
          </Link>
          <Link to="/login" className="auth-secondary-link">
            Go to sign in →
          </Link>
        </div>
      )}
    </AuthLayout>
  );
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const [isChecking, setIsChecking] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const location = useLocation();

  useEffect(() => {
    let isActive = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (isActive) {
        setHasSession(Boolean(session));
        setIsChecking(false);
      }
    });

    async function checkSession() {
      const { data, error } = await supabase.auth.getSession();

      if (!isActive) {
        return;
      }

      setHasSession(!error && Boolean(data.session));
      setIsChecking(false);
    }

    checkSession();

    return () => {
      isActive = false;
      subscription.unsubscribe();
    };
  }, []);

  if (isChecking) {
    return (
      <AuthLayout
        eyebrow="YOUR ACCOUNT"
        title="Checking your session."
        description="We're securely checking your sign-in status."
      >
        <div className="auth-placeholder-panel">
          <p role="status">One moment...</p>
        </div>
      </AuthLayout>
    );
  }

  if (!hasSession) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  return <>{children}</>;
}

function AccountPlaceholder() {
  const navigate = useNavigate();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSignOut() {
    setIsSigningOut(true);
    setErrorMessage("");

    const { error } = await supabase.auth.signOut();

    if (error) {
      setErrorMessage("We couldn't sign you out. Please try again.");
      setIsSigningOut(false);
      return;
    }

    navigate("/login", { replace: true });
  }

  return (
    <AuthLayout
      eyebrow="YOUR ACCOUNT"
      title="Welcome to MuvFwd."
      description="You're signed in. Your account workspace is the next step."
    >
      <div className="auth-placeholder-panel">
        <span className="auth-placeholder-symbol" aria-hidden="true">
          ✓
        </span>
        <h2>You're signed in.</h2>
        <p>
          Your account is active. We'll build out your private profile and
          account dashboard next.
        </p>

        {errorMessage && (
          <p className="auth-form-error" role="alert">
            {errorMessage}
          </p>
        )}

        <button
          className="auth-submit-button"
          type="button"
          onClick={handleSignOut}
          disabled={isSigningOut}
        >
          {isSigningOut ? "SIGNING OUT..." : "SIGN OUT"}
          <span aria-hidden="true">{isSigningOut ? "…" : "↗"}</span>
        </button>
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

      <Route path="/login" element={<LoginPage />} />

      <Route path="/forgot-password" element={<ForgotPasswordPage />} />

      <Route
        path="/auth/callback"
        element={<AuthCallbackPage />}
      />

      <Route
        path="/app"
        element={
          <ProtectedRoute>
            <AccountPlaceholder />
          </ProtectedRoute>
        }
      />

      <Route
        path="*"
        element={
          <AuthLayout
            eyebrow="404"
            title="Page not found."
            description="We couldn't find the page you're looking for."
          >
            <div className="auth-placeholder-panel">
              <Link to="/" className="auth-secondary-link">
                ← Return to job discovery
              </Link>
            </div>
          </AuthLayout>
        }
      />
    </Routes>
  );
}

export default AppRouter;
