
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
import { Moon, Sun, Eye, EyeOff, Check, LogOut } from "lucide-react";
import { supabase } from "./lib/supabase";
import type { User } from "@supabase/supabase-js";
import HomePage from "./App";
import "./Auth.css";
import {
  EmployerSignupPage,
  EmployerCompanySetupPage,
  EmployerDashboardPage,
} from "./EmployerOnboarding";
import AdminDashboard from "./AdminDashboard";

type Theme = "light" | "dark";
type AccountType = "job_seeker" | "employer";

type ProfileData = {
  first_name: string;
  last_name: string;
  professional_title: string;
  location: string;
  desired_roles: string[];
  desired_workplaces: string[];
  desired_employment_types: string[];
  bio: string;
};

const EMPTY_PROFILE: ProfileData = {
  first_name: "",
  last_name: "",
  professional_title: "",
  location: "",
  desired_roles: [],
  desired_workplaces: [],
  desired_employment_types: [],
  bio: "",
};

const WORKPLACE_OPTIONS = ["Remote", "Hybrid", "Onsite"];

const EMPLOYMENT_OPTIONS = [
  "Full-time",
  "Part-time",
  "Contract",
  "Internship",
];

const MAX_DESIRED_ROLES = 20;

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
      description="Choose the type of account you want to create. Job seeker and employer accounts are separate."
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
  const navigate = useNavigate();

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
  account_type: "job_seeker",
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
  navigate("/signup/check-email", {
    replace: true,
    state: {
      email,
      accountType: "job_seeker",
    },
  });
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

function EmailConfirmationPage() {
  const location = useLocation();

  const state = location.state as {
    email?: string;
    accountType?: AccountType;
  } | null;

  const email = state?.email;
  const accountLabel =
    state?.accountType === "employer" ? "employer" : "job seeker";

  return (
    <AuthLayout
      eyebrow="ACCOUNT CONFIRMATION"
      title="Check your email to confirm your account."
      description="You're one step away from getting started with MuvFwd."
    >
      <div className="auth-placeholder-panel">
        <span className="auth-placeholder-symbol" aria-hidden="true">
          ✉
        </span>

        <h2>Confirmation email sent</h2>

        <p>
          We've sent a confirmation link to:
        </p>

        {email && (
          <p>
            <strong>{email}</strong>
          </p>
        )}

        <p>
          To activate your {accountLabel} account, open the email from
          Supabase and click the confirmation link.
        </p>

        <p>
          Once your email is confirmed, return to MuvFwd and sign in
          using the email address and password you registered with.
        </p>

        <p>
          Can't find the email? Check your spam or junk folder.
        </p>

        <Link to="/login" className="auth-secondary-link">
          Continue to sign in →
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

  const requestedPath = (
    location.state as { from?: string } | null
  )?.from;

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
      const { data: signInData, error: signInError } =
        await supabase.auth.signInWithPassword({
          email,
          password,
        });

      if (signInError || !signInData.user) {
        setErrorMessage(
          "We couldn't sign you in with those details. Check your email and password, or reset your password if needed.",
        );
        return;
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("account_type")
        .eq("id", signInData.user.id)
        .single();

      if (
        profileError ||
        !profile ||
        (profile.account_type !== "job_seeker" &&
          profile.account_type !== "employer")
      ) {
        console.error("Account type lookup failed:", profileError);

        await supabase.auth.signOut();

        setErrorMessage(
          "We couldn't verify your account type. Please try again or contact support if the problem continues.",
        );
        return;
      }

      const accountType = profile.account_type as AccountType;

      // Platform administration is independently authorized by AdminDashboard.
      if (requestedPath === "/admin") {
        navigate("/admin", { replace: true });
        return;
      }

      // Only honor requested destinations that belong to this account type.
      if (
        accountType === "employer" &&
        (requestedPath === "/employer" ||
          requestedPath === "/signup/employer/company")
      ) {
        navigate(requestedPath, { replace: true });
        return;
      }

      if (accountType === "job_seeker" && requestedPath === "/app") {
        navigate("/app", { replace: true });
        return;
      }

      // Otherwise, send the user to their account's home.
      navigate(
        accountType === "employer" ? "/employer" : "/app",
        { replace: true },
      );
    } catch (error) {
      console.error("Login failed:", error);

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
            Your account is verified. Sign in to access your MuvFwd profile.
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


function ProtectedRoute({
  children,
  allowedAccountTypes,
}: {
  children: ReactNode;
  allowedAccountTypes?: AccountType[];
}) {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  const [isCheckingProfile, setIsCheckingProfile] = useState(true);
  const [accountType, setAccountType] = useState<AccountType | null>(null);
  const [profileError, setProfileError] = useState(false);

  useEffect(() => {
    let isActive = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!isActive) return;

      setHasSession(Boolean(session));
      setUserId(session?.user.id ?? null);
      setIsCheckingAuth(false);
    });

    async function checkSession() {
      const { data, error } = await supabase.auth.getSession();

      if (!isActive) return;

      const session = !error ? data.session : null;

      setHasSession(Boolean(session));
      setUserId(session?.user.id ?? null);
      setIsCheckingAuth(false);
    }

    checkSession();

    return () => {
      isActive = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let isActive = true;

    async function loadAccountType() {
      if (isCheckingAuth) return;

      if (!hasSession || !userId) {
        setAccountType(null);
        setProfileError(false);
        setIsCheckingProfile(false);
        return;
      }

      setIsCheckingProfile(true);
      setProfileError(false);

      const { data, error } = await supabase
        .from("profiles")
        .select("account_type")
        .eq("id", userId)
        .single();

      if (!isActive) return;

      if (
        error ||
        !data ||
        (data.account_type !== "job_seeker" &&
          data.account_type !== "employer")
      ) {
        console.error("Protected route account lookup failed:", error);
        setAccountType(null);
        setProfileError(true);
      } else {
        setAccountType(data.account_type as AccountType);
        setProfileError(false);
      }

      setIsCheckingProfile(false);
    }

    loadAccountType();

    return () => {
      isActive = false;
    };
  }, [isCheckingAuth, hasSession, userId]);

  if (isCheckingAuth || (hasSession && isCheckingProfile)) {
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
        state={{ from: window.location.pathname }}
      />
    );
  }

  if (profileError || !accountType) {
    return (
      <AuthLayout
        eyebrow="ACCOUNT VERIFICATION"
        title="We couldn't verify your account."
        description="Your sign-in is valid, but we couldn't retrieve your account type."
      >
        <div className="auth-placeholder-panel">
          <p>
            Please try signing out and signing in again. If the problem
            continues, contact support.
          </p>
          <Link to="/login" className="auth-secondary-link">
            Return to sign in →
          </Link>
        </div>
      </AuthLayout>
    );
  }

  if (
    allowedAccountTypes &&
    !allowedAccountTypes.includes(accountType)
  ) {
    return (
      <Navigate
        to={accountType === "employer" ? "/employer" : "/app"}
        replace
      />
    );
  }

  return <>{children}</>;
}

function ProfileField({
  label,
  value,
  onChange,
  placeholder,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  maxLength: number;
}) {
  return (
    <label className="auth-field">
      <span>{label}</span>
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
      />
    </label>
  );
}

function ProfileMultiSelect({
  label,
  description,
  options,
  selected,
  onChange,
  maxSelections,
}: {
  label: string;
  description: string;
  options: string[];
  selected: string[];
  onChange: (selected: string[]) => void;
  maxSelections: number;
}) {
  function toggleOption(option: string) {
    if (selected.includes(option)) {
      onChange(selected.filter((item) => item !== option));
      return;
    }

    if (selected.length >= maxSelections) {
      return;
    }

    onChange([...selected, option]);
  }

  return (
    <fieldset className="profile-option-group">
      <legend>{label}</legend>
      <p className="profile-option-description">{description}</p>

      <div className="profile-option-list">
        {options.map((option) => {
          const isSelected = selected.includes(option);

          return (
            <label
              className={`profile-option ${isSelected ? "is-selected" : ""}`}
              key={option}
            >
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => toggleOption(option)}
                disabled={!isSelected && selected.length >= maxSelections}
              />
              <span className="profile-option-indicator">
                {isSelected && <Check size={13} />}
              </span>
              <span>{option}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function JobSeekerProfilePage() {
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ProfileData>(EMPTY_PROFILE);

  // Keep this as text while the user types. Parse it only when saving.
  const [desiredRolesInput, setDesiredRolesInput] = useState("");

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let isActive = true;

    async function loadProfile() {
      setIsLoading(true);
      setErrorMessage("");

      try {
        const {
          data: { user: currentUser },
          error: userError,
        } = await supabase.auth.getUser();

        if (userError || !currentUser) {
          throw new Error("Your session could not be verified. Please sign in again.");
        }

        const [sharedResult, seekerResult] = await Promise.all([
          supabase
            .from("profiles")
            .select("first_name, last_name")
            .eq("id", currentUser.id)
            .single(),
          supabase
            .from("job_seeker_profiles")
            .select(
              "professional_title, location, desired_roles, desired_workplaces, desired_employment_types, bio",
            )
            .eq("user_id", currentUser.id)
            .maybeSingle(),
        ]);

        if (sharedResult.error) {
          throw sharedResult.error;
        }

        if (seekerResult.error) {
          throw seekerResult.error;
        }

        const sharedProfile = sharedResult.data;
        const seekerProfile = seekerResult.data;

        if (!isActive) {
          return;
        }

        const savedRoles = seekerProfile?.desired_roles ?? [];

        setUser(currentUser);
        setProfile({
          first_name: sharedProfile.first_name ?? "",
          last_name: sharedProfile.last_name ?? "",
          professional_title: seekerProfile?.professional_title ?? "",
          location: seekerProfile?.location ?? "",
          desired_roles: savedRoles,
          desired_workplaces: seekerProfile?.desired_workplaces ?? [],
          desired_employment_types:
            seekerProfile?.desired_employment_types ?? [],
          bio: seekerProfile?.bio ?? "",
        });

        setDesiredRolesInput(savedRoles.join(", "));
      } catch (error) {
        console.error("Profile loading failed:", error);

        if (isActive) {
          setErrorMessage(
            "We couldn't load your profile. Please refresh the page or sign in again.",
          );
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    loadProfile();

    return () => {
      isActive = false;
    };
  }, []);

  function updateProfile<K extends keyof ProfileData>(
    field: K,
    value: ProfileData[K],
  ) {
    setProfile((current) => ({
      ...current,
      [field]: value,
    }));

    setNotice("");
    setErrorMessage("");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setNotice("");

    if (!user) {
      setErrorMessage("Your session has expired. Please sign in again.");
      return;
    }

    const firstName = profile.first_name.trim();
    const lastName = profile.last_name.trim();
    const title = profile.professional_title.trim();
    const location = profile.location.trim();
    const bio = profile.bio.trim();

    const desiredRoles = desiredRolesInput
      .split(",")
      .map((role) => role.trim())
      .filter(Boolean);

    if (!firstName || !lastName) {
      setErrorMessage("Please enter your first and last name.");
      return;
    }

    if (desiredRoles.length > MAX_DESIRED_ROLES) {
      setErrorMessage("You can enter up to 20 desired roles.");
      return;
    }

    setIsSaving(true);

    try {
      const seekerValues = {
        professional_title: title || null,
        location: location || null,
        desired_roles: desiredRoles,
        desired_workplaces: profile.desired_workplaces,
        desired_employment_types: profile.desired_employment_types,
        bio: bio || null,
      };

      // Check whether this user's job-seeker row already exists.
      // This avoids an upsert that can require broader UPDATE privileges.
      const { data: existingSeekerProfile, error: lookupError } =
        await supabase
          .from("job_seeker_profiles")
          .select("user_id")
          .eq("user_id", user.id)
          .maybeSingle();

      if (lookupError) {
        throw lookupError;
      }

      if (existingSeekerProfile) {
        const { error: seekerUpdateError } = await supabase
          .from("job_seeker_profiles")
          .update(seekerValues)
          .eq("user_id", user.id);

        if (seekerUpdateError) {
          throw seekerUpdateError;
        }
      } else {
        const { error: seekerInsertError } = await supabase
          .from("job_seeker_profiles")
          .insert({
            user_id: user.id,
            ...seekerValues,
          });

        if (seekerInsertError) {
          throw seekerInsertError;
        }
      }

      const { error: sharedError } = await supabase
        .from("profiles")
        .update({
          first_name: firstName,
          last_name: lastName,
        })
        .eq("id", user.id);

      if (sharedError) {
        throw sharedError;
      }

      setProfile((current) => ({
        ...current,
        first_name: firstName,
        last_name: lastName,
        professional_title: title,
        location,
        desired_roles: desiredRoles,
        bio,
      }));

      setDesiredRolesInput(desiredRoles.join(", "));
      setNotice("Your profile has been saved.");
    } catch (error) {
      console.error("Profile save failed:", error);

      setErrorMessage(
        "We couldn't save your profile. Your changes are still on this page. Please try again.",
      );
    } finally {
      setIsSaving(false);
    }
  }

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

  const displayName =
    `${profile.first_name} ${profile.last_name}`.trim() || "Your profile";

  return (
    <AuthLayout
      eyebrow="JOB SEEKER WORKSPACE"
      title="Your next move starts here."
      description="Build your private career profile and tell MuvFwd what opportunities you're looking for."
    >
      <div className="profile-workspace">
        <div className="profile-workspace-header">
          <div>
            <span className="profile-section-eyebrow">YOUR ACCOUNT</span>
            <h2>{displayName}</h2>
            <p>
              {user?.email ?? "Your account"} · Your profile is private by
              default.
            </p>
          </div>

          <button
            className="profile-signout-button"
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut || isLoading}
          >
            <LogOut size={15} />
            {isSigningOut ? "SIGNING OUT..." : "SIGN OUT"}
          </button>
        </div>

        {isLoading ? (
          <div className="profile-state-panel">
            <span className="profile-loading-indicator" />
            <p role="status">Loading your profile...</p>
          </div>
        ) : (
          <form className="profile-form" onSubmit={handleSave}>
            <section className="profile-section">
              <div className="profile-section-heading">
                <span>01</span>
                <div>
                  <h3>Personal information</h3>
                  <p>The basics associated with your account.</p>
                </div>
              </div>

              <div className="profile-form-grid">
                <ProfileField
                  label="First name"
                  value={profile.first_name}
                  onChange={(value) => updateProfile("first_name", value)}
                  placeholder="First name"
                  maxLength={100}
                />

                <ProfileField
                  label="Last name"
                  value={profile.last_name}
                  onChange={(value) => updateProfile("last_name", value)}
                  placeholder="Last name"
                  maxLength={100}
                />

                <ProfileField
                  label="Location"
                  value={profile.location}
                  onChange={(value) => updateProfile("location", value)}
                  placeholder="City, state or region"
                  maxLength={200}
                />
              </div>
            </section>

            <section className="profile-section">
              <div className="profile-section-heading">
                <span>02</span>
                <div>
                  <h3>Professional profile</h3>
                  <p>Give employers and future opportunities some context.</p>
                </div>
              </div>

              <div className="profile-form-grid">
                <ProfileField
                  label="Professional title"
                  value={profile.professional_title}
                  onChange={(value) =>
                    updateProfile("professional_title", value)
                  }
                  placeholder="e.g. Front-end Developer"
                  maxLength={150}
                />

                <label className="auth-field profile-bio-field">
                  <span>Professional bio</span>
                  <textarea
                    value={profile.bio}
                    onChange={(event) =>
                      updateProfile("bio", event.target.value)
                    }
                    placeholder="A short introduction about your experience, skills, and what you're looking for..."
                    maxLength={2000}
                    rows={5}
                  />
                  <small>{profile.bio.length}/2000 characters</small>
                </label>
              </div>
            </section>

            <section className="profile-section">
              <div className="profile-section-heading">
                <span>03</span>
                <div>
                  <h3>Job preferences</h3>
                  <p>Choose the kinds of opportunities that interest you.</p>
                </div>
              </div>

              <div className="profile-preference-stack">
                <div className="auth-field">
                  <label htmlFor="desired-roles">Desired roles</label>
                  <input
                    id="desired-roles"
                    type="text"
                    value={desiredRolesInput}
                    onChange={(event) => {
                      setDesiredRolesInput(event.target.value);
                      setNotice("");
                      setErrorMessage("");
                    }}
                    placeholder="e.g. Front-end Developer, UX Designer"
                    maxLength={1000}
                  />
                  <small>Separate roles with commas. Up to 20 roles.</small>
                </div>

                <ProfileMultiSelect
                  label="Workplace preferences"
                  description="Select all that work for you."
                  options={WORKPLACE_OPTIONS}
                  selected={profile.desired_workplaces}
                  onChange={(value) =>
                    updateProfile("desired_workplaces", value)
                  }
                  maxSelections={10}
                />

                <ProfileMultiSelect
                  label="Employment preferences"
                  description="Select all employment types you're open to."
                  options={EMPLOYMENT_OPTIONS}
                  selected={profile.desired_employment_types}
                  onChange={(value) =>
                    updateProfile("desired_employment_types", value)
                  }
                  maxSelections={10}
                />
              </div>
            </section>

            {errorMessage && (
              <p className="auth-form-error profile-feedback" role="alert">
                {errorMessage}
              </p>
            )}

            {notice && (
              <p className="auth-form-notice profile-feedback" role="status">
                <Check size={15} /> {notice}
              </p>
            )}

            <div className="profile-form-actions">
              <span>Your profile is private and visible only to you.</span>

              <button
                className="auth-submit-button"
                type="submit"
                disabled={isSaving}
              >
                {isSaving ? "SAVING PROFILE..." : "SAVE PROFILE"}
                <span aria-hidden="true">{isSaving ? "…" : "↗"}</span>
              </button>
            </div>
          </form>
        )}

        {errorMessage && isLoading && (
          <p className="auth-form-error profile-feedback" role="alert">
            {errorMessage}
          </p>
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
  path="/signup/check-email"
  element={<EmailConfirmationPage />}
/>

      <Route
        path="/signup/employer"
        element={<EmployerSignupPage />}
      />

      <Route
  path="/signup/employer/company"
  element={
    <ProtectedRoute allowedAccountTypes={["employer"]}>
      <EmployerCompanySetupPage />
    </ProtectedRoute>
  }
/>

      <Route
  path="/employer"
  element={
    <ProtectedRoute allowedAccountTypes={["employer"]}>
      <EmployerDashboardPage />
    </ProtectedRoute>
  }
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
    <ProtectedRoute allowedAccountTypes={["job_seeker"]}>
      <JobSeekerProfilePage />
    </ProtectedRoute>
  }
/>

      <Route
  path="/admin"
  element={
    <ProtectedRoute>
      <AdminDashboard />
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
