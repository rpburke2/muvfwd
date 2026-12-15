import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowUpRight,
  Bookmark,
  BriefcaseBusiness,
  Check,
  Clock3,
  MapPin,
  Moon,
  Search,
  SlidersHorizontal,
  Sun,
  X,
  CircleUserRound,
  LogIn,
  LogOut,
  Eye,
  EyeOff,
  Mail,
  UserRound,
} from "lucide-react";

import type {
  EmploymentType,
  Job,
  JobSource,
  WorkplaceType,
} from "./types/job.js";

import {
  filterJobsByDefaultFreshness,
  getJobFreshnessForJob,
  type JobFreshness,
} from "./utils/jobFreshness.js";

import { getSafeExternalUrl } from "./utils/safeExternalUrl.js";
import { getRequiredSourceAttribution } from "./utils/sourceAttribution.js";

import {
  DEFAULT_PAGE_SIZE,
  clampPage,
  getPageCount,
  getPageSlice,
  getPageTokens,
  getResultRange,
} from "./utils/jobPagination.js";

import {
  buildSuggestionIndex,
  getJobSuggestions,
  getSuggestionKeyAction,
  type JobSuggestion,
} from "./utils/jobSuggestions.js";

import "./App.css";

import { Link, useLocation, useNavigate } from "react-router-dom";

import type { User } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";

type SortOption =
  | "newest"
  | "oldest"
  | "verified"
  | "company"
  | "title";

type AccountType = "job_seeker" | "employer";
type AuthTab = "login" | "signup";
type AuthView = "form" | "confirmation";

const workplaceFilters: { value: WorkplaceType; label: string }[] = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
];

const employmentFilters: { value: EmploymentType; label: string }[] = [
  { value: "full-time", label: "Full-time" },
  { value: "part-time", label: "Part-time" },
  { value: "contract", label: "Contract" },
];

const advancedEmploymentFilters: { value: EmploymentType; label: string }[] = [
  { value: "internship", label: "Internship" },
  { value: "temporary", label: "Temporary" },
];

const sourceFilters: { value: JobSource; label: string }[] = [
  { value: "greenhouse", label: "Greenhouse" },
  { value: "lever", label: "Lever" },
  { value: "ashby", label: "Ashby" },
  { value: "workable", label: "Workable" },
  { value: "recruitee", label: "Recruitee" },
  { value: "smartrecruiters", label: "SmartRecruiters" },
  { value: "remoteok", label: "RemoteOK" },
  { value: "weworkremotely", label: "We Work Remotely" },
  { value: "jobicy", label: "Jobicy" },
  { value: "himalayas", label: "Himalayas" },
  { value: "adzuna", label: "Adzuna" },
  { value: "usajobs", label: "USAJobs" },
];

const suggestionKindLabels: Record<JobSuggestion["kind"], string> = {
  title: "Job title",
  company: "Company",
  skill: "Skill",
  location: "Location",
};

const freshnessFilters: { value: JobFreshness; label: string }[] = [
  { value: "fresh", label: "Fresh (0–30 days)" },
  { value: "recent", label: "Recent (31–60 days)" },
  { value: "older", label: "Older (61–90 days)" },
  { value: "aged", label: "Aged (91–180 days)" },
  { value: "unknown", label: "Date unknown" },
];

const sortOptions: { value: SortOption; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "verified", label: "Recently verified" },
  { value: "company", label: "Company A–Z" },
  { value: "title", label: "Job title A–Z" },
];

function getCompanyInitials(company: string): string {
  return company
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
}

function getCompanyColor(source: Job["source"]): string {
  switch (source) {
    case "greenhouse":
      return "violet";
    case "lever":
      return "dark";
    case "ashby":
    case "smartrecruiters":
      return "blue";
    case "workable":
    case "recruitee":
      return "violet";
    default:
      return "yellow";
  }
}

function formatWorkplace(value: Job["workplaceType"]): string {
  switch (value) {
    case "remote":
      return "Remote";
    case "hybrid":
      return "Hybrid";
    case "onsite":
      return "On-site";
    default:
      return "Work arrangement not listed";
  }
}

function formatEmployment(value: Job["employmentType"]): string {
  switch (value) {
    case "full-time":
      return "Full-time";
    case "part-time":
      return "Part-time";
    case "contract":
      return "Contract";
    case "internship":
      return "Internship";
    case "temporary":
      return "Temporary";
    default:
      return "Employment type not listed";
  }
}

function formatSalary(job: Job): string {
  if (
    typeof job.salaryMin !== "number" &&
    typeof job.salaryMax !== "number"
  ) {
    return "Compensation not listed";
  }

  const currency = job.salaryCurrency || "USD";

  const formatAmount = (amount: number): string =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
      notation: amount >= 1_000_000 ? "compact" : "standard",
    }).format(amount);

  let salary: string;

  if (
    typeof job.salaryMin === "number" &&
    typeof job.salaryMax === "number"
  ) {
    salary = `${formatAmount(job.salaryMin)} – ${formatAmount(job.salaryMax)}`;
  } else if (typeof job.salaryMin === "number") {
    salary = `From ${formatAmount(job.salaryMin)}`;
  } else {
    salary = `Up to ${formatAmount(job.salaryMax!)}`;
  }

  if (job.salaryInterval) {
    const interval = job.salaryInterval.toLowerCase();

    if (interval.includes("year")) salary += " / year";
    else if (interval.includes("month")) salary += " / month";
    else if (interval.includes("hour")) salary += " / hour";
    else if (interval.includes("week")) salary += " / week";
  }

  return salary;
}

function formatPostedDate(postedAt?: string): string {
  if (!postedAt) return "Date unknown";

  const date = new Date(postedAt);

  if (Number.isNaN(date.getTime())) return "Date unknown";

  return `Posted ${date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;
}

function formatVerifiedDate(lastVerifiedAt: string): string {
  const date = new Date(lastVerifiedAt);

  if (Number.isNaN(date.getTime())) {
    return "Verification date unavailable";
  }

  return `Source checked ${date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;
}

function getValidTimestamp(value?: string): number | null {
  if (!value) return null;

  const timestamp = new Date(value).getTime();

  return Number.isNaN(timestamp) ? null : timestamp;
}

function compareDates(
  dateA: string | undefined,
  dateB: string | undefined,
  direction: "ascending" | "descending"
): number {
  const timestampA = getValidTimestamp(dateA);
  const timestampB = getValidTimestamp(dateB);

  // Dates that are missing or invalid always go last.
  if (timestampA === null && timestampB === null) return 0;
  if (timestampA === null) return 1;
  if (timestampB === null) return -1;

  return direction === "ascending"
    ? timestampA - timestampB
    : timestampB - timestampA;
}

interface AccountMenuProps {
  onOpenAuth: () => void;
}

function AccountMenu({ onOpenAuth }: AccountMenuProps) {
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

function AuthModal({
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

function App() {
  const location = useLocation();
  const navigate = useNavigate();

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return window.localStorage.getItem("muvfwd-theme") === "dark"
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  });

  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("newest");
  const [page, setPage] = useState(1);

  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  const [selectedWorkplaces, setSelectedWorkplaces] = useState<
    WorkplaceType[]
  >([]);

  const [selectedEmployment, setSelectedEmployment] = useState<
    EmploymentType[]
  >([]);

  const [selectedSources, setSelectedSources] = useState<JobSource[]>([]);
  const [selectedFreshness, setSelectedFreshness] = useState<JobFreshness[]>(
    []
  );

  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // The modal can be opened from legacy login/signup URLs.
  const [authModalTab, setAuthModalTab] = useState<AuthTab>("login");
  const [authModalAccountType, setAuthModalAccountType] =
    useState<AccountType>("job_seeker");

  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // Convert old page-based authentication URLs into the shared modal.
  useEffect(() => {
    const authRoutes: Record<
      string,
      { tab: AuthTab; accountType: AccountType }
    > = {
      "/login": {
        tab: "login",
        accountType: "job_seeker",
      },
      "/signup": {
        tab: "signup",
        accountType: "job_seeker",
      },
      "/signup/job-seeker": {
        tab: "signup",
        accountType: "job_seeker",
      },
      "/signup/employer": {
        tab: "signup",
        accountType: "employer",
      },
    };

    const authRoute = authRoutes[location.pathname];

    if (!authRoute) return;

    setAuthModalTab(authRoute.tab);
    setAuthModalAccountType(authRoute.accountType);
    setAuthModalOpen(true);

    // Keep any protected destination passed by a redirect.
    navigate("/", {
      replace: true,
      state: location.state,
    });
  }, [location.pathname, location.state, navigate]);

  function openAuthModal(
    tab: AuthTab = "login",
    accountType: AccountType = "job_seeker"
  ) {
    setAuthModalTab(tab);
    setAuthModalAccountType(accountType);
    setAuthModalOpen(true);
  }

  useEffect(() => {
    try {
      window.localStorage.setItem("muvfwd-theme", theme);
    } catch {
      // Theme persistence is optional when storage is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    let active = true;

    async function loadJobs(): Promise<void> {
      try {
        const response = await fetch("/jobs.json", {
          headers: {
            Accept: "application/json",
          },
        });

        if (!response.ok) {
          throw new Error(
            `The job dataset could not be loaded (${response.status}).`
          );
        }

        const data: unknown = await response.json();

        if (!Array.isArray(data)) {
          throw new Error("The job dataset has an unexpected format.");
        }

        if (active) {
          setJobs(data as Job[]);
          setLoadError("");
        }
      } catch (error: unknown) {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Something went wrong while loading jobs."
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadJobs();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 160);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [search]);

  useEffect(() => {
    if (!suggestionsOpen) return;

    function handlePointerDown(event: PointerEvent): void {
      if (
        searchWrapRef.current &&
        !searchWrapRef.current.contains(event.target as Node)
      ) {
        setSuggestionsOpen(false);
        setActiveSuggestion(-1);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [suggestionsOpen]);

  useEffect(() => {
    if (!saveModalOpen) return;

    function handleEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setSaveModalOpen(false);
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [saveModalOpen]);

  function toggleWorkplace(value: WorkplaceType): void {
    setSelectedWorkplaces((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function toggleEmployment(value: EmploymentType): void {
    setSelectedEmployment((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function toggleSource(value: JobSource): void {
    setSelectedSources((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function toggleFreshness(value: JobFreshness): void {
    setSelectedFreshness((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function clearFilters(): void {
    setSelectedWorkplaces([]);
    setSelectedEmployment([]);
    setSelectedSources([]);
    setSelectedFreshness([]);
  }

  const activeAdvancedFilterCount =
    selectedEmployment.filter(
      (value) => value === "internship" || value === "temporary"
    ).length +
    selectedSources.length +
    selectedFreshness.length;

  const activeFilterCount =
    selectedWorkplaces.length +
    selectedEmployment.length +
    selectedSources.length +
    selectedFreshness.length;

  const filteredJobs = useMemo(() => {
    const query = search.trim().toLowerCase();
    const eligibleJobs = filterJobsByDefaultFreshness(jobs);

    const results = eligibleJobs.filter((job) => {
      const locationText = [
        job.location,
        ...job.locations,
      ].join(" ");

      // Search only information represented in the listing interface.
      // Full job descriptions are intentionally excluded.
      const searchableText = [
        job.title,
        job.company,
        job.department ?? "",
        locationText,
        ...(job.tags ?? []),
        formatWorkplace(job.workplaceType),
        formatEmployment(job.employmentType),
      ]
        .join(" ")
        .toLowerCase();

      const matchesSearch =
        !query || searchableText.includes(query);

      const matchesWorkplace =
        selectedWorkplaces.length === 0 ||
        selectedWorkplaces.includes(job.workplaceType);

      const matchesEmployment =
        selectedEmployment.length === 0 ||
        selectedEmployment.includes(job.employmentType);

      const matchesSource =
        selectedSources.length === 0 ||
        selectedSources.includes(job.source);

      const freshness = getJobFreshnessForJob(job);

      const matchesFreshness =
        selectedFreshness.length === 0 ||
        selectedFreshness.includes(freshness.status);

      return (
        matchesSearch &&
        matchesWorkplace &&
        matchesEmployment &&
        matchesSource &&
        matchesFreshness
      );
    });

    return results.sort((a, b) => {
      switch (sortBy) {
        case "newest":
          return compareDates(a.postedAt, b.postedAt, "descending");

        case "oldest":
          return compareDates(a.postedAt, b.postedAt, "ascending");

        case "verified":
          return compareDates(
            a.lastVerifiedAt,
            b.lastVerifiedAt,
            "descending"
          );

        case "company":
          return a.company.localeCompare(b.company, "en", {
            sensitivity: "base",
            numeric: true,
          });

        case "title":
          return a.title.localeCompare(b.title, "en", {
            sensitivity: "base",
            numeric: true,
          });

        default:
          return 0;
      }
    });
  }, [
    jobs,
    search,
    selectedWorkplaces,
    selectedEmployment,
    selectedSources,
    selectedFreshness,
    sortBy,
  ]);

  const suggestionIndex = useMemo(
    () => buildSuggestionIndex(jobs),
    [jobs]
  );

  const suggestions = useMemo(
    () =>
      suggestionsOpen && debouncedSearch.trim()
        ? getJobSuggestions(suggestionIndex, debouncedSearch, 8)
        : [],
    [suggestionIndex, debouncedSearch, suggestionsOpen]
  );

  useEffect(() => {
    setActiveSuggestion(-1);
  }, [debouncedSearch]);

  // Every search/filter/sort change starts a new result set at page 1.
  useEffect(() => {
    setPage(1);
  }, [
    search,
    selectedWorkplaces,
    selectedEmployment,
    selectedSources,
    selectedFreshness,
    sortBy,
  ]);

  // A data refresh or filter change can invalidate the current page.
  useEffect(() => {
    setPage((current) =>
      clampPage(current, filteredJobs.length, DEFAULT_PAGE_SIZE)
    );
  }, [filteredJobs.length]);

  const pageCount = getPageCount(
    filteredJobs.length,
    DEFAULT_PAGE_SIZE
  );
  const safePage = clampPage(
    page,
    filteredJobs.length,
    DEFAULT_PAGE_SIZE
  );
  const pageJobs = getPageSlice(
    filteredJobs,
    safePage,
    DEFAULT_PAGE_SIZE
  );
  const resultRange = getResultRange(
    safePage,
    filteredJobs.length,
    DEFAULT_PAGE_SIZE
  );
  const pageTokens = getPageTokens(
    safePage,
    filteredJobs.length,
    DEFAULT_PAGE_SIZE
  );

  function scrollToResults(): void {
    document.getElementById("job-results")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  function changePage(nextPage: number): void {
    setPage(
      clampPage(nextPage, filteredJobs.length, DEFAULT_PAGE_SIZE)
    );
    scrollToResults();
  }

  function applySearch(): void {
    setPage(1);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
    scrollToResults();
  }

  function selectSuggestion(suggestion: JobSuggestion): void {
    setSearch(suggestion.value);
    setDebouncedSearch(suggestion.value);
    setPage(1);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
    scrollToResults();
  }

  function handleSearchKeyDown(
    event: ReactKeyboardEvent<HTMLInputElement>
  ): void {
    // Let the native search input clear itself when no suggestion list is open.
    if (event.key === "Escape" && !suggestionsOpen) return;

    const action = getSuggestionKeyAction(
      event.key,
      activeSuggestion,
      suggestions.length
    );

    if (!action) return;

    if (action.type === "move") {
      event.preventDefault();
      setActiveSuggestion(action.index);
      setSuggestionsOpen(true);
      return;
    }

    if (action.type === "select") {
      event.preventDefault();
      const suggestion = suggestions[action.index];
      if (suggestion) selectSuggestion(suggestion);
      return;
    }

    if (action.type === "close") {
      event.preventDefault();
      setSuggestionsOpen(false);
      setActiveSuggestion(-1);
      return;
    }

    event.preventDefault();
    applySearch();
  }

  return (
    <div className="app-shell" data-theme={theme}>
      <header className="site-header">
        <a className="wordmark" href="#" aria-label="MuvFwd home">
          <span className="wordmark-symbol">m</span>
          <span>muvfwd</span>
          <span className="wordmark-period">.</span>
        </a>

        <nav className="main-nav" aria-label="Main navigation">
          <a className="nav-link active" href="#discover">
            Discover
          </a>
          <a className="nav-link" href="#how-it-works">
            How it works
          </a>
          <a className="nav-link" href="#about">
            About
          </a>
        </nav>

        <div className="header-actions">
          <button
            className="header-cta"
            type="button"
            onClick={() => openAuthModal("signup", "employer")}
          >
            POST A JOB <ArrowUpRight size={15} />
          </button>

          <button
            className="theme-toggle icon-button"
            type="button"
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            onClick={() =>
              setTheme((current) =>
                current === "light" ? "dark" : "light"
              )
            }
          >
            {theme === "light" ? (
              <Moon size={18} />
            ) : (
              <Sun size={18} />
            )}
          </button>

          <AccountMenu
            onOpenAuth={() => openAuthModal("login")}
          />
        </div>
      </header>

      <main>
        <section className="hero-section">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="eyebrow-dot" />
              A BETTER WAY TO FIND WHAT'S NEXT
            </div>

            <h1>
              Your next move
              <br />
              starts <span>somewhere.</span>
            </h1>

            <p className="hero-description">
              The opportunities are out there. We bring them together,
              check the details, and help you find the ones worth your
              time.
            </p>

            <a className="primary-cta" href="#discover">
              MOVE FORWARD <ArrowUpRight size={18} />
            </a>

            <div className="hero-footnote">
              <span className="footnote-check">
                <Check size={13} />
              </span>
              No account needed to start exploring
            </div>
          </div>

          <div
            className="hero-art"
            aria-label="MuvFwd visual brand graphic"
          >
            <div className="art-orbit orbit-one" />
            <div className="art-orbit orbit-two" />
            <div className="art-cross cross-one" />
            <div className="art-cross cross-two" />

            <div className="art-center">
              <span className="art-center-small">THE NEXT</span>
              <span className="art-center-large">
                MOVE<span>.</span>
              </span>
              <ArrowUpRight
                className="art-arrow"
                size={34}
                strokeWidth={1.5}
              />
            </div>

            <div className="art-note note-top">LESS SCROLLING</div>
            <div className="art-note note-bottom">MORE MOVING</div>
            <div className="art-yellow-mark" />
          </div>
        </section>

        <section className="discovery-section" id="discover">
          <div className="section-heading">
            <div>
              <div className="eyebrow section-eyebrow">
                <span className="eyebrow-dot" />
                THE OPPORTUNITY BOARD
              </div>

              <h2>
                Open <span>Roles</span>
              </h2>

              <p>
                A clearer view of what's out there. Start with a search
                or see what's worth a closer look.
              </p>
            </div>

            <div className="listing-count">
              <span className="count-number">
                {loading ? "..." : filteredJobs.length}
              </span>
              <span className="count-label">
                {loading ? "LOADING JOBS" : "OPEN OPPORTUNITIES"}
              </span>
            </div>
          </div>

          <div className="search-panel">
            <div className="search-input-wrap" ref={searchWrapRef}>
              <Search size={19} />
              <input
                type="search"
                placeholder="Job title, company, location, or keyword"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                  setSuggestionsOpen(true);
                  setActiveSuggestion(-1);
                }}
                onFocus={() => {
                  if (search.trim()) setSuggestionsOpen(true);
                }}
                onKeyDown={handleSearchKeyDown}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={suggestions.length > 0}
                aria-controls="job-search-suggestions"
                aria-activedescendant={
                  activeSuggestion >= 0
                    ? `job-suggestion-${activeSuggestion}`
                    : undefined
                }
                aria-label="Search company names, job titles, skills, locations, and listing details"
              />

              {suggestions.length > 0 && (
                <ul
                  className="search-suggestions"
                  id="job-search-suggestions"
                  role="listbox"
                  aria-label="Search suggestions"
                >
                  {suggestions.map((suggestion, index) => (
                    <li
                      key={`${suggestion.kind}:${suggestion.value}`}
                      id={`job-suggestion-${index}`}
                      role="option"
                      aria-selected={activeSuggestion === index}
                      className={
                        activeSuggestion === index ? "active" : undefined
                      }
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActiveSuggestion(index)}
                      onClick={() => selectSuggestion(suggestion)}
                    >
                      <span className="suggestion-kind">
                        {suggestionKindLabels[suggestion.kind]}
                      </span>
                      <span className="suggestion-value">
                        {suggestion.value}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <button
              className={`advanced-filter-button ${
                advancedFiltersOpen || activeAdvancedFilterCount > 0
                  ? "selected"
                  : ""
              }`}
              type="button"
              onClick={() =>
                setAdvancedFiltersOpen((current) => !current)
              }
              aria-expanded={advancedFiltersOpen}
              aria-controls="advanced-filters"
            >
              <SlidersHorizontal size={17} />
              Filters
              {activeAdvancedFilterCount > 0 && (
                <span className="advanced-filter-count">
                  {activeAdvancedFilterCount}
                </span>
              )}
            </button>

            <button
              className="search-submit"
              type="button"
              onClick={applySearch}
            >
              SEARCH <ArrowUpRight size={16} />
            </button>
          </div>

          <div className="quick-filters" aria-label="Quick job filters">
            <span className="quick-filter-label">WORKPLACE</span>

            {workplaceFilters.map((filter) => (
              <button
                className={`quick-filter ${
                  selectedWorkplaces.includes(filter.value)
                    ? "selected"
                    : ""
                }`}
                key={filter.value}
                type="button"
                aria-pressed={selectedWorkplaces.includes(filter.value)}
                onClick={() => toggleWorkplace(filter.value)}
              >
                {selectedWorkplaces.includes(filter.value) && (
                  <Check size={12} />
                )}
                {filter.label}
              </button>
            ))}

            <span className="quick-filter-separator" />

            <span className="quick-filter-label">EMPLOYMENT</span>

            {employmentFilters.map((filter) => (
              <button
                className={`quick-filter ${
                  selectedEmployment.includes(filter.value)
                    ? "selected"
                    : ""
                }`}
                key={filter.value}
                type="button"
                aria-pressed={selectedEmployment.includes(filter.value)}
                onClick={() => toggleEmployment(filter.value)}
              >
                {selectedEmployment.includes(filter.value) && (
                  <Check size={12} />
                )}
                {filter.label}
              </button>
            ))}
          </div>

          {advancedFiltersOpen && (
            <div className="advanced-filters" id="advanced-filters">
              <div className="advanced-filters-heading">
                <div>
                  <h3>More ways to narrow it down</h3>
                  <p>Combine filters to find more relevant opportunities.</p>
                </div>

                <button
                  className="clear-filters-button"
                  type="button"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              </div>

              <div className="advanced-filter-groups">
                <div className="advanced-filter-group">
                  <h4>Additional employment types</h4>

                  {advancedEmploymentFilters.map((filter) => (
                    <label className="filter-checkbox" key={filter.value}>
                      <input
                        type="checkbox"
                        checked={selectedEmployment.includes(filter.value)}
                        onChange={() => toggleEmployment(filter.value)}
                      />
                      <span>{filter.label}</span>
                    </label>
                  ))}
                </div>

                <div className="advanced-filter-group">
                  <h4>Job source</h4>

                  {sourceFilters.map((filter) => (
                    <label className="filter-checkbox" key={filter.value}>
                      <input
                        type="checkbox"
                        checked={selectedSources.includes(filter.value)}
                        onChange={() => toggleSource(filter.value)}
                      />
                      <span>{filter.label}</span>
                    </label>
                  ))}
                </div>

                <div className="advanced-filter-group freshness-filter-group">
                  <h4>Posting freshness</h4>

                  {freshnessFilters.map((filter) => (
                    <label className="filter-checkbox" key={filter.value}>
                      <input
                        type="checkbox"
                        checked={selectedFreshness.includes(filter.value)}
                        onChange={() => toggleFreshness(filter.value)}
                      />
                      <span>{filter.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="results-toolbar">
            <span aria-live="polite">
              SHOWING{" "}
              <strong>
                {resultRange
                  ? `${resultRange.start}–${resultRange.end}`
                  : "0"}
              </strong>{" "}
              OF <strong>{filteredJobs.length}</strong> OPPORTUNITIES
              {activeFilterCount > 0 && (
                <button
                  className="toolbar-clear-button"
                  type="button"
                  onClick={clearFilters}
                >
                  Clear all filters
                </button>
              )}
            </span>

            <label className="sort-control">
              <span className="sr-only">Sort</span>
              <select
                className="sort-button"
                value={sortBy}
                onChange={(event) =>
                  setSortBy(event.target.value as SortOption)
                }
                aria-label="Sort"
              >
                {sortOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="job-list" id="job-results">
            {loading && (
              <div className="empty-state" role="status">
                <Clock3 size={24} />
                <h3>Gathering opportunities.</h3>
                <p>Loading the latest available job dataset.</p>
              </div>
            )}

            {!loading && loadError && (
              <div className="empty-state" role="alert">
                <Search size={24} />
                <h3>We couldn't load the job listings.</h3>
                <p>{loadError}</p>
                <button
                  className="filter-button"
                  type="button"
                  onClick={() => window.location.reload()}
                >
                  Try again
                </button>
              </div>
            )}

            {!loading &&
              !loadError &&
              pageJobs.map((job) => {
                const freshness = getJobFreshnessForJob(job);

                const location =
                  job.location ||
                  job.locations.join(" · ") ||
                  "Location not listed";

                const department =
                  job.department || formatEmployment(job.employmentType);

                // The published feed is fetched at runtime, so its links are
                // not trusted. Only validated HTTP(S) URLs become anchors.
                const applicationUrl = getSafeExternalUrl(
                  job.applicationUrl
                );

                // Only feeds whose published terms explicitly require a
                // visible credit get one. Direct employer boards have no
                // card-level attribution requirement.
                const sourceAttribution =
                  getRequiredSourceAttribution(job);
                const sourceAttributionUrl = sourceAttribution
                  ? getSafeExternalUrl(sourceAttribution.href)
                  : null;

                return (
                  <article className="job-card" key={job.id}>
                    <div
                      className={`company-mark ${getCompanyColor(job.source)}`}
                      aria-hidden="true"
                    >
                      {getCompanyInitials(job.company)}
                    </div>

                    <div className="job-main">
                      <div className="job-company">
                        {job.company}
                      </div>

                      <h3>{job.title}</h3>

                      <div className="job-meta">
                        <span>
                          <MapPin size={14} />
                          {location}
                        </span>

                        <span>
                          <BriefcaseBusiness size={14} />
                          {formatWorkplace(job.workplaceType)}
                        </span>

                        <span>
                          <Clock3 size={14} />
                          {formatPostedDate(job.postedAt)}
                        </span>
                      </div>

                      <span
                        className={`department-tag freshness-tag freshness-${freshness.status}`}
                      >
                        {freshness.label}
                        {freshness.ageDays !== null
                          ? freshness.ageDays >= 60
                            ? " · 60+ days"
                            : ` · ${freshness.ageDays} days`
                          : ""}
                      </span>

                      <div className="job-verification">
                        {formatVerifiedDate(job.lastVerifiedAt)}
                        {sourceAttribution ? (
                          <>
                            {" · Source: "}
                            {sourceAttributionUrl ? (
                              <a
                                className="job-source-link"
                                href={sourceAttributionUrl}
                                target="_blank"
                                rel="noopener"
                              >
                                {sourceAttribution.label}
                              </a>
                            ) : (
                              sourceAttribution.label
                            )}
                          </>
                        ) : null}
                      </div>
                    </div>

                    <div className="job-extra">
                      <span className="department-tag">
                        {department}
                      </span>
                      <span className="job-salary">
                        {formatSalary(job)}
                      </span>
                    </div>

                    <div className="job-actions">
                      <button
                        className="save-button"
                        type="button"
                        aria-label="Save job — account required"
                        aria-haspopup="dialog"
                        onClick={() => setSaveModalOpen(true)}
                      >
                        <Bookmark size={18} />
                      </button>

                      {applicationUrl ? (
                        <a
                          className="job-open-button"
                          href={applicationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Apply for ${job.title} at ${job.company}`}
                        >
                          <ArrowUpRight size={19} />
                        </a>
                      ) : (
                        <span
                          className="job-open-button job-open-button-disabled"
                          role="img"
                          aria-label="Application link unavailable"
                          title="Application link unavailable"
                        >
                          <ArrowUpRight size={19} />
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}

            {!loading &&
              !loadError &&
              filteredJobs.length === 0 && (
                <div className="empty-state">
                  <Search size={24} />
                  <h3>No matches just yet.</h3>
                  <p>
                    Try a different search or clear one or more filters.
                  </p>
                  <button
                    className="filter-button"
                    type="button"
                    onClick={() => {
                      setSearch("");
                      clearFilters();
                    }}
                  >
                    Clear search and filters
                  </button>
                </div>
              )}
          </div>

          {!loading && !loadError && filteredJobs.length > 0 && (
            <nav
              className="job-pagination"
              aria-label="Job results pages"
            >
              <button
                className="pagination-step"
                type="button"
                onClick={() => changePage(safePage - 1)}
                disabled={safePage <= 1}
                aria-label="Previous page of job results"
              >
                Previous
              </button>

              <div className="pagination-pages">
                {pageTokens.map((token, index) =>
                  token === "ellipsis" ? (
                    <span
                      className="pagination-ellipsis"
                      key={`ellipsis-${index}`}
                      aria-hidden="true"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      className={`pagination-page ${
                        token === safePage ? "active" : ""
                      }`}
                      key={token}
                      type="button"
                      onClick={() => changePage(token)}
                      aria-label={`Go to page ${token}`}
                      aria-current={
                        token === safePage ? "page" : undefined
                      }
                    >
                      {token}
                    </button>
                  )
                )}
              </div>

              <button
                className="pagination-step"
                type="button"
                onClick={() => changePage(safePage + 1)}
                disabled={safePage >= pageCount}
                aria-label="Next page of job results"
              >
                Next
              </button>

              <span className="pagination-position">
                Page {safePage} of {pageCount}
              </span>
            </nav>
          )}

          <p className="demo-disclaimer">
            Listings are collected from public company career sources.
            Availability can change. Always confirm details on the
            employer's application page. Source verification means the
            listing was present when last checked; it does not guarantee
            the role is still accepting applications.
          </p>
        </section>

        <section className="closing-section" id="how-it-works">
          <div className="closing-kicker">
            LESS NOISE. MORE DIRECTION.
          </div>

          <h2>
            Spend less time
            <br />
            searching. More time
            <br />
            <span>moving forward.</span>
          </h2>

          <a className="primary-cta" href="#discover">
            FIND YOUR NEXT MOVE <ArrowUpRight size={18} />
          </a>
        </section>
      </main>

      <footer className="site-footer" id="about">
        <a className="wordmark footer-wordmark" href="#">
          <span className="wordmark-symbol">m</span>
          <span>muvfwd</span>
          <span className="wordmark-period">.</span>
        </a>

        <span>FIND IT. VERIFY IT. MOVE FORWARD.</span>
        <span>© 2026 MUVFWD</span>
      </footer>

      {saveModalOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setSaveModalOpen(false);
            }
          }}
        >
          <section
            className="save-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-modal-title"
            aria-describedby="save-modal-description"
          >
            <button
              className="modal-close-button"
              type="button"
              aria-label="Close dialog"
              onClick={() => setSaveModalOpen(false)}
            >
              <X size={19} />
            </button>

            <div className="modal-icon">
              <Bookmark size={23} />
            </div>

            <div className="modal-eyebrow">KEEP YOUR OPTIONS OPEN</div>

            <h2 id="save-modal-title">Save jobs for later.</h2>

            <p id="save-modal-description">
              Saving jobs isn't available just yet. For now, you can
              browse opportunities and apply directly through the
              employer's website without creating an account.
            </p>

            <button
              className="modal-primary-button"
              type="button"
              onClick={() => setSaveModalOpen(false)}
            >
              GOT IT
            </button>
          </section>
        </div>
      )}

      {authModalOpen && (
        <AuthModal
          onClose={() => setAuthModalOpen(false)}
          initialTab={authModalTab}
          initialAccountType={authModalAccountType}
        />
      )}
    </div>
  );
}

export default App;