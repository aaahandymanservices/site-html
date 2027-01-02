/*
 * The single source of truth for the ?v= stamps on shared stylesheets and
 * scripts.
 *
 * netlify.toml serves /css/* and /js/* as `immutable, max-age=31536000`, so the
 * query string is the whole cache key: two pages that link the same file under
 * two different stamps do not share a cache entry, and a visitor who crosses
 * from one to the other re-downloads bytes they already have. That is exactly
 * what happened while the three page builders each carried their own literal --
 * public/handyman/* asked for tailwind.css?v=20260817b and site.js?v=20260814e
 * while the static pages asked for ?v=20260817d, so tailwind.css (73kB),
 * site-theme.css (95kB), and site.js were all fetched twice by anyone who
 * visited a city page and then the home page.
 *
 * Every builder now imports from here instead:
 *
 *   scripts/update-static-pages.mjs   public/*.html
 *   scripts/build-service-pages.mjs   public/services/*.html
 *   scripts/build-city-pages.mjs      public/handyman/*.html
 *
 * Bump ASSET_VERSION whenever scripts/site-theme.css, scripts/tailwind-input.css,
 * or anything in scripts/js/ changes. A stylesheet fix shipped without a bump
 * reaches new visitors and no one else.
 *
 * Note that this stamp alone is not enough for a returning visitor: the service
 * worker keys assets by pathname with ?v= removed, so public/sw.js has its own
 * CACHE_VERSION that has to move with a stylesheet change as well.
 *
 * 20260831b — form notification repair: bookings, home care plans, contact and
 * emergency now mirror into Netlify Forms (contact and emergency for the first
 * time), and bookings/home-care-plans/emergency dropped
 * data-netlify-recaptcha so those mirrors can succeed; book-page.js and
 * home-care-plans.js stopped forwarding a reCAPTCHA token to the API. Scripts
 * on the /book, /services, /contact and /emergency submission paths changed,
 * so this bump and the matching CACHE_VERSION move in public/sw.js refetch
 * them for returning visitors.
 *
 * 20260901a — commercial quote button skin: the "Request a Commercial Quote"
 * CTAs moved to a named .commercial-quote-btn class (#B91C1C on white) that
 * lives in site-theme.css, replacing the ad-hoc bg-[#b91c1c] utility on the
 * rates page (a utility the previously shipped tailwind.css never contained,
 * so that button silently fell back to the default .aaa-btn gradient) and the
 * red-600 pair on the commercial page. site-theme.css changed behind its
 * unchanged pathname, so this bump and the matching CACHE_VERSION move in
 * public/sw.js refetch the stylesheet for every client.
 *
 * 20260901b — the /gallery page rendered real customer photos from
 * /api/reviews instead of stock placeholders, and its lightbox linked back to
 * the review on /reviews; reviews-page.js gained the matching deep-link
 * scroll for /reviews#review-<id>. gallery-page.js and reviews-page.js both
 * changed behind their unchanged pathnames, so this bump and the matching
 * CACHE_VERSION move in public/sw.js refetch them for returning visitors.
 *
 * 20260901c — the /gallery page was removed entirely. Its footer links are
 * gone from every page, the sitemap entry is dropped, and the review photos
 * that used to deep-link to /gallery now open in a lightbox on /reviews
 * itself (reviews-page.js changed behind its unchanged pathname). This bump
 * and the matching CACHE_VERSION move in public/sw.js refetch that script
 * and every page's updated markup for returning visitors.
 *
 * 20260902a — bookings switched to Google Calendar Appointment Scheduling: the
 * multi-step booking form on /book was replaced by the Google Calendar
 * scheduling iframe, and every booking CTA across the site now renders a
 * Google Calendar scheduling button via page-boot.js instead of opening the
 * old form. page-boot.js changed behind its unchanged pathname, so this bump
 * and the matching CACHE_VERSION move in public/sw.js refetch it for
 * returning visitors.
 *
 * 20260902b — the footer "Book Online Now" link stopped being a solid red
 * button: it now renders as a plain text link matching the other links in
 * the footer lists, with its /book destination unchanged. Every page's
 * footer markup changed and page-boot.js learned to leave footer booking
 * links (marked data-plain-booking-link) out of the Google scheduling-button
 * conversion, so this bump and the matching CACHE_VERSION move in
 * public/sw.js refetch both for returning visitors.
 *
 * 20260903a — font-origin CSP fix: the CSP now allows the Google Fonts
 * origins that the Calendar scheduling button loads its skin from (that
 * request was being blocked in every visitor's console), and every page
 * gained preconnects for those font origins. Page markup changed on all
 * pages and netlify.toml changed, so this bump and the matching CACHE_VERSION
 * move in public/sw.js refetch them for returning visitors.
 *
 * 20260903b — Google Calendar booking cleanup: the retired booking form's
 * scripts and their site-theme.css blocks are gone. site-theme.css changed
 * behind its unchanged pathname, so this bump and the matching CACHE_VERSION
 * move in public/sw.js refetch it for returning visitors.
 *
 * 20260903c — contrast and CSS-delivery fixes: the home page's "Read All
 * Reviews" CTA carries a solid navy fill (white text no longer samples
 * against the light section behind the reviews panel), the #services section
 * background darkened one step for the same sampling reason, the services page's
 * tracking badges moved to red-200 and the plan toggle to an opaque slate-800
 * fill with slate-200 labels, page-boot.js requests the Google Calendar
 * scheduler's fonts with &display=swap, and the printable-assessment styles
 * moved out of site-theme.css into print-assessment.css linked only by the
 * aging-in-place guide. site-theme.css, tailwind-input.css (via the purge
 * scan), page-boot.js and every page's markup changed behind their unchanged
 * pathnames, so this bump and the matching CACHE_VERSION move in public/sw.js
 * refetch them for returning visitors.
 *
 * 20260903d — asset delivery fixes: brand images moved to optimized local
 * variants, both main stylesheets became non-blocking behind inline critical
 * layout, and third-party Calendar button assets were removed from shared page
 * startup. The shared asset stamp and service-worker cache move together.
 *
 * 20260903e — accessibility audit fixes: the home page's membership and
 * quick-view dialogs gained a keyboard focus trap and opener focus restore,
 * the services page's One-Time Packages / Quarterly Plans toggle became a
 * proper ARIA tab pair with arrow-key support, the reviews page's dead static
 * lightbox markup was removed in favour of the script-injected one (which now
 * carries the lightbox animation styles), the materials-fee tooltip buttons
 * gained accessible names, the AI estimator's hidden second and third photo
 * inputs gained labels, the map popup got a role/label, and map pins show a
 * visible keyboard focus ring. site-theme.css, home.js, reviews-page.js and
 * the touched page markup changed behind unchanged pathnames, so this bump
 * and the matching CACHE_VERSION move in public/sw.js refetch them for
 * returning visitors.
 *
 * 20260904a — dead-code cleanup: the retired booking endpoints (/api/booking,
 * /api/booking/availability, /api/booking/photo/:key, /api/seasonal-reminder-blast)
 * and the client-side availability selector were removed with no callers left.
 * Shared scripts and the theme stylesheet changed behind unchanged pathnames,
 * so this bump and the matching CACHE_VERSION move in public/sw.js refetch
 * them for returning visitors.
 *
 * 20260904b — new hero banner artwork: the uploaded replacement banner went in
 * as public/logo-banner.jpg, and the three responsive hero renditions moved to
 * versioned names (logo-banner-640-2026 / -1440-2026 / -1760-2026.webp) per
 * the immutable-caching policy for /images/* and /*.jpg. site-theme.css and
 * every page's inline critical-palette block now point at the new files behind
 * unchanged pathnames, so this bump and the matching CACHE_VERSION move in
 * public/sw.js refetch them for returning visitors.
 *
 * 20260904c — render-flash repair. Three separate causes of a stale/half-drawn
 * frame appearing between navigations were fixed: tailwind.css and
 * site-theme.css are render-blocking again (20260903d had deferred them behind
 * page-boot.js, so every page painted once in inline-palette-only form and
 * then repainted fully styled); site.js no longer hides sections that have
 * already been painted when it installs the scroll-reveal animation; and
 * public/sw.js now keeps the ?v= stamp in its asset cache key, which is what
 * previously let a returning visitor pair fresh HTML with the previous
 * deploy's CSS and JS. page-boot.js also unregisters foreign service workers
 * and pins `updateViaCache: 'none'`. Every page's <head>, site-theme.css's
 * delivery, page-boot.js and site.js changed, so this bump and the CACHE_VERSION
 * move in public/sw.js refetch them for returning visitors.
 *
 * Note: with the service worker keying on ?v=, this stamp alone is now
 * sufficient for stylesheet and script changes -- a bump here is a guaranteed
 * cache miss. CACHE_VERSION only needs to move when sw.js itself or the
 * precache list changes.
 *
 * 20260905a — home page main-thread diet. The service quick-view catalog
 * moved out of home.js into /js/home-quick-view.js, fetched on first tap of
 * a quick-view button (or during idle time), and /js/service-areas-page.js
 * no longer loads eagerly on the home page -- home.js injects it on idle
 * instead, while /service-areas keeps its normal defer tag. home.js,
 * public/index.html and the precache list changed, so this bump (plus the
 * matching CACHE_VERSION move in public/sw.js, which picked up the two new
 * precache entries) refetches them for returning visitors.
 *
 * 20260905b — the Pre-Scoped Packages (Good/Better/Best menus) section came
 * off the rates page, and the three menu options left the contact form along
 * with their info-box entries in contact-page.js. The rates page markup and
 * contact-page.js changed behind unchanged pathnames, so this bump and the
 * matching CACHE_VERSION move in public/sw.js refetch them for returning
 * visitors.
 *
 * 20260906a — word swap: visitor-facing copy now says "estimate" instead of
 * "quote" on every page, in the shared scripts' error/status messages, in the
 * quote-tasks data file's chat prompts, and in the chat assistant's system
 * prompt (the generated site-knowledge module). Page markup and scripts
 * changed behind unchanged pathnames, so this bump (plus the matching
 * CACHE_VERSION move in public/sw.js, which also changed here) refetches them
 * for returning visitors.
 *
 * 20260907a — city page architecture: 35 thin /handyman/* pages pruned with
 * 301 redirects to /service-areas, 12 primary-area pages rewritten with
 * original local content, and crawlable city indexes added to the home and
 * service-areas pages. Page markup changed site-wide (new index blocks and
 * the city-page template refresh), so this bump and the matching
 * CACHE_VERSION move in public/sw.js refetch them for returning visitors.
 *
 * 20260908a — homepage UX pass: the 4-Hour and 6-Hour package cards share one
 * two-column grid, the Zone B city list moved into a native <details>
 * accordion, and the 12 city links under "Handyman Services in Your City"
 * collapsed into a single <select> jump menu wired through site.js. Home page
 * markup and the theme stylesheet changed (new zone-accordion, city-jump, and
 * outline-button rules; new --packages grid variant), so this bump and the
 * matching CACHE_VERSION move in public/sw.js refetch them for returning
 * visitors.
 *
 * 20260909a — pricing packages row relaid out as flexbox: the home page's
 * three pricing cards (4-Hour, 6-Hour, Maintenance Membership) now share one
 * non-wrapping flex row on desktop (equal widths, equal heights, consistent
 * 1.5rem gap) and a single stacked column on mobile, replacing the
 * --packages two-column grid variant whose flex-wrap baseline wrapped the
 * three cards onto multiple lines. The unused .service-card--wide span
 * override left with it. site-theme.css changed behind its unchanged
 * pathname, so this bump refetches the stylesheet for returning visitors.
 *
 * 20260928a — brand webfonts re-cut for the critical path: the four Archivo
 * and Roboto woff2 files were instanced to the 400-900 weight range the site
 * actually uses and stripped of TrueType hinting, and now ship under new
 * *-2026.woff2 names (the two preloaded files fell from 78kB to 61kB).
 * site-theme.css's @font-face rules point at the new files behind an
 * unchanged pathname, so this bump and the matching CACHE_VERSION move in
 * public/sw.js refetch it for returning visitors.
 *
 * 20260929a — the footer's "Book Online Now" link under Get in Touch is pinned
 * to the same font family, size, weight, and color as the contact items above
 * it, overriding any global button or link skin. site-theme.css changed behind
 * its unchanged pathname, so this bump and the matching CACHE_VERSION move in
 * public/sw.js refetch it for returning visitors.
 *
 * 20261002a — CodeQL security pass: the home page's city jump menu now
 * validates its DOM-sourced option value against a same-site URL allowlist and
 * escapes HTML meta-characters before assigning window.location.href, so a
 * tampered option value can no longer inject a javascript: URL. site.js
 * changed behind its unchanged pathname, so this bump and the matching
 * CACHE_VERSION move in public/sw.js refetch it for returning visitors.
 *
 * 20261108a — mobile AI chat repair: chat-loader.js initializes immediately on
 * ready without multi-second idle delays and avoids redirecting to /contact on
 * error; chat-widget.js fixes iOS Safari auto-zoom with 16px textarea, centers
 * FAB icon, adds replaceChildren fallback for mobile WebKit, and avoids forcing
 * keyboard focus on mobile; netlify/lib/gemini.ts restores proper AI gateway
 * URL fallback; and chat.mts strictly sanitizes multi-turn message roles.
 *
 * 20261109a — performance pass: chat-widget.js draws its header and message
 * avatars from the 1.8 KB /images/icon-96.webp every page already preloads,
 * instead of the 172 KB /logo-circular.png, and gives them explicit sizes.
 *
 * 20261111a — Lighthouse 100 pass: the two brand webfonts moved to
 * *-latin-2027.woff2 subsets (ASCII plus the site's punctuation, 19.4 kB and
 * 15.6 kB against 33.1 kB and 28.4 kB) and their @font-face rules switched
 * from swap to optional so a slow first visit never repaints the hero
 * headline on a font swap. site-theme.css changed behind its unchanged
 * pathname and the preload links changed filenames, so this bump and the
 * matching CACHE_VERSION move in public/sw.js refetch both for returning
 * visitors.
 *
 * 20261210a — the Whole-Home Assessment (3-audit bundle) came off the rates
 * page, the contact form, the terms page and contact-page.js's info boxes.
 * Page markup and contact-page.js changed behind unchanged pathnames, so this
 * bump and the matching CACHE_VERSION move in public/sw.js refetch them for
 * returning visitors.
 *
 * 20261210b — AI estimator repair: ai-estimate-page.js now sends the estimate
 * id and one-time token on "Send for Confirmation" instead of re-uploading the
 * photos for a second analysis, and keeps the submit step hidden until an
 * estimate has loaded. The script changed behind its unchanged pathname, so
 * this bump and the matching CACHE_VERSION move in public/sw.js refetch it for
 * returning visitors.
 *
 * 20261212a — leftover-copy cleanup: the home page quick-view dialog lost its
 * "Service Name" / "Service description goes here" placeholder markup and
 * now sends "Request Service" to the matching contact-form option;
 * contact-page.js and home.js dropped dead fallback element ids. The
 * lazy-loaded /js/home-quick-view.js now carries home.js's ?v= stamp so this
 * bump reaches it as well.
 *
 * 20261215a — Lighthouse performance pass: page-boot.js registers the service
 * worker after load-idle and holds gtag.js until the first interaction or a
 * 12s idle fallback; home.js loads the quick-view dialog and ZIP checker on
 * interaction or proximity instead of short fixed timers. Both changed behind
 * unchanged pathnames, so this bump and CACHE_VERSION v89 refetch them.
 *
 * 20261227a — the $49/month Maintenance Membership left the site. home.js no
 * longer wires the retired membership dialog, contact-page.js dropped its
 * membership blurb, and site-theme.css caps the two remaining package cards.
 * This bump and CACHE_VERSION v90 refetch them for returning visitors.
 *
 * 20261227b — /book visual repairs: the booking section's breadcrumb kept the
 * dark-hero text colors (white active crumb, blue-200 "Home") on the page's
 * light background, so site-theme.css now scopes readable colors to
 * #booking-section, and the section's top padding tightened. The feature
 * pills' middle icon swapped the solid credit-card glyph — which renders as
 * a filled block — for fa-tags in the brand red. This bump and CACHE_VERSION
 * v91 refetch them for returning visitors.
 *
 * 20270102a — copy audit: button labels, errors, and status messages were
 * reworded across scripts/js/, and site-theme.css stops the home page
 * city picker's button covering its list on phones. This bump and
 * CACHE_VERSION v93 refetch them.
 */
export const ASSET_VERSION = '20270102a';

/*
 * The icon stylesheet is generated from the glyphs the pages actually use
 * (scripts/build-icon-css.mjs), so it moves on its own schedule rather than
 * with the theme.
 */
export const ICONS_CSS_VERSION = '20260815a';
