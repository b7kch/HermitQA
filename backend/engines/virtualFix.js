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

async function runVirtualFix(targetUrl, issueType, runId = `sim_${Date.now()}`) {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const viewport =
      issueType === "MOBILE_OVERFLOW" ? { width: 375, height: 812 } : { width: 1280, height: 800 };
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 8000 });

    if (issueType === "API_500") {
      await page.locator("#coupon-input").fill("");
      await page.locator("#apply-coupon-btn").click();
      await page.waitForTimeout(350);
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

      await page.locator("#coupon-input").fill("");
      await page.locator("#apply-coupon-btn").click();
      await page.waitForTimeout(350);
      const afterScreenshot = await saveShot(page, runId, "api500_sim_after");

      return {
        mode: "simulated",
        label: "Simulated preview",
        issueType,
        ok: true,
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Shows intended behavior in-browser, not a fix in the server code.",
      };
    }

    if (issueType === "DOM_XSS") {
      await page.locator("#order-note").fill(XSS_CANARY);
      await page.waitForTimeout(250);
      const beforeScreenshot = await saveShot(page, runId, "xss_sim_before");

      await page.addScriptTag({
        content: `
          (function() {
            const input = document.getElementById('order-note');
            const preview = document.getElementById('order-note-preview');
            if (input && preview) {
              const safeRender = () => {
                preview.textContent = input.value ? input.value : 'None';
              };
              input.addEventListener('input', safeRender);
              safeRender();
            }
          })();
        `,
      });
      await page.waitForTimeout(200);
      const afterScreenshot = await saveShot(page, runId, "xss_sim_after");

      return {
        mode: "simulated",
        label: "Simulated preview",
        issueType,
        ok: true,
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Shows intended behavior in-browser, not a fix in the server code.",
      };
    }

    if (issueType === "MOBILE_OVERFLOW") {
      const beforeScreenshot = await saveShot(page, runId, "mobile_sim_before");

      await page.addStyleTag({
        content: `.checkout-container { width: 100% !important; max-width: 460px !important; }`,
      });
      await page.waitForTimeout(200);
      const afterScreenshot = await saveShot(page, runId, "mobile_sim_after");

      return {
        mode: "simulated",
        label: "Simulated preview",
        issueType,
        ok: true,
        beforeScreenshot,
        afterScreenshot,
        note: "Preview only. Shows intended behavior in-browser, not a fix in the server code.",
      };
    }

    return {
      mode: "simulated",
      label: "Simulated preview",
      issueType,
      ok: false,
      note: `No simulated preview available for ${issueType}.`,
    };
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

module.exports = { runVirtualFix };
