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
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const viewport =
      issueType === "MOBILE_OVERFLOW" ? { width: 375, height: 812 } : { width: 1280, height: 800 };
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });

    if (issueType === "API_500") {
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

    if (issueType === "DOM_XSS") {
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

    if (issueType === "MOBILE_OVERFLOW") {
      const dimsBefore = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      const beforeScreenshot = await saveShot(page, runId, "mobile_sim_before");

      await page.addStyleTag({
        content: `.checkout-container { width: 100% !important; max-width: 100% !important; box-sizing: border-box !important; }`,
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
        checkAfter: `${dimsAfter.scrollWidth}px vs ${dimsAfter.innerWidth}px (fits viewport)`,
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Shows intended behavior in-browser, not a fix in the server code.",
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
    if (browser) {
      await browser.close();
    }
  }
}

module.exports = { runVirtualFix };
