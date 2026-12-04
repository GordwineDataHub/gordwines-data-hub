// Supabase Edge Function: submit-order
// Public order creation is routed through this function, never direct table inserts.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOWED_ORIGIN = "https://gordwinedatahub.github.io";

const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (origin !== ALLOWED_ORIGIN) return json({ error: "Origin not allowed." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const body = await req.json();
    const phone = String(body.phone ?? "").trim();
    const bundle = String(body.bundle ?? "").trim();
    const token = String(body.requestToken ?? "").trim();

    if (!/^0[17]\d{8}$/.test(phone)) return json({ error: "Enter a valid Kenyan Safaricom number." }, 400);
    if (!bundle || bundle.length > 150) return json({ error: "Select a valid offer." }, 400);
    // A lightweight anti-replay field. Add Turnstile CAPTCHA before broad public promotion.
    if (!token || token.length < 12 || token.length > 100) return json({ error: "Please refresh the page and try again." }, 400);

    const headers = {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    };

    // Resolve the offer and amount from the database; never trust a price from the browser.
    const offerUrl = new URL("/rest/v1/offers", SUPABASE_URL);
    offerUrl.search = new URLSearchParams({
      select: "bundle,price,active",
      bundle: `eq.${bundle}`,
      active: "eq.true",
      limit: "1",
    }).toString();
    const offerResponse = await fetch(offerUrl, { headers });
    if (!offerResponse.ok) throw new Error("Could not validate offer.");
    const offers = await offerResponse.json();
    if (!Array.isArray(offers) || offers.length !== 1) return json({ error: "This offer is no longer available. Please refresh the page." }, 400);
    const offer = offers[0];
    const amount = Number(offer.price);
    if (!Number.isFinite(amount) || amount <= 0) return json({ error: "Offer price is invalid." }, 400);

    // Basic per-number rate limit: one order per phone number every 60 seconds.
    const recentUrl = new URL("/rest/v1/customer_orders", SUPABASE_URL);
    recentUrl.search = new URLSearchParams({
      select: "id",
      phone: `eq.${phone}`,
      created_at: `gte.${new Date(Date.now() - 60_000).toISOString()}`,
      limit: "1",
    }).toString();
    const recentResponse = await fetch(recentUrl, { headers });
    if (!recentResponse.ok) throw new Error("Could not check recent orders.");
    if ((await recentResponse.json()).length) return json({ error: "Please wait one minute before submitting another order for this number." }, 429);

    const insertResponse = await fetch(new URL("/rest/v1/customer_orders", SUPABASE_URL), {
      method: "POST",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify({
        phone,
        offer_name: offer.bundle,
        amount,
        payment_status: "awaiting_payment",
        delivery_status: "not_delivered",
      }),
    });
    const inserted = await insertResponse.json();
    if (!insertResponse.ok) throw new Error("Order could not be saved. Please try again.");
    const order = Array.isArray(inserted) ? inserted[0] : null;
    if (!order?.order_number) throw new Error("Order was saved but its reference could not be read.");
    return json({ success: true, order_number: order.order_number, amount, offer_name: offer.bundle });
  } catch (error) {
    console.error("submit-order:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected server error." }, 500);
  }
});
