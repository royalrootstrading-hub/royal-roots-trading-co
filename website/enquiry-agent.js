import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const cfg = window.SUPABASE_URL && window.SUPABASE_ANON_KEY;
if (!cfg) console.warn("Royal Roots enquiry system: Supabase configuration is missing.");
const sb = cfg ? createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY) : null;
const PHONE = "917799187189";
const $ = (id) => document.getElementById(id);
const clean = (v) => String(v || "").trim();
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

function replyFor(message) {
  const q = message.toLowerCase();
  if (/price|cost|rate|quotation|quote|estimate/.test(q))
    return "I can help request a quotation. Prices depend on the exact product, thickness or size, quantity and delivery location. Please submit the enquiry details below; our sales team will confirm the price.";
  if (/stock|available|availability|in stock/.test(q))
    return "Live stock is not connected to the website yet, so I cannot promise availability. Share the product, quantity and delivery location and our sales team will check.";
  if (/deliver|delivery|shipping|transport/.test(q))
    return "Delivery time and charges depend on the product, stock and destination. Please share your delivery location and required date so the team can confirm.";
  if (/order|tracking|status/.test(q))
    return "For an order update, please include your order or invoice number in the comments below. Our sales team will verify the status.";
  if (/complaint|damaged|return|refund|problem|issue/.test(q))
    return "I'm sorry about the inconvenience. Please leave your phone number, order reference and a short description. I'll record the request for the sales team to review.";
  if (/product|board|rapicon|wall|ceiling|plank|panel|floor|birla/.test(q))
    return "Royal Roots supplies building-material solutions including Rapicon walls and partitions, cement wood planks, designer ceiling boards, 2×2 grid ceilings, heavy-duty boards, infill dry walls, panelling, steel buildings and mezzanine flooring. Tell us the product, size or thickness and quantity for guidance.";
  if (/where|address|location|visit|contact|phone|email|company|about|who/.test(q))
    return "Royal Roots Trading & Co. is at 2-24/1 Padma Nagar, Karimnagar, Telangana 505001, India. Call or WhatsApp +91 77991 87189, or email Royalrootstrading@gmail.com.";
  return "Welcome to Royal Roots Trading & Co. I can help with product information, quotations, availability, delivery, order updates and support. What product or service do you need?";
}

// Email notification to the sales inbox (FormSubmit). Returns true only if the service accepted it.
async function emailLead(lead) {
  try {
    const body = { _subject: "New enquiry: " + (lead.product || "General") + " - " + lead.customer_name,
      _cc: "Royalrootstrading@outlook.com", _template: "table", _captcha: "false" };
    const fields = { Name: "customer_name", Company: "company_name", Phone: "phone", email: "email", Product: "product",
      Quantity: "quantity", "Delivery location": "delivery_location", Requirement: "comments", Source: "channel" };
    for (const [label, key] of Object.entries(fields)) if (lead[key]) body[label] = lead[key];
    const r = await fetch("https://formsubmit.co/ajax/Royalrootstrading@gmail.com", { method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    return r.ok && String(j.success) === "true";
  } catch (err) {
    console.warn("Enquiry email notification failed", err);
    return false;
  }
}

async function saveLead(data, channel = "website") {
  if (!sb) throw new Error("Enquiry service is not configured.");
  const payload = {
    customer_name: clean(data.name),
    company_name: clean(data.company) || null,
    phone: clean(data.phone),
    email: clean(data.email) || null,
    product: clean(data.product) || null,
    specification: clean(data.specification) || null,
    quantity: clean(data.quantity) || null,
    delivery_location: clean(data.location) || null,
    required_delivery_date: clean(data.delivery_date) || null,
    comments: clean(data.comments) || null,
    channel,
    source_url: location.href.slice(0, 500),
    status: "new"
  };
  if (payload.customer_name.length < 2 || payload.phone.replace(/\D/g, "").length < 7 || !payload.delivery_location)
    throw new Error("Please provide your name, valid phone number and delivery location.");
  const [saved, emailed] = await Promise.all([
    window.RREnquiry
      ? window.RREnquiry.send(payload).then(ok => ok ? {} : { error: new Error("Saved on this device; will be sent automatically.") })
      : sb.from("customer_enquiries").insert(payload).then(r => r, error => ({ error })),
    emailLead(payload)
  ]);
  // The enquiry counts as received if either the register or the email got it.
  if (saved.error && !emailed) throw saved.error;
  if (saved.error) console.warn("Enquiry emailed but not saved to the register", saved.error);
  return true;
}

// Store website form enquiries in the shared database. Capture phase prevents the old email-only handler
// from running; the old handler remains in the HTML as a fallback if this module is removed.
document.addEventListener("submit", async (event) => {
  const form = event.target;
  if (!form || form.id !== "f") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const d = Object.fromEntries(new FormData(form).entries());
  const msg = $("msg"), btn = $("go");
  if (clean(d._honey)) return;
  if (msg) { msg.className = ""; msg.textContent = "Saving your enquiry securely…"; }
  if (btn) btn.disabled = true;
  try {
    await saveLead({name:d.name,phone:d.phone,email:d.email,product:d.product,quantity:d.quantity,location:d.location,comments:d.requirement}, "contact_form");
    if (msg) { msg.className = "ok"; msg.textContent = "Thank you. Your enquiry has been recorded. Our sales team will review it and contact you."; }
    form.reset();
  } catch (err) {
    console.error("Could not save Royal Roots enquiry", err);
    if (msg) { msg.className = "err"; msg.textContent = "We could not record the enquiry. Please WhatsApp +91 77991 87189 or email Royalrootstrading@gmail.com."; }
  } finally { if (btn) btn.disabled = false; }
}, true);

// When the customer chooses the form's WhatsApp option, also save the details in the central lead register.
document.addEventListener("click", (event) => {
  if (event.target && event.target.id === "wa" && $("f")) {
    const d = Object.fromEntries(new FormData($("f")).entries());
    if (clean(d.name) && clean(d.phone) && clean(d.location) && !clean(d._honey)) {
      saveLead({name:d.name,phone:d.phone,email:d.email,product:d.product,quantity:d.quantity,location:d.location,comments:d.requirement}, "whatsapp")
        .catch(err => console.warn("WhatsApp click lead was not saved", err));
    }
  }
}, true);

// Public AI customer chat. The API key stays in Supabase Edge Function Secrets.
(function mountChat() {
  if (!document.body || $("rr-chat-launch")) return;
  const style = document.createElement("style");
  style.textContent = `
  #rr-chat-launch{position:fixed;right:18px;bottom:82px;z-index:90;border:0;border-radius:999px;background:#0b3a82;color:#fff;padding:14px 20px;font:700 15px system-ui;box-shadow:0 5px 22px #0004;cursor:pointer}
  #rr-chat{position:fixed;right:18px;bottom:140px;z-index:91;width:min(370px,calc(100vw - 28px));max-height:min(78vh,680px);display:none;flex-direction:column;background:#fff;color:#10213d;border:1px solid #d7deea;border-radius:14px;box-shadow:0 16px 50px #0004;overflow:hidden;font:14px/1.45 system-ui}
  #rr-chat.open{display:flex}#rr-chat header{position:static;background:#0b3a82;color:#fff;padding:14px;display:flex;justify-content:space-between;align-items:center;border:0}
  #rr-chat header button{background:transparent;border:0;color:#fff;font-size:22px;cursor:pointer}
  #rr-chat-log{padding:14px;overflow:auto;display:flex;flex-direction:column;gap:9px;min-height:110px;flex:1}
  .rr-bubble{padding:10px 12px;border-radius:12px;max-width:92%;white-space:pre-wrap;overflow-wrap:anywhere}.rr-bot{background:#edf2fa;align-self:flex-start}.rr-user{background:#0b3a82;color:#fff;align-self:flex-end}
  #rr-chat-form{border-top:1px solid #e1e6ef;padding:12px;display:grid;gap:8px;max-height:52%;overflow:auto}
  #rr-chat-form input,#rr-chat-form textarea{width:100%;padding:9px;border:1px solid #ccd5e3;border-radius:7px;font:14px system-ui}
  #rr-chat-form textarea{min-height:55px}#rr-chat-form button{background:#c9a227;color:#061a3d;border:0;border-radius:7px;padding:10px;font-weight:700;cursor:pointer}
  #rr-chat-form button:disabled{opacity:.55;cursor:wait}#rr-chat-form small{color:#59677d}
  `;
  document.head.append(style);
  const launch = document.createElement("button");
  launch.id = "rr-chat-launch"; launch.type = "button"; launch.textContent = "Chat with us";
  const panel = document.createElement("section"); panel.id = "rr-chat"; panel.setAttribute("aria-label","Royal Roots AI Customer Care");
  panel.innerHTML = `<header><strong>Royal Roots AI Customer Care</strong><button type="button" id="rr-chat-close" aria-label="Close chat">×</button></header>
    <div id="rr-chat-log" aria-live="polite"><div class="rr-bubble rr-bot">Hello! Welcome to Royal Roots Trading & Co. I'm your AI customer assistant. Ask me about our building materials, product options or how to request a quotation.</div></div>
    <form id="rr-chat-form"><input id="rr-chat-message" placeholder="Ask your question…" maxlength="1500" aria-label="Your question" autocomplete="off"><button type="submit" id="rr-chat-send">Send message</button>
    <small>For a quotation, share your contact details below. Our sales team confirms prices, stock and delivery.</small>
    <input name="name" placeholder="Customer name *" required minlength="2">
    <input name="phone" placeholder="Phone / WhatsApp *" required>
    <input name="email" type="email" placeholder="Email (optional)">
    <input name="product" placeholder="Product required">
    <input name="quantity" placeholder="Quantity / area">
    <input name="location" placeholder="Delivery location *" required>
    <textarea name="comments" placeholder="Size, thickness, delivery date or other details"></textarea>
    <button type="button" id="rr-chat-submit">Send enquiry to sales team</button></form>`;
  document.body.append(launch,panel);
  const log = $("rr-chat-log"), history = [];
  const add = (txt, who) => { const b=document.createElement("div"); b.className="rr-bubble "+(who==="user"?"rr-user":"rr-bot"); b.textContent=txt; log.append(b); log.scrollTop=log.scrollHeight; return b; };
  launch.addEventListener("click",()=>{panel.classList.toggle("open");if(panel.classList.contains("open"))$("rr-chat-message").focus();});
  $("rr-chat-close").addEventListener("click",()=>panel.classList.remove("open"));
  $("rr-chat-form").addEventListener("submit",async e=>{
    e.preventDefault();
    const input=$("rr-chat-message"), q=clean(input.value), button=$("rr-chat-send");
    if(!q||button.disabled)return;
    if(!window.SUPABASE_URL||!window.SUPABASE_ANON_KEY){add("Chat is temporarily unavailable. Please WhatsApp +91 77991 87189.","bot");return;}
    add(q,"user");history.push({role:"user",content:q});input.value="";button.disabled=true;button.textContent="Thinking…";
    const pending=add("Preparing a reply…","bot");
    try{
      const response=await fetch(window.SUPABASE_URL+"/functions/v1/royal-roots-customer-chat",{
        method:"POST",
        headers:{"Content-Type":"application/json","apikey":window.SUPABASE_ANON_KEY},
        body:JSON.stringify({messages:history.slice(-8)})
      });
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Chat is temporarily unavailable.");
      if(!data.answer)throw new Error("No reply was returned. Please try again.");
      pending.textContent=data.answer;history.push({role:"assistant",content:data.answer});
    }catch(err){pending.textContent=(err.message||"Chat is temporarily unavailable.")+" You can also WhatsApp +91 77991 87189.";}
    finally{button.disabled=false;button.textContent="Send message";input.focus();log.scrollTop=log.scrollHeight;}
  });
  $("rr-chat-submit").addEventListener("click",async()=>{
    const form=$("rr-chat-form"), d=Object.fromEntries(new FormData(form).entries());
    const button=$("rr-chat-submit");button.disabled=true;button.textContent="Sending…";
    try{await saveLead(d,"website_ai_chat");add("Thank you. Your enquiry has been recorded for our sales team. They will review it and contact you.","bot");form.reset();}
    catch(err){add(err.message||"We could not save this enquiry. Please WhatsApp +91 77991 87189.","bot");}
    finally{button.disabled=false;button.textContent="Send enquiry to sales team";}
  });
})();
