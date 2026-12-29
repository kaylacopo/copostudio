/* Copo Studio — "Let's talk" enquiry form (/estimate).
 *
 * One question per screen, always inside the viewport. Each question is a
 * <section class="ef__q"> in estimate.html:
 *   data-required  must be answered before moving on (no Skip button)
 *   data-auto      single-choice: picking an option moves on by itself
 *   data-last      the final screen (button becomes "Send request")
 *
 * Categories and services come from js/services-data.js (same source as
 * /services). Submissions go to the same Web3Forms inbox as the contact form.
 * No prices are calculated or shown.
 *
 * Reliability: answers are kept in sessionStorage until sent, so Back, a
 * refresh or an accidental close doesn't lose them. If sending fails, the
 * visitor can retry, email the answers or copy them.
 */
(function () {
  "use strict";

  var ACCESS_KEY = "038e131f-d724-48ee-a57b-deb4f84c7c45"; // same key as js/contact.js
  var ENDPOINT = "https://api.web3forms.com/submit";
  var CONTACT_EMAIL = "kaylapiscopo@gmail.com";
  var STORE_KEY = "copo-enquiry-v3";
  var MIN_FILL_MS = 4000; // faster than this is a bot

  var DATA = window.COPO_SERVICES;
  var form = document.getElementById("estForm");
  if (!DATA || !form) return;

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (t) {
    return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  };
  var CAT = {};
  DATA.categories.forEach(function (c) { CAT[c.id] = c; });

  var screens = Array.prototype.slice.call(form.querySelectorAll(".ef__q"));
  var TOTAL = screens.length;
  var startedAt = Date.now();
  var idx = 0;
  var sending = false;

  /* ---------- categories ---------- */
  $("estCats").innerHTML = DATA.categories.map(function (c) {
    return '<label class="ef__chip"><input type="checkbox" name="cats" value="' + c.id + '"><span>' + esc(c.title) + "</span></label>";
  }).join("");

  /* ---------- links: only ask for what's relevant to the chosen areas ----------
     With no areas picked, every field shows. "Anything else?" always shows. */
  var LINK_FIELDS = {
    website: ["web-conversion", "brand-identity", "launch-marketing", "development", "product-strategy", "ux-ui"],
    figma: ["ux-ui", "web-conversion", "development", "brand-identity", "product-strategy"],
    drive: null, // always useful: decks, docs, briefs, files
    social: ["launch-marketing", "brand-identity", "graphic-design", "business-events"]
  };
  function renderLinks() {
    var chosen = values("cats");
    Object.keys(LINK_FIELDS).forEach(function (k) {
      var cats = LINK_FIELDS[k];
      var show = !chosen.length || !cats || cats.some(function (c) { return chosen.indexOf(c) !== -1; });
      form.querySelector('[data-for="' + k + '"]').hidden = !show;
    });
  }

  /* ---------- helpers ---------- */
  function values(name) {
    return Array.prototype.map.call(form.querySelectorAll('[name="' + name + '"]:checked'), function (i) { return i.value; });
  }
  function value(name) {
    var el = form.querySelector('[name="' + name + '"]:checked') ||
      form.querySelector('textarea[name="' + name + '"], input[type="text"][name="' + name + '"], input[type="email"][name="' + name + '"]');
    return el ? String(el.value || "").trim() : "";
  }
  function screenAnswered(s) {
    var inputs = s.querySelectorAll("input:not(.ef__hp), textarea");
    for (var i = 0; i < inputs.length; i++) {
      var el = inputs[i];
      if ((el.type === "checkbox" || el.type === "radio") ? el.checked : el.value.trim()) return true;
    }
    return false;
  }

  /* ---------- save / restore ---------- */
  function save() {
    var state = { idx: idx, fields: {} };
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.name === "botcheck") return;
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked) (state.fields[el.name] = state.fields[el.name] || []).push(el.value);
      } else {
        state.fields[el.name] = el.value;
      }
    });
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
  }
  function restore() {
    var state = null;
    try { state = JSON.parse(sessionStorage.getItem(STORE_KEY) || "null"); } catch (e) {}
    if (!state || !state.fields) return 0;
    var f = state.fields;
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || !(el.name in f)) return;
      if (el.type === "checkbox" || el.type === "radio") el.checked = (f[el.name] || []).indexOf(el.value) !== -1;
      else el.value = f[el.name];
    });
    return Math.min(Math.max(parseInt(state.idx, 10) || 0, 0), TOTAL - 1);
  }

  /* ---------- validation ---------- */
  function showError(msg) {
    $("estError").textContent = msg;
    $("estError").hidden = !msg;
  }
  function validate(s) {
    // every question can be skipped; the one thing needed is an email to reply to
    if (s.querySelector('[name="email"]') && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value("email"))) {
      return value("email") ? "That email doesn't look quite right. Please check it so I can reply." : "Please add your email so I can reply.";
    }
    return "";
  }

  /* ---------- navigation ---------- */
  var stepsSeen = {};
  function show(n, dir) {
    idx = n;
    var s = screens[n];
    // funnel drop-off in GA4: each screen counted once per visit
    if (!stepsSeen[n] && window.copoTrack) {
      stepsSeen[n] = true;
      window.copoTrack.event("estimate_step", { step: n + 1, step_total: TOTAL });
    }
    if (s.querySelector("#estLinksBox")) renderLinks();
    screens.forEach(function (el, i) {
      el.hidden = i !== n;
      el.classList.remove("is-in", "is-back");
    });
    void s.offsetWidth;
    s.classList.add(dir < 0 ? "is-back" : "is-in");

    var num = function (x) { return (x < 10 ? "0" : "") + x; };
    $("efCount").textContent = num(n + 1) + " / " + num(TOTAL);
    $("efFill").style.width = ((n + 1) / TOTAL * 100) + "%";
    $("estBack").style.visibility = n === 0 ? "hidden" : "visible";
    var required = s.hasAttribute("data-required");
    var last = s.hasAttribute("data-last");
    $("estSkip").hidden = required || screenAnswered(s);
    $("estNextLabel").textContent = last ? "Send request" : "Continue";
    showError("");
    save();

    var target = Array.prototype.filter.call(s.querySelectorAll("textarea, input[type=text], input[type=email]"), function (el) { return !el.closest("[hidden]"); })[0];
    var title = s.querySelector(".ef__title");
    // don't pop the keyboard open on phones; on desktop, go straight to typing
    if (target && window.matchMedia("(hover: hover)").matches) target.focus({ preventScroll: true });
    else if (title) title.focus({ preventScroll: true });
  }

  function next() {
    var s = screens[idx];
    var err = validate(s);
    if (err) { showError(err); return; }
    if (s.hasAttribute("data-last")) { send(); return; }
    show(idx + 1, 1);
  }
  function back() { if (idx > 0) show(idx - 1, -1); }

  form.addEventListener("submit", function (e) { e.preventDefault(); if (!sending) next(); });
  $("estBack").addEventListener("click", back);
  $("estSkip").addEventListener("click", function () { show(idx + 1, 1); });

  // Enter moves on from text fields; Shift+Enter keeps a new line (the links box keeps plain Enter for one-per-line)
  form.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.tagName === "TEXTAREA" && e.target.id !== "estLinks" && !e.shiftKey) { e.preventDefault(); next(); }
  });

  var autoTimer = null;
  form.addEventListener("change", function (e) {
    var t = e.target;
    var s = screens[idx];
    $("estSkip").hidden = s.hasAttribute("data-required") || screenAnswered(s);
    showError("");
    save();
    // single-choice questions move on by themselves
    if (t.type === "radio" && s.hasAttribute("data-auto")) {
      clearTimeout(autoTimer);
      autoTimer = setTimeout(function () { if (screens[idx] === s) next(); }, 320);
    }
  });
  form.addEventListener("input", function () {
    var s = screens[idx];
    $("estSkip").hidden = s.hasAttribute("data-required") || screenAnswered(s);
    save();
  });

  /* ---------- answers for the notification ---------- */
  function answers() {
    var chosen = values("cats");
    var none = "Not specified";
    return [
      ["Areas", chosen.map(function (id) { return CAT[id] ? CAT[id].title : id; }).join(", ") || none],
      ["What they're building", value("goal") || none],
      ["Website", value("website") || "None"],
      ["Figma", value("figma") || "None"],
      ["Google Drive / Docs", value("drive") || "None"],
      ["Social media", value("social") || "None"],
      ["Anything else", value("links") || "None"]
    ];
  }
  function plainText() {
    return ["Name: " + value("name"), "Email: " + value("email"), "Next step: " + value("next")]
      .concat(answers().map(function (a) { return a[0] + ": " + a[1]; })).join("\n");
  }

  /* ---------- send ---------- */
  var btn = $("estNext");
  function send() {
    var name = value("name"), email = value("email");
    var who = name || email;
    var isCall = value("next") === "Free discovery call";

    // spam: honeypot ticked or impossibly fast. Pretend it worked, send nothing.
    if ($("estBot").checked || Date.now() - startedAt < MIN_FILL_MS) { done(name, isCall, sparse()); return; }

    var payload = {
      access_key: ACCESS_KEY,
      subject: (isCall ? "Call request: " : "New enquiry: ") + who,
      from_name: "Copo Studio website · Let's talk form",
      replyto: email,
      botcheck: false,
      "Name": name || "Not given",
      "Email": email,
      "Next step": isCall ? "Free discovery call (booking via Google Calendar)" : "Reply by email"
    };
    answers().forEach(function (a) { payload[a[0]] = a[1]; });
    // where the lead came from (ad, search, referral), see js/tracking.js
    var T = window.copoTrack;
    if (T) { var src = T.source(); for (var k in src) payload[k] = src[k]; }

    sending = true;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    $("estNextLabel").textContent = "Sending…";

    fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    })
      .then(function (res) { return res.json().catch(function () { return null; }).then(function (d) { return { ok: res.ok, data: d }; }); })
      .then(function (r) {
        if (r.ok && r.data && r.data.success) {
          if (T) T.lead(isCall ? "call_request" : "estimate_request",
            T.leadValue({ cats: values("cats") }));
          done(name, isCall, sparse());
          return;
        }
        console.error("[estimate] Web3Forms rejected the submission:", r);
        failed();
      })
      .catch(function (err) { console.error("[estimate] Request failed:", err); failed(); });
  }

  function failed() {
    sending = false;
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    $("estNextLabel").textContent = "Try again";
    var mail = "mailto:" + CONTACT_EMAIL + "?subject=" + encodeURIComponent("Project enquiry") + "&body=" + encodeURIComponent(plainText());
    $("estError").hidden = false;
    $("estError").innerHTML = "Couldn't send just now. Your answers are saved: try again, " +
      '<a href="' + mail + '">send them by email</a> or <button type="button" class="ef__copy" id="estCopy">copy them</button>.';
    var copy = $("estCopy");
    copy.addEventListener("click", function () {
      var t = plainText();
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { copy.textContent = "copied"; }, function () { window.prompt("Copy your answers:", t); });
    });
  }

  // they skipped everything that describes the project
  function sparse() {
    return !value("goal") && !values("cats").length &&
      !value("links") && !value("website") && !value("figma") && !value("drive") && !value("social");
  }

  function done(name, isCall, little) {
    try { sessionStorage.removeItem(STORE_KEY); } catch (e) {}
    screens.forEach(function (el) { el.hidden = true; });
    $("efFoot").hidden = true;
    $("efFill").style.width = "100%";
    $("efCount").textContent = "Sent";
    var alt = document.querySelector(".ef__alt");
    if (alt) alt.hidden = true; // already sent; the booking calendar (if any) is right below
    var first = (name || "").split(/\s+/)[0];
    var bookingUrl = ($("estBook").getAttribute("data-url") || "").trim();

    if (isCall && bookingUrl) {
      // answers are in: now they pick a Google Meet slot. Earliest 10:00 and 24h notice are
      // enforced by the Google Calendar schedule; the 48h note is only a suggestion.
      $("estDone").classList.add("is-booking");
      $("estDoneH").textContent = "Pick a time for your call" + (first ? ", " + first : "") + ".";
      $("estDoneP").textContent = "Your answers are in. Choose a time below for a free 30-minute Google Meet, and you'll get a calendar invite with the link.";
      $("estBookNote").hidden = !!little; // nothing to review, so no reason to wait
      $("estBookFrame").src = bookingUrl;
      $("estBook").hidden = false;
    } else {
      $("estDoneH").textContent = "Request received" + (first ? ", " + first : "") + ".";
      $("estDoneP").textContent = isCall
        ? "Thanks. I'll be in touch by email to set up your free 30-minute call."
        : little
          ? "Thanks. I'll reach out by email to learn a bit more about your project."
          : "Thanks for the details. I'll review your answers personally and reply by email with my thoughts and next steps.";
    }
    $("estDone").hidden = false;
    $("estDone").classList.add("is-in");
    $("estDone").focus({ preventScroll: true });
  }

  /* ---------- start ---------- */
  var start = restore();
  // areas already picked in the homepage hero (/estimate?area=ux-ui&area=...): go straight to the next question
  var picked = new URLSearchParams(location.search).getAll("area");
  if (picked.length) {
    form.querySelectorAll('[name="cats"]').forEach(function (i) { i.checked = picked.indexOf(i.value) !== -1; });
    if (start === 0) start = 1;
    // drop only the area values from the address, so a refresh or Back keeps later edits (ad tags stay)
    var u = new URL(location.href); u.searchParams.delete("area"); history.replaceState(null, "", u);
  }
  show(start, 1);
})();
