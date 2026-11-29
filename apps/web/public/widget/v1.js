/*!
 * Tanco Reserve booking widget loader v1
 *
 * <div id="tanco-reserve"></div>
 * <script src="https://book.example.com/widget/v1.js"
 *         data-tenant="bella-trattoria" data-pk="pk_..." data-target="#tanco-reserve" async></script>
 *
 * `data-public-key` is accepted as an alias of `data-pk`; without `data-target` the iframe is inserted
 * right after the script tag. Optional: `data-service="<service id>"` opens one service directly
 * (salons, clinics, classes, stays, rentals), `data-title` sets the iframe title.
 *
 * Creates an iframe to `${origin}/${tenant}[/s/${service}]?embed=1&pk=...` and resizes it when the
 * booking page posts {type:'tanco:resize', height}. When a booking completes the page posts
 * {type:'tanco:booking', status, reference}; the loader re-dispatches it on the mount element as a
 * bubbling `tanco:booking` CustomEvent (detail = {status, reference}) so the host site can react.
 * Messages are accepted only from the widget origin and only from the iframe this loader created.
 * The booking page only renders inside sites listed in the business's allowed origins (CSP frame-ancestors).
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script) {
    var all = document.querySelectorAll('script[src*="/widget/v1.js"][data-tenant]');
    script = all[all.length - 1];
  }
  if (!script || script.getAttribute('data-tanco-loaded')) return;
  script.setAttribute('data-tanco-loaded', '1');

  var tenant = script.getAttribute('data-tenant');
  var pk = script.getAttribute('data-pk') || script.getAttribute('data-public-key') || '';
  var targetSel = script.getAttribute('data-target');
  var service = script.getAttribute('data-service') || '';
  var title = script.getAttribute('data-title') || 'Book online';
  var minHeight = parseInt(script.getAttribute('data-min-height') || '560', 10);
  if (!tenant || !/^[a-z0-9-]{1,80}$/.test(tenant)) {
    if (window.console) console.error('[Tanco Reserve] data-tenant is missing or invalid');
    return;
  }
  if (service && !/^[A-Za-z0-9_-]{1,64}$/.test(service)) {
    if (window.console) console.error('[Tanco Reserve] data-service is invalid');
    service = '';
  }

  var origin;
  try {
    origin = new URL(script.src).origin;
  } catch {
    return;
  }

  var path = '/' + encodeURIComponent(tenant) + (service ? '/s/' + encodeURIComponent(service) : '');
  var src = origin + path + '?embed=1' + (pk ? '&pk=' + encodeURIComponent(pk) : '');
  var iframe = document.createElement('iframe');
  iframe.src = src;
  iframe.title = title;
  iframe.loading = 'lazy';
  iframe.setAttribute('allow', 'payment');
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  iframe.style.cssText =
    'display:block;width:100%;max-width:640px;margin:0 auto;border:0;border-radius:16px;' +
    'background:#fff;color-scheme:light;transition:height .15s ease;height:' + minHeight + 'px';

  var mount = targetSel ? document.querySelector(targetSel) : null;
  if (mount) mount.appendChild(iframe);
  else script.parentNode.insertBefore(iframe, script.nextSibling);

  window.addEventListener('message', function (event) {
    // Strict checks: right origin AND the exact iframe we created.
    if (event.origin !== origin) return;
    if (event.source !== iframe.contentWindow) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'tanco:booking') {
      var detail = { status: String(data.status || ''), reference: String(data.reference || '') };
      var ev;
      try {
        ev = new CustomEvent('tanco:booking', { bubbles: true, detail: detail });
      } catch {
        return;
      }
      iframe.dispatchEvent(ev);
      return;
    }
    if (data.type !== 'tanco:resize') return;
    var h = Number(data.height);
    if (!isFinite(h) || h <= 0) return;
    iframe.style.height = Math.min(Math.max(Math.ceil(h), 320), 4000) + 'px';
  });
})();
