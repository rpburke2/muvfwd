import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  BriefcaseBusiness,
  Check,
  CircleUserRound,
  Eye,
  EyeOff,
  LogIn,
  LogOut,
  Mail,
  UserRound,
  X,
} from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import type { AccountType, AuthTab, AuthView } from "./accountTypes";

interface AccountMenuProps {
  onOpenAuth: () => void;
}

export function AccountMenu({ onOpenAuth }: AccountMenuProps) {
  const navigate = useNavigate();

  const [user, setUser] = useState<User | null>(null);
  const [accountType, setAccountType] = useState<AccountType | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountTypeError, setAccountTypeError] = useState("");
  const [signOutError, setSignOutError] = useState("");

  // Keep the signed-in state synchronized with Supabase.
  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;

      if (!error) {
        setUser(data.session?.user ?? null);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setAccountType(null);
      setAccountTypeError("");
      setMenuOpen(false);
      setSignOutError("");
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  // Read the immutable account type from the user's profile.
  useEffect(() => {
    let active = true;

    setAccountType(null);
    setAccountTypeError("");

    if (!user) {
      return () => {
        active = false;
      };
    }

    async function loadAccountType() {
      const { data, error } = await supabase
        .from("profiles")
        .select("account_type")
        .eq("id", user!.id)
        .maybeSingle();

      if (!active) return;

      if (error) {
        setAccountTypeError(
          "We couldn't load your account details. Please try again."
        );
        return;
      }

      if (
        data?.account_type === "job_seeker" ||
        data?.account_type === "employer"
      ) {
        setAccountType(data.account_type);
        return;
      }

      setAccountTypeError(
        "Your account type couldn't be verified. Please contact support."
      );
    }

    void loadAccountType();

    return () => {
      active = false;
    };
  }, [user]);

  // Close the dropdown when Escape is pressed.
  useEffect(() => {
    if (!menuOpen) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  async function handleSignOut() {
    setSignOutError("");

    const { error } = await supabase.auth.signOut();

    if (error) {
      setSignOutError("We couldn't sign you out. Please try again.");
      return;
    }

    setMenuOpen(false);
    navigate("/");
  }

  // Signed-out state opens the shared authentication modal.
  if (!user) {
    return (
      <button
        className="account-login-link"
        type="button"
        aria-label="Log in"
        title="Log in"
        onClick={onOpenAuth}
      >
        <LogIn size={17} />
        <span>Log in</span>
      </button>
    );
  }

  // Signed-in state: show a profile icon and account menu.
  return (
    <div className="account-menu-wrap">
      <button
        className={`icon-button account-icon-button ${
          menuOpen ? "account-menu-active" : ""
        }`}
        type="button"
        aria-label="Open account menu"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        onClick={() => setMenuOpen((current) => !current)}
      >
        <CircleUserRound size={20} />
      </button>

      {menuOpen && (
        <div className="account-menu" role="menu">
          <div className="account-menu-header">
            <span className="account-menu-label">SIGNED IN AS</span>
            <span className="account-menu-email">
              {user.email || "Email unavailable"}
            </span>
          </div>

          <div className="account-menu-divider" />

          {accountType === "job_seeker" && (
            <Link
              className="account-menu-link"
              to="/app"
              role="menuitem"
              onClick={() => setMenuOpen(false)}
            >
              <CircleUserRound size={17} />
              Job seeker profile
            </Link>
          )}

          {accountType === "employer" && (
            <Link
              className="account-menu-link"
              to="/employer"
              role="menuitem"
              onClick={() => setMenuOpen(false)}
            >
              <BriefcaseBusiness size={17} />
              Employer dashboard
            </Link>
          )}

          {!accountType && !accountTypeError && (
            <div className="account-menu-link" aria-live="polite">
              Loading account details...
            </div>
          )}

          {accountTypeError && (
            <p className="account-menu-error" role="alert">
              {accountTypeError}
            </p>
          )}

          <div className="account-menu-divider" />

          <button
            className="account-menu-link account-signout"
            type="button"
            role="menuitem"
            onClick={handleSignOut}
          >
            <LogOut size={17} />
            Sign out
          </button>

          {signOutError && (
            <p className="account-menu-error" role="alert">
              {signOutError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

interface AuthModalProps {
  onClose: () => void;
  initialTab: AuthTab;
  initialAccountType: AccountType;
}

export function AuthModal({
  onClose,
  initialTab,
  initialAccountType,
}: AuthModalProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [view, setView] = useState<AuthView>("form");
  const [accountType, setAccountType] =
    useState<AccountType>(initialAccountType);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [noticeMessage, setNoticeMessage] = useState("");

  const [confirmationEmail, setConfirmationEmail] = useState("");
  const [confirmationAccountType, setConfirmationAccountType] =
    useState<AccountType>("job_seeker");

  function resetMessages() {
    setErrorMessage("");
    setNoticeMessage("");
  }

  function switchTab(nextTab: AuthTab) {
    setTab(nextTab);
    setView("form");
    resetMessages();
    setPassword("");
    setConfirmPassword("");
  }

  function getRequestedDestination(): string | null {
    const state = location.state as
      | { requestedPath?: string }
      | null;

    const requestedPath = state?.requestedPath;

    if (
      requestedPath === "/admin" ||
      requestedPath === "/employer" ||
      requestedPath === "/signup/employer/company" ||
      requestedPath === "/app"
    ) {
      return requestedPath;
    }

    return null;
  }

  async function routeAfterLogin(userId: string) {
    const { data, error } = await supabase
      .from("profiles")
      .select("account_type")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      setErrorMessage(
        "We couldn't verify your account details. Please try again."
      );
      return;
    }

    if (
      data?.account_type !== "job_seeker" &&
      data?.account_type !== "employer"
    ) {
      setErrorMessage(
        "Your account type couldn't be verified. Please contact support."
      );
      return;
    }

    const requestedPath = getRequestedDestination();

    if (requestedPath === "/admin") {
      onClose();
      navigate("/admin", { replace: true });
      return;
    }

    if (
      data.account_type === "employer" &&
      (requestedPath === "/employer" ||
        requestedPath === "/signup/employer/company")
    ) {
      onClose();
      navigate(requestedPath, { replace: true });
      return;
    }

    if (
      data.account_type === "job_seeker" &&
      requestedPath === "/app"
    ) {
      onClose();
      navigate("/app", { replace: true });
      return;
    }

    onClose();

    navigate(
      data.account_type === "employer" ? "/employer" : "/app",
      { replace: true }
    );
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetMessages();

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !password) {
      setErrorMessage("Enter your email address and password.");
      return;
    }

    setSubmitting(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error) {
        if (
          error.message.toLowerCase().includes("email not confirmed")
        ) {
          setErrorMessage(
            "Your email hasn't been confirmed yet. Open the confirmation email from Supabase, then try signing in again."
          );
        } else {
          setErrorMessage(
            "We couldn't sign you in with those details. Check your email and password and try again."
          );
        }

        return;
      }

      if (!data.user) {
        setErrorMessage("We couldn't verify your sign-in. Please try again.");
        return;
      }

      await routeAfterLogin(data.user.id);
    } catch {
      setErrorMessage("Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetMessages();

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedFirstName = firstName.trim();
    const normalizedLastName = lastName.trim();

    if (!normalizedFirstName || !normalizedLastName) {
      setErrorMessage("Enter your first and last name.");
      return;
    }

    if (!normalizedEmail) {
      setErrorMessage("Enter your email address.");
      return;
    }

    if (password.length < 10 || password.length > 128) {
      setErrorMessage("Your password must be between 10 and 128 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("Your passwords don't match.");
      return;
    }

    if (!acceptedTerms) {
      setErrorMessage("Please accept the terms to create an account.");
      return;
    }

    setSubmitting(true);

    try {
      const emailRedirectTo =
        accountType === "employer"
          ? `${window.location.origin}/signup/employer/company`
          : `${window.location.origin}/auth/callback`;

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          emailRedirectTo,
          data: {
            first_name: normalizedFirstName,
            last_name: normalizedLastName,
            account_type: accountType,
          },
        },
      });

      if (error) {
        const message = error.message.toLowerCase();

        if (
          message.includes("already registered") ||
          message.includes("already been registered") ||
          message.includes("user already registered")
        ) {
          setErrorMessage(
            "An account may already exist with this email address. Try signing in instead."
          );
        } else {
          setErrorMessage(error.message);
        }

        return;
      }

      if (data.session && data.user) {
        onClose();

        navigate(
          accountType === "employer"
            ? "/signup/employer/company"
            : "/app",
          { replace: true }
        );

        return;
      }

      setConfirmationEmail(normalizedEmail);
      setConfirmationAccountType(accountType);
      setEmail(normalizedEmail);
      setPassword("");
      setConfirmPassword("");
      setView("confirmation");
    } catch {
      setErrorMessage("Something went wrong while creating your account.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendConfirmation() {
    resetMessages();

    if (!confirmationEmail) {
      setErrorMessage("We couldn't find the email address for this signup.");
      return;
    }

    setResending(true);

    try {
      const emailRedirectTo =
        confirmationAccountType === "employer"
          ? `${window.location.origin}/signup/employer/company`
          : `${window.location.origin}/auth/callback`;

      const { error } = await supabase.auth.resend({
        type: "signup",
        email: confirmationEmail,
        options: {
          emailRedirectTo,
        },
      });

      if (error) {
        setErrorMessage(
          "We couldn't resend the confirmation email. Please try again."
        );
        return;
      }

      setNoticeMessage(
        "A new confirmation email has been sent. Check your inbox."
      );
    } catch {
      setErrorMessage("Something went wrong. Please try again.");
    } finally {
      setResending(false);
    }
  }

  function handleReturnToLogin() {
    setTab("login");
    setView("form");
    setEmail(confirmationEmail);
    setPassword("");
    resetMessages();
  }

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !submitting && !resending) {
        onClose();
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [onClose, submitting, resending]);

  return (
    <div
      className="modal-backdrop auth-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <section
        className="save-modal auth-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
      >
        <button
          className="modal-close-button"
          type="button"
          aria-label="Close authentication dialog"
          onClick={onClose}
          disabled={submitting}
        >
          <X size={19} />
        </button>

        {view === "confirmation" ? (
          <div className="auth-modal-confirmation">
            <div className="modal-icon">
              <Mail size={23} />
            </div>

            <div className="modal-eyebrow">ACCOUNT CONFIRMATION</div>

            <h2 id="auth-modal-title">
              Check your email to confirm your account.
            </h2>

            <p className="auth-modal-intro">
              You're one step away from getting started with MuvFwd.
            </p>

            <div className="auth-form-notice" role="status">
              <strong>Confirmation email sent</strong>

              <p>We've sent a confirmation link to:</p>

              <strong className="auth-confirmation-email">
                {confirmationEmail}
              </strong>

              <p>
                To activate your{" "}
                {confirmationAccountType === "employer"
                  ? "employer"
                  : "job seeker"}{" "}
                account, open the email from Supabase and click the
                confirmation link.
              </p>

              <p>
                Once your email is confirmed, return to MuvFwd and sign
                in using the email address and password you registered
                with.
              </p>

              <p>
                Can't find the email? Check your spam or junk folder.
              </p>
            </div>

            {errorMessage && (
              <p className="auth-form-error" role="alert">
                {errorMessage}
              </p>
            )}

            {noticeMessage && (
              <p className="auth-form-notice" role="status">
                {noticeMessage}
              </p>
            )}

            <button
              className="modal-primary-button auth-modal-primary"
              type="button"
              onClick={handleReturnToLogin}
            >
              I'VE CONFIRMED MY EMAIL — SIGN IN
            </button>

            <button
              className="auth-modal-secondary-button"
              type="button"
              onClick={handleResendConfirmation}
              disabled={resending}
            >
              {resending ? "SENDING..." : "RESEND CONFIRMATION EMAIL"}
            </button>
          </div>
        ) : (
          <>
            <div className="modal-icon">
              {tab === "login" ? (
                <LogIn size={23} />
              ) : (
                <UserRound size={23} />
              )}
            </div>

            <div className="modal-eyebrow">
              {tab === "login" ? "WELCOME BACK" : "GET STARTED"}
            </div>

            <h2 id="auth-modal-title">
              {tab === "login"
                ? "Good to have you back."
                : "Make your next move."}
            </h2>

            <p className="auth-modal-intro">
              {tab === "login"
                ? "Sign in to continue to your MuvFwd account."
                : "Create an account to get ready for what's next."}
            </p>

            <div className="auth-modal-tabs" role="tablist">
              <button
                className={`auth-modal-tab ${
                  tab === "login" ? "active" : ""
                }`}
                type="button"
                role="tab"
                aria-selected={tab === "login"}
                onClick={() => switchTab("login")}
              >
                LOG IN
              </button>

              <button
                className={`auth-modal-tab ${
                  tab === "signup" ? "active" : ""
                }`}
                type="button"
                role="tab"
                aria-selected={tab === "signup"}
                onClick={() => switchTab("signup")}
              >
                SIGN UP
              </button>
            </div>

            {tab === "signup" && (
              <div className="auth-modal-account-types">
                <span className="auth-modal-field-label">
                  I WANT TO JOIN AS A
                </span>

                <div className="auth-modal-account-options">
                  <button
                    className={`auth-modal-account-option ${
                      accountType === "job_seeker" ? "selected" : ""
                    }`}
                    type="button"
                    aria-pressed={accountType === "job_seeker"}
                    onClick={() => setAccountType("job_seeker")}
                  >
                    <UserRound size={18} />
                    <span>Job Seeker</span>
                    {accountType === "job_seeker" && (
                      <Check size={15} />
                    )}
                  </button>

                  <button
                    className={`auth-modal-account-option ${
                      accountType === "employer" ? "selected" : ""
                    }`}
                    type="button"
                    aria-pressed={accountType === "employer"}
                    onClick={() => setAccountType("employer")}
                  >
                    <BriefcaseBusiness size={18} />
                    <span>Employer</span>
                    {accountType === "employer" && (
                      <Check size={15} />
                    )}
                  </button>
                </div>
              </div>
            )}

            <form
              className="auth-form auth-modal-form"
              onSubmit={tab === "login" ? handleLogin : handleSignup}
            >
              {tab === "signup" && (
                <div className="auth-modal-name-fields">
                  <label className="auth-field">
                    <span>First name</span>
                    <input
                      type="text"
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(event) =>
                        setFirstName(event.target.value)
                      }
                      placeholder="First name"
                      required
                    />
                  </label>

                  <label className="auth-field">
                    <span>Last name</span>
                    <input
                      type="text"
                      autoComplete="family-name"
                      value={lastName}
                      onChange={(event) =>
                        setLastName(event.target.value)
                      }
                      placeholder="Last name"
                      required
                    />
                  </label>
                </div>
              )}

              <label className="auth-field">
                <span>Email address</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </label>

              <label className="auth-field">
                <span>Password</span>

                <div className="auth-password-wrap">
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      tab === "login"
                        ? "current-password"
                        : "new-password"
                    }
                    value={password}
                    onChange={(event) =>
                      setPassword(event.target.value)
                    }
                    placeholder={
                      tab === "signup"
                        ? "At least 10 characters"
                        : "Enter your password"
                    }
                    minLength={tab === "signup" ? 10 : undefined}
                    maxLength={128}
                    required
                  />

                  <button
                    className="auth-password-toggle"
                    type="button"
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    onClick={() =>
                      setShowPassword((current) => !current)
                    }
                  >
                    {showPassword ? (
                      <EyeOff size={17} />
                    ) : (
                      <Eye size={17} />
                    )}
                  </button>
                </div>
              </label>

              {tab === "signup" && (
                <>
                  <label className="auth-field">
                    <span>Confirm password</span>

                    <div className="auth-password-wrap">
                      <input
                        type={
                          showConfirmPassword ? "text" : "password"
                        }
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(event) =>
                          setConfirmPassword(event.target.value)
                        }
                        placeholder="Re-enter your password"
                        minLength={10}
                        maxLength={128}
                        required
                      />

                      <button
                        className="auth-password-toggle"
                        type="button"
                        aria-label={
                          showConfirmPassword
                            ? "Hide password"
                            : "Show password"
                        }
                        onClick={() =>
                          setShowConfirmPassword((current) => !current)
                        }
                      >
                        {showConfirmPassword ? (
                          <EyeOff size={17} />
                        ) : (
                          <Eye size={17} />
                        )}
                      </button>
                    </div>
                  </label>

                  <label className="auth-modal-terms">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(event) =>
                        setAcceptedTerms(event.target.checked)
                      }
                    />
                    <span>
                      I agree to the terms and privacy policy.
                    </span>
                  </label>
                </>
              )}

              {errorMessage && (
                <p className="auth-form-error" role="alert">
                  {errorMessage}
                </p>
              )}

              {noticeMessage && (
                <p className="auth-form-notice" role="status">
                  {noticeMessage}
                </p>
              )}

              <button
                className="modal-primary-button auth-modal-primary"
                type="submit"
                disabled={submitting}
              >
                {submitting
                  ? "PLEASE WAIT..."
                  : tab === "login"
                    ? "SIGN IN"
                    : "CREATE ACCOUNT"}
                {!submitting && <ArrowUpRight size={16} />}
              </button>
            </form>

            {tab === "login" ? (
              <div className="auth-modal-footer">
                <Link
                  to="/forgot-password"
                  onClick={onClose}
                >
                  Forgot your password?
                </Link>

                <p>
                  New to MuvFwd?{" "}
                  <button
                    type="button"
                    onClick={() => switchTab("signup")}
                  >
                    Create an account
                  </button>
                </p>
              </div>
            ) : (
              <p className="auth-modal-footer-text">
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchTab("login")}
                >
                  Sign in
                </button>
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
