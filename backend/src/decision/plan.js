/**
 * Decide which checks to run or skip based on the project context.
 * @param {ReturnType<import("./context").buildContext>} context
 */
function planChecks(context) {
  const run = [];
  const skipped = [];

  run.push({
    check: "SAST",
    reason: "Always scan project files for hardcoded secrets, unsafe patterns, and syntax errors.",
  });

  if (context.jsFileCount > 0) {
    run.push({
      check: "Code Flow Graph",
      reason: `Parsed ${context.jsFileCount} JavaScript file(s) to map routes, functions, and blast radius.`,
    });
  } else {
    skipped.push({
      check: "Code Flow Graph",
      reason: "No JavaScript files found in the target folder.",
    });
  }

  if (context.booted) {
    run.push({
      check: "DAST (Headers, XSS, Mobile)",
      reason: "Target app booted on localhost; running live Playwright browser checks.",
    });

    if (context.formCount > 0) {
      run.push({
        check: "Form Fuzzing",
        reason: `Detected ${context.formCount} HTML form(s); testing empty submissions for 500 crashes.`,
      });
    } else {
      skipped.push({
        check: "Form Fuzzing",
        reason: "No HTML forms found on the target page.",
      });
    }
  } else {
    skipped.push({
      check: "DAST (Headers, XSS, Mobile)",
      reason: "App did not boot or was unreachable on localhost.",
    });
    skipped.push({
      check: "Form Fuzzing",
      reason: "App did not boot, so live form fuzzing was skipped.",
    });
  }

  return { run, skipped };
}

module.exports = { planChecks };
