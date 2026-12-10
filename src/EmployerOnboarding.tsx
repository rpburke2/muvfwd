
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LogOut, Moon, Sun, Building2, ShieldCheck, Clock } from "lucide-react";
import { supabase } from "./lib/supabase";
import { getSafeExternalUrl } from "./utils/safeExternalUrl";

type Theme = "light" | "dark";

type CompanyForm = {
  name: string;
  website: string;
  industry: string;
  company_size: string;
  headquarters_location: string;
  description: string;
};

type CompanyRecord = {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  company_size: string | null;
  headquarters_location: string | null;
  description: string | null;
  status: string;
};

type VerificationStatus =
  | "draft"
  | "pending"
  | "in_review"
  | "approved"
  | "rejected"
  | "needs_info";

type VerificationRecord = {
  id: string;
  company_id: string;
  status: VerificationStatus;
  submitted_by: string | null;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  updated_at: string;
};

type VerificationHistoryRecord = {
  id: string;
  event_type: string;
  previous_status: string | null;
  new_status: string;
  actor_id: string | null;
  notes: string | null;
  created_at: string;
};

const EMPTY_COMPANY: CompanyForm = {
  name: "",
  website: "",
  industry: "",
  company_size: "",
  headquarters_location: "",
  description: "",
};

const COMPANY_SIZE_OPTIONS = [
  "1-10",
  "11-50",
  "51-200",
  "201-500",
  "501-1000",
  "1001-5000",
  "5001-10000",
  "10000+",
];

const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  draft: "Draft",
  pending: "Pending review",
  in_review: "In review",
  approved: "Approved",
  rejected: "Changes requested",
  needs_info: "Additional information requested",
};

const VERIFICATION_DESCRIPTIONS: Record<VerificationStatus, string> = {
  draft:
    "Your company profile is saved, but it has not yet been submitted for verification.",
  pending:
    "Your submission has been received. The MuvFwd team will review your company information.",
  in_review:
    "Your submission is currently being reviewed by the MuvFwd team. No further action is needed right now.",
  approved:
    "Your company has passed verification. Employer posting access can be enabled when the posting feature is available.",
  rejected:
    "The MuvFwd team has reviewed your submission and requested changes. Review the notes below before resubmitting.",
  needs_info:
    "The MuvFwd team needs additional information before completing verification. Review the notes below and resubmit when ready.",
};

function getSavedTheme(): Theme {
  try {
    return window.localStorage.getItem("muvfwd-theme") === "dark"
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

function EmployerLayout({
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
        // Theme switching remains available without browser storage.
      }

      return next;
    });
  }

  return (
    <main className="auth-shell" data-theme={theme}>
      <header className="auth-header">
        <Link to="/" className="auth-wordmark" aria-label="MuvFwd home">
          muv<span>fwd</span><b>.</b>
        </Link>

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

function FormField({
  label,
  name,
  value,
  onChange,
  placeholder,
  maxLength,
  required = false,
  type = "text",
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  maxLength: number;
  required?: boolean;
  type?: string;
}) {
  return (
    <label className="auth-field">
      <span>{label}</span>
      <input
        type={type}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        required={required}
      />
    </label>
  );
}

function formatDate(value: string | null) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Not available";

  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function getHistoryLabel(eventType: string) {
  const labels: Record<string, string> = {
    submitted: "Submitted for verification",
    resubmitted: "Resubmitted for verification",
    review_started: "Review started",
    approved: "Company approved",
    rejected: "Changes requested",
    information_requested: "Additional information requested",
  };

  return labels[eventType] ?? "Verification updated";
}

/* =========================================
   EMPLOYER ACCOUNT REGISTRATION
========================================= */

export function EmployerSignupPage() {
  const navigate = useNavigate();

  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setErrorMessage("");
    setNotice("");

    const form = event.currentTarget;
    const data = new FormData(form);

    const firstName = String(data.get("firstName") ?? "").trim();
    const lastName = String(data.get("lastName") ?? "").trim();
    const email = String(data.get("email") ?? "").trim().toLowerCase();
    const password = String(data.get("password") ?? "");
    const confirmPassword = String(data.get("confirmPassword") ?? "");

    if (!firstName || !lastName) {
      setErrorMessage("Please enter your first and last name.");
      return;
    }

    if (password.length < 10 || password.length > 128) {
      setErrorMessage(
        "Your password must be between 10 and 128 characters.",
      );
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("Those passwords don't match. Please try again.");
      return;
    }

    setIsSubmitting(true);

    try {
      const { data: signupData, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/signup/employer/company`,
          data: {
  first_name: firstName.trim(),
  last_name: lastName.trim(),
  account_type: "employer",
},
        },
      });

      if (error) {
        throw error;
      }

      if (signupData.user && signupData.user.identities?.length === 0) {
        setErrorMessage(
          "We couldn't create an account with those details. If you already registered, try signing in or resetting your password.",
        );
        return;
      }

      form.reset();

      if (signupData.session) {
  navigate("/signup/employer/company", { replace: true });
} else {
  navigate("/signup/check-email", {
    replace: true,
    state: {
      email,
      accountType: "employer",
    },
  });
}
    } catch {
      setErrorMessage(
        "We couldn't create your account right now. Please check your information and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <EmployerLayout
      eyebrow="EMPLOYER REGISTRATION"
      title="Let's build your team."
      description="One MuvFwd account gives you access to your employer workspace and the ability to manage job postings."
    >
      <div className="auth-form-panel">
        <div className="auth-form-intro">
          <span className="auth-form-step">
            STEP 01 <span>OF 02</span>
          </span>
          <h2>Create your employer account</h2>
          <p>
            Create your MuvFwd login credentials to get started. In the next
            step, you'll set up your employer profile.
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
              placeholder="you@company.com"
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
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            <small>Use at least 10 characters.</small>
          </label>

          <label className="auth-field">
            <span>Confirm password</span>
            <input
              type="password"
              name="confirmPassword"
              autoComplete="new-password"
              placeholder="Enter your password again"
              minLength={10}
              maxLength={128}
              required
              disabled={isSubmitting}
            />
          </label>

          <label className="auth-consent">
            <input type="checkbox" name="terms" required disabled={isSubmitting} />
            <span>
              I agree to the <Link to="/terms">Terms of Service</Link> and
              acknowledge the <Link to="/privacy">Privacy Policy</Link>.
            </span>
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
        Your personal account information stays private.
      </p>
    </EmployerLayout>
  );
}

/* =========================================
   COMPANY PROFILE SETUP
========================================= */

export function EmployerCompanySetupPage() {
  const navigate = useNavigate();

  const [company, setCompany] = useState<CompanyForm>(EMPTY_COMPANY);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [userEmail, setUserEmail] = useState("");

  useEffect(() => {
    let isActive = true;

    async function checkAccount() {
      try {
        const {
          data: { user },
          error,
        } = await supabase.auth.getUser();

        if (error || !user) {
          navigate("/login", {
            replace: true,
            state: { requestedPath: "/signup/employer/company" },
          });
          return;
        }

        if (!isActive) return;

        setUserEmail(user.email ?? "");

        const { data: membership, error: membershipError } = await supabase
          .from("company_members")
          .select("company_id")
          .eq("user_id", user.id)
          .limit(1)
          .maybeSingle();

        if (membershipError) {
          throw membershipError;
        }

        if (membership) {
          navigate("/employer", { replace: true });
          return;
        }
      } catch {
        if (isActive) {
          setErrorMessage(
            "We couldn't verify your account. Please refresh the page or sign in again.",
          );
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    checkAccount();

    return () => {
      isActive = false;
    };
  }, [navigate]);

  function updateCompany<K extends keyof CompanyForm>(
    field: K,
    value: CompanyForm[K],
  ) {
    setCompany((current) => ({
      ...current,
      [field]: value,
    }));

    setErrorMessage("");
    setNotice("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setNotice("");

    const name = company.name.trim();

    if (name.length < 2 || name.length > 160) {
      setErrorMessage("Company name must be between 2 and 160 characters.");
      return;
    }

    const websiteInput = company.website.trim();
    const website = websiteInput
      ? getSafeExternalUrl(websiteInput)
      : null;

    if (websiteInput && !website) {
      setErrorMessage("Enter a valid company website address.");
      return;
    }

    setIsSubmitting(true);

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        navigate("/login", {
          replace: true,
          state: { requestedPath: "/signup/employer/company" },
        });
        return;
      }

      const { data: companyId, error: createError } = await supabase.rpc(
        "create_employer_company",
        {
          p_company_name: name,
        },
      );

      if (createError || !companyId) {
        throw createError ?? new Error("Company creation failed.");
      }

      const { error: updateError } = await supabase
        .from("companies")
        .update({
          name,
          website,
          industry: company.industry.trim() || null,
          company_size: company.company_size || null,
          headquarters_location:
            company.headquarters_location.trim() || null,
          description: company.description.trim() || null,
        })
        .eq("id", companyId);

      if (updateError) {
        console.error("Company profile update failed:", updateError);
        setNotice(
          "Your company account was created, but some company details couldn't be saved. You can complete them from your employer workspace.",
        );
      }

      navigate("/employer", { replace: true });
    } catch (error) {
      console.error("Employer company creation failed:", error);

      setErrorMessage(
        "We couldn't create your company profile. Please check your information and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <EmployerLayout
      eyebrow="COMPANY SETUP"
      title="Tell us about your company."
      description="Set up your organization's MuvFwd presence. You can update these details later."
    >
      {isLoading ? (
        <div className="profile-state-panel">
          <span className="profile-loading-indicator" />
          <p role="status">Checking your account...</p>
        </div>
      ) : (
        <div className="auth-form-panel employer-company-panel">
          <div className="auth-form-intro">
            <span className="auth-form-step">
              STEP 02 <span>OF 02</span>
            </span>
            <h2>Company information</h2>
            <p>
              Signed in as {userEmail || "your MuvFwd account"}. Your company
              will begin with pending verification.
            </p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            <FormField
              label="Company name"
              name="companyName"
              value={company.name}
              onChange={(value) => updateCompany("name", value)}
              placeholder="e.g. Acme Technologies"
              maxLength={160}
              required
            />

            <FormField
              label="Company website"
              name="website"
              value={company.website}
              onChange={(value) => updateCompany("website", value)}
              placeholder="https://www.example.com"
              maxLength={500}
              type="url"
            />

            <div className="auth-form-row">
              <FormField
                label="Industry"
                name="industry"
                value={company.industry}
                onChange={(value) => updateCompany("industry", value)}
                placeholder="e.g. Software"
                maxLength={120}
              />

              <label className="auth-field">
                <span>Company size</span>
                <select
                  value={company.company_size}
                  onChange={(event) =>
                    updateCompany("company_size", event.target.value)
                  }
                >
                  <option value="">Select company size</option>
                  {COMPANY_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>
                      {size} employees
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <FormField
              label="Headquarters location"
              name="headquarters"
              value={company.headquarters_location}
              onChange={(value) =>
                updateCompany("headquarters_location", value)
              }
              placeholder="City, state or country"
              maxLength={200}
            />

            <label className="auth-field">
              <span>Company description</span>
              <textarea
                value={company.description}
                onChange={(event) =>
                  updateCompany("description", event.target.value)
                }
                placeholder="Tell candidates what your company does and what makes your team unique..."
                maxLength={3000}
                rows={5}
              />
              <small>{company.description.length}/3000 characters</small>
            </label>

            {errorMessage && (
              <p className="auth-form-error" role="alert">
                {errorMessage}
              </p>
            )}

            {notice && (
              <p className="auth-form-notice" role="status">
                {notice}
              </p>
            )}

            <button
              className="auth-submit-button"
              type="submit"
              disabled={isSubmitting}
            >
              {isSubmitting ? "CREATING COMPANY..." : "CREATE COMPANY PROFILE"}
              <span aria-hidden="true">{isSubmitting ? "…" : "↗"}</span>
            </button>
          </form>

          <div className="auth-form-bottom">
            Need to use another account? <Link to="/login">Sign in</Link>
          </div>
        </div>
      )}

      <div className="auth-form-back">
        <Link to="/signup" className="auth-secondary-link">
          ← Back to account options
        </Link>
      </div>
    </EmployerLayout>
  );
}

/* =========================================
   EMPLOYER WORKSPACE
========================================= */

export function EmployerDashboardPage() {
  const navigate = useNavigate();

  const [company, setCompany] = useState<CompanyRecord | null>(null);
  const [verification, setVerification] =
    useState<VerificationRecord | null>(null);
  const [history, setHistory] = useState<VerificationHistoryRecord[]>([]);
  const [role, setRole] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isSubmittingVerification, setIsSubmittingVerification] =
    useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let isActive = true;

    async function loadWorkspace() {
      try {
        setErrorMessage("");

        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();

        if (userError || !user) {
          navigate("/login", {
            replace: true,
            state: { requestedPath: "/employer" },
          });
          return;
        }

        if (!isActive) return;

        setUserEmail(user.email ?? "");

        const { data: membership, error: membershipError } = await supabase
          .from("company_members")
          .select("company_id, role")
          .eq("user_id", user.id)
          .limit(1)
          .maybeSingle();

        if (membershipError) {
          throw membershipError;
        }

        if (!membership) {
          navigate("/signup/employer/company", { replace: true });
          return;
        }

        const { data: companyData, error: companyError } = await supabase
          .from("companies")
          .select(
            "id, name, website, industry, company_size, headquarters_location, description, status",
          )
          .eq("id", membership.company_id)
          .single();

        if (companyError) {
          throw companyError;
        }

        const { data: verificationData, error: verificationError } =
          await supabase
            .from("employer_verifications")
            .select(
              "id, company_id, status, submitted_by, submitted_at, reviewed_by, reviewed_at, review_notes, created_at, updated_at",
            )
            .eq("company_id", membership.company_id)
            .maybeSingle();

        if (verificationError) {
          throw verificationError;
        }

        let historyData: VerificationHistoryRecord[] = [];

        if (verificationData) {
          const { data: historyRows, error: historyError } = await supabase
            .from("employer_verification_history")
            .select(
              "id, event_type, previous_status, new_status, actor_id, notes, created_at",
            )
            .eq("verification_id", verificationData.id)
            .order("created_at", { ascending: false });

          if (historyError) {
            throw historyError;
          }

          historyData = (historyRows ?? []) as VerificationHistoryRecord[];
        }

        if (isActive) {
          setCompany(companyData as CompanyRecord);
          setVerification(
            (verificationData as VerificationRecord | null) ?? null,
          );
          setHistory(historyData);
          setRole(membership.role);
        }
      } catch (error) {
        console.error("Employer workspace loading failed:", error);

        if (isActive) {
          setErrorMessage(
            "We couldn't load your company workspace. Please refresh the page or sign in again.",
          );
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    loadWorkspace();

    return () => {
      isActive = false;
    };
  }, [navigate, refreshKey]);

  async function handleSubmitVerification() {
    if (!company || !verification) return;

    setIsSubmittingVerification(true);
    setErrorMessage("");
    setNotice("");

    try {
      const { error } = await supabase.rpc("submit_employer_verification", {
        p_company_id: company.id,
      });

      if (error) {
        throw error;
      }

      setNotice(
        "Your company verification has been submitted. The MuvFwd team will review your information.",
      );

      setRefreshKey((current) => current + 1);
    } catch (error) {
      console.error("Verification submission failed:", error);

      setErrorMessage(
        "We couldn't submit your company for verification. Please try again. If the issue continues, contact MuvFwd support.",
      );
    } finally {
      setIsSubmittingVerification(false);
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

  const canSubmitVerification =
  (role === "owner" || role === "admin") &&
  (verification?.status === "draft" ||
    verification?.status === "rejected" ||
    verification?.status === "needs_info") &&
  company?.status !== "suspended" &&
  company?.status !== "approved";

const verificationStatus = verification?.status ?? "draft";

  const safeCompanyWebsite = getSafeExternalUrl(company?.website);

  return (
    <EmployerLayout
      eyebrow="EMPLOYER WORKSPACE"
      title="Your team starts here."
      description="Manage your company presence and prepare to reach technology-focused candidates."
    >
      {isLoading ? (
        <div className="profile-state-panel">
          <span className="profile-loading-indicator" />
          <p role="status">Loading your company workspace...</p>
        </div>
      ) : errorMessage && !company ? (
        <div className="auth-placeholder-panel">
          <h2>We hit a snag.</h2>
          <p role="alert">{errorMessage}</p>
          <Link to="/signup/employer/company" className="auth-secondary-link">
            Return to company setup →
          </Link>
        </div>
      ) : company ? (
        <div className="profile-workspace">
          <div className="profile-workspace-header">
            <div>
              <span className="profile-section-eyebrow">YOUR COMPANY</span>
              <h2>{company.name}</h2>
              <p>
                {userEmail} · {role}
              </p>
            </div>

            <button
              className="profile-signout-button"
              type="button"
              onClick={handleSignOut}
              disabled={isSigningOut}
            >
              <LogOut size={15} />
              {isSigningOut ? "SIGNING OUT..." : "SIGN OUT"}
            </button>
          </div>

          <section className="profile-section">
            <div className="profile-section-heading">
              <span><Building2 size={17} /></span>
              <div>
                <h2>Company overview</h2>
                <p>Your organization's current MuvFwd profile.</p>
              </div>
            </div>

            <div className="employer-company-summary">
              {company.industry && (
                <div>
                  <span>INDUSTRY</span>
                  <strong>{company.industry}</strong>
                </div>
              )}

              {company.company_size && (
                <div>
                  <span>COMPANY SIZE</span>
                  <strong>{company.company_size} employees</strong>
                </div>
              )}

              {company.headquarters_location && (
                <div>
                  <span>HEADQUARTERS</span>
                  <strong>{company.headquarters_location}</strong>
                </div>
              )}

              {company.website && (
                <div>
                  <span>WEBSITE</span>
                  {safeCompanyWebsite ? (
                    <a
                      href={safeCompanyWebsite}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {company.website}
                    </a>
                  ) : (
                    <strong>{company.website}</strong>
                  )}
                </div>
              )}
            </div>

            {company.description && (
              <p className="employer-company-description">
                {company.description}
              </p>
            )}
          </section>

          <section className="profile-section employer-verification-section">
            <div className="profile-section-heading">
              <span><ShieldCheck size={17} /></span>
              <div>
                <h2>Company verification</h2>
                <p>
                  Your organization must be approved before it can publish
                  jobs.
                </p>
              </div>
            </div>

            {!verification ? (
              <div className="employer-status-panel">
                <span className="employer-status-indicator" />
                <div>
                  <strong>Verification record unavailable</strong>
                  <p>
                    We couldn't find a verification record for this company.
                    Please contact MuvFwd support rather than creating another
                    company account.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="employer-status-panel">
                  <span className="employer-status-indicator" />
                  <div>
                    <strong>
                      {company.status === "suspended"
                        ? "Company access suspended"
                        : VERIFICATION_LABELS[verificationStatus]}
                    </strong>
                    <p>
                      {company.status === "suspended"
                        ? "Your company is currently unable to publish jobs. Contact MuvFwd for assistance."
                        : VERIFICATION_DESCRIPTIONS[verificationStatus]}
                    </p>
                    {verification.submitted_at && (
                      <p>
                        Submitted: {formatDate(verification.submitted_at)}
                      </p>
                    )}
                    {verification.reviewed_at && (
                      <p>
                        Last reviewed: {formatDate(verification.reviewed_at)}
                      </p>
                    )}
                  </div>
                </div>

                {verification.review_notes && (
                  <div className="employer-company-description">
                    <strong>Review notes from MuvFwd</strong>
                    <p>{verification.review_notes}</p>
                  </div>
                )}

                {canSubmitVerification && (
                  <div className="employer-verification-action">
                    <button
                      className="auth-submit-button"
                      type="button"
                      onClick={handleSubmitVerification}
                      disabled={isSubmittingVerification}
                    >
                      {isSubmittingVerification
                        ? "SUBMITTING..."
                        : verification.status === "rejected"
                          ? "RESUBMIT FOR VERIFICATION"
                          : "SUBMIT FOR VERIFICATION"}
                      <span aria-hidden="true">
                        {isSubmittingVerification ? "…" : "↗"}
                      </span>
                    </button>
                    {role !== "owner" && role !== "admin" ? null : (
                      <p>
                        Submitting confirms that your company information is
                        ready for review.
                      </p>
                    )}
                  </div>
                )}

                {role !== "owner" && role !== "admin" &&
                  (verification.status === "draft" ||
                    verification.status === "rejected") && (
                    <p className="employer-company-description">
                      Only company owners and administrators can submit
                      verification requests.
                    </p>
                  )}
              </>
            )}

            {notice && (
              <p className="auth-form-notice profile-feedback" role="status">
                {notice}
              </p>
            )}

            {errorMessage && (
              <p className="auth-form-error profile-feedback" role="alert">
                {errorMessage}
              </p>
            )}
          </section>

          <section className="profile-section">
            <div className="profile-section-heading">
              <span><Clock size={17} /></span>
              <div>
                <h2>Verification history</h2>
                <p>A record of changes to your company's verification status.</p>
              </div>
            </div>

            {history.length === 0 ? (
              <p className="employer-company-description">
                No verification activity has been recorded yet.
              </p>
            ) : (
              <div className="employer-verification-history">
                {history.map((item) => (
                  <div className="employer-history-item" key={item.id}>
                    <div className="employer-history-marker" />
                    <div>
                      <strong>{getHistoryLabel(item.event_type)}</strong>
                      <p>{formatDate(item.created_at)}</p>
                      {item.notes && <p>{item.notes}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="profile-section">
            <div className="profile-section-heading">
              <span>02</span>
              <div>
                <h2>What's next?</h2>
                <p>Employer tools will become available as MuvFwd grows.</p>
              </div>
            </div>

            <p className="employer-company-description">
              Team invitations and job posting management are planned next.
              Verification approval does not automatically publish jobs or
              grant access to posting tools that have not yet been implemented.
            </p>
          </section>
        </div>
      ) : null}
    </EmployerLayout>
  );
}
