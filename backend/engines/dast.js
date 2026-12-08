/* global window, document, AbortSignal, TextDecoder */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { LIMITS } = require("../src/config");

const XSS_CANARY = '<img src=x onerror="window.__XSS_HIT=true">';
const SCREENSHOTS_DIR = path.resolve(__dirname, "..", "screenshots");
const MAX_RESPONSE_BYTES = 65536;

const STACK_TRACE_PATTERNS = [
  /\bat\s+(?:Object\.|[A-Za-z_$][\w$.<>]*\s+\([^)]*:\d+:\d+\)|new\s+[A-Za-z_$][\w$]*\s+\([^)]*:\d+:\d+\))/m,
  /\b(?:SyntaxError|TypeError|ReferenceError|RangeError):\s+[^\n<]{3,}(?:\n|<br\s*\/?>)\s*(?:&nbsp;|\s)*at\s+/im,
  /\bSyntaxError:\s+(?:Unexpected token|Expected\b|Unterminated\b)/i,
  /"stack"\s*:\s*"[^"]*(?:\bat\s+|\b[A-Za-z]*Error:)/i,
  /(?:[A-Za-z]:\\|\/(?:app|srv|home|Users|var|usr|opt|tmp|hermitqa))[^\s:()"']*\.(?:js|mjs|cjs|ts):\d+:\d+/i,
];

function parsePositiveNumber(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function hasStackTrace(text) {
  if (!text || typeof text !== "string") return false;
  return STACK_TRACE_PATTERNS.some((re) => re.test(text));
}

function extractStackFrames(bodyText) {
  const stackFrames = [];
  if (!bodyText || typeof bodyText !== "string") return stackFrames;

  const collectFromText = (rawText) => {
    for (const rawLine of rawText.split("\n")) {
      const m = rawLine.match(/at\s+(?:([^\s(]+)\s+\()?((?:[A-Za-z]:)?[^():\s]+(?:\.js|\.mjs|\.cjs|\.ts)):(\d+):\d+\)?/);
      if (m && !m[2].includes("node_modules") && !m[2].startsWith("node:")) {
        stackFrames.push({
          file: path.basename(m[2].replace(/\\/g, "/")),
          line: Number(m[3]),
          fn: m[1] || "<anonymous>",
        });
      }
    }
  };

  try {
    const parsed = JSON.parse(bodyText);
    if (typeof parsed.stack === "string") {
      collectFromText(parsed.stack);
    }
  } catch {
    // non-JSON body
  }

  if (stackFrames.length === 0) {
    const normalized = bodyText.replace(/<br\s*\/?>/gi, "\n").replace(/&nbsp;/g, " ");
    collectFromText(normalized);
  }

  return stackFrames;
}

async function readCappedText(res, maxBytes = MAX_RESPONSE_BYTES) {
  if (!res) return "";
  if (!res.body || typeof res.body.getReader !== "function") {
    try {
      const txt = await res.text();
      return txt.slice(0, maxBytes);
    } catch {
      return "";
    }
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let total = 0;
  let out = "";
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const remaining = maxBytes - total;
        const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        out += decoder.decode(chunk, { stream: true });
        total += chunk.byteLength;
        if (total >= maxBytes) break;
      }
    }
    out += decoder.decode();
  } catch {
    // ignore read error
  } finally {
    await reader.cancel().catch(() => {});
  }
  return out;
}

function normalizeRoutePath(rawPath) {
  const substituted = String(rawPath || "/").replace(/:[A-Za-z0-9_]+/g, "1");
  const clean = substituted.split("?")[0].split("#")[0];
  return clean.startsWith("/") ? clean : `/${clean}`;
}

function discoverApiRoutesFromScript(scriptText, targetOrigin) {
  const discovered = [];
  if (!scriptText || typeof scriptText !== "string") return discovered;
  const regex = /["'`]((?:https?:\/\/[^"'`\s]+)?\/api\/[A-Za-z0-9_/:.-]+)["'`]/g;
  let match;
  while ((match = regex.exec(scriptText)) !== null) {
    const raw = match[1];
    let pathname = null;
    if (raw.startsWith("http://") || raw.startsWith("https://")) {
      try {
        const u = new URL(raw);
        if (u.origin !== targetOrigin) continue;
        pathname = u.pathname;
      } catch {
        continue;
      }
    } else {
      pathname = raw;
    }

    let contextWindow = scriptText.slice(
      match.index + match[0].length,
      match.index + match[0].length + 220
    );
    const boundaryIdx = contextWindow.search(/;|\bfetch\s*\(/);
    if (boundaryIdx !== -1) {
      contextWindow = contextWindow.slice(0, boundaryIdx);
    }
    const methodMatch = contextWindow.match(/\bmethod\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE)["'`]/i);
    const method = methodMatch ? methodMatch[1].toUpperCase() : "POST";
    discovered.push({ method, path: pathname });
  }
  return discovered;
}

async function captureScreenshot(page, runId, tag) {
  if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }
  const filename = `${runId}_${tag}_before.png`;
  const filePath = path.join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: filePath, type: "png" });
  return `/screenshots/${filename}`;
}

async function runDast(targetUrl, runId = `run_${Date.now()}`, options = {}) {
  const latencyBudgetMs = parsePositiveNumber(
    options.latencyBudgetMs ?? process.env.HERMITQA_LATENCY_BUDGET_MS,
    LIMITS.DAST_LATENCY_BUDGET_MS || 1500
  );
  const requestTimeoutMs = parsePositiveNumber(
    options.requestTimeoutMs ?? process.env.HERMITQA_DAST_TIMEOUT_MS,
    LIMITS.DAST_REQUEST_TIMEOUT_MS || 3000
  );
  const maxFuzzEndpoints = parsePositiveNumber(options.maxFuzzEndpoints, 15);
  const targetOrigin = new URL(targetUrl).origin;

  let browser = null;
  let context = null;
  let page = null;
  const issues = [];
  let checksRun = 0;
  let endpointsProbed = 0;
  const latencies = [];
  const reported500Paths = new Set();
  const reportedStackLeakPaths = new Set();

  try {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    page = await context.newPage();

    const initialBroken = [];
    const seenNetworkRoutes = [];

    const onInitialResponse = (res) => {
      try {
        const u = new URL(res.url());
        if (u.origin !== targetOrigin) return;
        const status = res.status();
        if (status === 404 || status >= 500) {
          initialBroken.push({
            path: u.pathname + u.search,
            status,
            resourceType: res.request().resourceType() || "other",
          });
        }
      } catch {
        // ignore invalid URLs
      }
    };

    const onDiscoveredRequest = (req) => {
      try {
        const u = new URL(req.url());
        if (u.origin !== targetOrigin) return;
        const method = req.method().toUpperCase();
        if (method === "POST" || method === "PUT" || method === "PATCH" || (method === "GET" && u.pathname.startsWith("/api/"))) {
          seenNetworkRoutes.push({ method, path: u.pathname });
        }
      } catch {
        // ignore invalid URLs
      }
    };

    page.on("response", onInitialResponse);
    page.on("request", onDiscoveredRequest);

    let initialResponse;
    const navStart = Date.now();
    try {
      initialResponse = await page.goto(targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: LIMITS.DAST_GOTO_TIMEOUT_MS || 8000,
      });
    } catch {
      page.off("response", onInitialResponse);
      page.off("request", onDiscoveredRequest);
      return {
        appBooted: false,
        checksRun: 0,
        checksSkipped: 8,
        endpointsProbed: 0,
        issues: [],
      };
    }

    if (!initialResponse) {
      page.off("response", onInitialResponse);
      page.off("request", onDiscoveredRequest);
      return {
        appBooted: false,
        checksRun: 0,
        checksSkipped: 8,
        endpointsProbed: 0,
        issues: [],
      };
    }

    const fallbackLoadMs = Date.now() - navStart;
    const rawPageLoadMs = await page.evaluate((fb) => {
      const nav = window.performance && typeof window.performance.getEntriesByType === "function"
        ? window.performance.getEntriesByType("navigation")[0]
        : null;
      return Math.round((nav && (nav.domContentLoadedEventEnd || nav.responseEnd)) || fb);
    }, fallbackLoadMs);
    const pageLoadMs = Math.max(0, rawPageLoadMs);
    latencies.push({ method: "GET", path: "/", ms: pageLoadMs });

    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    page.off("response", onInitialResponse);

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
        category: "security",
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
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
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

    // Collect DOM metadata (links, favicon icon declarations, forms, scripts) before mutating DOM
    const domMeta = await page.evaluate(() => {
      const iconLinks = [];
      for (const link of document.querySelectorAll("link[rel]")) {
        const relTokens = (link.getAttribute("rel") || "").toLowerCase().split(/\s+/);
        if (relTokens.includes("icon")) {
          const href = link.getAttribute("href");
          if (href) iconLinks.push(href);
        }
      }

      const anchorHrefs = [];
      for (const a of document.querySelectorAll("a[href]")) {
        const href = a.getAttribute("href");
        if (href) anchorHrefs.push(href);
      }

      const forms = [];
      for (const f of document.querySelectorAll("form")) {
        forms.push({
          action: f.getAttribute("action") || "",
          method: (f.getAttribute("method") || "GET").toUpperCase(),
        });
      }

      const inlineScripts = [];
      const scriptSrcs = [];
      for (const s of document.querySelectorAll("script")) {
        if (s.src) {
          scriptSrcs.push(s.src);
        } else if (s.textContent) {
          inlineScripts.push(s.textContent);
        }
      }

      return { iconLinks, anchorHrefs, forms, inlineScripts, scriptSrcs };
    });

    // 2. Broken internal links & assets (dast-links)
    checksRun += 1;
    const hasExplicitFaviconIco = domMeta.iconLinks.some((href) => {
      try {
        return new URL(href, targetUrl).pathname === "/favicon.ico";
      } catch {
        return false;
      }
    });

    const brokenDedup = new Map();
    for (const item of initialBroken) {
      if (item.path === "/favicon.ico" && item.status === 404 && !hasExplicitFaviconIco) {
        continue;
      }
      const key = `${item.path}::${item.status}`;
      if (!brokenDedup.has(key)) {
        brokenDedup.set(key, item);
      }
    }

    const candidateLinkPaths = [];
    const seenLinkPaths = new Set();
    for (const rawHref of domMeta.anchorHrefs) {
      const trimmed = rawHref.trim();
      if (
        !trimmed ||
        trimmed.startsWith("#") ||
        /^mailto:/i.test(trimmed) ||
        /^tel:/i.test(trimmed) ||
        /^javascript:/i.test(trimmed)
      ) {
        continue;
      }
      try {
        const u = new URL(trimmed, targetUrl);
        if (u.origin !== targetOrigin) continue;
        const linkPath = u.pathname + u.search;
        if (linkPath === "/" || u.pathname === "/") continue;
        if (!seenLinkPaths.has(linkPath)) {
          seenLinkPaths.add(linkPath);
          candidateLinkPaths.push(linkPath);
          if (candidateLinkPaths.length >= 10) break;
        }
      } catch {
        // ignore invalid href
      }
    }

    for (const linkPath of candidateLinkPaths) {
      const probeUrl = `${targetOrigin}${linkPath}`;
      const t0 = Date.now();
      try {
        const res = await fetch(probeUrl, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        const ms = Math.max(0, Date.now() - t0);
        endpointsProbed += 1;
        latencies.push({ method: "GET", path: linkPath, ms });
        if (res.status === 404 || res.status >= 500) {
          const key = `${linkPath}::${res.status}`;
          if (!brokenDedup.has(key)) {
            brokenDedup.set(key, {
              path: linkPath,
              status: res.status,
              resourceType: "link",
            });
          }
        }
        if (res.body && typeof res.body.cancel === "function") {
          await res.body.cancel().catch(() => {});
        }
      } catch {
        const ms = Math.max(0, Date.now() - t0);
        endpointsProbed += 1;
        latencies.push({ method: "GET", path: linkPath, ms });
      }
    }

    const brokenResources = Array.from(brokenDedup.values());
    if (brokenResources.length > 0) {
      const any5xxOrScriptStyle404 = brokenResources.some(
        (b) =>
          b.status >= 500 ||
          (b.status === 404 && (b.resourceType === "script" || b.resourceType === "stylesheet"))
      );
      const summaryList = brokenResources
        .slice(0, 3)
        .map((b) => `${b.path} [${b.status}]`)
        .join(", ");
      issues.push({
        nodeId: "dast-links",
        graphNodeId: null,
        engine: "DAST",
        issueType: "BROKEN_INTERNAL_LINKS",
        severity: any5xxOrScriptStyle404 ? "HIGH" : "MEDIUM",
        category: "reliability",
        owasp: "OWASP A05:2025",
        cwe: "CWE-703",
        title: `${brokenResources.length} broken internal link/asset${brokenResources.length === 1 ? "" : "s"} (${summaryList})`,
        target: brokenResources[0].path,
        evidence: `Detected ${brokenResources.length} broken same-origin resource(s): ${brokenResources
          .map((b) => `${b.path} (HTTP ${b.status})`)
          .join(", ")}.`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
        origin: "RULE",
        brokenResources,
        reproduce: `curl -i ${targetOrigin}${brokenResources[0].path}`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "FIX_BROKEN_LINKS",
        fixCodeSnippet: "Ensure all internal links and static asset URLs map to valid routes/files returning HTTP 2xx/3xx.",
        cursorFixPrompt: `Fix broken internal links or missing static assets (${summaryList}) so they do not return 404/5xx errors.`,
        fixStatus: "NONE",
      });
    }

    // 3. Basic DOM Accessibility (A11y) audit (dast-a11y, R3)
    checksRun += 1;
    const a11yReport = await page.evaluate(() => {
      function getSelector(el) {
        if (!el || !el.tagName) return "unknown";
        const tag = el.tagName.toLowerCase();
        if (el.id) return `${tag}#${el.id}`;
        const name = el.getAttribute("name");
        if (name) return `${tag}[name="${name}"]`;
        const cls =
          typeof el.className === "string"
            ? el.className.trim().split(/\s+/).filter(Boolean)[0]
            : "";
        if (cls) return `${tag}.${cls}`;
        return tag;
      }

      const htmlLang = (document.documentElement?.getAttribute("lang") || "").trim();
      const missingLang = !htmlLang;

      let missingAltCount = 0;
      const missingAltSelectors = [];
      for (const img of document.querySelectorAll("img")) {
        if (img.getAttribute("aria-hidden") === "true") continue;
        const alt = img.getAttribute("alt");
        if (alt === null || alt.trim() === "") {
          missingAltCount += 1;
          if (missingAltSelectors.length < 5) {
            missingAltSelectors.push(getSelector(img));
          }
        }
      }

      const labelForIds = new Set();
      for (const lbl of document.querySelectorAll("label[for]")) {
        const forVal = lbl.getAttribute("for");
        if (forVal) labelForIds.add(forVal);
      }
      const excludedInputTypes = new Set(["hidden", "submit", "button", "reset", "image"]);
      let unlabelledCount = 0;
      const unlabelledSelectors = [];
      for (const ctrl of document.querySelectorAll("input, select, textarea")) {
        if (ctrl.tagName === "INPUT") {
          const inputType = (ctrl.getAttribute("type") || "text").trim().toLowerCase();
          if (excludedInputTypes.has(inputType)) continue;
        }
        const ariaLabel = (ctrl.getAttribute("aria-label") || "").trim();
        const ariaLabelledBy = (ctrl.getAttribute("aria-labelledby") || "").trim();
        let hasValidLabelledBy = false;
        if (ariaLabelledBy) {
          hasValidLabelledBy = ariaLabelledBy.split(/\s+/).some((id) => Boolean(document.getElementById(id)));
        }
        const hasAncestorLabel = Boolean(ctrl.closest("label"));
        const hasForLabel = Boolean(ctrl.id && labelForIds.has(ctrl.id));

        if (!ariaLabel && !hasValidLabelledBy && !hasAncestorLabel && !hasForLabel) {
          unlabelledCount += 1;
          if (unlabelledSelectors.length < 5) {
            unlabelledSelectors.push(getSelector(ctrl));
          }
        }
      }

      const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6"));
      const hasH1 = headings.some((h) => h.tagName === "H1");
      let headingIssueCount = 0;
      const headingSelectors = [];
      if (!hasH1) {
        headingIssueCount += 1;
        headingSelectors.push(headings.length > 0 ? getSelector(headings[0]) : "body");
      }
      let prevLevel = 0;
      for (const h of headings) {
        const level = Number(h.tagName.slice(1));
        if (prevLevel > 0 && level - prevLevel > 1) {
          headingIssueCount += 1;
          if (headingSelectors.length < 5) {
            headingSelectors.push(getSelector(h));
          }
        }
        prevLevel = level;
      }

      return {
        missingLang,
        missingAltCount,
        missingAltSelectors,
        unlabelledCount,
        unlabelledSelectors,
        headingIssueCount,
        headingSelectors,
        hasH1,
      };
    });

    if (a11yReport.missingLang) {
      issues.push({
        nodeId: "dast-a11y",
        graphNodeId: null,
        engine: "DAST",
        issueType: "A11Y_MISSING_LANG",
        severity: "MEDIUM",
        category: "accessibility",
        owasp: "Accessibility (WCAG 2.1)",
        cwe: "CWE-1059",
        title: "Missing or empty <html lang> attribute",
        target: "html",
        count: 1,
        sampleSelectors: ["html"],
        evidence: "The root <html> element is missing a non-empty lang attribute for screen readers.",
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
        origin: "RULE",
        reproduce: `Open ${targetUrl} and run: document.documentElement.getAttribute('lang')`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "A11Y_ADD_HTML_LANG",
        fixCodeSnippet: '<html lang="en">',
        cursorFixPrompt: 'Add a valid lang attribute (for example, lang="en") to the <html> element.',
        fixStatus: "NONE",
      });
    }

    if (a11yReport.missingAltCount > 0) {
      issues.push({
        nodeId: "dast-a11y",
        graphNodeId: null,
        engine: "DAST",
        issueType: "A11Y_MISSING_ALT",
        severity: "MEDIUM",
        category: "accessibility",
        owasp: "Accessibility (WCAG 2.1)",
        cwe: "CWE-1059",
        title: `${a11yReport.missingAltCount} <img> element(s) missing non-empty alt text`,
        target: a11yReport.missingAltSelectors[0] || "img",
        count: a11yReport.missingAltCount,
        sampleSelectors: a11yReport.missingAltSelectors,
        evidence: `Found ${a11yReport.missingAltCount} <img> element(s) without non-empty alt text: ${a11yReport.missingAltSelectors.join(", ")}.`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
        origin: "RULE",
        reproduce: `Open ${targetUrl} and inspect <img> elements: ${a11yReport.missingAltSelectors.join(", ")}`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "A11Y_ADD_IMG_ALT",
        fixCodeSnippet: '<img src="..." alt="Descriptive image text" />',
        cursorFixPrompt: `Add descriptive alt attributes to ${a11yReport.missingAltCount} image(s) (${a11yReport.missingAltSelectors.join(", ")}) or mark decorative images aria-hidden="true".`,
        fixStatus: "NONE",
      });
    }

    if (a11yReport.unlabelledCount > 0) {
      issues.push({
        nodeId: "dast-a11y",
        graphNodeId: null,
        engine: "DAST",
        issueType: "A11Y_UNLABELLED_CONTROL",
        severity: "MEDIUM",
        category: "accessibility",
        owasp: "Accessibility (WCAG 2.1)",
        cwe: "CWE-1059",
        title: `${a11yReport.unlabelledCount} form control(s) missing accessible label`,
        target: a11yReport.unlabelledSelectors[0] || "input",
        count: a11yReport.unlabelledCount,
        sampleSelectors: a11yReport.unlabelledSelectors,
        evidence: `Found ${a11yReport.unlabelledCount} interactive form control(s) missing <label>, aria-label, or aria-labelledby: ${a11yReport.unlabelledSelectors.join(", ")}.`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
        origin: "RULE",
        reproduce: `Open ${targetUrl} and inspect unlabelled form controls: ${a11yReport.unlabelledSelectors.join(", ")}`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "A11Y_LABEL_CONTROLS",
        fixCodeSnippet: '<label for="field-id">Field Name</label><input id="field-id" ... />',
        cursorFixPrompt: `Associate each form control (${a11yReport.unlabelledSelectors.join(", ")}) with a <label for="...">, ancestor <label>, aria-label, or aria-labelledby.`,
        fixStatus: "NONE",
      });
    }

    if (a11yReport.headingIssueCount > 0) {
      const reasonDesc = !a11yReport.hasH1
        ? "Missing primary <h1> heading"
        : "Skipped heading hierarchy level";
      issues.push({
        nodeId: "dast-a11y",
        graphNodeId: null,
        engine: "DAST",
        issueType: "A11Y_HEADING_HIERARCHY",
        severity: "LOW",
        category: "accessibility",
        owasp: "Accessibility (WCAG 2.1)",
        cwe: "CWE-1059",
        title: `${reasonDesc} (${a11yReport.headingIssueCount} heading hierarchy issue${a11yReport.headingIssueCount === 1 ? "" : "s"})`,
        target: a11yReport.headingSelectors[0] || "body",
        count: a11yReport.headingIssueCount,
        sampleSelectors: a11yReport.headingSelectors,
        evidence: `Detected ${a11yReport.headingIssueCount} heading hierarchy issue(s) (${!a11yReport.hasH1 ? "no <h1> found" : "skipped heading level"}) near: ${a11yReport.headingSelectors.join(", ")}.`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 0.95,
        origin: "RULE",
        reproduce: `Open ${targetUrl} and inspect heading order (h1-h6): ${a11yReport.headingSelectors.join(", ")}`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "A11Y_FIX_HEADINGS",
        fixCodeSnippet: "<h1>Page Title</h1> ... <h2>Section</h2>",
        cursorFixPrompt: "Ensure the page includes a top-level <h1> and does not skip heading levels (e.g., h1 -> h2 -> h3).",
        fixStatus: "NONE",
      });
    }

    // 4. Empty-form fuzzing for 500 crashes (dast-api, OWASP A10:2025)
    checksRun += 1;
    const serverErrors = [];
    const onFormResponse = async (res) => {
      if (res.status() >= 500) {
        let bodyText = "";
        try {
          bodyText = (await res.text()).slice(0, MAX_RESPONSE_BYTES);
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
    page.on("response", onFormResponse);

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
    page.off("response", onFormResponse);
    page.off("request", onDiscoveredRequest);

    if (serverErrors.length > 0) {
      const firstErr = serverErrors[0];
      let endpointPath = "/";
      try {
        endpointPath = new URL(firstErr.url).pathname;
      } catch {
        endpointPath = firstErr.url;
      }
      reported500Paths.add(endpointPath);
      const hasStack = hasStackTrace(firstErr.bodyText);
      const stackFrames = extractStackFrames(firstErr.bodyText);
      const beforeScreenshot = await captureScreenshot(page, runId, "dast-api");
      issues.push({
        nodeId: "dast-api",
        graphNodeId: null,
        engine: "DAST",
        issueType: "API_500",
        severity: "CRITICAL",
        category: "reliability",
        owasp: "OWASP A10:2025",
        cwe: "CWE-209",
        title: `POST ${endpointPath} returns ${firstErr.status} on empty input`,
        target: endpointPath,
        evidence: hasStack
          ? `Empty form submission returned HTTP ${firstErr.status} and leaked a stack trace.`
          : `Empty form submission returned HTTP ${firstErr.status}.`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
        origin: "RULE",
        stackFrames,
        reproduce: `curl -X POST ${targetOrigin}${endpointPath} -H 'Content-Type: application/json' -d '{}'`,
        beforeScreenshot,
        patchable: true,
        fixTemplateId: "API_500_VALIDATE_BODY",
        fixCodeSnippet:
          "if (!req.body || !req.body.code || !req.body.code.trim()) return res.status(400).json({ error: 'Coupon code is required' });",
        cursorFixPrompt: `In server.js, ${endpointPath} crashes with HTTP 500 when submitted empty. Validate the request body and return a 400 JSON error without leaking stack traces.`,
        fixStatus: "NONE",
      });
    }

    // 5. R2 Endpoint discovery & negative / fuzz probing (dast-api)
    checksRun += 1;
    const rawRouteCandidates = [];

    if (Array.isArray(options.routes)) {
      for (const r of options.routes) {
        if (r && r.method && r.path) {
          rawRouteCandidates.push({
            method: String(r.method).toUpperCase(),
            path: String(r.path),
          });
        }
      }
    }

    for (const r of seenNetworkRoutes) {
      rawRouteCandidates.push(r);
    }

    for (const f of domMeta.forms) {
      if (!f.action || f.action.trim().startsWith("#")) continue;
      try {
        const u = new URL(f.action, targetUrl);
        if (u.origin !== targetOrigin) continue;
        rawRouteCandidates.push({ method: f.method, path: u.pathname });
      } catch {
        // ignore invalid form action
      }
    }

    for (const inlineCode of domMeta.inlineScripts) {
      rawRouteCandidates.push(...discoverApiRoutesFromScript(inlineCode, targetOrigin));
    }

    const sameOriginScripts = [];
    for (const src of domMeta.scriptSrcs) {
      try {
        const u = new URL(src, targetUrl);
        if (u.origin === targetOrigin && !sameOriginScripts.includes(u.href)) {
          sameOriginScripts.push(u.href);
          if (sameOriginScripts.length >= 10) break;
        }
      } catch {
        // ignore invalid script src
      }
    }

    for (const scriptUrl of sameOriginScripts) {
      try {
        const res = await fetch(scriptUrl, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        if (res.ok) {
          const scriptText = await readCappedText(res, MAX_RESPONSE_BYTES);
          rawRouteCandidates.push(...discoverApiRoutesFromScript(scriptText, targetOrigin));
        } else {
          if (res.body && typeof res.body.cancel === "function") {
          await res.body.cancel().catch(() => {});
        }
        }
      } catch {
        // ignore script fetch failure
      }
    }

    const fuzzEndpoints = [];
    const seenEndpointKeys = new Set();
    for (const cand of rawRouteCandidates) {
      const method = String(cand.method || "GET").toUpperCase();
      const pathname = normalizeRoutePath(cand.path);
      const isSupportedWrite = method === "POST" || method === "PUT" || method === "PATCH";
      const isSupportedGet = method === "GET" && pathname.startsWith("/api/");
      if (!isSupportedWrite && !isSupportedGet) continue;

      const dedupeKey = `${method} ${pathname}`;
      if (seenEndpointKeys.has(dedupeKey)) continue;
      seenEndpointKeys.add(dedupeKey);
      fuzzEndpoints.push({ method, path: pathname });
      if (fuzzEndpoints.length >= maxFuzzEndpoints) break;
    }

    for (const ep of fuzzEndpoints) {
      const probeSpecs =
        ep.method === "GET"
          ? [{ label: "GET request", headers: undefined, body: undefined }]
          : [
              {
                label: "malformed JSON",
                headers: { "Content-Type": "application/json" },
                body: "{bad-json",
              },
              {
                label: "empty JSON body",
                headers: { "Content-Type": "application/json" },
                body: "",
              },
            ];

      for (const spec of probeSpecs) {
        const probeUrl = `${targetOrigin}${ep.path}`;
        const t0 = Date.now();
        let res;
        try {
          res = await fetch(probeUrl, {
            method: ep.method,
            headers: spec.headers,
            body: spec.body,
            redirect: "manual",
            signal: AbortSignal.timeout(requestTimeoutMs),
          });
        } catch {
          const ms = Math.max(0, Date.now() - t0);
          endpointsProbed += 1;
          latencies.push({ method: ep.method, path: ep.path, ms });
          continue;
        }

        const ms = Math.max(0, Date.now() - t0);
        endpointsProbed += 1;
        latencies.push({ method: ep.method, path: ep.path, ms });

        const status = res.status;
        const bodyText = await readCappedText(res, MAX_RESPONSE_BYTES);
        const leakedStack = hasStackTrace(bodyText);
        const stackFrames = leakedStack ? extractStackFrames(bodyText) : [];
        const curlReproduce =
          ep.method === "GET"
            ? `curl -i ${probeUrl}`
            : `curl -i -X ${ep.method} ${probeUrl} -H 'Content-Type: application/json' -d '${spec.body}'`;

        if (status >= 500) {
          if (!reported500Paths.has(ep.path)) {
            reported500Paths.add(ep.path);
            const issue = {
              nodeId: "dast-api",
              graphNodeId: null,
              engine: "DAST",
              issueType: "API_500",
              severity: "CRITICAL",
              category: "reliability",
              owasp: "OWASP A10:2025",
              cwe: "CWE-209",
              title: `${ep.method} ${ep.path} returns ${status} on ${spec.label}`,
              target: ep.path,
              evidence: leakedStack
                ? `${ep.method} ${ep.path} (${spec.label}) returned HTTP ${status} and leaked a stack trace.`
                : `${ep.method} ${ep.path} (${spec.label}) returned HTTP ${status}.`,
              evidenceType: "VERIFIED_RUNTIME",
              evidenceTier: "RUNTIME_PROVEN",
              confidence: 1.0,
              origin: "RULE",
              reproduce: curlReproduce,
              beforeScreenshot: null,
              patchable: false,
              fixTemplateId: "API_500_VALIDATE_BODY",
              fixCodeSnippet:
                "Validate request body and JSON syntax errors, returning a 400 JSON response without throwing unhandled exceptions.",
              cursorFixPrompt: `In ${ep.path}, handle ${spec.label} safely and return HTTP 400 JSON instead of HTTP ${status}.`,
              fixStatus: "NONE",
            };
            if (stackFrames.length > 0) {
              issue.stackFrames = stackFrames;
            }
            issues.push(issue);
          }
        } else if (leakedStack && !reportedStackLeakPaths.has(ep.path)) {
          reportedStackLeakPaths.add(ep.path);
          const issue = {
            nodeId: "dast-api",
            graphNodeId: null,
            engine: "DAST",
            issueType: "STACK_TRACE_LEAK",
            severity: "MEDIUM",
            category: "security",
            owasp: "OWASP A02:2025",
            cwe: "CWE-209",
            title: `${ep.method} ${ep.path} leaks stack trace on HTTP ${status}`,
            target: ep.path,
            evidence: `${ep.method} ${ep.path} (${spec.label}) returned HTTP ${status} with an internal stack trace in the response body.`,
            evidenceType: "VERIFIED_RUNTIME",
            evidenceTier: "RUNTIME_PROVEN",
            confidence: 0.95,
            origin: "RULE",
            reproduce: curlReproduce,
            beforeScreenshot: null,
            patchable: false,
            fixTemplateId: "HIDE_STACK_TRACE",
            fixCodeSnippet:
              "app.use((err, req, res, _next) => res.status(err.status || 500).json({ error: 'Invalid request' }));",
            cursorFixPrompt: `Add error-handling middleware or sanitize error responses on ${ep.method} ${ep.path} so internal stack traces are never exposed.`,
            fixStatus: "NONE",
          };
          if (stackFrames.length > 0) {
            issue.stackFrames = stackFrames;
          }
          issues.push(issue);
        }
      }
    }

    // 6. R2 Latency budget check (dast-latency)
    checksRun += 1;
    const maxLatencyMs = latencies.reduce((max, item) => (item.ms > max ? item.ms : max), pageLoadMs);
    const slowItems = latencies.filter((item) => item.ms > latencyBudgetMs);
    if (slowItems.length > 0) {
      const slowest = slowItems.reduce((a, b) => (b.ms > a.ms ? b : a), slowItems[0]);
      issues.push({
        nodeId: "dast-latency",
        graphNodeId: null,
        engine: "DAST",
        issueType: "LATENCY_BUDGET_EXCEEDED",
        severity: "MEDIUM",
        category: "performance",
        owasp: "Performance / Availability",
        cwe: "CWE-400",
        latencyMs: slowest.ms,
        budgetMs: latencyBudgetMs,
        title: `Latency budget exceeded (${slowest.ms}ms > ${latencyBudgetMs}ms budget)`,
        target: slowest.path,
        evidence: `${slowItems.length} request(s) exceeded the ${latencyBudgetMs}ms latency budget: ${slowItems
          .slice(0, 5)
          .map((s) => `${s.method} ${s.path} (${s.ms}ms)`)
          .join(", ")}.`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
        origin: "RULE",
        reproduce: `curl -w "%{time_total}\\n" -o /dev/null -s ${targetOrigin}${slowest.path}`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "OPTIMIZE_SLOW_ROUTE",
        fixCodeSnippet: "Avoid synchronous blocking work and optimize slow handlers or queries.",
        cursorFixPrompt: `Optimize ${slowest.method} ${slowest.path} (${slowest.ms}ms) so it responds within the ${latencyBudgetMs}ms latency budget.`,
        fixStatus: "NONE",
      });
    }

    // 7. Canary XSS probe (dast-xss, OWASP A05:2025)
    checksRun += 1;
    try {
      await page.goto(targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: LIMITS.DAST_GOTO_TIMEOUT_MS || 8000,
      });
    } catch {
      return {
        appBooted: true,
        checksRun,
        checksSkipped: 0,
        endpointsProbed,
        issues,
      };
    }
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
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
        category: "security",
        owasp: "OWASP A05:2025",
        cwe: "CWE-79",
        title: `Live DOM XSS in ${xssTriggeredTarget} input`,
        target: xssTriggeredTarget,
        evidence: `Injected canary payload ${XSS_CANARY} into ${xssTriggeredTarget} and verified window.__XSS_HIT === true.`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
        origin: "RULE",
        reproduce: `Open ${targetUrl}, enter '${XSS_CANARY}' in ${xssTriggeredTarget}, and check window.__XSS_HIT === true in DevTools.`,
        beforeScreenshot,
        patchable: true,
        fixTemplateId: "XSS_TEXTCONTENT",
        fixCodeSnippet: "orderNotePreview.textContent = value ? value : 'None';",
        cursorFixPrompt: `Replace unsafe HTML rendering with textContent when rendering ${xssTriggeredTarget} so HTML/scripts cannot execute.`,
        fixStatus: "NONE",
      });
    }

    // 8. Mobile 375x812 horizontal overflow (dast-mobile, UI/UX)
    checksRun += 1;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: LIMITS.DAST_GOTO_TIMEOUT_MS || 8000,
    });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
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
        category: "accessibility",
        owasp: "UI/UX (Mobile)",
        cwe: "CWE-1043",
        title: "Horizontal overflow on 375x812 mobile viewport",
        target: "375x812 viewport",
        evidence: `document.documentElement.scrollWidth (${dims.scrollWidth}px) > window.innerWidth (${dims.innerWidth}px).`,
        evidenceType: "VERIFIED_RUNTIME",
        evidenceTier: "RUNTIME_PROVEN",
        confidence: 1.0,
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
      metrics: {
        pageLoadMs,
        maxLatencyMs,
        latencyBudgetMs,
        slowEndpoints: slowItems,
      },
    };
  } finally {
    await page?.close().catch(() => {});
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}

module.exports = { runDast };
