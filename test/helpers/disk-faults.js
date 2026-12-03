// The single fault injector of the disk readers' tests (class C1 of the external review of task-progress-log):
// it wraps every query of `DISK_QUERIES`, records the name of each one in order and, at the query `failAt`
// (counted from 1), throws an error with `code`. `failAt` 0 fails nothing, which counts the queries of a clean
// run. `beforeQuery(name, count)` runs before each query, to change the real disk at a chosen one.
import { DISK_QUERIES } from "../../src/sdd/local-copy.js";

export const DENIALS = ["EACCES", "EPERM"];
export const CHANGES = ["ENOENT", "ENOTDIR", "ELOOP", "EINVAL", "ENXIO"];
const QUERIES = ["lstat", "readlink", "open", "fstat", "read", "readdir"];

export function failingAt(failAt, code, beforeQuery = () => {}) {
  const names = [];
  const disk = { ...DISK_QUERIES };
  for (const name of QUERIES) {
    disk[name] = (...args) => {
      names.push(name);
      beforeQuery(name, names.length);
      if (names.length === failAt) throw Object.assign(new Error(code), { code });
      return DISK_QUERIES[name](...args);
    };
  }
  return { disk, names };
}
