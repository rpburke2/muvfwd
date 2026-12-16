import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  AccountComingSoonContent,
  AccountComingSoonModal,
  AccountEntryButton,
  DialogCloseButton,
  SaveJobButton,
  SavedJobsComingSoonModal,
} from "../components/ComingSoonDialogs.tsx";

const dialogSource = readFileSync(
  new URL("../components/ComingSoonDialogs.tsx", import.meta.url),
  "utf8",
);
const copySource = readFileSync(
  new URL("../components/comingSoon.ts", import.meta.url),
  "utf8",
);
const appSource = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

function getButtons(markup: string) {
  return [...markup.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(
    (match) => ({ attributes: match[1], label: match[2].trim() }),
  );
}

test("the bookmark button only invokes its open handler", () => {
  let opened = 0;
  const button = SaveJobButton({ onOpen: () => (opened += 1) });

  assert.equal(button.props.type, "button");
  assert.equal(button.props["aria-haspopup"], "dialog");
  assert.match(button.props["aria-label"], /saved jobs are coming soon/i);

  button.props.onClick();
  assert.equal(opened, 1);
});

test("the account entry button only invokes its open handler", () => {
  let opened = 0;
  const button = AccountEntryButton({ onOpen: () => (opened += 1) });

  assert.equal(button.props.type, "button");
  assert.equal(button.props["aria-haspopup"], "dialog");
  assert.match(button.props["aria-label"], /accounts are coming soon/i);

  button.props.onClick();
  assert.equal(opened, 1);
});

test("the close button dismisses the dialog", () => {
  let closes = 0;
  const button = DialogCloseButton({ onClose: () => (closes += 1) });

  assert.equal(button.props.type, "button");
  button.props.onClick();
  assert.equal(closes, 1);
});

test("the saved-jobs placeholder renders an accessible, inert dialog", () => {
  const markup = renderToStaticMarkup(
    createElement(SavedJobsComingSoonModal, { onClose: () => {} }),
  );

  assert.match(markup, /Saved jobs are coming\./);
  assert.match(markup, /still building saved jobs/);
  assert.match(markup, /keep track of opportunities/);
  assert.match(markup, /role="dialog"/);
  assert.match(markup, /aria-modal="true"/);
  assert.match(markup, /aria-labelledby="save-modal-title"/);
  assert.match(markup, /aria-label="Close dialog"/);
  assert.match(markup, />CLOSE</);
  assert.doesNotMatch(markup, /<(form|input|textarea|select)\b/i);
});

test("the account placeholder is visible, muted, and non-functional", () => {
  const markup = renderToStaticMarkup(
    createElement(AccountComingSoonModal, { onClose: () => {} }),
  );
  const buttons = getButtons(markup);
  const disabledControls = buttons.filter(
    (button) => /disabled(?:="")?/.test(button.attributes),
  );
  const inertLabels = ["Log in", "Sign up", "LOG IN", "CREATE ACCOUNT"];

  assert.match(markup, /Accounts are coming soon\./);
  assert.match(markup, /still building account access/);
  assert.match(markup, /Registration and login aren/);
  assert.match(markup, /role="dialog"/);
  assert.match(markup, /aria-modal="true"/);
  assert.match(markup, /aria-labelledby="account-modal-title"/);
  assert.match(markup, /aria-disabled="true"/);
  assert.doesNotMatch(markup, /<(form|input|textarea|select)\b/i);
  assert.doesNotMatch(markup, /type="(email|password)"/i);

  for (const label of inertLabels) {
    const control = buttons.find((button) => button.label === label);

    assert.ok(control, `${label} should be rendered`);
    assert.match(control.attributes, /disabled(?:="")?/);
  }

  assert.equal(disabledControls.length, 4);
});

test("the inert account content has no submission or personal-data path", () => {
  const markup = renderToStaticMarkup(
    createElement(AccountComingSoonContent),
  );
  const buttons = getButtons(markup);

  assert.doesNotMatch(markup, /<(form|input|textarea|select)\b/i);
  assert.ok(buttons.length > 0);
  assert.ok(
    buttons.every((button) => /disabled(?:="")?/.test(button.attributes)),
  );
});

test("the placeholder implementation makes no request and stores nothing", () => {
  for (const source of [dialogSource, copySource]) {
    assert.doesNotMatch(source, /\bfetch\s*\(/);
    assert.doesNotMatch(source, /\bsupabase\b/i);
    assert.doesNotMatch(source, /\bXMLHttpRequest\b|\bsendBeacon\b/);
    assert.doesNotMatch(
      source,
      /localStorage|sessionStorage|document\.cookie|indexedDB/i,
    );
    assert.doesNotMatch(source, /auth\./);
    assert.doesNotMatch(source, /<(form|input|textarea|select)\b/i);
  }
});

test("the public page still wires the placeholders and keeps job links intact", () => {
  assert.match(appSource, /<SaveJobButton onOpen=\{openSavedJobsDialog\} \/>/);
  assert.match(appSource, /<AccountEntryButton onOpen=\{openAccountDialog\} \/>/);
  assert.match(
    appSource,
    /<SavedJobsComingSoonModal\s+onClose=\{\(\) => dispatchComingSoon\(\{ type: "close" \}\)\}/,
  );
  assert.match(
    appSource,
    /<AccountComingSoonModal\s+onClose=\{\(\) => dispatchComingSoon\(\{ type: "close" \}\)\}/,
  );
  assert.match(appSource, /href=\{applicationUrl\}/);
  assert.match(appSource, /rel="noopener noreferrer"/);
  assert.doesNotMatch(appSource, /\bsupabase\b/i);
  assert.doesNotMatch(appSource, /auth\.(signIn|signUp|signOut|getSession)/);
});
