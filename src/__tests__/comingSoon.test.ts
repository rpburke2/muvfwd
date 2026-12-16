import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ACCOUNT_MESSAGE,
  ACCOUNT_TITLE,
  CLOSED_COMING_SOON,
  SAVED_JOBS_MESSAGE,
  SAVED_JOBS_TITLE,
  comingSoonReducer,
  dismissComingSoonOnEscape,
} from "../components/comingSoon.js";

test("the coming-soon dialogs start closed", () => {
  assert.deepEqual(CLOSED_COMING_SOON, { dialog: null });
});

test("opening a saved-job placeholder does not save or persist a job", () => {
  const next = comingSoonReducer(CLOSED_COMING_SOON, {
    type: "open-saved-jobs",
  });

  assert.deepEqual(next, { dialog: "saved-jobs" });
});

test("opening the account placeholder shows the inert account dialog", () => {
  const next = comingSoonReducer(CLOSED_COMING_SOON, {
    type: "open-account",
  });

  assert.deepEqual(next, { dialog: "account" });
});

test("closing dismisses whichever placeholder is open", () => {
  const saved = comingSoonReducer(CLOSED_COMING_SOON, {
    type: "open-saved-jobs",
  });
  const account = comingSoonReducer(CLOSED_COMING_SOON, {
    type: "open-account",
  });

  assert.deepEqual(comingSoonReducer(saved, { type: "close" }), {
    dialog: null,
  });
  assert.deepEqual(comingSoonReducer(account, { type: "close" }), {
    dialog: null,
  });
});

test("Escape dismisses the dialog and other keys do not", () => {
  let closes = 0;

  assert.equal(dismissComingSoonOnEscape("Enter", () => closes++), false);
  assert.equal(closes, 0);

  assert.equal(dismissComingSoonOnEscape("Escape", () => closes++), true);
  assert.equal(closes, 1);
});

test("the dialogs use the approved informational copy", () => {
  assert.equal(SAVED_JOBS_TITLE, "Saved jobs are coming.");
  assert.equal(
    SAVED_JOBS_MESSAGE,
    "We're still building saved jobs. You'll be able to create an account " +
      "and keep track of opportunities when this feature launches.",
  );
  assert.equal(ACCOUNT_TITLE, "Accounts are coming soon.");
  assert.equal(
    ACCOUNT_MESSAGE,
    "We're still building account access. Registration and login aren't " +
      "available yet.",
  );
});
