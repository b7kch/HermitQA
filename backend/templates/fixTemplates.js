const FIX_TEMPLATES = {
  API_500: {
    id: "API_500_VALIDATE_BODY",
    issueType: "API_500",
    title: "Validate coupon request body and return HTTP 400",
    edits: [
      {
        file: "server.js",
        find: `app.post("/api/apply-coupon", (req, res) => {
  try {
    const rawCode = req.body.code;
    if (rawCode.trim() === "") {
      throw new Error("Coupon processing failed: empty coupon code");
    }`,
        replace: `app.post("/api/apply-coupon", (req, res) => {
  try {
    const rawCode = req.body && typeof req.body.code === "string" ? req.body.code : "";
    if (rawCode.trim() === "") {
      return res.status(400).json({ valid: false, error: "Coupon code is required." });
    }`,
      },
    ],
  },
  DOM_XSS: {
    id: "XSS_TEXTCONTENT",
    issueType: "DOM_XSS",
    title: "Render order note with textContent instead of innerHTML",
    edits: [
      {
        file: "public/app.js",
        find: `function renderOrderNote(value) {
  // INTENTIONAL FLAW #3: Vulnerable to XSS: renders user input directly via innerHTML (OWASP A05)
  orderNotePreview.innerHTML = value ? value : "None";
}`,
        replace: `function renderOrderNote(value) {
  orderNotePreview.textContent = value ? value : "None";
}`,
      },
    ],
  },
  MOBILE_OVERFLOW: {
    id: "MOBILE_RESPONSIVE_CONTAINER",
    issueType: "MOBILE_OVERFLOW",
    title: "Replace fixed 460px container width with responsive max-width",
    edits: [
      {
        file: "public/style.css",
        find: `/* INTENTIONAL FLAW #5: Fixed 460px width causing horizontal overflow on 375px mobile viewports (UI/UX flaw) */
.checkout-container {
  width: 460px;`,
        replace: `.checkout-container {
  width: 100%;
  max-width: 460px;`,
      },
    ],
  },
  MISSING_SECURITY_HEADERS: {
    id: "SECURITY_HEADERS_AND_CORS",
    issueType: "MISSING_SECURITY_HEADERS",
    title: "Set CSP & X-Frame-Options headers and remove wildcard CORS",
    edits: [
      {
        file: "server.js",
        find: `// INTENTIONAL FLAW #2: Insecure CORS and missing CSP / X-Frame-Options headers (OWASP A02)
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});`,
        replace: `app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});`,
      },
    ],
  },
  API_500_BAD: {
    id: "API_500_BAD_ALWAYS_400",
    issueType: "API_500",
    title: "Deliberately bad patch: always return 400 for /api/apply-coupon",
    isBadDemo: true,
    edits: [
      {
        file: "server.js",
        find: `    const rawCode = req.body.code;`,
        replace: `    return res.status(400).json({ valid: false, error: "Always rejected (bad patch)" });
    const rawCode = req.body.code;`,
      },
    ],
  },
};

module.exports = { FIX_TEMPLATES };
