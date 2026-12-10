
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ShieldCheck,
  Building2,
  Clock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  LogOut,
  Sun,
  Moon,
} from "lucide-react";
import { supabase } from "./lib/supabase";
import { getSafeExternalUrl } from "./utils/safeExternalUrl";
import "./AdminDashboard.css";

type VerificationStatus =
  | "draft"
  | "pending"
  | "in_review"
  | "needs_info"
  | "approved"
  | "rejected";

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

type CompanyRecord = {
  id: string;
  name: string;
  website: string | null;
  description: string | null;
  industry: string | null;
  company_size: string | null;
  headquarters_location: string | null;
  status: string;
  created_by: string;
  created_at: string;
};

type HistoryRecord = {
  id: string;
  event_type: string;
  previous_status: string | null;
  new_status: string;
  actor_id: string | null;
  notes: string | null;
  created_at: string;
};

type QueueItem = {
  verification: VerificationRecord;
  company: CompanyRecord;
};

type AdminTheme = "light" | "dark";

const STATUS_LABELS: Record<VerificationStatus, string> = {
  draft: "Draft",
  pending: "Pending review",
  in_review: "In review",
  needs_info: "Information requested",
  approved: "Approved",
  rejected: "Rejected",
};

const HISTORY_LABELS: Record<string, string> = {
  submitted: "Submitted for verification",
  resubmitted: "Resubmitted for verification",
  review_started: "Review started",
  information_requested: "Additional information requested",
  changes_requested: "Changes requested",
  approved: "Company approved",
  rejected: "Verification rejected",
};

function formatDate(value: string | null) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Not available";

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function getInitialTheme(): AdminTheme {
  try {
    return localStorage.getItem("muvfwd-admin-theme") === "dark"
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

export default function AdminDashboard() {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [reviewNotes, setReviewNotes] = useState("");
  const [theme, setTheme] = useState<AdminTheme>(getInitialTheme);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const selectedItem = queue.find(
    (item) => item.verification.id === selectedId,
  );

  const safeCompanyWebsite = getSafeExternalUrl(
    selectedItem?.company.website,
  );

  useEffect(() => {
    try {
      localStorage.setItem("muvfwd-admin-theme", theme);
    } catch {
      // The dashboard still works if browser storage is unavailable.
    }
  }, [theme]);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage("");

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        setIsAdmin(false);
        setQueue([]);
        setErrorMessage("Please sign in to access the admin dashboard.");
        return;
      }

      const { data: adminResult, error: adminError } =
        await supabase.rpc("is_platform_admin");

      if (adminError) throw adminError;

      if (adminResult !== true) {
        setIsAdmin(false);
        setQueue([]);
        setErrorMessage(
          "Your account does not have permission to access this area.",
        );
        return;
      }

      setIsAdmin(true);

      const { data: verificationRows, error: verificationError } =
        await supabase
          .from("employer_verifications")
          .select(
            "id, company_id, status, submitted_by, submitted_at, reviewed_by, reviewed_at, review_notes, created_at, updated_at",
          )
          .order("submitted_at", { ascending: false, nullsFirst: false });

      if (verificationError) throw verificationError;

      const verifications =
        (verificationRows ?? []) as VerificationRecord[];

      if (verifications.length === 0) {
        setQueue([]);
        setSelectedId("");
        setHistory([]);
        return;
      }

      const companyIds = [
        ...new Set(verifications.map((item) => item.company_id)),
      ];

      const { data: companyRows, error: companyError } = await supabase
        .from("companies")
        .select(
          "id, name, website, description, industry, company_size, headquarters_location, status, created_by, created_at",
        )
        .in("id", companyIds);

      if (companyError) throw companyError;

      const companies = (companyRows ?? []) as CompanyRecord[];
      const companyMap = new Map(
        companies.map((company) => [company.id, company]),
      );

      const items = verifications.flatMap((verification) => {
        const company = companyMap.get(verification.company_id);
        return company ? [{ verification, company }] : [];
      });

      setQueue(items);

      setSelectedId((current) => {
        if (current && items.some((item) => item.verification.id === current)) {
          return current;
        }

        return (
          items.find((item) =>
            ["pending", "in_review", "needs_info"].includes(
              item.verification.status,
            ),
          )?.verification.id ?? items[0]?.verification.id ?? ""
        );
      });
    } catch (error) {
      console.error("Admin dashboard loading failed:", error);
      setErrorMessage(
        "We couldn't load the admin dashboard. Please refresh and try again.",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, refreshKey]);

  useEffect(() => {
    let isActive = true;

    async function loadHistory() {
      if (!selectedId || !isAdmin) {
        setHistory([]);
        return;
      }

      const { data, error } = await supabase
        .from("employer_verification_history")
        .select(
          "id, event_type, previous_status, new_status, actor_id, notes, created_at",
        )
        .eq("verification_id", selectedId)
        .order("created_at", { ascending: false });

      if (!isActive) return;

      if (error) {
        console.error("Verification history loading failed:", error);
        setHistory([]);
        return;
      }

      setHistory((data ?? []) as HistoryRecord[]);
    }

    loadHistory();

    return () => {
      isActive = false;
    };
  }, [selectedId, isAdmin, refreshKey]);

  async function runAction(
    action:
      | "begin"
      | "approve"
      | "reject"
      | "request_info"
      | "request_changes",
  ) {
    if (!selectedItem) return;

    const notes = reviewNotes.trim();

    if (
      ["reject", "request_info", "request_changes"].includes(action) &&
      !notes
    ) {
      setErrorMessage(
        "Please add review notes explaining the decision or requested changes.",
      );
      return;
    }

    setIsWorking(true);
    setErrorMessage("");
    setNotice("");

    try {
      let error;

      if (action === "begin") {
        ({ error } = await supabase.rpc(
          "begin_employer_verification_review",
          { p_verification_id: selectedItem.verification.id },
        ));
      } else if (action === "request_info") {
        ({ error } = await supabase.rpc(
          "request_employer_verification_information",
          {
            p_verification_id: selectedItem.verification.id,
            p_notes: notes,
          },
        ));
      } else if (action === "request_changes") {
        ({ error } = await supabase.rpc(
          "request_employer_verification_changes",
          {
            p_verification_id: selectedItem.verification.id,
            p_notes: notes,
          },
        ));
      } else {
        ({ error } = await supabase.rpc("decide_employer_verification", {
          p_verification_id: selectedItem.verification.id,
          p_decision: action,
          p_notes: notes || null,
        }));
      }

      if (error) throw error;

      const messages = {
        begin: "Review started.",
        approve: "Company verification approved.",
        reject: "Verification formally rejected.",
        request_info: "Additional information requested.",
        request_changes: "Changes requested. Verification remains open.",
      };

      setNotice(messages[action]);
      setReviewNotes("");
      setRefreshKey((current) => current + 1);
    } catch (error) {
      console.error("Verification action failed:", error);
      setErrorMessage(
        "That action couldn't be completed. The verification may have changed, or your permissions may have expired. Refresh and try again.",
      );
    } finally {
      setIsWorking(false);
    }
  }

  async function handleSignOut() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      setErrorMessage("We couldn't sign you out. Please try again.");
      return;
    }

    window.location.assign("/login");
  }

  const counts = {
    pending: queue.filter((item) => item.verification.status === "pending")
      .length,
    inReview: queue.filter(
      (item) => item.verification.status === "in_review",
    ).length,
    needsInfo: queue.filter(
      (item) => item.verification.status === "needs_info",
    ).length,
    approved: queue.filter(
      (item) => item.verification.status === "approved",
    ).length,
    rejected: queue.filter(
      (item) => item.verification.status === "rejected",
    ).length,
  };

  return (
    <main className={`auth-shell admin-shell admin-theme-${theme}`}>
      <header className="auth-header">
        <Link to="/" className="auth-wordmark" aria-label="MuvFwd home">
          muv<span>fwd</span><b>.</b>
        </Link>

        <div className="auth-header-actions">
          <span className="auth-eyebrow">
            <ShieldCheck size={15} /> PLATFORM ADMIN
          </span>

          <button
            className="admin-theme-toggle"
            type="button"
            onClick={() =>
              setTheme((current) => (current === "light" ? "dark" : "light"))
            }
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            aria-pressed={theme === "dark"}
            title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
          >
            {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
            <span>{theme === "light" ? "DARK MODE" : "LIGHT MODE"}</span>
          </button>

          <button
            className="profile-signout-button"
            type="button"
            onClick={handleSignOut}
          >
            <LogOut size={15} /> SIGN OUT
          </button>
        </div>
      </header>

      <section className="auth-content admin-dashboard">
        <div className="auth-heading">
          <span className="auth-eyebrow">
            <span className="auth-eyebrow-dot" />
            MUVFWD ADMINISTRATION
          </span>
          <h1>Verification center.</h1>
          <p>
            Review employer applications and manage company verification.
          </p>
        </div>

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

        {isLoading ? (
          <div className="profile-state-panel">
            <span className="profile-loading-indicator" />
            <p role="status">Loading admin workspace...</p>
          </div>
        ) : !isAdmin ? (
          <div className="auth-placeholder-panel">
            <ShieldCheck size={28} />
            <h2>Admin access required</h2>
            <p>
              This area is restricted to authorized MuvFwd platform
              administrators.
            </p>
            <Link to="/" className="auth-secondary-link">
              Return to job discovery →
            </Link>
          </div>
        ) : (
          <>
            <div className="admin-stat-grid">
              <div className="admin-stat-card">
                <span>Pending review</span>
                <strong>{counts.pending}</strong>
              </div>
              <div className="admin-stat-card">
                <span>In review</span>
                <strong>{counts.inReview}</strong>
              </div>
              <div className="admin-stat-card">
                <span>Needs information</span>
                <strong>{counts.needsInfo}</strong>
              </div>
              <div className="admin-stat-card">
                <span>Approved</span>
                <strong>{counts.approved}</strong>
              </div>
              <div className="admin-stat-card">
                <span>Rejected</span>
                <strong>{counts.rejected}</strong>
              </div>
            </div>

            <div className="admin-workspace">
              <section className="admin-queue-panel">
                <div className="admin-panel-heading">
                  <div>
                    <span className="profile-section-eyebrow">
                      EMPLOYER APPLICATIONS
                    </span>
                    <h2>Verification queue</h2>
                  </div>
                  <button
                    className="auth-theme-toggle"
                    type="button"
                    onClick={() => setRefreshKey((current) => current + 1)}
                    aria-label="Refresh verification queue"
                    title="Refresh"
                  >
                    <RefreshCw size={16} />
                  </button>
                </div>

                {queue.length === 0 ? (
                  <div className="admin-empty-state">
                    <CheckCircle2 size={25} />
                    <strong>No employer applications yet</strong>
                    <p>New verification submissions will appear here.</p>
                  </div>
                ) : (
                  <div className="admin-queue-list">
                    {queue.map((item) => (
                      <button
                        type="button"
                        key={item.verification.id}
                        className={`admin-queue-item ${
                          selectedId === item.verification.id ? "selected" : ""
                        }`}
                        onClick={() => {
                          setSelectedId(item.verification.id);
                          setReviewNotes("");
                          setErrorMessage("");
                          setNotice("");
                        }}
                      >
                        <span className="admin-queue-item-icon">
                          <Building2 size={17} />
                        </span>
                        <span className="admin-queue-item-content">
                          <strong>{item.company.name}</strong>
                          <small>
                            {item.company.industry || "Industry not provided"}
                          </small>
                          <small>
                            {formatDate(item.verification.submitted_at)}
                          </small>
                        </span>
                        <span
                          className={`admin-status admin-status-${item.verification.status}`}
                        >
                          {STATUS_LABELS[item.verification.status]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="admin-detail-panel">
                {!selectedItem ? (
                  <div className="admin-empty-state">
                    <Building2 size={25} />
                    <strong>Select an application</strong>
                    <p>Choose a company from the verification queue.</p>
                  </div>
                ) : (
                  <>
                    <div className="admin-panel-heading">
                      <div>
                        <span className="profile-section-eyebrow">
                          COMPANY REVIEW
                        </span>
                        <h2>{selectedItem.company.name}</h2>
                      </div>
                      <span
                        className={`admin-status admin-status-${selectedItem.verification.status}`}
                      >
                        {STATUS_LABELS[selectedItem.verification.status]}
                      </span>
                    </div>

                    <div className="admin-company-details">
                      <div>
                        <span>WEBSITE</span>
                        {selectedItem.company.website ? (
                          safeCompanyWebsite ? (
                            <a
                              href={safeCompanyWebsite}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {selectedItem.company.website}
                            </a>
                          ) : (
                            <strong>{selectedItem.company.website}</strong>
                          )
                        ) : (
                          <strong>Not provided</strong>
                        )}
                      </div>
                      <div>
                        <span>INDUSTRY</span>
                        <strong>
                          {selectedItem.company.industry || "Not provided"}
                        </strong>
                      </div>
                      <div>
                        <span>COMPANY SIZE</span>
                        <strong>
                          {selectedItem.company.company_size || "Not provided"}
                        </strong>
                      </div>
                      <div>
                        <span>HEADQUARTERS</span>
                        <strong>
                          {selectedItem.company.headquarters_location ||
                            "Not provided"}
                        </strong>
                      </div>
                      <div>
                        <span>COMPANY CREATED</span>
                        <strong>
                          {formatDate(selectedItem.company.created_at)}
                        </strong>
                      </div>
                      <div>
                        <span>SUBMITTED</span>
                        <strong>
                          {formatDate(selectedItem.verification.submitted_at)}
                        </strong>
                      </div>
                    </div>

                    <div className="admin-company-description">
                      <h3>Company description</h3>
                      <p>
                        {selectedItem.company.description ||
                          "No company description provided."}
                      </p>
                    </div>

                    {selectedItem.verification.review_notes && (
                      <div className="admin-review-notes admin-previous-notes">
                        <h3>Previous review notes</h3>
                        <p>{selectedItem.verification.review_notes}</p>
                      </div>
                    )}

                    <div className="admin-review-actions">
                      <h3>Review actions</h3>

                      {selectedItem.verification.status === "pending" && (
                        <button
                          className="auth-submit-button"
                          type="button"
                          disabled={isWorking}
                          onClick={() => runAction("begin")}
                        >
                          {isWorking ? "PLEASE WAIT..." : "BEGIN REVIEW"}
                        </button>
                      )}

                      {selectedItem.verification.status === "in_review" && (
                        <>
                          <label className="auth-field">
                            <span>Review notes</span>
                            <textarea
                              value={reviewNotes}
                              onChange={(event) =>
                                setReviewNotes(event.target.value)
                              }
                              maxLength={2000}
                              rows={4}
                              placeholder="Document your findings or explain what the employer needs to provide..."
                              disabled={isWorking}
                            />
                            <small>{reviewNotes.length}/2000 characters</small>
                          </label>

                          <div className="admin-action-buttons">
                            <button
                              className="auth-submit-button"
                              type="button"
                              disabled={isWorking}
                              onClick={() => runAction("approve")}
                            >
                              <CheckCircle2 size={16} />
                              APPROVE COMPANY
                            </button>

                            <button
                              className="admin-secondary-button"
                              type="button"
                              disabled={isWorking}
                              onClick={() => runAction("request_info")}
                            >
                              <AlertCircle size={16} />
                              REQUEST INFORMATION
                            </button>

                            <button
                              className="admin-changes-button"
                              type="button"
                              disabled={isWorking}
                              onClick={() => runAction("request_changes")}
                            >
                              REQUEST CHANGES
                            </button>

                            <button
                              className="admin-danger-button"
                              type="button"
                              disabled={isWorking}
                              onClick={() => runAction("reject")}
                            >
                              FORMAL REJECTION
                            </button>
                          </div>
                        </>
                      )}

                      {selectedItem.verification.status === "needs_info" && (
                        <p>
                          Waiting for the employer to provide the requested
                          information or changes and resubmit.
                        </p>
                      )}

                      {selectedItem.verification.status === "approved" && (
                        <p>
                          This company has been approved. Job posting access
                          still requires a separate moderation workflow.
                        </p>
                      )}

                      {selectedItem.verification.status === "rejected" && (
                        <p>
                          This verification was formally rejected. Review the
                          audit trail for the recorded decision and notes.
                        </p>
                      )}

                      {selectedItem.verification.status === "draft" && (
                        <p>
                          This verification has not yet been submitted by the
                          employer.
                        </p>
                      )}
                    </div>

                    <div className="admin-history">
                      <div className="admin-panel-heading">
                        <div>
                          <span className="profile-section-eyebrow">
                            AUDIT TRAIL
                          </span>
                          <h3>Verification history</h3>
                        </div>
                        <Clock size={17} />
                      </div>

                      {history.length === 0 ? (
                        <p>No verification activity recorded yet.</p>
                      ) : (
                        <div className="employer-verification-history">
                          {history.map((item) => (
                            <div className="employer-history-item" key={item.id}>
                              <div className="employer-history-marker" />
                              <div>
                                <strong>
                                  {HISTORY_LABELS[item.event_type] ??
                                    "Verification updated"}
                                </strong>
                                <p>{formatDate(item.created_at)}</p>
                                {item.notes && <p>{item.notes}</p>}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </section>
            </div>
          </>
        )}
      </section>

      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} MuvFwd</span>
        <span>PLATFORM ADMINISTRATION</span>
      </footer>
    </main>
  );
}
