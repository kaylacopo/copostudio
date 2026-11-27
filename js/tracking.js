/* Copo Studio — Google Analytics 4 + Google Ads tracking, consent banner, lead source.
 *
 * SETUP: paste the real IDs into CONFIG below. That is the only change needed.
 *   GA4_ID      Google Analytics > Admin > Data streams > Measurement ID ("G-…")
 *   ADS_ID      Google Ads > Goals > Conversions > a conversion > Tag setup ("AW-…")
 *   ADS_LABELS  the part after the slash in each conversion's send_to ("AW-123/abcDEF")
 * While an ID still contains "XXXX" nothing is sent to Google and no banner shows
 * on the live site, so this file is safe to deploy before the accounts exist.
 *
 * Consent: Google Consent Mode v2, basic mode, two separate categories:
 *   analytics    -> analytics_storage                              (Google Analytics 4)
 *   advertising  -> ad_storage, ad_user_data, ad_personalization   (Google Ads)
 * Everything is denied by default. Google's script is only loaded once a category is
 * granted, and each tag is only configured for its own category. "Reject all" and
 * "Accept all" are one click each; "Manage preferences" opens per-category toggles.
 * The choice is kept for 12 months (localStorage "copo-consent"), then asked again.
 * "Cookie preferences" in the footer (and on /cookie-policy) reopens the panel;
 * withdrawing a category also deletes that category's Google cookies on this domain.
 * Keep /cookie-policy.html in sync with anything set here.
 *
 * Lead source: UTM tags, referrer and landing page are kept for the visit
 * (sessionStorage) and attached to enquiries, so each enquiry email says where the
 * lead came from. The ad click id (gclid / gbraid / wbraid) is only kept, and the
 * source only kept for 90 days (localStorage), if advertising cookies are allowed.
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
    ADS_ID: "AW-18595864198",
    ADS_LABELS: {
      // primary conversions (count these in bidding)
      estimate_request: "dG59COGMv78dEIa9maNF",
      call_request: "ShFuCOeMv78dEIa9maNF",
      contact_form: "QPlXCOSMv78dEIa9maNF",
      // secondary conversions (observe only)
      whatsapp_click: "5M7TCOqMv78dEIa9maNF",
      email_click: "LDRPCO2Mv78dEIa9maNF"
    },
    CURRENCY: "EUR",
    // Conversion values: relative lead worth, based on the public "From €" prices.
    // They only steer Google's bidding toward bigger projects; nobody sees them.
    VALUES: {
      base: 500,                 // anything else (print, graphics, small brand work)
      contact_form: 1000,        // short form: no detail, so a middling guess
      ongoing: 3000,             // "Ongoing monthly product partnership"
      express: 1000,             // development + "As soon as possible" = 48-Hour MVP Sprint (from €1,000; development leads still score 6000 via Math.max)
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

  var CONSENT_KEY = "copo-consent";   // {"v":2,"analytics":bool,"ads":bool,"ts":ms}
  var CONSENT_DAYS = 365;             // ask again after 12 months
  var SRC_KEY = "copo-src";
  var SRC_DAYS = 90;
  var CLICK_IDS = ["gclid", "gbraid", "wbraid"];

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

  // stored choice, or null when the visitor has not chosen yet (or it expired)
  function readConsent() {
    var raw = get("localStorage", CONSENT_KEY);
    if (!raw) return null;
    // choices saved by the first banner (25 Nov): one switch for everything
    if (raw === "granted" || raw === "denied") return { analytics: raw === "granted", ads: raw === "granted", ts: 0, legacy: true };
    var c = null;
    try { c = JSON.parse(raw); } catch (e) {}
    if (!c || typeof c.analytics !== "boolean" || typeof c.ads !== "boolean") return null;
    if (c.ts && Date.now() - c.ts > CONSENT_DAYS * 864e5) return null;
    return c;
  }

  var consent = readConsent();          // { analytics, ads } | null
  if (consent && consent.legacy) {      // move an old one-switch choice to the new format
    consent = { v: 2, analytics: consent.analytics, ads: consent.ads, ts: Date.now() };
    set("localStorage", CONSENT_KEY, JSON.stringify(consent));
  }
  var ok = function (k) { return !!(consent && consent[k]); };
  var loaded = false;
  var configured = { ga: false, ads: false };

  function loadGoogle() {
    if (loaded || !live) return;
    loaded = true;
    var first = ok("analytics") && hasGA ? CONFIG.GA4_ID : CONFIG.ADS_ID;
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + first;
    document.head.appendChild(s);
    gtag("js", new Date());
  }

  // remove first-party Google cookies of a category the visitor has turned off
  function clearCookies(re) {
    var host = location.hostname;
    var parts = host.split(".");
    var domains = ["", host, "." + host];
    if (parts.length > 2) domains.push("." + parts.slice(-2).join("."));
    document.cookie.split(";").forEach(function (c) {
      var name = c.split("=")[0].trim();
      if (!re.test(name)) return;
      domains.forEach(function (d) {
        document.cookie = name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" + (d ? "; domain=" + d : "");
      });
    });
  }

  function apply() {
    var a = ok("analytics"), ad = ok("ads");
    gtag("consent", "update", {
      analytics_storage: a ? "granted" : "denied",
      ad_storage: ad ? "granted" : "denied",
      ad_user_data: ad ? "granted" : "denied",
      ad_personalization: ad ? "granted" : "denied"
    });
    if (a || ad) loadGoogle();
    if (a && hasGA && !configured.ga) { configured.ga = true; gtag("config", CONFIG.GA4_ID); }
    if (ad && hasAds && !configured.ads) { configured.ads = true; gtag("config", CONFIG.ADS_ID); }
    if (ad) persistSource();
    else dropClickIds();
    // a category that is off keeps none of its cookies (also clears any left from before)
    if (!a) clearCookies(/^(_ga|_gid|_gat)/);
    if (!ad) clearCookies(/^(_gcl_|_gac_)/);
  }

  function decide(analytics, ads) {
    consent = { v: 2, analytics: !!analytics, ads: !!ads, ts: Date.now() };
    set("localStorage", CONSENT_KEY, JSON.stringify(consent));
    apply();
    log("consent", consent);
  }


  /* ---------- lead source ---------- */
  var PARAMS = ["gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];

  function readSource() {
    var raw = get("sessionStorage", SRC_KEY) || get("localStorage", SRC_KEY);
    var src = null;
    try { src = JSON.parse(raw || "null"); } catch (e) {}
    if (src && src.ts && Date.now() - src.ts > SRC_DAYS * 864e5) src = null;
    return src;
  }

  // the ad click id on this page, held in memory until advertising cookies are allowed
  var pendingClick = {};

  function stripClickIds(s) {
    if (!s) return s;
    var c = {};
    Object.keys(s).forEach(function (k) { if (CLICK_IDS.indexOf(k) === -1) c[k] = s[k]; });
    return c;
  }

  function captureSource() {
    var q = new URLSearchParams(location.search);
    var touch = {};
    var paid = false;
    PARAMS.forEach(function (p) { var v = q.get(p); if (v) { touch[p] = v.slice(0, 200); paid = true; } });
    CLICK_IDS.forEach(function (p) { if (touch[p]) pendingClick[p] = touch[p]; });
    var current = readSource();
    var ref = "";
    try { ref = document.referrer ? new URL(document.referrer).hostname : ""; } catch (e) {}
    if (ref === location.hostname) ref = "";

    // a new tagged visit (ad click, UTM link) replaces the old source; otherwise keep the first one
    if (paid || !current) {
      touch.landing = location.pathname || "/";
      if (ref) touch.referrer = ref;
      touch.ts = Date.now();
      var kept = ok("ads") ? touch : stripClickIds(touch);
      set("sessionStorage", SRC_KEY, JSON.stringify(kept));
      if (ok("ads")) set("localStorage", SRC_KEY, JSON.stringify(kept));
      return kept;
    }
    set("sessionStorage", SRC_KEY, JSON.stringify(current));
    return current;
  }

  // advertising allowed: add the click id seen on this page, keep the source for 90 days
  function persistSource() {
    var s = null;
    try { s = JSON.parse(get("sessionStorage", SRC_KEY) || "null"); } catch (e) {}
    if (!s) return;
    Object.keys(pendingClick).forEach(function (k) { s[k] = pendingClick[k]; });
    var raw = JSON.stringify(s);
    set("sessionStorage", SRC_KEY, raw);
    set("localStorage", SRC_KEY, raw);
  }

  // advertising not allowed: no click ids, nothing kept past the visit
  function dropClickIds() {
    del("localStorage", SRC_KEY);
    var s = null;
    try { s = JSON.parse(get("sessionStorage", SRC_KEY) || "null"); } catch (e) {}
    if (s) set("sessionStorage", SRC_KEY, JSON.stringify(stripClickIds(s)));
  }

  var SOURCE = captureSource();

  // a returning visitor's saved choice (after the lead source, which it may extend)
  if (consent) apply();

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
    if (!hasGA || !ok("analytics")) return;
    params.send_to = CONFIG.GA4_ID;
    gtag("event", name, params);
  }

  function adsConversion(type, value) {
    var label = CONFIG.ADS_LABELS[type];
    log("ads conversion", type, value != null ? value + " " + CONFIG.CURRENCY : "");
    if (!hasAds || !real(label) || !ok("ads")) return;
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

  var POLICY = "/cookie-policy";

  function row(key, title, desc, locked) {
    var id = "copoConsent-" + key;
    return '<div class="consent__row">' +
        '<label class="consent__row-head" for="' + id + '">' +
          '<span class="consent__row-title">' + title + '</span>' +
          '<input type="checkbox" role="switch" class="consent__switch" id="' + id + '"' +
            (locked ? ' checked disabled aria-describedby="' + id + '-d"' : ' data-cat="' + key + '" aria-describedby="' + id + '-d"') + '>' +
        '</label>' +
        '<p class="consent__row-desc" id="' + id + '-d">' + desc + '</p>' +
      '</div>';
  }

  function close(el) {
    el.classList.remove("is-in");
    setTimeout(function () { el.remove(); }, 250);
  }

  // open = true shows the per-category toggles straight away (footer link)
  function banner(open) {
    var el = document.getElementById("copoConsent");
    if (el) { if (open) togglePrefs(el, true); return; }
    el = document.createElement("div");
    el.id = "copoConsent";
    el.className = "consent";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "false");
    el.setAttribute("aria-labelledby", "copoConsentH");
    el.setAttribute("aria-describedby", "copoConsentT");
    el.innerHTML =
      '<p class="consent__h" id="copoConsentH" tabindex="-1">Cookie preferences</p>' +
      '<p class="consent__text" id="copoConsentT">Copo Studio uses cookies to analyse website traffic and measure advertising performance. Choose which cookies to allow. For more information, see the <a href="' + POLICY + '">Cookie Policy</a>.</p>' +
      '<div class="consent__prefs" id="copoConsentPrefs" hidden>' +
        row("necessary", "Necessary", "Remember this choice. Always on.", true) +
        row("analytics", "Analytics", "Google Analytics: which pages are visited and how people use the site.") +
        row("ads", "Advertising", "Google Ads: measures which ads lead to enquiries.") +
      "</div>" +
      '<div class="consent__actions">' +
        '<button type="button" class="consent__btn" data-consent="reject">Reject all</button>' +
        '<button type="button" class="consent__btn" data-consent="accept">Accept all</button>' +
      "</div>" +
      '<button type="button" class="consent__more" data-consent="manage" aria-expanded="false" aria-controls="copoConsentPrefs">Manage preferences</button>';

    // reflect the saved choice (all off until chosen)
    [].forEach.call(el.querySelectorAll("[data-cat]"), function (c) { c.checked = ok(c.getAttribute("data-cat")); });

    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-consent]");
      if (!b) return;
      var what = b.getAttribute("data-consent");
      if (what === "manage") { togglePrefs(el); return; }
      if (what === "save") {
        decide(el.querySelector('[data-cat="analytics"]').checked, el.querySelector('[data-cat="ads"]').checked);
      } else {
        decide(what === "accept", what === "accept");
      }
      close(el);
    });
    document.body.appendChild(el);
    if (open) togglePrefs(el, true);
    requestAnimationFrame(function () { el.classList.add("is-in"); });
    return el;
  }

  function togglePrefs(el, force) {
    var prefs = el.querySelector(".consent__prefs");
    var more = el.querySelector(".consent__more");
    var show = force != null ? force : prefs.hidden;
    prefs.hidden = !show;
    el.classList.toggle("is-open", show);
    more.setAttribute("aria-expanded", String(show));
    more.textContent = show ? "Save preferences" : "Manage preferences";
    more.setAttribute("data-consent", show ? "save" : "manage");
  }

  // any element with data-cookie-settings (footer link, Cookie Policy page) reopens the panel
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("[data-cookie-settings]");
    if (!t) return;
    e.preventDefault();
    var el = banner(true) || document.getElementById("copoConsent");
    var h = el && el.querySelector(".consent__h");
    if (h) h.focus({ preventScroll: true });
  });

  function addFooterLinks() {
    var bottom = document.querySelector(".footer__bottom");
    if (!bottom || bottom.querySelector("[data-cookie-settings]")) return;
    var s = document.createElement("small");
    s.className = "footer__legal";
    s.innerHTML = '<a href="' + POLICY + '">Cookie policy</a><span aria-hidden="true"> · </span><a href="#cookie-preferences" data-cookie-settings>Cookie preferences</a>';
    var first = bottom.querySelector("small");
    if (first && first.nextSibling) bottom.insertBefore(s, first.nextSibling);
    else bottom.appendChild(s);
  }

  function init() {
    if (!showBanner) return;
    addFooterLinks();
    if (/^#cookie-preferences$/.test(location.hash)) banner(true);
    else if (!consent || /[?&]track-debug=banner/.test(location.search)) banner();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
