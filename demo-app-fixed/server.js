const express = require("express");
const path = require("path");
const { API_KEY, PORT } = require("./config");

const app = express();

app.use(express.json());

// Security headers set, wildcard CORS removed
app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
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

app.post("/api/apply-coupon", (req, res) => {
  const rawCode = req.body && typeof req.body.code === "string" ? req.body.code : "";
  if (rawCode.trim() === "") {
    return res.status(400).json({
      valid: false,
      error: "Coupon code is required.",
    });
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
  console.log(`QuickCart demo-app-fixed listening on http://localhost:${PORT}`);
});
