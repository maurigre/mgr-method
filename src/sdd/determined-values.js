// Single source of the values a `determined` column of the execution log may take (DT-5). A leaf module:
// it imports nothing, so the plan parser and the log parser can both read it without a cycle
// (execution-parser.js already imports plan-parser.js, F-8).

export const DETERMINED_OPEN = "decisao";
export const DETERMINED_VALUES = Object.freeze(["forma", DETERMINED_OPEN]);
