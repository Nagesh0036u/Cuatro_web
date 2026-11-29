/* Google sign-in helper shared by every page that has a "Continue with Google" button (Job Seeker page, sign-in dialogs, employer login).
   Google shows its own account chooser (the accounts signed in on this device). The server gives each use a one-time nonce. */
(function () {
  'use strict';
  var CT = window.CT;
  var G = (CT.google = {});
  var scriptPromise = null;
  var handler = null;      // the current page's credential handler
  var last = null;         // { el, opts } of the last rendered button, so it can be re-armed with a fresh nonce

  function loadScript() {
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise(function (resolve, reject) {
      if (window.google && window.google.accounts && window.google.accounts.id) return resolve();
      var s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { scriptPromise = null; reject(new Error('Google could not be reached.')); };
      document.head.appendChild(s);
    });
    return scriptPromise;
  }

  /** Is Google sign-in set up on this site? (Never throws.) */
  G.enabled = function () {
    return CT.api('GET', '/api/auth/google-config').then(function (c) { return !!c.enabled; }, function () { return false; });
  };

  /**
   * Draws Google's button inside `el`. opts: { onCredential(credential) -> Promise, onError(message), text, width, theme }
   * Resolves true when the button is shown, false when Google sign-in is not available (not set up, blocked, offline).
   */
  G.render = function (el, opts) {
    opts = opts || {};
    last = { el: el, opts: opts };
    return CT.api('GET', '/api/auth/google-config').then(function (cfg) {
      if (!cfg.enabled || !cfg.nonce) return false;
      return loadScript().then(function () {
        handler = function (resp) {
          if (!resp || !resp.credential) return;
          Promise.resolve(opts.onCredential(resp.credential)).catch(function (err) {
            if (opts.onError) opts.onError(err && err.message ? err.message : 'Google sign-in failed. Please try again.');
            G.rearm(); // the one-time nonce was used up: get a fresh one for the next try
          });
        };
        window.google.accounts.id.initialize({ client_id: cfg.clientId, callback: function (r) { handler(r); }, nonce: cfg.nonce, auto_select: false, cancel_on_tap_outside: true, ux_mode: 'popup' });
        el.innerHTML = '';
        var width = Math.min(400, Math.max(240, opts.width || el.clientWidth || 320));
        window.google.accounts.id.renderButton(el, { type: 'standard', theme: opts.theme || 'filled_black', size: 'large', shape: 'pill', text: opts.text || 'continue_with', logo_alignment: 'left', width: width });
        return true;
      });
    }).catch(function () { return false; });
  };

  /** Draws the button again with a new nonce (called after every attempt that used the old one). */
  G.rearm = function () { if (last) return G.render(last.el, last.opts); return Promise.resolve(false); };
})();
