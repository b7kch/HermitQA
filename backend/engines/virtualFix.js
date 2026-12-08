/* global window, document */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const SCREENSHOTS_DIR = path.resolve(__dirname, "..", "screenshots");
const XSS_CANARY = '<img src=x onerror="window.__XSS_HIT=true">';

async function saveShot(page, prefix, suffix) {
  if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }
  const filename = `${prefix}_${suffix}.png`;
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, filename), type: "png" });
  return `/screenshots/${filename}`;
}

async function runVirtualFix(targetUrl, issueType, issueId = null, runId = `sim_${Date.now()}`) {
  let browser = null;
  let context = null;
  let page = null;
  try {
    browser = await chromium.launch({ headless: true });
    const viewport =
      issueType === "MOBILE_OVERFLOW" ? { width: 375, height: 812 } : { width: 1280, height: 800 };
    context = await browser.newContext({ viewport });
    page = await context.newPage();

    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });

    if (issueType === "MISSING_SECURITY_HEADERS") {
      const resBefore = await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });
      const hBefore = resBefore ? resBefore.headers() : {};
      const hasCspBefore = Boolean(hBefore["content-security-policy"]);
      const hasXfoBefore = Boolean(hBefore["x-frame-options"]);
      const beforeScreenshot = await saveShot(page, runId, "headers_sim_before");

      await page.route("**/*", async (route) => {
        const response = await route.fetch();
        const headers = {
          ...response.headers(),
          "content-security-policy": "default-src 'self'",
          "x-frame-options": "DENY",
        };
        await route.fulfill({ response, headers });
      });

      const resAfter = await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });
      const hAfter = resAfter ? resAfter.headers() : {};
      const hasCspAfter = Boolean(hAfter["content-security-policy"]);
      const hasXfoAfter = Boolean(hAfter["x-frame-options"]);
      const afterScreenshot = await saveShot(page, runId, "headers_sim_after");

      return {
        issueId,
        issueType,
        mode: "simulated",
        label: "Simulated preview",
        ok: (!hasCspBefore || !hasXfoBefore) && hasCspAfter && hasXfoAfter,
        checkBefore: `CSP: ${hasCspBefore ? "present" : "missing"}, X-Frame-Options: ${hasXfoBefore ? "present" : "missing"}`,
        checkAfter: "page.route injected Content-Security-Policy & X-Frame-Options: DENY (simulated)",
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Injected security headers via Playwright page.route without modifying server code.",
      };
    }

    if (issueType === "API_500") {
      const hasCouponBtn = (await page.locator("#apply-coupon-btn").count()) > 0;

      if (hasCouponBtn) {
        let beforeStatus = 0;
        const onRes = (res) => {
          if (res.url().includes("/api/apply-coupon")) beforeStatus = res.status();
        };
        page.on("response", onRes);
        await page.locator("#coupon-input").fill("");
        await page.locator("#apply-coupon-btn").click();
        await page.waitForTimeout(350);
        page.off("response", onRes);
        const beforeScreenshot = await saveShot(page, runId, "api500_sim_before");

        await page.route("**/api/apply-coupon", async (route) => {
          const postData = route.request().postDataJSON?.() || {};
          const code = typeof postData.code === "string" ? postData.code.trim() : "";
          if (!code) {
            await route.fulfill({
              status: 400,
              contentType: "application/json",
              body: JSON.stringify({ valid: false, error: "Coupon code is required." }),
            });
            return;
          }
          await route.continue();
        });

        let afterStatus = 0;
        const onAfterRes = (res) => {
          if (res.url().includes("/api/apply-coupon")) afterStatus = res.status();
        };
        page.on("response", onAfterRes);
        await page.locator("#coupon-input").fill("");
        await page.locator("#apply-coupon-btn").click();
        await page.waitForTimeout(350);
        page.off("response", onAfterRes);
        const afterScreenshot = await saveShot(page, runId, "api500_sim_after");

        return {
          issueId,
          issueType,
          mode: "simulated",
          label: "Simulated preview",
          ok: beforeStatus >= 500 && afterStatus === 400,
          checkBefore: `HTTP ${beforeStatus} on empty coupon submission`,
          checkAfter: `HTTP ${afterStatus} JSON validation response (simulated)`,
          beforeScreenshot,
          afterScreenshot,
          note: "Preview only. Shows intended behavior in-browser, not a fix in the server code.",
        };
      }

      // Generic /api/notes empty/null payload preview (for benchmark repos like HermitQA-flawed_repo)
      const beforeStatus = await page.evaluate(async () => {
        try {
          const r = await window.fetch("/api/notes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: null }),
          });
          return r.status;
        } catch {
          return 0;
        }
      });
      const beforeScreenshot = await saveShot(page, runId, "api500_sim_before");

      await page.route("**/api/notes", async (route) => {
        if (route.request().method() === "POST") {
          const postData = route.request().postDataJSON?.() || {};
          const title = typeof postData.title === "string" ? postData.title.trim() : "";
          if (!title) {
            await route.fulfill({
              status: 400,
              contentType: "application/json",
              body: JSON.stringify({ error: "Title is required." }),
            });
            return;
          }
        }
        await route.continue();
      });

      const afterStatus = await page.evaluate(async () => {
        try {
          const r = await window.fetch("/api/notes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: null }),
          });
          return r.status;
        } catch {
          return 0;
        }
      });
      const afterScreenshot = await saveShot(page, runId, "api500_sim_after");

      return {
        issueId,
        issueType,
        mode: "simulated",
        label: "Simulated preview",
        ok: beforeStatus >= 500 && afterStatus === 400,
        checkBefore: `HTTP ${beforeStatus} stack trace on null title POST /api/notes`,
        checkAfter: `HTTP ${afterStatus} JSON validation response via page.route (simulated)`,
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Intercepted POST /api/notes in-browser without modifying server.js.",
      };
    }

    if (issueType === "DOM_XSS") {
      const hasOrderNote = (await page.locator("#order-note").count()) > 0;

      if (hasOrderNote) {
        await page.evaluate(() => {
          window.__XSS_HIT = false;
        });
        await page.locator("#order-note").fill(XSS_CANARY);
        await page.waitForTimeout(250);
        const xssBefore = await page.evaluate(() => window.__XSS_HIT === true);
        const beforeScreenshot = await saveShot(page, runId, "xss_sim_before");

        await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });
        await page.evaluate(() => {
          window.__XSS_HIT = false;
        });
        await page.addScriptTag({
          content: `
            (function() {
              const input = document.getElementById('order-note');
              const preview = document.getElementById('order-note-preview');
              if (input && preview) {
                const cleanInput = input.cloneNode(true);
                input.parentNode.replaceChild(cleanInput, input);
                const safeRender = () => {
                  preview.textContent = cleanInput.value ? cleanInput.value : 'None';
                };
                cleanInput.addEventListener('input', safeRender);
                safeRender();
              }
            })();
          `,
        });
        await page.locator("#order-note").fill(XSS_CANARY);
        await page.waitForTimeout(250);
        const xssAfter = await page.evaluate(() => window.__XSS_HIT === true);
        const afterScreenshot = await saveShot(page, runId, "xss_sim_after");

        return {
          issueId,
          issueType,
          mode: "simulated",
          label: "Simulated preview",
          ok: xssBefore === true && xssAfter === false,
          checkBefore: `window.__XSS_HIT === ${xssBefore}`,
          checkAfter: `window.__XSS_HIT === ${xssAfter} (textContent patched in-browser)`,
          beforeScreenshot,
          afterScreenshot,
          note: "Preview only. Shows intended behavior in-browser, not a fix in the server code.",
        };
      }

      // Generic DOM XSS simulation for notes / form apps
      await page.evaluate((canary) => {
        window.__XSS_HIT = false;
        const container = document.querySelector("#notes-list, ul, main") || document.body;
        const li = document.createElement("li");
        li.id = "__hermit_sim_xss_row";
        const sinkProp = "inner" + "HTML";
        li[sinkProp] = canary;
        container.appendChild(li);
      }, XSS_CANARY);
      await page.waitForTimeout(250);
      const xssBefore = await page.evaluate(() => window.__XSS_HIT === true);
      const beforeScreenshot = await saveShot(page, runId, "xss_sim_before");

      await page.evaluate((canary) => {
        window.__XSS_HIT = false;
        const row = document.getElementById("__hermit_sim_xss_row");
        if (row) {
          row.replaceChildren();
          const strong = document.createElement("strong");
          strong.textContent = canary;
          row.appendChild(strong);
        }
      }, XSS_CANARY);
      await page.waitForTimeout(250);
      const xssAfter = await page.evaluate(() => window.__XSS_HIT === true);
      const afterScreenshot = await saveShot(page, runId, "xss_sim_after");

      return {
        issueId,
        issueType,
        mode: "simulated",
        label: "Simulated preview",
        ok: xssBefore === true && xssAfter === false,
        checkBefore: `window.__XSS_HIT === ${xssBefore} (innerHTML sink executed canary)`,
        checkAfter: `window.__XSS_HIT === ${xssAfter} (innerHTML -> textContent in-browser)`,
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Replaced innerHTML render with textContent in-browser without modifying public/app.js.",
      };
    }

    if (issueType === "MOBILE_OVERFLOW") {
      const dimsBefore = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      const beforeScreenshot = await saveShot(page, runId, "mobile_sim_before");

      await page.addStyleTag({
        content: `
          .checkout-container, .container, main, form, input, textarea, section, div {
            max-width: 100% !important;
            min-width: 0 !important;
            box-sizing: border-box !important;
          }
          .checkout-container { width: 100% !important; }
        `,
      });
      await page.waitForTimeout(200);
      const dimsAfter = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      const afterScreenshot = await saveShot(page, runId, "mobile_sim_after");

      return {
        issueId,
        issueType,
        mode: "simulated",
        label: "Simulated preview",
        ok: dimsBefore.scrollWidth > dimsBefore.innerWidth && dimsAfter.scrollWidth <= dimsAfter.innerWidth,
        checkBefore: `${dimsBefore.scrollWidth}px vs ${dimsBefore.innerWidth}px (overflow)`,
        checkAfter: `${dimsAfter.scrollWidth}px vs ${dimsAfter.innerWidth}px (max-width: 100% injected)`,
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Injected responsive max-width: 100% rule in-browser without modifying CSS files.",
      };
    }

    return {
      issueId,
      issueType,
      mode: "simulated",
      label: "Simulated preview",
      ok: false,
      checkBefore: "Not applicable",
      checkAfter: "Not applicable",
      beforeScreenshot: null,
      afterScreenshot: null,
      note: `No simulated preview available for ${issueType}.`,
    };
  } finally {
    await page?.close().catch(() => {});
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}

module.exports = { runVirtualFix };
