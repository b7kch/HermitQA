/**
 * Evaluate the release gate and summary counts from findings.
 * @param {Array<object>} issues
 * @param {number} checksRun
 */
function evaluateVerdict(issues = [], checksRun = 1) {
  let critical = 0;
  let high = 0;
  let medium = 0;

  for (const issue of issues) {
    if (issue.severity === "CRITICAL") critical += 1;
    else if (issue.severity === "HIGH") high += 1;
    else if (issue.severity === "MEDIUM") medium += 1;
  }

  const totalChecks = Math.max(checksRun, 1);
  const failedChecks = Math.min(issues.length, totalChecks);
  const passRate = Number((((totalChecks - failedChecks) / totalChecks) * 100).toFixed(1));

  let releaseGate = "NO BLOCKERS DETECTED";
  let reason = "Zero critical, high, or medium findings detected.";

  if (critical > 0 || high > 0) {
    releaseGate = "DO NOT SHIP";
    reason = `Blocked by ${critical} critical and ${high} high severity finding(s).`;
  } else if (medium > 0) {
    releaseGate = "REVIEW NEEDED";
    reason = `No critical/high blockers, but ${medium} medium finding(s) need review.`;
  }

  return {
    releaseGate,
    summary: { critical, high, medium, passRate },
    reason,
  };
}

module.exports = { evaluateVerdict };
