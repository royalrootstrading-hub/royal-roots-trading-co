/* Sends website enquiries to the shared register used by the Royal Roots App.
   Each enquiry is stored on the customer's device first and retried until the server confirms it. */
(function () {
  "use strict";
  if (window.RREnquiry) return;
  var KEY = "rr_enquiry_outbox", MAX_AGE = 30 * 864e5, busy = null, memory = [];

  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return memory; } }
  function write(list) { memory = list; try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {} }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, function () { return (Math.random() * 16 | 0).toString(16); });
  }
  function drop(id) { write(read().filter(function (i) { return i.client_id !== id; })); }

  async function post(item) {
    var url = window.SUPABASE_URL, key = window.SUPABASE_ANON_KEY;
    if (!url || !key) return false;
    item.attempt = (item.attempt || 0) + 1;
    write(read().map(function (i) { return i.client_id === item.client_id ? item : i; }));
    var r = await fetch(url + "/rest/v1/rpc/submit_enquiry", {
      method: "POST", keepalive: true,
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ p: item })
    });
    if (r.ok) { drop(item.client_id); return true; }
    var body = await r.json().catch(function () { return {}; });
    if (body.message === "invalid enquiry") drop(item.client_id);   /* can never succeed */
    return false;
  }

  function flush() {
    if (busy) return busy;
    busy = (async function () {
      var list = read().filter(function (i) { return Date.now() - i.queued_at < MAX_AGE; });
      write(list);
      for (var n = 0; n < list.length; n++) {
        try { await post(list[n]); } catch (e) { break; }       /* offline: try again later */
      }
    })().finally(function () { busy = null; });
    return busy;
  }

  /* data: customer_name, phone, email, company_name, product, subject, quantity, delivery_location, comments ... */
  async function send(data) {
    var item = Object.assign({}, data, { client_id: uuid(), queued_at: Date.now(), source_url: location.href.slice(0, 500) });
    write(read().concat([item]).slice(-10));
    if (busy) await busy;
    await flush();
    return !read().some(function (i) { return i.client_id === item.client_id; });
  }

  window.RREnquiry = { send: send, flush: flush, pending: function () { return read().length; } };
  window.addEventListener("online", flush);
  setTimeout(flush, 2000);
  setInterval(function () { if (read().length) flush(); }, 60000);

  /* Main page quotation form (#enqForm). Its own e-mail handler still runs as before. */
  document.addEventListener("submit", function (event) {
    var form = event.target;
    if (!form || form.id !== "enqForm") return;
    var d = {};
    new FormData(form).forEach(function (v, k) { d[k] = String(v || "").trim(); });
    if (d._honey || !d.Name || !d["Delivery location"] || String(d.Phone || "").replace(/\D/g, "").length < 10) return;
    send({
      customer_name: d.Name, phone: d.Phone, email: d.Email, product: d.Product,
      subject: "Quotation request" + (d.Product ? ": " + d.Product : ""),
      quantity: d["Quantity / area"], delivery_location: d["Delivery location"], comments: d.Message, channel: "contact_form"
    });
  }, true);
})();
