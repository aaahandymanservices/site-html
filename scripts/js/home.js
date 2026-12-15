/*
 * Behaviour for the home page, in the order the sections appear.
 *
 * These six blocks used to sit inline in public/index.html, spread through the
 * body between the sections they drive. An inline <script> is parser-blocking
 * wherever it sits, so each one stopped the HTML parse to compile and run --
 * including the 8kB `servicesData` literal below -- before the browser could
 * carry on building the page. None of them need to run that early: every one
 * only looks up elements and attaches listeners, and the handlers that pages
 * reach through `onclick` attributes are all published on `window`, so
 * nothing can call them before this file has run.
 *
 * Loaded with `defer` now, so it is fetched in parallel with the parse and
 * runs once the DOM is complete. It is also minified and cached for a year,
 * which the inline copies never were.
 */

/* ---- Pricing hub: tab switching ---- */
(function () {
  (function() {
      var buttons = document.querySelectorAll('.pricing-tab-btn');
      var panels = {
          'tab-btn-time': document.getElementById('time-packages'),
          'tab-btn-themed': document.getElementById('themed-packages'),
          'tab-btn-flat': document.getElementById('flat-rates')
      };

      window.aaaActivateTab = function(btnId) {
          buttons.forEach(function(btn) {
              var isTarget = btn.id === btnId;
              btn.setAttribute('aria-selected', isTarget ? 'true' : 'false');
              btn.tabIndex = isTarget ? 0 : -1;
              if (isTarget) {
                  btn.className = 'pricing-tab-btn px-5 py-3 rounded-xl font-bold text-sm sm:text-base transition bg-red-600 text-white shadow-md flex items-center gap-2';
              } else {
                  btn.className = 'pricing-tab-btn px-5 py-3 rounded-xl font-bold text-sm sm:text-base transition bg-transparent text-gray-700 hover:text-gray-900 hover:bg-gray-200/60 flex items-center gap-2';
              }
          });
          Object.keys(panels).forEach(function(id) {
              if (panels[id]) {
                  if (id === btnId) {
                      panels[id].classList.remove('hidden');
                      panels[id].hidden = false;
                  } else {
                      panels[id].classList.add('hidden');
                      panels[id].hidden = true;
                  }
              }
          });
      };

      buttons.forEach(function(btn) {
          btn.addEventListener('click', function() {
              window.aaaActivateTab(btn.id);
          });
          btn.addEventListener('keydown', function(event) {
              var current = Array.prototype.indexOf.call(buttons, btn);
              var next = current;
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % buttons.length;
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + buttons.length) % buttons.length;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = buttons.length - 1;
              else return;
              event.preventDefault();
              window.aaaActivateTab(buttons[next].id);
              buttons[next].focus();
          });
      });

      // Activate tab based on URL anchor if present
      function checkHash() {
          var hash = window.location.hash;
          if (hash === '#themed-packages') {
              window.aaaActivateTab('tab-btn-themed');
          } else if (hash === '#flat-rates') {
              window.aaaActivateTab('tab-btn-flat');
          } else if (hash === '#time-packages' || hash === '#pricing-hub') {
              window.aaaActivateTab('tab-btn-time');
          }
      }
      window.addEventListener('hashchange', checkHash);
      checkHash();
      var selected = document.querySelector('.pricing-tab-btn[aria-selected="true"]');
      window.aaaActivateTab(selected ? selected.id : 'tab-btn-time');
  })();
})();

/* ---- Quote request form ---- */
(function () {
  (function () {
      var form = document.getElementById('quote-form');
      if (!form) return;

      var params = new URLSearchParams(window.location.search);
      var offer = params.get('offer');
      var offerCheckbox = document.getElementById('quote-first-service-certificate');
      if (offer === 'first-service' && offerCheckbox) {
          offerCheckbox.checked = true;
      }

      /*
       * The quote form takes photos, so it plays by the same rule as every
       * other uploader on the site: JPG, PNG, WebP or GIF, 10 MB each. See
       * scripts/js/photo-upload.js, which this page loads first.
       *
       * The post goes to Netlify Forms, which rejects the whole request over
       * 8 MB, and this input is `multiple` -- so the photos are resized to fit
       * before they are sent rather than the visitor being held to a smaller
       * number than the label promises.
       */
      var photoRule = window.AAAPhotoUpload;
      var UPLOAD_SAFE_BYTES = 1.4 * 1024 * 1024;
      var photoInput = document.getElementById('q-photos');

      var showQuoteError = function (message) {
          var box = document.getElementById('quote-error');
          if (!box) return;
          if (message) {
              box.textContent = message;
              box.classList.remove('hidden');
              box.setAttribute('role', 'alert');
          } else {
              box.textContent = '';
              box.classList.add('hidden');
          }
      };

      if (photoInput) {
          photoInput.addEventListener('change', function () {
              var label = form.querySelector('.quote-photo-label');
              var files = Array.prototype.slice.call(photoInput.files || []);

              // Report the first file that breaks the rule by name and clear
              // the selection: a browser file input is all-or-nothing, so
              // keeping the good ones would mean lying about what is attached.
              var rejections = files.map(photoRule.rejectionFor).filter(Boolean);
              if (rejections.length) {
                  photoInput.value = '';
                  showQuoteError(rejections[0]);
                  if (label) label.textContent = 'Add Photos (Optional)';
                  return;
              }

              showQuoteError('');
              var n = files.length;
              if (label) label.textContent = n ? (n + ' photo' + (n > 1 ? 's' : '') + ' attached ✓') : 'Add Photos (Optional)';
          });
      }

      form.addEventListener('submit', async function (e) {
          e.preventDefault();
          var error = document.getElementById('quote-error');
          if (error) error.classList.add('hidden');
          var btn = form.querySelector('button[type="submit"]');
          if (btn) { btn.disabled = true; btn.innerHTML = 'Sending…'; }

          var certificateBox = document.getElementById('quote-first-service-certificate');
          var claimedCertificate = Boolean(certificateBox && certificateBox.checked && !certificateBox.disabled);
          var emailField = form.querySelector('input[name="email"]');
          var nameField = form.querySelector('input[name="name"]');
          var email = emailField ? emailField.value : '';

          var body = new FormData(form);
          var chosen = Array.prototype.slice.call((photoInput && photoInput.files) || []);
          if (chosen.length) {
              try {
                  var prepared = [];
                  for (var i = 0; i < chosen.length; i++) {
                      prepared.push(await photoRule.prepare(chosen[i], UPLOAD_SAFE_BYTES));
                  }
                  // Drop the entries the input contributed before appending the
                  // resized copies, or the body would carry both.
                  body.delete('photos');
                  prepared.forEach(function (file) {
                      body.append('photos', file, file.name);
                  });
              } catch (prepError) {
                  if (btn) { btn.disabled = false; btn.innerHTML = 'Get My Estimate <i class="fas fa-arrow-right" aria-hidden="true"></i>'; }
                  showQuoteError(prepError instanceof Error ? prepError.message : 'One of your photos could not be prepared. Please try a different image.');
                  return;
              }
          }

          // File uploads: let the browser set the multipart Content-Type boundary.
          fetch('/', { method: 'POST', body: body })
              .then(function (res) {
                  if (!res.ok) throw new Error('Bad response');
                  // One certificate per customer. Email is optional on this
                  // form, and without one there is no identity to record the
                  // claim against, so it stays available in that case.
                  if (claimedCertificate && email && window.AAAGiftCertificate) {
                      window.AAAGiftCertificate.markRedeemed(email, {
                          name: nameField ? nameField.value : '',
                          source: 'quote_form'
                      });
                  }
                  form.classList.add('hidden');
                  var success = document.getElementById('quote-success');
                  if (success) success.classList.remove('hidden');
              })
              .catch(function () {
                  if (btn) { btn.disabled = false; btn.innerHTML = 'Get My Estimate <i class="fas fa-arrow-right" aria-hidden="true"></i>'; }
                  // Inline status banner keeps the visitor on the page and is
                  // reachable with the keyboard, where a native alert() is
                  // blocking and dismissable-only.
                  var errorMessage = 'Sorry — there was a problem sending your request. Please call <a class="font-bold text-red-700 hover:text-red-900" href="tel:+12483853432">(248) 385-3432</a> or email <a class="font-bold text-red-700 hover:text-red-900" href="mailto:contact@aaahandyman.services">contact@aaahandyman.services</a>.';
                  var error = document.getElementById('quote-error');
                  if (error) {
                      error.innerHTML = errorMessage;
                      error.classList.remove('hidden');
                      error.setAttribute('role', 'alert');
                      error.focus();
                  } else {
                      var fallback = document.createElement('p');
                      fallback.id = 'quote-error';
                      fallback.setAttribute('role', 'alert');
                      fallback.tabIndex = -1;
                      fallback.className = 'bg-red-50 border-2 border-red-300 text-red-800 rounded-2xl p-4 text-sm font-semibold';
                      fallback.innerHTML = errorMessage;
                      form.parentNode.insertBefore(fallback, form);
                      fallback.focus();
                  }
              });
      });
  })();
})();

/* ---- Mobile drawer close + smooth in-page anchors ---- */
(function () {

  const mobileMenu = document.getElementById('mobile-menu');
  const menuIcon = document.getElementById('menu-icon');
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
      anchor.addEventListener('click', function (e) {
          const targetId = this.getAttribute('href');
          if (targetId === '#') return;

          const targetElement = document.getElementById(targetId.substring(1));
          if (targetElement) {
              e.preventDefault();
              if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
                  mobileMenu.classList.add('hidden');
                  if (menuIcon) menuIcon.className = 'fas fa-bars';
              }
              const nav = document.querySelector('nav');
              const offset = nav ? nav.offsetHeight : 80;
              const elementPosition = targetElement.getBoundingClientRect().top;
              const offsetPosition = elementPosition + window.pageYOffset - offset;

              window.scrollTo({
                  top: offsetPosition,
                  behavior: 'smooth'
              });
              setTimeout(() => {
                  history.pushState(null, null, targetId);
              }, 500);
          }
      });
  });
})();

/* ---- Recent reviews strip ---- */
(function () {

  (function () {
      const section = document.getElementById('reviews');
      const list = document.getElementById('home-reviews-list');
      if (!section || !list) return;

      const escapeHTML = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({
          '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
      }[char]));

      const stars = (rating) => Array.from({ length: 5 }, (_, index) =>
          `<i class="${index < rating ? 'fas' : 'far'} fa-star" aria-hidden="true"></i>`
      ).join('');

      const badgeColors = {
          'Carpentry & Trim': 'bg-red-100 text-red-800',
          'Doors': 'bg-emerald-100 text-emerald-800',
          'Drywall': 'bg-neutral-100 text-neutral-800',
          'Painting': 'bg-pink-100 text-pink-800',
          'Electrical': 'bg-yellow-100 text-yellow-800',
          'Plumbing': 'bg-sky-100 text-sky-800',
          'Decks & Fences': 'bg-teal-100 text-teal-800',
          'Flooring': 'bg-violet-100 text-violet-800',
          'Maintenance': 'bg-orange-100 text-orange-800',
          'Other Service': 'bg-blue-100 text-blue-800'
      };

      const renderCard = (item) => {
          const badgeStyle = badgeColors[item.projectType] || 'bg-gray-100 text-gray-800';
          const name = escapeHTML(item.customerName || '');
          const initial = escapeHTML((item.customerName || '?').charAt(0));
          return `
              <article class="bg-white text-gray-900 rounded-3xl overflow-hidden shadow-xl flex flex-col">
                  <div class="relative bg-gray-50" style="aspect-ratio: 4 / 3; overflow: hidden;">
                      <img src="/.netlify/images?url=${encodeURIComponent(item.imageUrl)}&w=600&fm=avif&q=80" alt="${escapeHTML(item.imageAlt || (item.projectType + ' project by AAA Handyman Services LLC'))}" width="600" height="450" class="w-full h-full object-cover" loading="lazy" decoding="async">
                      <span class="absolute top-4 left-4 ${badgeStyle} text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded-full shadow-md">${escapeHTML(item.projectType || 'Service')}</span>
                  </div>
                  <div class="p-6 flex flex-col flex-grow">
                      <div class="text-red-600 text-lg flex gap-1 mb-3" role="img" aria-label="${escapeHTML(item.rating)} out of 5 stars">${stars(Number(item.rating) || 0)}</div>
                      <p class="text-gray-700 leading-relaxed italic flex-grow">"${escapeHTML(item.review || '')}"</p>
                      <div class="mt-5 pt-4 border-t border-gray-100 flex items-center gap-3">
                          <div class="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center font-bold text-sm uppercase">${initial}</div>
                          <div>
                              <strong class="text-gray-900 block text-sm">${name}</strong>
                              <span class="text-xs text-gray-600 flex items-center gap-1"><i class="fas fa-map-marker-alt text-red-500" aria-hidden="true"></i> ${escapeHTML(item.location || '')}</span>
                          </div>
                      </div>
                  </div>
              </article>`;
      };

      const loadReviews = () => fetch('/api/reviews')
          .then(response => response.ok ? response.json() : Promise.reject())
          .then(items => {
              if (!Array.isArray(items) || items.length === 0) return;
              list.innerHTML = items.slice(0, 3).map(renderCard).join('');
              section.classList.remove('hidden');
              if (window.location.hash) {
                  let targetEl = null;
                  try {
                      targetEl = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
                  } catch (error) {
                      targetEl = null;
                  }
                  if (targetEl) {
                      setTimeout(() => {
                          const rect = targetEl.getBoundingClientRect();
                          const scrollTop = window.scrollY || document.documentElement.scrollTop;
                          const offsetPosition = rect.top + scrollTop - 80; // Offset sticky nav height
                          window.scrollTo({
                              top: offsetPosition,
                              behavior: 'auto'
                          });
                      }, 50);
                  }
              }
          })
          .catch(() => undefined);

      /*
       * This section is hidden until the data lands and sits well below
       * the fold, but the fetch used to fire during HTML parse: a function
       * invocation -- cold start included -- competing with the hero image
       * for bandwidth inside the LCP window, to populate something nobody
       * can see yet. Waiting for load and then for an idle moment hands
       * that time back to the largest paint and changes nothing visible.
       *
       * A deep link is the exception. When the URL already points at a
       * review the cards have to exist before the scroll can land on
       * them, so that path still runs immediately.
       */
      if (window.location.hash) {
          loadReviews();
      } else {
          const whenIdle = () => {
              if ('requestIdleCallback' in window) {
                  requestIdleCallback(loadReviews, { timeout: 3000 });
              } else {
                  setTimeout(loadReviews, 1200);
              }
          };
        if (document.readyState === 'complete') whenIdle();
        else window.addEventListener('load', whenIdle, { once: true });
      }
  })();
})();

/* ---- Maintenance membership dialog ---- */
/*
 * A shared focus trap for the home page's <dialog> modals. Native
 * showModal() keeps browser focus inside a dialog while the user tabs, but
 * only in browsers that implement it -- and the two dialogs here also open
 * with a body-scroll lock that survives a fallback open path (setAttribute).
 * The trap keeps Tab cycling through the dialog's own focusable elements in
 * every browser and returns focus to the opener on close, so keyboard users
 * are never stranded behind the overlay.
 *
 * Defined at file scope so both the membership and quick-view dialog blocks
 * below can wire it to their modal.
 */
function trapDialogFocus(modal) {
    if (!modal) return;
    modal.addEventListener('keydown', function (event) {
      if (event.key !== 'Tab' || !modal.open) return;
      const focusables = Array.from(
        modal.querySelectorAll('a[href], button:not([disabled]), input:not([type="hidden"]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
}

(function () {
    const modal = document.getElementById('membership-modal');
    if (!modal) return;
    let membershipOpener = null;
    if (typeof modal.showModal !== 'function') return;
    const openers = document.querySelectorAll('[data-membership-open]');
    const closers = modal.querySelectorAll('[data-membership-close]');

    openers.forEach((btn) => btn.addEventListener('click', () => {
        membershipOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        modal.showModal();
        document.body.style.overflow = 'hidden';
    }));
    closers.forEach((btn) => btn.addEventListener('click', () => modal.close()));

    // Close when the backdrop (area outside the card) is clicked.
    modal.addEventListener('click', (event) => {
        if (event.target === modal) modal.close();
    });
    modal.addEventListener('close', () => {
        document.body.style.overflow = '';
        if (membershipOpener && membershipOpener.isConnected) membershipOpener.focus();
        membershipOpener = null;
    });
    trapDialogFocus(modal);
})();

/* ---- Service quick-view dialog: lazy loader ----
 *
 * The quick-view catalog (eight services' copy, prices, and bullet lists) is
 * only needed when a visitor taps one of the quick-view buttons below the
 * fold, so its behaviour lives in /js/home-quick-view.js and is fetched on
 * demand. Until it arrives a stub stands in for the inline onclick handlers:
 * the first tap injects the script (cached immutable for a year under the
 * same ?v= stamp as home.js, so a stamp bump in scripts/asset-version.mjs
 * reaches it too) and re-issues the call once it lands. The stub
 * is also replaced during idle time as a fallback, so keyboard users who
 * reach a button without a preceding click are covered too.
 */
/* Runs a callback on the visitor's first interaction (tap, key, scroll) or,
 * failing that, after `fallbackMs` of idle time following load. Shared by the
 * lazy loaders below so non-critical scripts stay out of the first seconds. */
window.AAAWhenEngaged = window.AAAWhenEngaged || function (callback, fallbackMs) {
    var done = false;
    var events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    function run() {
        if (done) return;
        done = true;
        events.forEach(function (name) { window.removeEventListener(name, run, true); });
        callback();
    }
    events.forEach(function (name) {
        window.addEventListener(name, run, { capture: true, passive: true });
    });
    function schedule() {
        setTimeout(function () {
            if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 3000 });
            else run();
        }, fallbackMs);
    }
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });
};

(function () {
    var quickViewLoaded = false;
    var quickViewPendingKey = null;

    function loadQuickView() {
        if (quickViewLoaded) return Promise.resolve();
        if (!loadQuickView.promise) {
            loadQuickView.promise = new Promise(function (resolve, reject) {
                var script = document.createElement('script');
                var homeScript = document.querySelector('script[src*="/js/home.js"]');
                var stamp = homeScript ? homeScript.getAttribute('src').split('?')[1] : '';
                script.src = '/js/home-quick-view.js' + (stamp ? '?' + stamp : '');
                script.onload = resolve;
                script.onerror = reject;
                document.head.appendChild(script);
            }).then(function () { quickViewLoaded = true; });
        }
        return loadQuickView.promise;
    }

    // The ?v= stamp is deliberately absent: the service worker keys its asset
    // cache on the URL with ?v= removed, and the loader's request must match
    // the precached name so a returning visitor gets the cached copy. The
    // real implementation (installed by home-quick-view.js) replaces this
    // stub, so the guard below only replays the tap while the stub is live.
    window.openServiceQuickView = function (key) {
        quickViewPendingKey = key;
        var stub = window.openServiceQuickView;
        loadQuickView().then(function () {
            if (quickViewPendingKey === key && window.openServiceQuickView === stub) return;
            if (quickViewPendingKey === key && typeof window.openServiceQuickView === 'function') {
                window.openServiceQuickView(key);
            }
        }).catch(function () {
            // Fall back to the matching service page rather than a dead button.
            window.location.href = '/services.html';
        });
    };

    // Fetched on the visitor's first interaction (a tap or keypress replays
    // through the stub above either way) or once the page has sat idle for a
    // while. A short fixed timer used to inject it inside the window a
    // page-speed audit measures, where its parse showed up as blocking time
    // without anyone having asked for the dialog.
    window.AAAWhenEngaged(loadQuickView, 12000);
})();

/* ---- Service-area ZIP checker + map chips: lazy loader ----
 *
 * The ZIP/city lookup, the zone chips that fly the embedded map, and their
 * city/zone tables sit in /js/service-areas-page.js. All of it is below the
 * fold and none of it runs until a visitor types a ZIP or taps a chip, so the
 * home page no longer parses that file up front with the other deferred
 * scripts -- it is injected here once the page has gone idle. /service-areas,
 * which needs it for its first paint of interactivity, still loads it with a
 * plain defer tag.
 */
(function () {
    var saLoaded = false;
    function loadServiceAreas() {
        if (saLoaded) return;
        saLoaded = true;
        var script = document.createElement('script');
        script.src = '/js/service-areas-page.js';
        script.async = true;
        document.head.appendChild(script);
    }
    // Loaded as soon as the checker scrolls near the viewport or the visitor
    // interacts, with a long idle fallback; never on a short fixed timer.
    var checker = document.getElementById('service-area-checker');
    if (checker && 'IntersectionObserver' in window) {
        var observer = new IntersectionObserver(function (entries) {
            if (entries.some(function (entry) { return entry.isIntersecting; })) {
                observer.disconnect();
                loadServiceAreas();
            }
        }, { rootMargin: '600px 0px' });
        observer.observe(checker);
    }
    window.AAAWhenEngaged(loadServiceAreas, 12000);
})();
