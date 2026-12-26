// The structural validation of `spec validate`: the plan (ADR-0012), the spec (ADR-0013), the provenance
// (ADR-0016), the documentation declared at closing (ADR-0020) and the execution log (DT-2 of
// task-progress-log). The composition lives in the core (INV-5) so that the five share one listing of
// `specs/` and one reader: what one cannot list or read is the same for all, and is reported instead of
// vanishing from one of them (R1-P1, E-11).
import { featureEntries } from "./artifacts.js";
import { validateDocs } from "./doc-validator.js";
import { validateExecution } from "./execution-validator.js";
import { DISK_QUERIES, readsOnce } from "./local-copy.js";
import { validatePlans } from "./plan-validator.js";
import { validateProvenance } from "./prov-validator.js";
import { validateSpecs } from "./spec-validator.js";

// `files` is the union of the files of the five, without repeats. A caller that already listed `specs/` through
// `disk` passes that `listing`, so it is not listed again.
export function validateStructure(repo, { slug = null, disk = DISK_QUERIES, listing = featureEntries(repo, disk) } = {}) {
  const options = { slug, disk, listing, readArtifact: readsOnce(disk) };
  const plans = validatePlans(repo, options);
  const specs = validateSpecs(repo, options);
  const provenance = validateProvenance(repo, options);
  const results = [plans, specs, provenance, validateDocs(repo, options), validateExecution(repo, options)];
  return {
    files: [...new Set(results.flatMap((result) => result.files))],
    tasks: plans.tasks,
    criteria: specs.criteria,
    findings: results.flatMap((result) => result.findings),
  };
}
