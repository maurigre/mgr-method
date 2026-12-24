// Engines of the manifest and the current context of the main conversation for `spec done` (spec DT-4 and
// DT-3 of process-token-economy). `manifestEngines` moved unchanged from `cost-record.js`, which imports
// it. `sessionContext` asks `currentContext` with the first engine that measures, the same choice `spec cost`
// makes, and turns a disk error and a rejected manifest into a state, so the `spec done` does not fall on them
// (DT-4, H-25).

import { UsageError } from "../core/errors.js";
import * as engineDescriptors from "../engines/index.js";
import { coreDir } from "../install/installer.js";
import { readManifest } from "../install/manifest.js";
import { isDiskError } from "../sdd/local-copy.js";
import { currentContext } from "./transcript-usage.js";

// The engines of the manifest that this build knows: the ones that measure (their descriptor has `transcripts`,
// F-1 of the plan) and the names as declared, for the sentence of the degradation (D-7).
export function manifestEngines(repo) {
  const declared = readManifest(coreDir("project", repo))?.engines;
  const names = Array.isArray(declared) ? declared : [];
  const known = names.filter((id) => engineDescriptors.ids().includes(id));
  return { names, known, measuring: known.filter((id) => engineDescriptors.get(id).transcripts) };
}

/**
 * Current context of the project for `spec done` (spec DT-3 and DT-4). The engine is the first one of the manifest
 * that measures, the choice `spec cost` makes. A disk error that `currentContext` lets through becomes `failed`
 * with the `code` of the error, and a manifest the reader rejects becomes `unavailable` with `manifest-invalid`
 * (H-25), so the command never throws for either after the plan is written.
 *
 * @param {{repo: string, home: string, env: ?Object, fs: ?Object, configCeiling: ?number}} options `fs` defaults
 *     to `node:fs`, as in `currentContext`; `configCeiling` is the validated `context.ceilingTokens` or null
 * @return {{state: string, tokens?: number, ceiling?: number, file?: string, files?: Array<string>,
 *     reason?: string, code?: string}} the result of `currentContext`, `unavailable` with `engine-without-usage`
 *     when no engine measures, `unavailable` with `manifest-invalid` when the manifest is rejected, or `failed`
 *     with the `code` of the disk error
 */
export function sessionContext({ repo, home, env, fs, configCeiling = null }) {
  let measuring;
  try {
    ({ measuring } = manifestEngines(repo));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    return { state: "unavailable", reason: "manifest-invalid" };
  }
  if (measuring.length === 0) return { state: "unavailable", reason: "engine-without-usage" };
  try {
    return currentContext({ root: repo, home, env, engine: engineDescriptors.get(measuring[0]), fs, configCeiling });
  } catch (error) {
    if (!isDiskError(error)) throw error;
    return { state: "failed", code: error.code };
  }
}
