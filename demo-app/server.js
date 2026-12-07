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

const DEFAULT_CART = [
  { id: "kbd-01", name: "Wireless Mechanical Keyboard", price: 65.0, qty: 1 },
  { id: "cbl-01", name: "USB-C Braided Cable", price: 24.0, qty: 1 },
];

function validateCart(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { valid: false, items: [], subtotal: 0 };
  }
  const subtotal = items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 1), 0);
  return { valid: true, items, subtotal: Number(subtotal.toFixed(2)) };
}

function calcTotal(subtotal, discountPercent) {
  const discount = Number((subtotal * (discountPercent / 100)).toFixed(2));
  const total = Number((subtotal - discount).toFixed(2));
  return { subtotal, discount, total };
}

const discountRules = {
  SAVE20: (subtotal) => calcTotal(subtotal, 20),
};

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: "QuickCart",
    port: PORT,
    apiKeyConfigured: Boolean(API_KEY),
  });
});

app.get("/api/cart", (req, res) => {
  const cart = validateCart(DEFAULT_CART);
  res.json(cart);
});

// INTENTIONAL FLAW #4: Crashes with HTTP 500 + stack trace when submitted empty (OWASP A10)
app.post("/api/apply-coupon", (req, res) => {
  try {
    const rawCode = req.body.code;
    if (rawCode.trim() === "") {
      throw new Error("Coupon processing failed: empty coupon code");
    }
    const code = rawCode.trim().toUpperCase();
    const basePricing = calcTotal(89.0, 0);
    const rule = discountRules[code];
    if (typeof rule === "function") {
      const pricing = rule(basePricing.subtotal);
      return res.json({
        valid: true,
        code,
        discountPercent: 20,
        total: pricing.total,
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
  const cart = validateCart(DEFAULT_CART);
  const discountPercent = coupon && coupon.trim().toUpperCase() === "SAVE20" ? 20 : 0;
  const { subtotal, discount, total } = calcTotal(cart.subtotal, discountPercent);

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

app.listen(PORT, "127.0.0.1", () => {
  console.log(`QuickCart demo-app listening on http://127.0.0.1:${PORT}`);
});
