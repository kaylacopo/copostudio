/* Copo Studio — Google Analytics 4 + Google Ads tracking, consent banner, lead source.
 *
 * SETUP: paste the real IDs into CONFIG below. That is the only change needed.
 *   GA4_ID      Google Analytics > Admin > Data streams > Measurement ID ("G-…")
 *   ADS_ID      Google Ads > Goals > Conversions > a conversion > Tag setup ("AW-…")
 *   ADS_LABELS  the part after the slash in each conversion's send_to ("AW-123/abcDEF")
 * While an ID still contains "XXXX" nothing is sent to Google and no banner shows
 * on the live site, so this file is safe to deploy before the accounts exist.
 *
 * Consent: Google Consent Mode v2, basic mode. Everything is denied by default and
 * Google's script is only loaded after the visitor clicks Accept. Declining is one
 * click, and "Cookie settings" in the footer reopens the banner.
 *
 * Lead source: the ad click id (gclid / gbraid / wbraid), UTM tags, referrer and
 * landing page are kept for the visit (sessionStorage) and attached to enquiries,
 * so each enquiry email says where the lead came from. Kept for 90 days
 * (localStorage) only if the visitor accepted cookies.
 *
 * Debug: on localhost, or with ?track-debug=1, the banner always shows and every
 * event is logged to the console instead of needing real IDs.
 *
 * API for the forms:
 *   copoTrack.lead(type, value)   type: "estimate_request" | "call_request" | "contact_form"
 *   copoTrack.event(name, params) GA4-only event (funnel steps, CTA clicks)
 *   copoTrack.source()            lead-source fields to add to a form payload
 *   copoTrack.leadValue(answers)  conversion value for /estimate answers
 */
(function () {
  "use strict";

  var CONFIG = {
    GA4_ID: "G-0PD8RHRWR3",
    ADS_ID: "AW-XXXXXXXXXX",
    ADS_LABELS: {
      // primary conversions (count these in bidding)
      estimate_request: "XXXX",
      call_request: "XXXX",
      // secondary conversions (observe only)
      contact_form: "XXXX",
      whatsapp_click: "XXXX",
      email_click: "XXXX"
    },
    CURRENCY: "EUR",
    // Conversion values: relative lead worth, based on the public "From €" prices.
    // They only steer Google's bidding toward bigger projects; nobody sees them.
    VALUES: {
      base: 500,                 // anything else (print, graphics, small brand work)
      contact_form: 1000,        // short form: no detail, so a middling guess
      ongoing: 3000,             // "Ongoing monthly product partnership"
      express: 7500,             // development + "As soon as possible" = 48-Hour MVP
      categories: {              // highest picked area wins
        "development": 6000,
        "ux-ui": 3000,
        "web-conversion": 1500,
        "product-strategy": 1500,
        "brand-identity": 1000,
        "launch-marketing": 1000,
        "business-events": 1000,
        "graphic-design": 500
      }
    }
  };

  var CONSENT_KEY = "copo-consent";   // "granted" | "denied"
  var SRC_KEY = "copo-src";
  var SRC_DAYS = 90;

  var real = function (id) { return !!id && id.indexOf("XXXX") === -1; };
  var hasGA = real(CONFIG.GA4_ID);
  var hasAds = real(CONFIG.ADS_ID);
  var live = hasGA || hasAds;
  var debug = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || /[?&]track-debug=1/.test(location.search);
  var log = function () { if (debug) console.info.apply(console, ["[track]"].concat([].slice.call(arguments))); };

  function store(kind) { try { return window[kind]; } catch (e) { return null; } }
  function get(kind, k) { var s = store(kind); try { return s ? s.getItem(k) : null; } catch (e) { return null; } }
  function set(kind, k, v) { var s = store(kind); try { if (s) s.setItem(k, v); } catch (e) {} }
  function del(kind, k) { var s = store(kind); try { if (s) s.removeItem(k); } catch (e) {} }

  /* ---------- Consent Mode v2 defaults (before anything else) ---------- */
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;

  gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "denied",
    wait_for_update: 500
  });
  gtag("set", "ads_data_redaction", true);
  gtag("set", "url_passthrough", false);

  var consent = get("localStorage", CONSENT_KEY);
  var loaded = false;

  function loadGoogle() {
    if (loaded || !live) return;
    loaded = true;
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + (hasGA ? CONFIG.GA4_ID : CONFIG.ADS_ID);
    document.head.appendChild(s);
    gtag("js", new Date());
    if (hasGA) gtag("config", CONFIG.GA4_ID);
    if (hasAds) gtag("config", CONFIG.ADS_ID);
  }

  function grant() {
    gtag("consent", "update", {
      ad_storage: "granted",
      ad_user_data: "granted",
      ad_personalization: "granted",
      analytics_storage: "granted"
    });
    loadGoogle();
    persistSource();
  }

  function decide(choice) {
    consent = choice;
    set("localStorage", CONSENT_KEY, choice);
    if (choice === "granted") grant();
    else {
      del("localStorage", SRC_KEY);
      // already-loaded tags stop setting cookies from here on
      gtag("consent", "update", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied" });
    }
    log("consent", choice);
  }

  if (consent === "granted") grant();

  /* ---------- lead source ---------- */
  var PARAMS = ["gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];

  function readSource() {
    var raw = get("sessionStorage", SRC_KEY) || get("localStorage", SRC_KEY);
    var src = null;
    try { src = JSON.parse(raw || "null"); } catch (e) {}
    if (src && src.ts && Date.now() - src.ts > SRC_DAYS * 864e5) src = null;
    return src;
  }

  function captureSource() {
    var q = new URLSearchParams(location.search);
    var touch = {};
    var paid = false;
    PARAMS.forEach(function (p) { var v = q.get(p); if (v) { touch[p] = v.slice(0, 200); paid = true; } });
    var current = readSource();
    var ref = "";
    try { ref = document.referrer ? new URL(document.referrer).hostname : ""; } catch (e) {}
    if (ref === location.hostname) ref = "";

    // a new tagged visit (ad click, UTM link) replaces the old source; otherwise keep the first one
    if (paid || !current) {
      touch.landing = location.pathname || "/";
      if (ref) touch.referrer = ref;
      touch.ts = Date.now();
      set("sessionStorage", SRC_KEY, JSON.stringify(touch));
      if (consent === "granted") set("localStorage", SRC_KEY, JSON.stringify(touch));
      return touch;
    }
    set("sessionStorage", SRC_KEY, JSON.stringify(current));
    return current;
  }

  function persistSource() {
    var raw = get("sessionStorage", SRC_KEY);
    if (raw) set("localStorage", SRC_KEY, raw);
  }

  var SOURCE = captureSource();

  function sourceLabel(s) {
    if (!s) return "Direct";
    if (s.gclid || s.gbraid || s.wbraid) return "Google Ads" + (s.utm_campaign ? " · " + s.utm_campaign : "");
    if (s.utm_source) return s.utm_source + (s.utm_medium ? " / " + s.utm_medium : "") + (s.utm_campaign ? " · " + s.utm_campaign : "");
    if (s.referrer) return /google\.|bing\.|duckduckgo\.|yahoo\.|ecosia\./.test(s.referrer) ? "Organic search (" + s.referrer + ")" : "Referral (" + s.referrer + ")";
    return "Direct";
  }

  // fields added to enquiry emails (Web3Forms shows every key as a line)
  function sourceFields() {
    var s = readSource() || SOURCE;
    var f = { "Lead source": sourceLabel(s), "Landing page": (s && s.landing) || location.pathname };
    if (s && s.utm_term) f["Search keyword"] = s.utm_term;
    if (s && (s.gclid || s.gbraid || s.wbraid)) f["Google click ID"] = s.gclid || s.gbraid || s.wbraid;
    f["Sent from page"] = location.pathname;
    return f;
  }

  /* ---------- events ---------- */
  function event(name, params) {
    params = params || {};
    log("event", name, params);
    if (!hasGA) return;
    params.send_to = CONFIG.GA4_ID;
    gtag("event", name, params);
  }

  function adsConversion(type, value) {
    var label = CONFIG.ADS_LABELS[type];
    log("ads conversion", type, value != null ? value + " " + CONFIG.CURRENCY : "");
    if (!hasAds || !real(label)) return;
    var p = { send_to: CONFIG.ADS_ID + "/" + label, currency: CONFIG.CURRENCY };
    if (value != null) p.value = value;
    gtag("event", "conversion", p);
  }

  function lead(type, value) {
    if (value == null) value = type === "contact_form" ? CONFIG.VALUES.contact_form : CONFIG.VALUES.base;
    event("generate_lead", { lead_type: type, value: value, currency: CONFIG.CURRENCY, lead_source: sourceLabel(readSource()) });
    adsConversion(type, value);
  }

  function leadValue(a) {
    var V = CONFIG.VALUES;
    var cats = (a && a.cats) || [];
    var v = V.base;
    cats.forEach(function (c) { if (V.categories[c] > v) v = V.categories[c]; });
    if (a && /ongoing/i.test(a.engagement || "") && V.ongoing > v) v = V.ongoing;
    if (a && a.timeline === "As soon as possible" && cats.indexOf("development") !== -1) v = Math.max(v, V.express);
    return v;
  }

  // clicks on email, WhatsApp and estimate CTAs, anywhere on the site
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    var href = a.getAttribute("href") || "";
    var where = { page: location.pathname, link_text: ((a.textContent || "").trim() || a.getAttribute("aria-label") || "").slice(0, 60) };
    if (/^mailto:/i.test(href)) { event("email_click", where); adsConversion("email_click"); }
    else if (/wa\.me|whatsapp/i.test(href)) { event("whatsapp_click", where); adsConversion("whatsapp_click"); }
    else if (/^\/estimate(\b|$|[?#])/.test(href) && location.pathname.indexOf("/estimate") !== 0) event("estimate_cta_click", where);
  }, true);

  window.copoTrack = { event: event, lead: lead, source: sourceFields, leadValue: leadValue };

  /* ---------- consent banner ---------- */
  var showBanner = live || debug;

  function banner() {
    if (document.getElementById("copoConsent")) return;
    var el = document.createElement("div");
    el.id = "copoConsent";
    el.className = "consent";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-live", "polite");
    el.setAttribute("aria-label", "Cookie preferences");
    el.innerHTML =
      '<p class="consent__label">Cookies</p>' +
      '<p class="consent__text">Copo Studio uses Google Analytics and Google Ads cookies to understand visits and see which ads bring in enquiries. They are only set if you accept.</p>' +
      '<div class="consent__actions">' +
        '<button type="button" class="consent__btn" data-consent="denied">Decline</button>' +
        '<button type="button" class="consent__btn" data-consent="granted">Accept</button>' +
      "</div>";
    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-consent]");
      if (!b) return;
      decide(b.getAttribute("data-consent"));
      el.classList.remove("is-in");
      setTimeout(function () { el.remove(); }, 300);
    });
    document.body.appendChild(el);
    requestAnimationFrame(function () { el.classList.add("is-in"); });
  }

  function addSettingsLink() {
    var nav = document.querySelector(".footer__nav");
    if (!nav || nav.querySelector("[data-cookie-settings]")) return;
    var a = document.createElement("a");
    a.href = "#cookie-settings";
    a.textContent = "Cookie settings";
    a.setAttribute("data-cookie-settings", "");
    a.addEventListener("click", function (e) { e.preventDefault(); banner(); });
    nav.appendChild(a);
  }

  function init() {
    if (!showBanner) return;
    addSettingsLink();
    if (!consent || /[?&]track-debug=banner/.test(location.search)) banner();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
