const express = require("express");
const path = require("path");
const { API_KEY, PORT } = require("./config");

const app = express();

app.use(express.json());

// INTENTIONAL FLAW #2: Insecure CORS and missing CSP / X-Frame-Options headers (OWASP A02)
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: "QuickCart",
    port: PORT,
    apiKeyConfigured: Boolean(API_KEY),
  });
});

// INTENTIONAL FLAW #4: Crashes with HTTP 500 + stack trace when submitted empty (OWASP A10)
app.post("/api/apply-coupon", (req, res) => {
  try {
    const rawCode = req.body.code;
    if (rawCode.trim() === "") {
      throw new Error("Coupon processing failed: empty coupon code");
    }
    const code = rawCode.trim().toUpperCase();
    if (code === "SAVE20") {
      return res.json({
        valid: true,
        code: "SAVE20",
        discountPercent: 20,
        message: "20% discount applied!",
      });
    }
    return res.status(400).json({
      valid: false,
      error: "Invalid coupon code. Try SAVE20.",
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message,
      stack: err.stack,
    });
  }
});

app.post("/api/checkout", (req, res) => {
  const { name, email, coupon, note } = req.body || {};
  if (!name || !email) {
    return res.status(400).json({ error: "Name and email are required." });
  }
  const subtotal = 89.0;
  const discount = coupon && coupon.trim().toUpperCase() === "SAVE20" ? subtotal * 0.2 : 0;
  const total = Number((subtotal - discount).toFixed(2));

  res.json({
    orderId: `QC-${Date.now()}`,
    customer: { name, email },
    subtotal,
    discount,
    total,
    note: note || "",
    status: "confirmed",
  });
});

app.listen(PORT, () => {
  console.log(`QuickCart demo-app listening on http://localhost:${PORT}`);
});
