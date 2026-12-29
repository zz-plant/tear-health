import { accessRace } from "./race.ts";

/**
 * HC-01 as a race. In `consent-revocation.tear.ts` the harness revokes consent
 * at a fixed point in the first lab request. Here the patient can withdraw at
 * any time, and tear picks the moment:
 *
 *   tear test tear/hc01-consent-race.tear.ts --schedule random --runs 300
 */
export default accessRace({
  invariantId: "HC-01",
  id: "hc-01-consent-race",
  description: "Patient data answered before consent is withdrawn arrives, and nothing after it does",
  check: "hc01-answers-follow-consent",
  loss: "revokeConsent",
  event: "consent was withdrawn",
});
