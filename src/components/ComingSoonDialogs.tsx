/** @jsxRuntime automatic */
import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Bookmark, CircleUserRound, LogIn, X } from "lucide-react";

import {
  ACCOUNT_MESSAGE,
  ACCOUNT_TITLE,
  SAVED_JOBS_MESSAGE,
  SAVED_JOBS_TITLE,
  dismissComingSoonOnEscape,
} from "./comingSoon";

/**
 * Informational "coming soon" dialogs for saved jobs and accounts.
 *
 * These components are deliberately inert: they render no form element, no
 * input, and no submission handler, and they perform no request and no storage
 * write. They exist so the public site can explain that these features are not
 * available yet without offering a path that accepts personal information.
 */

export interface SaveJobButtonProps {
  onOpen: () => void;
}

/**
 * The bookmark shown on every job card. It only opens an explanation dialog.
 */
export function SaveJobButton({ onOpen }: SaveJobButtonProps) {
  return (
    <button
      className="save-button"
      type="button"
      aria-label="Save job — saved jobs are coming soon"
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <Bookmark size={18} />
    </button>
  );
}

export interface AccountEntryButtonProps {
  onOpen: () => void;
}

/**
 * The public login/sign-up entry point. It only opens the account dialog.
 */
export function AccountEntryButton({ onOpen }: AccountEntryButtonProps) {
  return (
    <button
      className="account-login-link"
      type="button"
      aria-label="Log in or sign up — accounts are coming soon"
      aria-haspopup="dialog"
      title="Log in"
      onClick={onOpen}
    >
      <LogIn size={17} />
      <span>Log in</span>
    </button>
  );
}

interface ComingSoonDialogProps {
  idPrefix: string;
  eyebrow: string;
  title: string;
  description: string;
  icon: ReactNode;
  className?: string;
  onClose: () => void;
  children?: ReactNode;
}

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

function ComingSoonDialog({
  idPrefix,
  eyebrow,
  title,
  description,
  icon,
  className = "save-modal",
  onClose,
  children,
}: ComingSoonDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Move focus into the dialog and restore it to the opener on close.
  useEffect(() => {
    openerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    closeButtonRef.current?.focus();

    return () => {
      openerRef.current?.focus();
    };
  }, []);

  // Escape dismisses from anywhere while the dialog is open.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (dismissComingSoonOnEscape(event.key, onClose)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab") return;

    // Keep keyboard focus inside the dialog while it is open.
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      FOCUSABLE_SELECTOR,
    );

    if (!focusable || focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        ref={dialogRef}
        className={className}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${idPrefix}-title`}
        aria-describedby={`${idPrefix}-description`}
        onKeyDown={handleTabKeyDown}
      >
        <button
          ref={closeButtonRef}
          className="modal-close-button"
          type="button"
          aria-label="Close dialog"
          onClick={onClose}
        >
          <X size={19} />
        </button>

        <div className="modal-icon">{icon}</div>
        <div className="modal-eyebrow">{eyebrow}</div>
        <h2 id={`${idPrefix}-title`}>{title}</h2>
        <p id={`${idPrefix}-description`}>{description}</p>

        {children}
      </section>
    </div>
  );
}

interface DialogCloseButtonProps {
  onClose: () => void;
  className?: string;
  label?: string;
}

/**
 * Enabled close control. It is the only interactive element in the dialogs,
 * apart from the close icon in the corner.
 */
export function DialogCloseButton({
  onClose,
  className = "modal-primary-button",
  label = "CLOSE",
}: DialogCloseButtonProps) {
  return (
    <button className={className} type="button" onClick={onClose}>
      {label}
    </button>
  );
}

export interface SavedJobsComingSoonModalProps {
  onClose: () => void;
}

export function SavedJobsComingSoonModal({
  onClose,
}: SavedJobsComingSoonModalProps) {
  return (
    <ComingSoonDialog
      idPrefix="save-modal"
      eyebrow="KEEP YOUR OPTIONS OPEN"
      title={SAVED_JOBS_TITLE}
      description={SAVED_JOBS_MESSAGE}
      icon={<Bookmark size={23} />}
      onClose={onClose}
    >
      <DialogCloseButton onClose={onClose} />
    </ComingSoonDialog>
  );
}

/**
 * A muted, inert rendering of the previous login/sign-up presentation. Every
 * control is disabled, there is no form element, and the field values are plain
 * text rather than inputs, so nothing can be typed or submitted.
 */
export function AccountComingSoonContent() {
  return (
    <div className="coming-soon-auth" aria-disabled="true">
      <div
        className="coming-soon-tabs"
        role="tablist"
        aria-label="Account access (disabled)"
      >
        <button
          className="coming-soon-tab coming-soon-tab-active"
          type="button"
          role="tab"
          aria-selected="true"
          disabled
        >
          Log in
        </button>
        <button
          className="coming-soon-tab"
          type="button"
          role="tab"
          aria-selected="false"
          disabled
        >
          Sign up
        </button>
      </div>

      <div className="coming-soon-field">
        <span className="coming-soon-field-label">EMAIL ADDRESS</span>
        <span className="coming-soon-input" aria-hidden="true">
          you@example.com
        </span>
      </div>

      <div className="coming-soon-field">
        <span className="coming-soon-field-label">PASSWORD</span>
        <span className="coming-soon-input" aria-hidden="true">
          ••••••••
        </span>
      </div>

      <div className="coming-soon-actions">
        <button
          className="coming-soon-action coming-soon-action-primary"
          type="button"
          disabled
        >
          LOG IN
        </button>
        <button
          className="coming-soon-action coming-soon-action-secondary"
          type="button"
          disabled
        >
          CREATE ACCOUNT
        </button>
      </div>

      <p className="coming-soon-note">
        These controls are disabled while accounts are being built.
      </p>
    </div>
  );
}

export interface AccountComingSoonModalProps {
  onClose: () => void;
}

export function AccountComingSoonModal({
  onClose,
}: AccountComingSoonModalProps) {
  return (
    <ComingSoonDialog
      idPrefix="account-modal"
      eyebrow="ACCOUNT ACCESS"
      title={ACCOUNT_TITLE}
      description={ACCOUNT_MESSAGE}
      icon={<CircleUserRound size={23} />}
      className="save-modal account-coming-soon-modal"
      onClose={onClose}
    >
      <AccountComingSoonContent />
      <DialogCloseButton
        onClose={onClose}
        className="modal-primary-button coming-soon-close"
      />
    </ComingSoonDialog>
  );
}
