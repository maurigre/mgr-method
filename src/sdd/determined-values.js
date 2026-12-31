// Single source of the values a `determined` column of the execution log may take (DT-5). A leaf module:
// it imports nothing, so the plan parser and the log parser can both read it without a cycle
// (execution-parser.js already imports plan-parser.js, F-8).

const DETERMINED_OPEN = "decisao";
const DETERMINED_CLOSED = "forma";
export const DETERMINED_VALUES = Object.freeze([DETERMINED_CLOSED, DETERMINED_OPEN]);

// Whether the plan declared the field and did not say that the artifact is closed. A value that is empty or outside the
// vocabulary counts: `PLAN-13` reports it, and until it is fixed nobody knows that the task leaves no choice open.
export const leavesChoiceOpen = (task) => task.determinedDeclared && task.determined !== DETERMINED_CLOSED;
