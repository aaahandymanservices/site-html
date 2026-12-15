import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getUnifiedNav } from './unified-nav.mjs';
import { ASSET_VERSION, ICONS_CSS_VERSION } from './asset-version.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const STATIC_NAV_PAGES = [
  // promoCtaHref points the new-customer banner CTA at the closest booking/
  // quote form on the page so the button scrolls in-page instead of navigating
  // away. promoBanner:false keeps the promo off the legal pages (Terms/Privacy),
  // which intentionally carry no marketing banners.
  { path: 'public/index.html', active: 'none', promoCtaHref: '#quote' },
  { path: 'public/services.html', active: 'services', promoCtaHref: '/book' },
  { path: 'public/service-areas.html', active: 'service-areas', promoCtaHref: '/book' },
  { path: 'public/rates.html', active: 'rates', removeSectionNav: false, promoCtaHref: '/book' },
  { path: 'public/guarantee.html', active: 'guarantee', promoCtaHref: '/book' },
  { path: 'public/reviews.html', active: 'reviews', promoCtaHref: '/book' },
  { path: 'public/careers.html', active: 'careers', promoCtaHref: '/book' },
  { path: 'public/contact.html', active: 'contact', promoCtaHref: '#contact-form' },
  { path: 'public/ai-estimate.html', active: 'ai-estimate', promoCtaHref: '/book' },
  { path: 'public/customer-care.html', active: 'none', promoCtaHref: '/book' },
  { path: 'public/pricing-policy.html', active: 'none', promoCtaHref: '/book' },
  { path: 'public/book.html', active: 'none', promoCtaHref: '/book' },
  { path: 'public/privacy.html', active: 'none', promoBanner: false },
  { path: 'public/terms.html', active: 'none', promoBanner: false },
  { path: 'public/services/aging-in-place-guide.html', active: 'services', promoCtaHref: '/book' }
];

/**
 * Normalise asset loading: fonts and icons are self-hosted now, so strip any
 * page that still reaches out to fonts.googleapis.com or cdnjs and point it at
 * the local subset instead. See scripts/site-theme.css for the @font-face
 * rules and scripts/build-icon-css.mjs for the icon stylesheet.
 */
const ICONS_CSS = `/css/icons.css?v=${ICONS_CSS_VERSION}`;
const SITE_THEME_CSS = `/css/site-theme.css?v=${ASSET_VERSION}`;
const TAILWIND_CSS = `/css/tailwind.css?v=${ASSET_VERSION}`;
const ICON_IMAGE = '/images/icon-96.webp';
const BANNER_IMAGE = {
  mobile: '/images/logo-banner-640-2026.webp',
  tablet: '/images/logo-banner-1440-2026.webp',
  desktop: '/images/logo-banner-1760-2026.webp',
};
const SCRIPT_VERSIONS = new Map([
  // Service worker registration, the gtag.js bootstrap, and the promo bar's
  // dismiss handler all live here now instead of in three inline blocks per
  // page, so this file is on the critical path of every page's analytics and
  // offline support -- a stale copy is worse than no copy.
  ['page-boot.js', ASSET_VERSION],
  ['site.js', ASSET_VERSION],
  ['home.js', ASSET_VERSION],
  // The home page's service quick-view catalog, split out of home.js and
  // fetched on demand by the loader home.js installs. It carries the shared
  // stamp so an edit behind the immutable cache still reaches visitors.
  ['home-quick-view.js', ASSET_VERSION],
  // The one accept list and 10 MB rule that all six photo uploaders read, plus
  // the resizing that lets a phone picture fit the wire. Every page carrying an
  // upload loads it ahead of its own script, so a stale copy would take the
  // whole set of forms out at once -- it moves with ASSET_VERSION always.
  ['photo-upload.js', ASSET_VERSION],
  ['contact-page.js', ASSET_VERSION],
  // The issue intake form is inert without its script: validation messages, the
  // photo size guard, and the multipart submit all live there, so a stale copy
  // would leave a visitor's report going nowhere.
  ['customer-care-page.js', ASSET_VERSION],
  ['gift-certificate.js', ASSET_VERSION],
  // The ZIP/city lookup and the review filters on /service-areas. Its source
  // only joined scripts/js recently -- before that the served copy was the
  // only copy, and it carried a stamp of its own that sat out every deploy the
  // other scripts took part in.
  ['service-areas-page.js', ASSET_VERSION],
  ['home-care-plans.js', ASSET_VERSION],
  // The AI estimator page's upload, ZIP→zone lookup, analyze call, and submit-
  // to-dispatch flow are all inert markup until this runs, so a stale cached
  // copy leaves a visitor's photo going nowhere -- same reason contact-page.js
  // is versioned here. It used to carry its own stamp, from a deploy the other
  // scripts sat out; now that it reads the shared photo rule from
  // photo-upload.js it has to move whenever that does.
  ['ai-estimate-page.js', ASSET_VERSION],
  // Owner access and review deletion use inline <dialog> elements instead of
  // window.prompt/confirm, and the submitter reads the shared photo rule, so a
  // stale cached copy would leave the Owner Access button inert and the
  // uploader out of step with the label beneath it.
  ['reviews-page.js', ASSET_VERSION],
  /*
   * The last three used to sit outside this map, each frozen on a stamp from
   * whichever deploy last touched it by hand. /js/* is served `immutable,
   * max-age=31536000`, so an unmanaged stamp means an edit to the file reaches
   * new visitors and no one else for a year -- the same trap the comment above
   * ASSET_VERSION describes, just harder to notice because nothing points at
   * these three from anywhere else.
   */
  ['careers-page.js', ASSET_VERSION],
  ['quote-calculator.js', ASSET_VERSION],
  // The emergency intake form is the fourth of these: its photo previews,
  // phone formatting and submit all live in emergency-page.js, and until now
  // the page asked for it under a literal stamp of its own, frozen on
  // whichever deploy last edited the file by hand. /js/* is immutable for a
  // year, so an edit under an unchanged stamp reaches new visitors only.
  ['emergency-page.js', ASSET_VERSION],
  // chat-loader.js runs on all 90 pages, and chat-widget.js now inherits
  // whatever stamp the loader was requested with (see scripts/js/chat-loader.js),
  // so moving this one carries the widget along with it.
  ['chat-loader.js', ASSET_VERSION],
]);
const ASYNC_ICONS_CSS =
  `    <link rel="stylesheet" href="${ICONS_CSS}" media="print" data-deferred-style>\n` +
  `    <noscript><link rel="stylesheet" href="${ICONS_CSS}"></noscript>`;

function optimizeFontsAndAssets(html) {
  const canActivateDeferredStyles = /src=["']?\/js\/(?:page-boot|site)\.js/i.test(html);
  // Resource hints for origins the site no longer contacts. The Google Fonts
  // preconnects briefly came back for the Google Calendar scheduling button
  // page-boot.js used to render on booking CTAs; that button is gone (the only
  // Calendar embed left is the /book iframe, which fetches its own fonts in
  // its own browsing context), so no page requests either origin. Lighthouse
  // flags an unused preconnect, and each one spends a DNS + TCP + TLS
  // handshake in the window where the LCP image and self-hosted fonts load.
  html = html.replace(/[ \t]*<link\s+rel="preconnect"\s+href="https:\/\/fonts\.(?:googleapis|gstatic)\.com"[^>]*>\r?\n/gi, '');
  html = html.replace(/[ \t]*<link\s+rel="preconnect"\s+href="https:\/\/cdnjs\.cloudflare\.com"[^>]*>\r?\n/gi, '');

  // Google Fonts, in every form these pages have used.
  html = html.replace(/[ \t]*<!-- Brand fonts?: [^\n]*-->\r?\n/gi, '');
  html = html.replace(/[ \t]*<link\s+rel="(?:preload|stylesheet)"\s+href="https:\/\/fonts\.googleapis\.com\/[^"]*"[^>]*>\r?\n/gi, '');
  html = html.replace(/[ \t]*<noscript><link\s+rel="stylesheet"\s+href="https:\/\/fonts\.googleapis\.com\/[^"]*"><\/noscript>\r?\n/gi, '');
  html = html.replace(/[ \t]*@import\s+url\(['"]?https:\/\/fonts\.googleapis\.com\/[^)]*\);\r?\n/gi, '');

  // Font Awesome from cdnjs -> generated local subset (preserve on pages that explicitly link FA 6.5.1 all.min.css).
  html = html.replace(/[ \t]*<!-- FontAwesome icons -->\r?\n/gi, '');
  html = html.replace(
    /[ \t]*<link\s+rel="stylesheet"\s+href="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/(?!6\.5\.1\/css\/all\.min\.css)[^"]*"[^>]*>\r?\n/gi,
    `    <link rel="stylesheet" href="${ICONS_CSS}">\n`,
  );
  html = html.replace(/[ \t]*<link\s+rel="preload"\s+href="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/(?!6\.5\.1\/css\/all\.min\.css)[^"]*"[^>]*>\r?\n/gi, '');
  html = html.replace(/[ \t]*<noscript><link\s+rel="stylesheet"\s+href="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/[^"]*"><\/noscript>\r?\n/gi, '');

  // Strip standalone service-areas.css link (consolidated in site-theme.css)
  html = html.replace(/[ \t]*<link\s+rel="stylesheet"\s+href="\/css\/service-areas\.css(?:\?v=[^"]*)?"[^>]*>\r?\n?/gi, '');

  // Decorative icons should not compete with the hero image or brand font in
  // the critical window. Their stylesheet and fonts can arrive after the first
  // paint, while noscript keeps the icons available without JavaScript.
  html = html.replace(/[ \t]*<link\s+rel="preload"\s+href="\/fonts\/fa-(?:solid-900|brands-400)\.woff2"[^>]*>\r?\n/gi, '');

  /*
   * Preload critical brand fonts with rel=preload as=font to eliminate font chaining latency.
   */
  html = html.replace(/[ \t]*<link\s+rel=["']?preload["']?\s+(?:as=["']?font["']?\s+)?href=["']?\/fonts\/(?:archivo|roboto)-latin(?:-2026|-2027)?\.woff2["']?[^>]*>\r?\n?/gi, '');
  html = html.replace(/[ \t]*<link\s+rel=["']?preconnect["']?\s+href=["']?https:\/\/fonts\.(?:googleapis|gstatic)\.com["']?[^>]*>\r?\n?/gi, '');

  const FONT_PRELOADS =
    '    <link rel="preload" href="/fonts/archivo-latin-2027.woff2" as="font" type="font/woff2" crossorigin>\n' +
    '    <link rel="preload" href="/fonts/roboto-latin-2027.woff2" as="font" type="font/woff2" crossorigin>';

  /*
   * Preload the nav logo. Every page's sticky header carries the same 48px
   * optimized local WebP, and the <img> already
   * carries fetchpriority=high. A <link rel=preload> for the exact same URL
   * lets the browser start that fetch during HTML parsing instead of waiting
   * for the <img> element to be constructed, which keeps the logo (and the
   * header row it sizes) off the CLS budget on a first visit. The URL matches
   * the 1x srcset entry the <img> uses, so the preload and the element share a
   * single network response. This is idempotent: any existing preload for the
   * icon.jpg transform is stripped first so re-runs never stack duplicates.
   */
  const ICON_PRELOAD =
    `    <link rel=preload as=image href="${ICON_IMAGE}" type=image/webp fetchpriority=high>\n` +
    FONT_PRELOADS;
  html = html.replace(/[ \t]*<link\s+rel=["']?preload["']?\s+as=["']?image["']?\s+href=["']?(?:\/\.netlify\/images\?url=\/icon\.jpg|\/images\/icon-96\.webp)[^>]*>\r?\n/gi, '');
  html = html.replace(
    /(<meta\s+name=["']?viewport["']?\s+content=["']?[^"'>]*["']?>\r?\n)/i,
    `$1${ICON_PRELOAD}\n`,
  );

  /*
   * Point every header logo at the preloaded file. Pages outside
   * STATIC_NAV_PAGES (404, emergency, commercial) keep their own header markup,
   * which still requested the older icon.jpg Image CDN transform. The preload
   * above is added to every page, so those pages fetched the logo twice: once
   * as the preloaded WebP that nothing used, and again as the AVIF the <img>
   * asked for. The 96px WebP is already sized for 2x screens at the logo's
   * 48px box, so swapping the src alone lets the image reuse the preloaded
   * response. Width, height and classes stay as they are, so the layout does
   * not change.
   */
  html = html.replace(
    /<img\s+src=["']?\/\.netlify\/images\?url=\/icon\.jpg[^"'\s>]*["']?\s+srcset="[^"]*"/gi,
    `<img src="${ICON_IMAGE}"`,
  );

  /*
   * Preload the home hero's banner photograph on '/'.
   *
   * The hero background is the LCP image on the home page, and it lives in
   * CSS, where browsers cannot discover it early. These media-scoped preloads
   * (identical in shape to the icon preload above) hand the browser the right
   * width's rendition during HTML parsing: 640px wide on phones, 1440px on
   * tablets and small laptops, and 1760px on large screens. Each width paints
   * exactly the rendition its own preload fetched (see the #top.hero rules in
   * the critical palette below), so the preloaded response is always reused
   * and no second copy of the photo is requested. fetchpriority=high keeps it
   * ahead of everything except the two brand fonts. This is idempotent: any
   * existing banner preloads are stripped first so re-runs never stack
   * duplicates.
   */
  const BANNER_PRELOADS =
    `    <link rel=preload as=image href="${BANNER_IMAGE.mobile}" type=image/webp media="(max-width: 767px)" fetchpriority=high>\n` +
    `    <link rel=preload as=image href="${BANNER_IMAGE.tablet}" type=image/webp media="(min-width: 768px) and (max-width: 1439px)" fetchpriority=high>\n` +
    `    <link rel=preload as=image href="${BANNER_IMAGE.desktop}" type=image/webp media="(min-width: 1440px)" fetchpriority=high>\n`;
  html = html.replace(/[ \t]*<link\s+rel=["']?preload["']?\s+as=["']?image["']?\s+href=["']?(?:\/\.netlify\/images\?url=\/logo-banner\.jpg|\/images\/logo-banner-(?:640|1440|1760)(?:-2026)?\.webp)[^>]*>\r?\n/gi, '');
  // index.html alone carries the banner hero; on other pages the three links
  // must not be added.
  if (/(<main\s+id=["']?main-content["']?[\s\S]{0,80}?<header\s+id=["']?top["']?\s+class=["']?[^"'>]*\bhero\b[^"'>]*>?)/i.test(html)) {
    html = html.replace(
      /(<link\s+rel=["']?preload["']?\s+as=["']?image["']?\s+href=["']?(?:\/\.netlify\/images\?url=\/icon\.jpg|\/images\/icon-96\.webp)["']?[^>]*>\r?\n)/i,
      `$1${BANNER_PRELOADS}`,
    );
  }

  /*
   * Inline critical palette block.
   *
   * Tailwind and site-theme.css are render-blocking on purpose (see the note
   * above), and together they are ~170kB minified. On a slow mobile connection
   * that is several seconds of dead-white first paint, which reads as a broken
   * page -- especially on /book, whose hero is a dark navy section. The fix is
   * not to defer the stylesheets (that trades the white screen for a layout
   * shift the comments above already paid to remove) but to inline a tiny
   * block that paints the brand palette the moment the HTML is parsed: the
   * body's pale grey, the sticky header's white with its crimson hairline, and
   * the booking hero's navy gradient with white text. Tailwind then lands and
   * refines, but the first frame is already the right colours instead of
   * white-on-white.
   *
   * The rules use the same literal hex values the source stylesheets declare,
   * kept low-specificity so Tailwind's utilities and site-theme's rules win
   * cleanly once they arrive. `id` selectors are used only because the page's
   * own markup already carries them. This is idempotent: any prior
   * #aaa-critical-palette block is stripped first so re-runs never stack.
   *
   * The block carries every rule that paints the above-the-fold chrome the
   * moment the HTML is parsed, before the render-blocking stylesheets' round
   * trips finish on a first visit: the icon glyph box reservation (so the
   * async icons.css never re-flows the nav and hero rows), the sticky header,
   * and the hero / ambient-glow backgrounds and headings. The promo bar is not
   * in here: its own stylesheet ships inside the render-blocking tailwind.css,
   * so it is already painted by the time the parser reaches the banner.
   * Tailwind and site-theme.css stay render-
   * blocking and refine this skeleton once they land; the block only buys the
   * first frame on a slow first visit, it never replaces the stylesheets.
   */
  const CRITICAL_PALETTE =
    '    <style id="aaa-critical-palette">' +
    'html{overflow-x:hidden;line-height:1.5;-webkit-text-size-adjust:100%;font-family:Roboto,system-ui,-apple-system,"Segoe UI",sans-serif}' +
    'body{background:#f9fafb;color:#111827;margin:0;overflow-x:hidden;font-family:Roboto,system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;flex-direction:column;min-height:100vh}' +
    '*,::before,::after{box-sizing:border-box;border-width:0;border-style:solid}' +
    'img,svg{display:block;max-width:100%}button,a{font:inherit}a{color:inherit;text-decoration:inherit}' +
    '@font-face{font-family:"Archivo";font-style:normal;font-weight:400 900;font-stretch:100%;font-display:optional;src:url(/fonts/archivo-latin-2027.woff2) format("woff2");ascent-override:92%;descent-override:24%;line-gap-override:0%;size-adjust:100%}' +
    '@font-face{font-family:"Roboto";font-style:normal;font-weight:400 900;font-stretch:100%;font-display:optional;src:url(/fonts/roboto-latin-2027.woff2) format("woff2");ascent-override:92%;descent-override:24%;line-gap-override:0%;size-adjust:100%}' +
    ':where(.fa,.fas,.far,.fab,.fa-solid,.fa-regular,.fa-brands){display:inline-block;width:1em;line-height:1;font-style:normal;text-align:center}' +
    '.skip-link{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}' +
    '.skip-link:focus,.skip-link:focus-visible{position:fixed!important;top:.75rem!important;left:50%!important;transform:translateX(-50%)!important;z-index:200!important;width:auto!important;height:auto!important;padding:.75rem 1.5rem!important;background:#a61f2e!important;color:#fff!important;font-weight:700!important;border-radius:.75rem!important;clip:auto!important;white-space:normal!important}' +
    '.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0}' +
    '.new-customer-banner[hidden]{display:none}' +
    '.new-customer-banner:not([hidden]){display:block;min-height:2.85rem;background:#1b2a4a;border-bottom:3px solid #a61f2e;overflow:hidden}' +
    '.new-customer-banner__inner{max-width:80rem;margin-inline:auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.5rem 1.25rem;padding:.7rem 1.25rem}' +
    '.new-customer-banner__copy{display:flex;align-items:center;gap:.6rem;margin:0;text-align:center;font-size:.95rem;font-weight:600;line-height:1.35;color:#fff}' +
    '.new-customer-banner__icon{font-size:1.15rem;line-height:1}' +
    '.new-customer-banner__lead{color:#fca5a5;font-weight:800;letter-spacing:.01em}' +
    '.new-customer-banner__amount{color:#fff;font-weight:800}' +
    '.new-customer-banner__cta{display:inline-flex;align-items:center;gap:.45rem;min-height:2.75rem;padding:.5rem 1.15rem;border-radius:.7rem;background:linear-gradient(100deg,#c2262f,#a61f2e);color:#fff;font-weight:800;font-size:.875rem;white-space:nowrap;text-decoration:none;box-shadow:0 6px 16px rgba(120,25,37,.26)}' +
    '#site-header{position:sticky;top:0;z-index:100;background:rgba(255,255,255,0.95);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-bottom:3px solid #dc2626;box-shadow:0 4px 6px -1px rgba(0,0,0,0.1),0 2px 4px -2px rgba(0,0,0,0.1)}' +
    '.header-container,.site-nav__bar{max-width:80rem;margin-left:auto;margin-right:auto;display:flex;align-items:center;justify-content:space-between;padding-left:1rem;padding-right:1rem}' +
    '@media(min-width:640px){.header-container,.site-nav__bar{padding-left:1.5rem;padding-right:1.5rem}}' +
    '@media(min-width:1024px){.header-container,.site-nav__bar{padding-left:2rem;padding-right:2rem}}' +
    '.brand,.site-nav__brand{display:flex;align-items:center;gap:.75rem;min-width:0;text-decoration:none}' +
    '.brand img,.site-nav__brand img{width:2.25rem;height:2.25rem;flex-shrink:0;border-radius:9999px;object-fit:cover;border:2px solid #dc2626;box-shadow:0 1px 2px 0 rgba(0,0,0,0.05)}' +
    '@media(min-width:640px){.brand img,.site-nav__brand img{width:2.75rem;height:2.75rem}}' +
    '.brand-text{min-width:0}' +
    '.brand-title{font-family:Archivo,system-ui,-apple-system,sans-serif;font-size:1rem;font-weight:700;letter-spacing:-0.025em;color:#dc2626;line-height:1.25;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '@media(min-width:390px){.brand-title{font-size:1.125rem}}' +
    '@media(min-width:640px){.brand-title{font-size:1.25rem}}' +
    '@media(min-width:1280px){.brand-title{font-size:1.5rem}}' +
    '.brand-tagline{font-size:10px;color:#6b7280;font-weight:500;margin:0}' +
    '@media(min-width:640px){.brand-tagline{font-size:0.75rem}}' +
    '.site-nav__desktop{display:none;align-items:center}' +
    '@media(min-width:1024px){.site-nav__desktop{display:flex}}' +
    '.site-nav__links{display:flex;align-items:center;gap:1.25rem;list-style:none;margin:0;padding:0;font-size:0.875rem;font-weight:500}' +
    '@media(min-width:1280px){.site-nav__links{font-size:1rem}}' +
    '.nav-link{padding-top:0.25rem;padding-bottom:0.25rem;color:#374151;border-bottom:2px solid transparent;transition:color .15s}' +
    '.nav-link:hover{color:#dc2626}' +
    '.site-nav__social{display:flex;align-items:center;gap:0.75rem;padding-left:1rem;border-left:1px solid #e5e7eb;margin-left:0.75rem}' +
    '#mobile-menu-btn,.hamburger-menu,.site-nav__toggle{display:flex;align-items:center;justify-content:center;color:#374151;padding:0.5rem;border-radius:0.75rem;border:1px solid #e5e7eb;background:transparent;cursor:pointer}' +
    '@media(min-width:1024px){#mobile-menu-btn,.hamburger-menu,.site-nav__toggle{display:none}}' +
    '#mobile-menu{display:none}' +
    'main#main-content,.flex-grow{flex-grow:1}' +
    '#top.hero{position:relative;min-height:22rem;padding-top:3rem;padding-bottom:3rem;display:flex;align-items:center;color:#fff;background-color:#1b2a4a;background-image:linear-gradient(rgba(3,7,11,.62),rgba(3,7,11,.62)),url(' + BANNER_IMAGE.desktop + ');background-size:cover;background-position:center}' +
    '@media(min-width:768px) and (max-width:1439px){#top.hero{background-image:linear-gradient(rgba(3,7,11,.62),rgba(3,7,11,.62)),url(' + BANNER_IMAGE.tablet + ')}}' +
    '@media(max-width:767px){#top.hero{background-image:linear-gradient(rgba(3,7,11,.62),rgba(3,7,11,.62)),url(' + BANNER_IMAGE.mobile + ')}}' +
    '@media(min-width:768px){#top.hero{padding-top:5rem;padding-bottom:5rem}}' +
    '#top.hero .max-w-5xl{max-width:64rem;margin-left:auto;margin-right:auto;padding-left:1.5rem;padding-right:1.5rem;text-align:center;position:relative;z-index:10;min-height:20rem}' +
    '.ambient-glow-hero{position:relative;overflow:hidden;min-height:18rem;background-color:#1b2a4a;background-image:linear-gradient(to right,#101b31 0%,#1b2a4a 50%,#020617 100%);color:#fff}' +
    '.ambient-glow-hero h1,#top.hero h1{color:#fff}' +
    '#top.hero .bg-red-600\\/30{background-color:rgba(220,38,38,0.3)}' +
    '#top.hero .border-red-500\\/50{border-color:rgba(239,68,68,0.5)}' +
    '#top.hero .text-red-100{color:#fee2e2}' +
    '#top.hero .text-red-300{color:#fca5a5}' +
    '.hero-title{font-family:Archivo,system-ui,-apple-system,sans-serif;font-weight:800;max-width:22ch;margin-inline:auto;font-size:clamp(2.25rem,6.2vw + 0.5rem,3.9rem);line-height:1.04;text-wrap:balance;letter-spacing:-0.025em;color:#fff;margin-bottom:1rem;background:0 0;-webkit-text-fill-color:#fff;-webkit-text-stroke:none;text-shadow:none}' +
    'header#top.hero h1.hero-title{background:0 0;-webkit-text-fill-color:#fff;color:#fff;-webkit-text-stroke:none;text-shadow:none}' +
    '.hero-insured{display:inline-flex;align-items:center;justify-content:center;gap:0.375rem;font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;color:#6ee7b7;margin-bottom:1rem}' +
    '@media(min-width:640px){.hero-insured{font-size:0.875rem}}' +
    '.hero-locale{font-size:1rem;font-weight:600;color:#e2e8f0;margin-bottom:1.5rem;max-width:48rem;margin-inline:auto;letter-spacing:0.025em}' +
    '@media(min-width:640px){.hero-locale{font-size:1.125rem}}' +
    '@media(min-width:768px){.hero-locale{font-size:1.25rem}}' +
    '.hero-trust{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:0.65rem;margin-top:2rem;color:#fff;font-size:0.8125rem;font-weight:700;min-height:2.5rem}' +
    '.hero-trust-item{display:inline-flex;align-items:center;gap:0.5rem;padding:0.6rem 0.85rem;border:1px solid rgba(255,255,255,0.2);border-radius:9999px;background:rgba(27,42,74,0.85);box-shadow:0 8px 24px rgba(0,0,0,0.25);color:inherit;text-decoration:none}' +
    '.hero-trust-item i{font-size:0.875rem}' +
    '.text-emerald-400{color:#34d399}.text-emerald-300{color:#6ee7b7}' +
    '.hidden{display:none}.relative{position:relative}.absolute{position:absolute}.sticky{position:sticky}.top-0{top:0}.z-50{z-index:50}.z-10{z-index:10}' +
    '.flex{display:flex}.inline-flex{display:inline-flex}.grid{display:grid}.items-center{align-items:center}.justify-between{justify-content:space-between}.justify-center{justify-content:center}.flex-shrink-0{flex-shrink:0}.flex-wrap{flex-wrap:wrap}' +
    '.mx-auto{margin-left:auto;margin-right:auto}.w-full{width:100%}.max-w-7xl{max-width:80rem}.max-w-5xl{max-width:64rem}.max-w-3xl{max-width:48rem}.min-w-0{min-width:0}.overflow-hidden{overflow:hidden}' +
    '.px-4{padding-left:1rem;padding-right:1rem}.px-6{padding-left:1.5rem;padding-right:1.5rem}.py-3{padding-top:.75rem;padding-bottom:.75rem}.py-12{padding-top:3rem;padding-bottom:3rem}.p-2{padding:.5rem}.p-4{padding:1rem}' +
    '.gap-1\\.5{gap:.375rem}.gap-2{gap:.5rem}.gap-3{gap:.75rem}.gap-4{gap:1rem}.gap-5{gap:1.25rem}.gap-6{gap:1.5rem}' +
    '.mb-4{margin-bottom:1rem}.mb-6{margin-bottom:1.5rem}.mt-8{margin-top:2rem}' +
    '.text-white{color:#fff}.text-gray-900{color:#111827}.text-gray-700{color:#374151}.text-gray-500{color:#6b7280}.text-red-600{color:#dc2626}.bg-white{background:#fff}.bg-gray-50{background:#f9fafb}' +
    '.font-medium{font-weight:500}.font-semibold{font-weight:600}.font-bold{font-weight:700}.font-extrabold{font-weight:800}.text-center{text-align:center}.tracking-tight{letter-spacing:-0.025em}.tracking-wide{letter-spacing:0.025em}.tracking-widest{letter-spacing:0.1em}.uppercase{text-transform:uppercase}' +
    '.rounded-xl{border-radius:0.75rem}.rounded-full{border-radius:9999px}.object-cover{object-fit:cover}.shadow-sm{box-shadow:0 1px 2px 0 rgba(0,0,0,0.05)}.shadow-md{box-shadow:0 4px 6px -1px rgba(0,0,0,0.1),0 2px 4px -2px rgba(0,0,0,0.1)}' +
    '@media(min-width:640px){.sm\\:px-6{padding-left:1.5rem;padding-right:1.5rem}.sm\\:h-11{height:2.75rem}.sm\\:w-11{width:2.75rem}.sm\\:text-sm{font-size:0.875rem}.sm\\:text-lg{font-size:1.125rem}.sm\\:text-xl{font-size:1.25rem}}' +
    '@media(min-width:768px){.md\\:py-20{padding-top:5rem;padding-bottom:5rem}.md\\:text-xl{font-size:1.25rem}}' +
    '@media(min-width:1024px){.lg\\:flex{display:flex}.lg\\:hidden{display:none}.lg\\:px-8{padding-left:2rem;padding-right:2rem}}' +
    '</style>';
  // Matches both the quoted form this script writes (`id="aaa-critical-
  // palette"`) and the minified unquoted form (`id=aaa-critical-palette`)
  // that committed copies of the pages carry, so re-runs never stack a
  // second block alongside an already-minified one.
  //
  // Removing a whole <style> block in a single pass can leave partial markup
  // that re-forms a new `<style` token out of adjacent text (CodeQL:
  // "incomplete multi-character sanitization"), so the replacement repeats
  // until the string stops changing.
  let previous;
  do {
    previous = html;
    html = html.replace(/[ \t]*<style\s+id=["']?aaa-critical-palette["']?>[\s\S]*?<\/style>\r?\n?/gi, '');
  } while (html !== previous);
  html = html.replace(
    /(<link\s+rel=["']?preload["']?\s+as=["']?image["']?\s+href=["']?(?:\/\.netlify\/images\?url=\/icon\.jpg|\/images\/icon-96\.webp)["']?[^>]*>\r?\n)/i,
    `$1${CRITICAL_PALETTE}\n`,
  );

  // The forms no longer use reCAPTCHA (spam is handled by honeypot fields and
  // Netlify's built-in filtering), so strip the old script-deferral shim from
  // any page that still carries a copy.
  html = html.replace(/[ \t]*<script>[^<]*__aaaRecaptchaDeferrer[^<]*<\/script>\r?\n/gi, '');
  // The lookbehind matters: without it this pattern also matches the icons
  // link *inside* the <noscript> fallback it is meant to write, replacing the
  // fallback's contents with a second async block and leaving the surrounding
  // <noscript> wrapped around it. One pass over a page whose head had drifted
  // was enough to nest the block inside its own fallback.
  html = html.replace(
    /(?<!<noscript>)[ \t]*<link\s+rel="(?:stylesheet|preload)"\s+href="\/css\/icons\.css(?:\?v=[^"]*)?"[^>]*>\r?\n?(?:[ \t]*<noscript><link\s+rel="stylesheet"\s+href="\/css\/icons\.css(?:\?v=[^"]*)?"><\/noscript>\r?\n?)?/gi,
    `${canActivateDeferredStyles ? ASYNC_ICONS_CSS : `    <link rel="stylesheet" href="${ICONS_CSS}">`}\n`,
  );
  /*
   * site-theme.css loads async via the preload swap.
   *
   * It carries the @font-face rules for the self-hosted brand fonts, the icon
   * glyph box reservations that keep the async icons.css from re-flowing the
   * nav and hero rows, and the component skins the first paint depends on.
   *
   * It is render-blocking, and so is tailwind.css below. A prior pass shipped
   * both as `media="print" data-deferred-style` links that the deferred
   * page-boot.js flipped to `media="all"`, on the theory that the inline
   * #aaa-critical-palette block could carry the first frame. It cannot: the
   * inline block is a few hundred bytes of palette and header geometry, while
   * the real layout of every section below the hero lives in these two files.
   * Deferring them meant every navigation painted once in
   * critical-palette-only form and then repainted fully styled a moment later,
   * and because browsers hold the previous page's pixels until the incoming
   * page paints, that read as the *old* page lingering and a half-styled frame
   * flashing before the real one -- the "ghost page" between renders. It also
   * left the page permanently half-styled whenever page-boot.js was blocked,
   * cached oddly, or slow, since nothing else ever flips the media attribute.
   *
   * Blocking costs one round trip on a cold first visit and nothing after
   * that: both files are `immutable, max-age=31536000` (see netlify.toml) and
   * both sit in the service worker's precache. That is the right trade for a
   * single clean paint per navigation and no layout shift.
   *
   * icons.css stays deferred on purpose -- it is decorative, and the inline
   * block already reserves every glyph's box, so its arrival cannot shift
   * layout.
   *
   * This is idempotent and stamp-agnostic: any prior form (a plain render-
   * blocking link, an async preload swap, a media="print" pair, or a
   * <noscript> twin) is normalised to one current blocking link.
   */
  const ASYNC_SITE_THEME_CSS =
    `    <link rel="stylesheet" href="${SITE_THEME_CSS}" media="print" onload="this.media='all'" data-deferred-style>\n` +
    `    <noscript><link rel="stylesheet" href="${SITE_THEME_CSS}"></noscript>`;

  const ASYNC_TAILWIND_CSS =
    `    <link rel="stylesheet" href="${TAILWIND_CSS}" media="print" onload="this.media='all'" data-deferred-style>\n` +
    `    <noscript><link rel="stylesheet" href="${TAILWIND_CSS}"></noscript>`;

  html = html.replace(
    /(?<!<noscript>)[ \t]*<link\s+rel=["']?(?:stylesheet|preload)["']?\s+href=["']?\/css\/site-theme\.css(?:\?v=[^"'>]*)?["']?[^>]*>\r?\n?(?:[ \t]*<noscript><link\s+rel=["']?stylesheet["']?\s+href=["']?\/css\/site-theme\.css(?:\?v=[^"'>]*)?["']?[^>]*><\/noscript>\r?\n?)?/gi,
    `${canActivateDeferredStyles ? ASYNC_SITE_THEME_CSS : `    <link rel="stylesheet" href="${SITE_THEME_CSS}">`}\n`,
  );

  html = html.replace(
    /(?<!<noscript>)[ \t]*<link\s+rel=["']?(?:stylesheet|preload)["']?\s+href=["']?\/css\/tailwind\.css(?:\?v=[^"'>]*)?["']?[^>]*>\r?\n?(?:[ \t]*<noscript><link\s+rel=["']?stylesheet["']?\s+href=["']?\/css\/tailwind\.css(?:\?v=[^"'>]*)?["']?[^>]*><\/noscript>\r?\n?)?/gi,
    `${canActivateDeferredStyles ? ASYNC_TAILWIND_CSS : `    <link rel="stylesheet" href="${TAILWIND_CSS}">`}\n`,
  );

  /*
   * The inline critical block is dead weight now: every rule in it is restated
   * by Tailwind's preflight and by the `@layer base` rules in
   * scripts/tailwind-input.css, both of which sit later in the cascade and
   * already won. Its `html { font-family: "Roboto" }` in particular has never
   * applied -- preflight's own `html { font-family: ui-sans-serif ... }` comes
   * after it, and the Roboto that visitors actually see comes from the `body`
   * rule in tailwind-input.css.
   */
  html = html.replace(/[ \t]*<style id="critical-above-the-fold">[\s\S]*?<\/style>\r?\n?/gi, '');

  html = html.replace(/src="\/js\/([^"?]+\.js)(?:\?v=[^"]*)?"/gi, (match, fileName) => {
    const version = SCRIPT_VERSIONS.get(fileName);
    return version ? `src="/js/${fileName}?v=${version}"` : match;
  });

  /*
   * Fold the per-page inline scripts into the one deferred module.
   *
   * Every page used to carry three inline blocks: a service-worker
   * registration and a gtag.js bootstrap at the end of <body>, plus the promo
   * bar's dismiss handler nested inside its <aside>. Together that is ~2.4kB
   * of JavaScript parsed on the main thread during HTML parsing, repeated in
   * every one of the 90 documents and re-downloaded on every navigation
   * because HTML is served network-first. scripts/js/page-boot.js is the same three behaviours in one
   * `defer` script that is cached immutable for a year, so it parses after the
   * document instead of interrupting it and is fetched once per visitor rather
   * than once per page view. The gtag bootstrap keeps its interaction/idle gate
   * (see scripts/js/page-boot.js) -- deferring the block does not start loading
   * googletagmanager.com any earlier.
   *
   * The strips are anchored on markers unique to each block and stop at the
   * first `</script>`, so no neighbouring inline script can be swallowed. The
   * banner's prepaint hide guard is deliberately not matched: it has to run
   * during parsing or a dismissed banner flashes before the deferred module
   * gets a chance to hide it.
   */
  const INLINE_BLOCK = (marker) =>
    new RegExp(`[ \\t]*<script>(?:(?!<\\/script>)[\\s\\S])*?${marker}(?:(?!<\\/script>)[\\s\\S])*?<\\/script>\\r?\\n?`, 'gi');

  html = html.replace(INLINE_BLOCK('navigator\\.serviceWorker\\.register'), '');
  html = html.replace(INLINE_BLOCK('G-VRMCPNEQC3'), '');
  html = html.replace(INLINE_BLOCK("is-dismissing"), '');

  /*
   * The promo bar's styles moved out of the banner markup and into
   * scripts/tailwind-input.css, which ships in the render-blocking
   * tailwind.css. The inline copy was 1.5kB repeated in 88 documents for rules
   * the browser already had by the time it reached the banner. Matching only
   * attribute-free <style> tags keeps the #aaa-critical-palette block above
   * out of range.
   */
  html = html.replace(
    /[ \t]*<style>(?:(?!<\/style>)[\s\S])*?\.new-customer-banner\{(?:(?!<\/style>)[\s\S])*?<\/style>\r?\n?/gi,
    '',
  );

  // One tag, inserted ahead of site.js and only when the page does not already
  // carry it, so repeat builds never stack a second copy. offline.html has no
  // site.js and gets nothing -- it is a cache fallback, not a tracked page.
  if (!/src=["']?\/js\/page-boot\.js/i.test(html)) {
    html = html.replace(
      /([ \t]*)<script\s+src=["']?\/js\/site\.js(?:\?v=[^"'\s>]*)?["']?(\s+defer)?><\/script>/i,
      `$1<script src="/js/page-boot.js?v=${ASSET_VERSION}" defer></script>\n$&`,
    );
  }

  return html;
}

// 1. Update Navigation on key static pages
for (const { path, active, removeSectionNav, promoBanner = true, promoCtaHref } of STATIC_NAV_PAGES) {
  const fullPath = join(ROOT, path);
  let content = readFileSync(fullPath, 'utf8');

  // The top bar is matched as a single unit: the skip link (which getUnifiedNav
  // also emits, so leaving it unmatched would duplicate it on every run), the
  // bar itself, and any orphaned drawer tail. That tail -- stray `pt-2`/`pt-3`
  // <div>s plus an unbalanced `</div></nav>` left behind by an earlier revision
  // of the drawer -- is not inert: the parser closes the <nav> at the first
  // `</nav>`, so those <div>s become body-level siblings and render as loose
  // buttons and icons between the bar and the page content.
  const ORPHAN_DRAWER_TAIL =
    '(?:(?:\\s*<div class="pt-[23] border-t border-gray-100(?:[^<]|<(?!\\/div>))*<\\/div>)+\\s*<\\/div>\\s*<\\/nav>)?';
  // getUnifiedNav emits the new-customer promo bar above the header and used to
  // emit a seasonal offer bar below it. Both have to be part of the match for
  // the same reason the skip link is: replacing only the <header> would leave a
  // previous build's banner in place and stack a second one beside it. The ids
  // may be quoted (`id="seasonal-banner"`) or unquoted (`id=seasonal-banner`)
  // depending on whether the source file has been through the minifier, so both
  // forms are matched, and one or more stale banners of either kind are consumed
  // so duplicates never accumulate across builds.
  const NEW_CUSTOMER_BANNER_HEAD = '(?:\\s*<aside[^>]*id=(?:"new-customer-banner"|new-customer-banner)[\\s\\S]*?<\\/aside>)*';
  const SEASONAL_BANNER_TAIL = '(?:\\s*<aside[^>]*id=(?:"seasonal-banner"|seasonal-banner)[\\s\\S]*?<\\/aside>)*';
  const mainNavRegex = new RegExp(
    // Optional leading whitespace + skip-link: getUnifiedNav emits its own
    // skip-link, so an existing one has to be consumed or every build
    // duplicates it.
    '\\s*(?:<a[^>]*class="[^"]*skip-link[^"]*"[^>]*>[\\s\\S]*?<\\/a>\\s*)?' +
      NEW_CUSTOMER_BANNER_HEAD +
      '\\s*' +
      '(?:<header[^>]*id="site-header"[\\s\\S]*?<\\/header>' +
      '|<header[^>]*class="[^"]*site-header[^"]*"[\\s\\S]*?<\\/header>' +
      '|<header[^>]*class="sticky top-0 z-50 bg-white[\\s\\S]*?<\\/header>' +
      '|<nav[^>]*id="site-nav"[\\s\\S]*?<\\/nav>' + ORPHAN_DRAWER_TAIL + ')' +
      SEASONAL_BANNER_TAIL
  );

  if (mainNavRegex.test(content)) {
    const [matched] = content.match(mainNavRegex);
    if (/<\/nav>[\s\S]*<\/nav>/.test(matched)) {
      console.log(`  Removed orphaned drawer markup after the nav in ${path}`);
    }
    const unifiedNavHtml = getUnifiedNav(active, { promoBanner, promoCtaHref });
    content = content.replace(mainNavRegex, unifiedNavHtml);
  } else {
    console.warn(`Main nav regex did not match in ${path}`);
  }

  if (removeSectionNav) {
    const sectionNavRegex = /\s*<nav\s+id="section-nav"[\s\S]*?<\/nav>/;
    content = content.replace(sectionNavRegex, '');
  }

  writeFileSync(fullPath, content, 'utf8');
  console.log(`Updated navigation in ${path}`);
}

// 2. Optimize Font & Asset links across ALL HTML files in public/
function getAllHtmlFiles(dir) {
  let results = [];
  const list = readdirSync(dir);
  for (const file of list) {
    const filePath = join(dir, file);
    const stat = statSync(filePath);
    if (stat && stat.isDirectory()) {
      results = results.concat(getAllHtmlFiles(filePath));
    } else if (file.endsWith('.html')) {
      results.push(filePath);
    }
  }
  return results;
}

const allHtmlFiles = getAllHtmlFiles(join(ROOT, 'public'));
let optimizedCount = 0;

for (const filePath of allHtmlFiles) {
  let content = readFileSync(filePath, 'utf8');
  const updated = optimizeFontsAndAssets(content);
  if (updated !== content) {
    writeFileSync(filePath, updated, 'utf8');
    optimizedCount++;
  }
}

console.log(`Optimized font & asset loading in ${optimizedCount} HTML file(s).`);
