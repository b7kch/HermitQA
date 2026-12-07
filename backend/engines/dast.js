/* global window, document */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const XSS_CANARY = '<img src=x onerror="window.__XSS_HIT=true">';
const SCREENSHOTS_DIR = path.resolve(__dirname, "..", "screenshots");

async function captureScreenshot(page, runId, tag) {
  if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }
  const filename = `${runId}_${tag}_before.png`;
  const filePath = path.join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: filePath, type: "png" });
  return `/screenshots/${filename}`;
}

async function runDast(targetUrl, runId = `run_${Date.now()}`) {
  let browser;
  const issues = [];
  let checksRun = 0;
  let endpointsProbed = 0;

  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    let initialResponse;
    try {
      initialResponse = await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });
    } catch {
      return {
        appBooted: false,
        checksRun: 0,
        checksSkipped: 4,
        endpointsProbed: 0,
        issues: [],
      };
    }

    if (!initialResponse) {
      return {
        appBooted: false,
        checksRun: 0,
        checksSkipped: 4,
        endpointsProbed: 0,
        issues: [],
      };
    }

    endpointsProbed += 1;

    // 1. Security headers & CORS (dast-headers, OWASP A02:2025)
    checksRun += 1;
    const headers = initialResponse.headers();
    const headerProblems = [];
    if (!headers["content-security-policy"]) {
      headerProblems.push("missing Content-Security-Policy");
    }
    if (!headers["x-frame-options"]) {
      headerProblems.push("missing X-Frame-Options");
    }
    if (headers["access-control-allow-origin"] === "*") {
      headerProblems.push("wildcard Access-Control-Allow-Origin: *");
    }

    if (headerProblems.length > 0) {
      const beforeScreenshot = await captureScreenshot(page, runId, "dast-headers");
      issues.push({
        nodeId: "dast-headers",
        graphNodeId: null,
        engine: "DAST",
        issueType: "MISSING_SECURITY_HEADERS",
        severity: "HIGH",
        owasp: "OWASP A02:2025",
        cwe:
          headers["access-control-allow-origin"] === "*" &&
          (!headers["content-security-policy"] || !headers["x-frame-options"])
            ? "CWE-693, CWE-942"
            : headers["access-control-allow-origin"] === "*"
            ? "CWE-942"
            : "CWE-693",
        title: "Missing security headers and/or wildcard CORS",
        target: targetUrl,
        evidence: `Detected ${headerProblems.join(", ")} on ${targetUrl}.`,
        evidenceType: "VERIFIED_RUNTIME",
        origin: "RULE",
        reproduce: `curl -I ${targetUrl}`,
        beforeScreenshot,
        patchable: true,
        fixTemplateId: "SECURITY_HEADERS_AND_CORS",
        fixCodeSnippet:
          "res.setHeader('Content-Security-Policy', \"default-src 'self'\"); res.setHeader('X-Frame-Options', 'DENY');",
        cursorFixPrompt:
          "In server.js, set Content-Security-Policy and X-Frame-Options headers and restrict Access-Control-Allow-Origin instead of '*'.",
        fixStatus: "NONE",
      });
    }

    // 2. Empty-form fuzzing for 500 crashes (dast-api, OWASP A10:2025)
    checksRun += 1;
    const serverErrors = [];
    const onResponse = async (res) => {
      if (res.status() >= 500) {
        let bodyText = "";
        try {
          bodyText = await res.text();
        } catch {
          bodyText = "";
        }
        serverErrors.push({
          url: res.url(),
          status: res.status(),
          bodyText,
        });
      }
    };
    page.on("response", onResponse);

    const formCount = await page.locator("form").count();
    for (let i = 0; i < formCount; i += 1) {
      const form = page.locator("form").nth(i);
      const inputs = form.locator("input, textarea");
      const inputCount = await inputs.count();
      for (let j = 0; j < inputCount; j += 1) {
        const input = inputs.nth(j);
        const type = (await input.getAttribute("type")) || "text";
        if (type !== "submit" && type !== "button" && type !== "hidden") {
          await input.fill("");
        }
      }
      const submitBtn = form.locator('button[type="submit"], input[type="submit"]').first();
      if ((await submitBtn.count()) > 0) {
        endpointsProbed += 1;
        await submitBtn.click();
        await page.waitForTimeout(350);
      }
    }
    page.off("response", onResponse);

    if (serverErrors.length > 0) {
      const firstErr = serverErrors[0];
      let endpointPath = "/";
      try {
        endpointPath = new URL(firstErr.url).pathname;
      } catch {
        endpointPath = firstErr.url;
      }
      const hasStack = /"stack"|at\s+\w+|\bError\b/i.test(firstErr.bodyText);
      const stackFrames = [];
      try {
        const parsed = JSON.parse(firstErr.bodyText);
        if (typeof parsed.stack === "string") {
          for (const rawLine of parsed.stack.split("\n")) {
            const m = rawLine.match(/at\s+(?:([^\s(]+)\s+\()?([^():\s]+(?:\.js|\.mjs|\.cjs)):(\d+):\d+\)?/);
            if (m && !m[2].includes("node_modules") && !m[2].startsWith("node:")) {
              stackFrames.push({
                file: path.basename(m[2]),
                line: Number(m[3]),
                fn: m[1] || "<anonymous>",
              });
            }
          }
        }
      } catch {
        // non-JSON 500 body
      }
      const beforeScreenshot = await captureScreenshot(page, runId, "dast-api");
      issues.push({
        nodeId: "dast-api",
        graphNodeId: null,
        engine: "DAST",
        issueType: "API_500",
        severity: "CRITICAL",
        owasp: "OWASP A10:2025",
        cwe: "CWE-209",
        title: `POST ${endpointPath} returns ${firstErr.status} on empty input`,
        target: endpointPath,
        evidence: hasStack
          ? `Empty form submission returned HTTP ${firstErr.status} and leaked a stack trace.`
          : `Empty form submission returned HTTP ${firstErr.status}.`,
        evidenceType: "VERIFIED_RUNTIME",
        origin: "RULE",
        stackFrames,
        reproduce: `curl -X POST ${targetUrl}${endpointPath} -H 'Content-Type: application/json' -d '{}'`,
        beforeScreenshot,
        patchable: true,
        fixTemplateId: "API_500_VALIDATE_BODY",
        fixCodeSnippet:
          "if (!req.body || !req.body.code || !req.body.code.trim()) return res.status(400).json({ error: 'Coupon code is required' });",
        cursorFixPrompt: `In server.js, ${endpointPath} crashes with HTTP 500 when submitted empty. Validate the request body and return a 400 JSON error without leaking stack traces.`,
        fixStatus: "NONE",
      });
    }

    // 3. Canary XSS probe (dast-xss, OWASP A05:2025)
    checksRun += 1;
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });
    await page.evaluate(() => {
      window.__XSS_HIT = false;
    });

    const textInputs = page.locator('input[type="text"], input:not([type]), textarea');
    const textInputCount = await textInputs.count();
    let xssTriggeredTarget = null;

    for (let i = 0; i < textInputCount; i += 1) {
      const input = textInputs.nth(i);
      const id = (await input.getAttribute("id")) || (await input.getAttribute("name")) || `input[${i}]`;
      await input.fill(XSS_CANARY);
      await page.waitForTimeout(250);
      let hit = await page.evaluate(() => window.__XSS_HIT === true);
      if (!hit) {
        const enclosingForm = input.locator("xpath=ancestor::form").first();
        if ((await enclosingForm.count()) > 0) {
          const siblingInputs = enclosingForm.locator('input[type="text"], input:not([type]), textarea');
          const sibCount = await siblingInputs.count();
          for (let k = 0; k < sibCount; k += 1) {
            const sib = siblingInputs.nth(k);
            const val = await sib.inputValue().catch(() => "");
            if (!val) await sib.fill("test");
          }
          const submitBtn = enclosingForm.locator('button[type="submit"], input[type="submit"]').first();
          if ((await submitBtn.count()) > 0) {
            await submitBtn.click();
            await page.waitForTimeout(350);
            hit = await page.evaluate(() => window.__XSS_HIT === true);
          }
        }
      }
      if (hit) {
        xssTriggeredTarget = `#${id}`;
        break;
      }
    }

    if (xssTriggeredTarget) {
      const beforeScreenshot = await captureScreenshot(page, runId, "dast-xss");
      issues.push({
        nodeId: "dast-xss",
        graphNodeId: null,
        engine: "DAST",
        issueType: "DOM_XSS",
        severity: "CRITICAL",
        owasp: "OWASP A05:2025",
        cwe: "CWE-79",
        title: `Live DOM XSS in ${xssTriggeredTarget} input`,
        target: xssTriggeredTarget,
        evidence: `Injected canary payload ${XSS_CANARY} into ${xssTriggeredTarget} and verified window.__XSS_HIT === true.`,
        evidenceType: "VERIFIED_RUNTIME",
        origin: "RULE",
        reproduce: `Open ${targetUrl}, enter '${XSS_CANARY}' in ${xssTriggeredTarget}, and check window.__XSS_HIT === true in DevTools.`,
        beforeScreenshot,
        patchable: true,
        fixTemplateId: "XSS_TEXTCONTENT",
        fixCodeSnippet: "orderNotePreview.textContent = value ? value : 'None';",
        cursorFixPrompt: `Replace innerHTML with textContent when rendering ${xssTriggeredTarget} so HTML/scripts cannot execute.`,
        fixStatus: "NONE",
      });
    }

    // 4. Mobile 375x812 horizontal overflow (dast-mobile, UI/UX)
    checksRun += 1;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });
    const dims = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));

    if (dims.scrollWidth > dims.innerWidth) {
      const beforeScreenshot = await captureScreenshot(page, runId, "dast-mobile");
      issues.push({
        nodeId: "dast-mobile",
        graphNodeId: null,
        engine: "DAST",
        issueType: "MOBILE_OVERFLOW",
        severity: "HIGH",
        owasp: "UI/UX (Mobile)",
        cwe: "CWE-1043",
        title: "Horizontal overflow on 375x812 mobile viewport",
        target: "375x812 viewport",
        evidence: `document.documentElement.scrollWidth (${dims.scrollWidth}px) > window.innerWidth (${dims.innerWidth}px).`,
        evidenceType: "VERIFIED_RUNTIME",
        origin: "RULE",
        reproduce: `Open ${targetUrl} at 375x812 in Chrome DevTools and run: document.documentElement.scrollWidth > window.innerWidth`,
        beforeScreenshot,
        patchable: true,
        fixTemplateId: "MOBILE_RESPONSIVE_CONTAINER",
        fixCodeSnippet: "width: 100%; max-width: 460px;",
        cursorFixPrompt:
          "In public/style.css, replace fixed width: 460px on .checkout-container with width: 100%; max-width: 460px;.",
        fixStatus: "NONE",
      });
    }

    return {
      appBooted: true,
      checksRun,
      checksSkipped: 0,
      endpointsProbed,
      issues,
    };
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

module.exports = { runDast };
