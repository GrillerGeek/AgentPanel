/** Why git would refuse `name` as a branch (see `git check-ref-format --branch`). */
function branchNameError(name: string): string | undefined {
  if (!name) return "Enter a branch name.";
  if (/[\x00-\x1f\x7f]/.test(name)) return "Branch names can't contain control characters.";
  const forbidden = name.match(/\.\.|@\{|\/\/|[~^:?*[\\]/)?.[0];
  if (forbidden) return `Branch names can't contain "${forbidden}".`;
  if (name === "@" || name === "HEAD") return `Branch names can't be just "${name}".`;
  if (/^[-/]/.test(name)) return `Branch names can't start with "${name[0]}".`;
  if (/[/.]$/.test(name)) return `Branch names can't end with "${name.slice(-1)}".`;
  if (/(^|\/)\./.test(name)) return 'Branch names can\'t start with "." or contain "/.".';
  if (/\.lock(\/|$)/.test(name)) return 'Branch names can\'t end with ".lock" or contain ".lock/".';
}

/** The branch name to create for what was typed. Only whitespace is converted;
 *  anything else git refuses is reported in `error`, never silently changed. */
export function normalizeBranchName(input: string): { name: string; changed: boolean; error?: string } {
  const name = input.trim().replace(/\s+/g, "-");
  const error = branchNameError(name);
  return { name, changed: name !== input, ...(error ? { error } : {}) };
}
