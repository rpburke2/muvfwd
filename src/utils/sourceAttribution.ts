import type { Job } from "../types/job.js";

export interface RequiredSourceAttribution {
  label: string;
  href: string;
}

/**
 * Visible source credit required by a feed's published terms.
 *
 * Only feeds that explicitly require attribution are listed. Direct employer
 * boards (Greenhouse, Lever, Ashby) do not require a card-level source credit,
 * so they deliberately return null and must not receive a blanket label.
 *
 * The href is the provider's own listing URL (or the Himalayas site), not the
 * employer's application URL, so the credit always identifies the provider.
 *
 * This list mirrors the `attributionRequired` entries in
 * config/source-compliance.json, which is the authority for permission. The
 * test suite asserts that the labels and requirements stay in sync.
 */
export function getRequiredSourceAttribution(
  job: Job,
): RequiredSourceAttribution | null {
  switch (job.source) {
    case "remotive":
      // Remotive is prohibited by its terms and is excluded from collection
      // and publication, so this credit is unreachable in production. It is
      // retained only so a future approved decision cannot silently publish
      // without the required mention and link.
      return { label: "Remotive", href: job.sourceUrl };
    case "remoteok":
      // RemoteOK asks for a follow link (no nofollow) and the name "Remote OK".
      return { label: "Remote OK", href: job.sourceUrl };
    case "weworkremotely":
      return { label: "We Work Remotely", href: job.sourceUrl };
    case "jobicy":
      return { label: "Jobicy", href: job.sourceUrl };
    case "himalayas":
      return {
        label: "Himalayas",
        href: job.sourceUrl || "https://himalayas.app",
      };
    default:
      return null;
  }
}
