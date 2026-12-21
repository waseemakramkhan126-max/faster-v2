/* ==========================================================================
   install-prompt.js — Faster App (v17)
   - Install popup (Android/iPhone/Desktop, sab browsers)
   - One-tap Notification permission prompt
   - Service Worker phone sync
   - Supabase install tracking
   - Back-button chain fix for Notification / Link cold-open (Android & iOS)
   ========================================================================== */
(function () {
  'use strict';

  var CONFIG = {
    showOncePerSession: true,
    showDelayMs: 1800,
    sessionKey: 'faster_install_prompt_dismissed',
    notifLaterKey: 'faster_notif_prompt_later',
    manifestUrl: 'manifest.json',
    serviceWorkerUrl: './service-worker.js?v=17',
    iconUrl: 'icon-192.png',

    SB_URL: 'https://hkabhikizdlbavfkualt.supabase.co',
    SB_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhrYWJoaWtpemRsYmF2Zmt1YWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0ODgyMjUsImV4cCI6MjA5MjA2NDIyNX0.iMlS6-M1aylW8K915LPYDHOg7qUxwu5GelH_CPHLP2U'
  };

  if (window.__fasterInstallPromptLoaded) return;
  window.__fasterInstallPromptLoaded = true;

  // ---------- Helpers ----------
  function isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches ||
      window.navigator.standalone === true
    );
  }
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream; }
  function isAndroid() { return /Android/i.test(navigator.userAgent); }
  function isInAppBrowser() { return /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger/i.test(navigator.userAgent || ''); }
  function isDesktopChromeLike() { return /Chrome|Chromium|Edg\//i.test(navigator.userAgent || '') && !isAndroid() && !isIOS(); }
  function isOAuthCallback() { return /[?&]code=/.test(location.search) || /access_token=/.test(location.hash); }
  function sessionDismissed() { try { return sessionStorage.getItem(CONFIG.sessionKey) === '1'; } catch (e) { return false; } }
  function markSessionDismissed() { try { sessionStorage.setItem(CONFIG.sessionKey, '1'); } catch (e) {} }

  function getMyPhone() {
    try {
      return (
        (localStorage.getItem('faster_phone') || '').trim() ||
        (localStorage.getItem('rider_phone') || '').trim() ||
        (localStorage.getItem('customer_phone') || '').trim() ||
        (localStorage.getItem('user_phone') || '').trim() ||
        ''
      );
    } catch (e) { return ''; }
  }
  function getCustomerId() {
    try {
      return (localStorage.getItem('faster_customer_id') || localStorage.getItem('customer_id') || '').trim();
    } catch (e) { return ''; }
  }

    // ---------- SUPABASE TRACKING (Duplicate-proof, localStorage backed) ----------
  var _lastTrack = {};

  function getTrackKey(eventType) {
    var uid = getCustomerId() || getMyPhone() || 'guest';
    return 'faster_tracked_' + eventType + '_' + uid;
  }

  function trackInstallEvent(eventType) {
    try {
      var uidKey = getTrackKey(eventType);

      // install aur prompt_shown sirf ek baar track karo per customer
      if (eventType === 'install' || eventType === 'prompt_shown') {
        if (localStorage.getItem(uidKey) === '1') {
          return; // Pehle hi track ho chuka hai
        }
      }

      var key = eventType + ':' + (isStandalone() ? 'standalone' : 'browser');
      if (_lastTrack[key]) return;
      _lastTrack[key] = true;

      var platform = isStandalone() ? 'standalone' : (isIOS() ? 'ios' : isAndroid() ? 'android' : 'desktop');
      var body = {
        user_phone: getMyPhone() || null,
        customer_id: getCustomerId() || null,
        event_type: eventType,
        platform: platform,
        user_agent: (navigator.userAgent || '').slice(0, 250)
      };

      fetch(CONFIG.SB_URL + '/rest/v1/app_install_events', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': CONFIG.SB_KEY,
          'Authorization': 'Bearer ' + CONFIG.SB_KEY,
          'Prefer': 'return=minimal'
        },
        body: JSON.stringify(body)
      }).then(function (r) {
        if (!r.ok) {
          console.warn('[install-track] failed:', r.status);
        } else {
          console.log('[install-track]', eventType, platform);
          // Success par localStorage me mark karo
          if (eventType === 'install' || eventType === 'prompt_shown') {
            localStorage.setItem(uidKey, '1');
          }
        }
      }).catch(function (e) { console.warn('[install-track] err:', e); });
    } catch (e) { console.warn('[install-track] exception:', e); }
  }

  // ---------- Ensure installability ----------
  function ensureManifestLink() {
    if (document.querySelector('link[rel="manifest"]')) return;
    var link = document.createElement('link');
    link.rel = 'manifest';
    link.href = CONFIG.manifestUrl;
    (document.head || document.documentElement).appendChild(link);
  }
  function ensureServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.getRegistration('./')
      .then(function (reg) { if (!reg) return navigator.serviceWorker.register(CONFIG.serviceWorkerUrl); })
      .catch(function () {});
  }

  // ---------- Uninstall detection ----------
  function checkUninstallStatus() {
    try {
      var wasInstalled = localStorage.getItem('faster_pwa_installed') === '1';
      if (isStandalone()) {
        localStorage.setItem('faster_pwa_installed', '1');
        trackInstallEvent('install');
        return;
      }
      if (!wasInstalled) return;
      if (navigator.getInstalledRelatedApps) {
                navigator.getInstalledRelatedApps().then(function (apps) {
          if (!apps || apps.length === 0) {
            // Confirm uninstall ho gaya
            trackInstallEvent('uninstall');
            localStorage.removeItem('faster_pwa_installed');
            // Reset install/prompt flags taaki dobara install par naya event track ho
            try {
              var uid = getCustomerId() || getMyPhone() || 'guest';
              localStorage.removeItem('faster_tracked_install_' + uid);
              localStorage.removeItem('faster_tracked_prompt_shown_' + uid);
            } catch (e) {}
          }
        }).catch(function () {});
      }
    } catch (e) {}
  }

  // ---------- State ----------
  var deferredPrompt = null;
  var popupVisible = false;
  var installed = false;
  var uiBuilt = false;
  var overlay = null;
  var installInProgress = false;
  var prevOverflow = '';

  var notifPromptActive = false;
  var notifUiBuilt = false;
  var notifOverlay = null;
  var notifDoneCb = null;
  var prevNotifOverflow = '';
  var installPromptPending = false;
  var promptsFlowStarted = false;

  if (isStandalone()) { installed = true; }
  else if (navigator.getInstalledRelatedApps) {
    navigator.getInstalledRelatedApps().then(function (apps) {
      if (apps && apps.length > 0) { installed = true; hidePopup(); }
    }).catch(function () {});
  }

  ensureManifestLink();
  ensureServiceWorker();
  checkUninstallStatus();

  // ---------- Push module loader ----------
  function ensurePushModule(cb) {
    if (window.FasterPush) { cb && cb(true); return; }
    var existing = document.querySelector('script[data-faster-fcm]');
    if (existing) {
      existing.addEventListener('load', function () { cb && cb(!!window.FasterPush); }, { once: true });
      return;
    }
    var s = document.createElement('script');
    s.src = './fcm-init.js?v=12';
    s.setAttribute('data-faster-fcm', '1');
    s.onload = function () { cb && cb(!!window.FasterPush); };
    s.onerror = function () { cb && cb(false); };
    document.head.appendChild(s);
  }

  // ---------- Notification prompt UI ----------
  function injectNotifStyles() {
    if (document.getElementById('faster-notif-style')) return;
    var style = document.createElement('style');
    style.id = 'faster-notif-style';
    style.textContent = `
      #faster-notif-overlay { position: fixed; inset: 0; z-index: 2147483002; background: rgba(15,23,42,.55); display: flex; align-items: flex-end; justify-content: center; -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
      @media (min-width: 640px) { #faster-notif-overlay { align-items: center; } #faster-notif-card { border-radius: 24px; margin: 16px; } }
      #faster-notif-card { width: 100%; max-width: 440px; background: #fff; color: #0f172a; border-radius: 24px 24px 0 0; padding: 24px 20px calc(20px + env(safe-area-inset-bottom, 0px)); box-shadow: 0 -8px 30px rgba(0,0,0,.18); text-align: center; }
      #faster-notif-bell { width: 58px; height: 58px; border-radius: 50%; background: #E0F4F9; color: #2CA9C9; display: flex; align-items: center; justify-content: center; font-size: 24px; margin: 0 auto 12px; }
      #faster-notif-title { font-size: 19px; font-weight: 800; margin: 0 0 6px; }
      #faster-notif-sub { font-size: 13.5px; line-height: 1.5; color: #475569; margin: 0 0 20px; }
      #faster-notif-allow { width: 100%; border: 0; border-radius: 14px; padding: 14px; background: #2CA9C9; color: #fff; font-size: 15px; font-weight: 800; cursor: pointer; }
      #faster-notif-later { background: transparent; border: 0; color: #64748b; font-size: 12.5px; font-weight: 700; padding: 10px; margin-top: 6px; cursor: pointer; }
    `;
    document.head.appendChild(style);
  }

  function buildNotifUI() {
    if (notifUiBuilt) return;
    notifUiBuilt = true;
    injectNotifStyles();
    notifOverlay = document.createElement('div');
    notifOverlay.id = 'faster-notif-overlay';
    notifOverlay.setAttribute('role', 'dialog');
    notifOverlay.setAttribute('aria-modal', 'true');
        notifOverlay.innerHTML = `
      <div id="faster-notif-card">
        <div id="faster-notif-bell">🔔</div>
        <h2 id="faster-notif-title">🔔 Stay Updated</h2>
        <p id="faster-notif-sub">
          Get instant order updates and important messages.<br><br>
          If your rider has questions about your order items, they’ll message you in the app.<br><br>
          🔒 Your privacy is always protected.
        </p>
        <button id="faster-notif-allow" type="button">Allow</button>
        <button id="faster-notif-later" type="button">Not Now</button>
      </div>
    `;
    document.body.appendChild(notifOverlay);

    var allowBtn = notifOverlay.querySelector('#faster-notif-allow');
    var laterBtn = notifOverlay.querySelector('#faster-notif-later');

    allowBtn.addEventListener('click', function () {
      allowBtn.disabled = true;
      allowBtn.textContent = 'Enabling...';

      if (typeof Notification === 'undefined' || !Notification.requestPermission) {
        finishNotifPrompt();
        return;
      }

      Notification.requestPermission().then(function (perm) {
        finishNotifPrompt();
        if (perm === 'granted') {
          ensurePushModule(function () {
            if (window.FasterPush && window.FasterPush.init) window.FasterPush.init(false);
          });
        }
      }).catch(function () {
        finishNotifPrompt();
      });
    });

    laterBtn.addEventListener('click', function () {
      try { sessionStorage.setItem(CONFIG.notifLaterKey, '1'); } catch (e) {}
      finishNotifPrompt();
    });
  }

  function showNotifPrompt(doneCb) {
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', function () { showNotifPrompt(doneCb); }, { once: true });
      return;
    }
    buildNotifUI();
    notifDoneCb = doneCb;
    notifPromptActive = true;
    prevNotifOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    notifOverlay.style.display = 'flex';
  }

  function finishNotifPrompt() {
    notifPromptActive = false;
    if (notifOverlay) {
      notifOverlay.style.display = 'none';
      if (notifOverlay.parentNode) notifOverlay.parentNode.removeChild(notifOverlay);
    }
    notifOverlay = null;
    notifUiBuilt = false;
    document.documentElement.style.overflow = prevNotifOverflow;
    var cb = notifDoneCb;
    notifDoneCb = null;
    if (cb) cb();
  }

  function maybeShowNotificationPrompt(done) {
    var finished = false;
    function finishOnce() {
      if (finished) return;
      finished = true;
      if (done) done();
    }

    try {
      if (!getCustomerId() && !getMyPhone()) { finishOnce(); return; }
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        finishOnce(); return;
      }

      // iPhone browser tab me Web Push nahi hota — pehle install karna hoga
      if (isIOS() && !isStandalone()) { finishOnce(); return; }

      if (Notification.permission === 'granted') {
        ensurePushModule(function () {
          if (window.FasterPush && window.FasterPush.init) window.FasterPush.init(false);
        });
        finishOnce();
        return;
      }

      if (Notification.permission === 'denied') { finishOnce(); return; }

      try {
        if (sessionStorage.getItem(CONFIG.notifLaterKey) === '1') { finishOnce(); return; }
      } catch (e) {}

      showNotifPrompt(finishOnce);
    } catch (e) {
      finishOnce();
    }
  }

  // ---------- Install popup UI ----------
  function injectStyles() {
    if (document.getElementById('faster-install-style')) return;
    var style = document.createElement('style');
    style.id = 'faster-install-style';
    style.textContent = `
      #faster-install-overlay { position: fixed; inset: 0; z-index: 2147483001; background: rgba(15,23,42,.58); display: flex; align-items: flex-end; justify-content: center; -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
      @media (min-width: 640px) { #faster-install-overlay { align-items: center; } #faster-install-card { border-radius: 24px; margin: 16px; } }
      #faster-install-card { width: 100%; max-width: 440px; background: #fff; color: #0f172a; border-radius: 24px 24px 0 0; padding: 24px 20px calc(20px + env(safe-area-inset-bottom, 0px)); box-shadow: 0 -8px 30px rgba(0,0,0,.18); text-align: center; }
      #faster-install-icon { width: 64px; height: 64px; border-radius: 16px; object-fit: cover; margin: 0 auto 12px; display: block; box-shadow: 0 6px 16px rgba(20,80,140,.25); }
      #faster-install-title { font-size: 19px; font-weight: 800; margin: 0 0 6px; }
      #faster-install-subtitle { font-size: 13.5px; line-height: 1.5; color: #475569; margin: 0 0 20px; }
      #faster-install-actions { display: flex; gap: 10px; }
      #faster-install-actions button { flex: 1; border: 0; border-radius: 14px; padding: 13px 12px; font-size: 14.5px; font-weight: 800; cursor: pointer; }
      #faster-install-deny { background: #f1f5f9; color: #475569; }
      #faster-install-accept { background: #14508C; color: #fff; }
      #faster-install-close { margin-top: 12px; background: transparent; border: 0; color: #64748b; font-size: 13px; font-weight: 700; padding: 8px 12px; cursor: pointer; }
      #faster-install-instructions { text-align: left; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px; margin: 0 0 16px; font-size: 13px; line-height: 1.55; color: #334155; }
    `;
    document.head.appendChild(style);
  }

  function buildUI() {
    if (uiBuilt) return;
    uiBuilt = true;
    injectStyles();
    overlay = document.createElement('div');
    overlay.id = 'faster-install-overlay';
    overlay.innerHTML = `
      <div id="faster-install-card">
        <img id="faster-install-icon" src="${CONFIG.iconUrl}" alt="Faster App" onerror="this.style.display='none'">
        <h2 id="faster-install-title">Install Faster App</h2>
        <p id="faster-install-subtitle">Install the app for faster ordering, order updates and notifications. It works like a normal app and opens from your home screen.</p>
        <div id="faster-install-actions">
          <button id="faster-install-deny" type="button">Deny</button>
          <button id="faster-install-accept" type="button">Install</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector('#faster-install-deny').addEventListener('click', function () { markSessionDismissed(); hidePopup(); });
    overlay.querySelector('#faster-install-accept').addEventListener('click', onInstallClick);
  }

  function showPopup() {
    if (installed || popupVisible || notifPromptActive) return;
    if (CONFIG.showOncePerSession && sessionDismissed()) return;
    if (!document.body) { document.addEventListener('DOMContentLoaded', showPopup, { once: true }); return; }
    buildUI();
    popupVisible = true;
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    overlay.style.display = 'flex';
  }

  function hidePopup() {
    if (!overlay) return;
    popupVisible = false;
    overlay.style.display = 'none';
    document.documentElement.style.overflow = prevOverflow;
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    uiBuilt = false;
  }

  function onInstallClick() {
    if (installInProgress) return;
    installInProgress = true;
    try {
      if (deferredPrompt) {
        var p = deferredPrompt; deferredPrompt = null;
        p.prompt();
        p.userChoice.then(function () {
          markSessionDismissed(); hidePopup(); installInProgress = false;
        }).catch(function () { showInstructions(); installInProgress = false; });
      } else {
        showInstructions(); installInProgress = false;
      }
    } catch (e) { showInstructions(); installInProgress = false; }
  }

  function showInstructions() {
    buildUI();
    var card = overlay.querySelector('#faster-install-card');
    if (!card) return;
    var html = '';
    if (isIOS()) {
      html = `<h2 id="faster-install-title">Install on iPhone / iPad</h2><div id="faster-install-instructions"><b>1.</b> Safari me kholo<br><b>2.</b> Neeche <b>Share</b> button dabao<br><b>3.</b> <b>Add to Home Screen</b> par tap karo<br><b>4.</b> <b>Add</b> dabao</div><button id="faster-install-close" type="button">Got it</button>`;
    } else if (isInAppBrowser()) {
      html = `<h2 id="faster-install-title">Open in your browser</h2><div id="faster-install-instructions"><b>1.</b> Upar menu (⋮) dabao<br><b>2.</b> Open in Chrome/Safari choose karo<br><b>3.</b> Phir browser menu se install karo</div><button id="faster-install-close" type="button">Got it</button>`;
    } else if (isAndroid()) {
      html = `<h2 id="faster-install-title">Install on Android</h2><div id="faster-install-instructions"><b>1.</b> Chrome menu (⋮) dabao<br><b>2.</b> <b>Install app</b> ya <b>Add to Home screen</b> choose karo<br><b>3.</b> Confirm karo</div><button id="faster-install-close" type="button">Got it</button>`;
    } else {
      html = `<h2 id="faster-install-title">Install Faster App</h2><div id="faster-install-instructions">Browser menu (⋮) se <b>Install Faster</b> ya <b>Add to Home Screen</b> choose karo.</div><button id="faster-install-close" type="button">Got it</button>`;
    }
    card.innerHTML = html;
    var closeBtn = card.querySelector('#faster-install-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { markSessionDismissed(); hidePopup(); });
  }

  function schedulePopup() {
    if (installed) return;
    if (notifPromptActive) { installPromptPending = true; return; }
    if (CONFIG.showOncePerSession && sessionDismissed()) return;
    if (isOAuthCallback()) return;
    setTimeout(function () {
      if (!installed && !popupVisible && !notifPromptActive) showPopup();
    }, CONFIG.showDelayMs);
  }

  function startPromptsFlow() {
    if (promptsFlowStarted) return;
    promptsFlowStarted = true;

    maybeShowNotificationPrompt(function () {
      if (installPromptPending && deferredPrompt && !installed && !popupVisible && !(CONFIG.showOncePerSession && sessionDismissed())) {
        installPromptPending = false;
        showPopup();
        return;
      }
      if (!(CONFIG.showOncePerSession && sessionDismissed())) {
        schedulePopup();
      }
    });
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    trackInstallEvent('prompt_shown');
    if (notifPromptActive) {
      installPromptPending = true;
      return;
    }
    if (!popupVisible && !installed && !(CONFIG.showOncePerSession && sessionDismissed())) {
      showPopup();
    }
  });

  window.addEventListener('appinstalled', function () {
    installed = true;
    localStorage.setItem('faster_pwa_installed', '1');
    trackInstallEvent('install');
    hidePopup();
    markSessionDismissed();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startPromptsFlow);
  } else {
    startPromptsFlow();
  }

  // ---------- Service Worker phone sync ----------
  function sendPhoneToSW() {
    var phone = getMyPhone();
    if (!phone) return;
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then(function (reg) {
      var target = reg.active || navigator.serviceWorker.controller;
      if (target) target.postMessage({ type: 'SET_PHONE', phone: phone });
    }).catch(function () {});
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', sendPhoneToSW);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sendPhoneToSW);
  } else {
    sendPhoneToSW();
  }
  setInterval(sendPhoneToSW, 30000);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') sendPhoneToSW();
  });

  // =====================================================================
  // Back-Button Chain Fix (Android & iPhone, Notification + Link cold-open)
  // order-chat.html  -> active-orders.html -> home.html -> app closed
  // csr-chat.html    -> home.html -> app closed
  // chat-room.html   -> contacts.html -> home.html -> app closed
  // =====================================================================
  (function setupPwaBackChain() {
    var path = (window.location.pathname || '').toLowerCase();
    var params = new URLSearchParams(window.location.search || '');
    var fromNotif = params.get('fromNotif') === '1';
    var coldChain = params.get('coldChain') === '1';
    var redirectTo = params.get('redirectTo') || '';

    function getCleanUrl() {
      var p = new URLSearchParams(window.location.search || '');
      p.delete('fromNotif');
      p.delete('redirectTo');
      p.delete('coldChain');
      var qs = p.toString();
      return window.location.pathname + (qs ? '?' + qs : '') + (window.location.hash || '');
    }

    function interceptHeaderBack() {
      if (window.__fasterHeaderBackDone) return;
      window.__fasterHeaderBackDone = true;
      document.addEventListener('click', function (e) {
        var el = e.target.closest('.fa-arrow-left, .fa-chevron-left, .fa-angle-left');
        if (!el) return;
        e.preventDefault();
        e.stopPropagation();
        window.history.back();
      }, true);
    }

    var backMap = {
      'order-chat.html': './active-orders.html',
      'active-orders.html': './home.html',
      'csr-chat.html': './home.html',
      'chat-room.html': './contacts.html',
      'contacts.html': './home.html'
    };

    var matchedKey = null;
    for (var k in backMap) {
      if (path.indexOf(k) !== -1) { matchedKey = k; break; }
    }

    if (redirectTo) {
      try {
        var dest = decodeURIComponent(redirectTo);
        if (!/[?&]fromNotif=1/.test(dest)) {
          dest += (dest.indexOf('?') === -1 ? '?' : '&') + 'fromNotif=1';
        }
        window.history.replaceState(null, '', getCleanUrl());
        window.location.href = dest;
      } catch (e) {}
      return;
    }

    if (!matchedKey) {
      if ((fromNotif || coldChain) && window.history.replaceState) {
        try { window.history.replaceState(null, '', getCleanUrl()); } catch (e) {}
      }
      return;
    }

    var ref = (document.referrer || '').toLowerCase();
    var isColdOpen = coldChain || !ref || window.history.length <= 1;

    // Link open (browser tab) aur Notification cold open dono par apply karo
    if (!fromNotif && !isColdOpen) return;

    var targetBack = backMap[matchedKey];

    // In-app navigation from notification when PWA already open
    if (fromNotif && !isColdOpen) {
      try { window.history.replaceState(null, '', getCleanUrl()); } catch (e) {}

      var targetParentName = targetBack.replace('./', '').toLowerCase();
      if (ref.indexOf(targetParentName) !== -1) {
        interceptHeaderBack();
        return;
      }

      if (matchedKey === 'order-chat.html' && ref.indexOf('active-orders.html') === -1) {
        window.location.replace('./active-orders.html?fromNotif=1&redirectTo=' + encodeURIComponent(getCleanUrl()));
        return;
      }
      if (matchedKey === 'chat-room.html' && ref.indexOf('contacts.html') === -1) {
        window.location.replace('./contacts.html?fromNotif=1&redirectTo=' + encodeURIComponent(getCleanUrl()));
        return;
      }
      if (matchedKey === 'csr-chat.html' && ref.indexOf('home.html') === -1) {
        window.location.replace('./home.html?fromNotif=1&redirectTo=' + encodeURIComponent(getCleanUrl()));
        return;
      }
      if ((matchedKey === 'active-orders.html' || matchedKey === 'contacts.html') && ref.indexOf('home.html') === -1) {
        window.location.replace('./home.html?fromNotif=1&redirectTo=' + encodeURIComponent(getCleanUrl()));
        return;
      }

      interceptHeaderBack();
      return;
    }

    // Cold open (Notification ya direct Link) — back guard lagao
    try {
      window.history.replaceState({ __fasterBackTarget: targetBack }, '', getCleanUrl());
      window.history.pushState({ __fasterGuard: true }, '', getCleanUrl());

      window.addEventListener('popstate', function onPop(ev) {
        if (ev.state && ev.state.__fasterBackTarget) {
          var nextUrl = ev.state.__fasterBackTarget;
          window.removeEventListener('popstate', onPop);
          var sep = nextUrl.indexOf('?') === -1 ? '?' : '&';
          window.location.replace(nextUrl + sep + 'fromNotif=1&coldChain=1');
        }
      });

      interceptHeaderBack();
      console.log('[PWA-BACK-FIX] Cold-open guard active. Target:', targetBack);
    } catch (e) {
      console.warn('[PWA-BACK-FIX] Guard failed:', e);
    }
  })();

})();
