const SUBTOTAL = 89.0;
let appliedCoupon = null;

const couponForm = document.getElementById("coupon-form");
const couponInput = document.getElementById("coupon-input");
const couponStatus = document.getElementById("coupon-status");
const discountRow = document.getElementById("discount-row");
const discountAmount = document.getElementById("discount-amount");
const totalAmount = document.getElementById("total-amount");

const orderNoteInput = document.getElementById("order-note");
const orderNotePreview = document.getElementById("order-note-preview");
const checkoutForm = document.getElementById("checkout-form");
const checkoutStatus = document.getElementById("checkout-status");

function renderOrderNote(value) {
  // INTENTIONAL FLAW #3: Vulnerable to XSS: renders user input directly via innerHTML (OWASP A05)
  orderNotePreview.innerHTML = value ? value : "None";
}

orderNoteInput.addEventListener("input", (event) => {
  renderOrderNote(event.target.value);
});

couponForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  couponStatus.textContent = "";
  couponStatus.className = "status-msg";

  try {
    const response = await fetch("/api/apply-coupon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: couponInput.value }),
    });
    const data = await response.json();

    if (!response.ok) {
      appliedCoupon = null;
      discountRow.hidden = true;
      totalAmount.textContent = `$${SUBTOTAL.toFixed(2)}`;
      couponStatus.textContent = data.error || "Failed to apply coupon.";
      couponStatus.classList.add("error");
      return;
    }

    appliedCoupon = data.code;
    const discount = SUBTOTAL * (data.discountPercent / 100);
    const total = SUBTOTAL - discount;
    discountRow.hidden = false;
    discountAmount.textContent = `-$${discount.toFixed(2)}`;
    totalAmount.textContent = `$${total.toFixed(2)}`;
    couponStatus.textContent = data.message;
    couponStatus.classList.add("success");
  } catch (err) {
    couponStatus.textContent = "Network error applying coupon.";
    couponStatus.classList.add("error");
  }
});

checkoutForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  checkoutStatus.textContent = "";
  checkoutStatus.className = "status-msg";

  const name = document.getElementById("customer-name").value.trim();
  const email = document.getElementById("customer-email").value.trim();
  const note = orderNoteInput.value;

  renderOrderNote(note);

  try {
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        email,
        coupon: appliedCoupon,
        note,
      }),
    });
    const data = await response.json();

    if (!response.ok) {
      checkoutStatus.textContent = data.error || "Checkout failed.";
      checkoutStatus.classList.add("error");
      return;
    }

    checkoutStatus.textContent = `Order ${data.orderId} confirmed! Total charged: $${data.total.toFixed(2)}`;
    checkoutStatus.classList.add("success");
  } catch (err) {
    checkoutStatus.textContent = "Network error submitting order.";
    checkoutStatus.classList.add("error");
  }
});
