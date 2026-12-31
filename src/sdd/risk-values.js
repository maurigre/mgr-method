// Single source of the values a `risk` field of the plan may take (D-4), and of what makes a task one of risk. It
// imports only the other leaf module, so any validator can read it without a cycle.

import { DETERMINED_OPEN } from "./determined-values.js";

export const RISK_VALUES = Object.freeze(["data", "security", "contract"]);

/**
 * Why a task is of risk (D-4): a declared `risk`, a choice left open by the plan, or both. A `risk` that is
 * empty or outside the vocabulary counts too: `PLAN-14` reports the value, and until it is fixed the task keeps its own review.
 *
 * @param {{risk: string, riskDeclared: boolean, determined: string}} task a task of the parsed plan
 * @return {string[]} each reason as the plan writes it, or an empty list for a task without risk
 */
export function riskReasons(task) {
  return [
    ...(task.riskDeclared ? [task.risk ? `risk: ${task.risk}` : "risk"] : []),
    ...(task.determined === DETERMINED_OPEN ? [`determined: ${DETERMINED_OPEN}`] : []),
  ];
}
