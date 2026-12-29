import { accessRace } from "./race.ts";

/**
 * HC-04 as a race. In `hc04-hold-state.tear.ts` the account is on hold from the
 * start. Here it can go on hold at any time, and tear picks the moment:
 *
 *   tear test tear/hc04-hold-race.tear.ts --schedule random --runs 300
 */
export default accessRace({
  invariantId: "HC-04",
  id: "hc-04-hold-race",
  description: "Patient data answered before the account goes on hold arrives, and nothing after it does",
  check: "hc04-answers-follow-hold",
  loss: "holdAccount",
  event: "the account went on hold",
});
