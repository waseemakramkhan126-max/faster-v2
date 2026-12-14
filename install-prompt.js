/* ==========================================================================
   install-prompt.js — Faster App Install Popup (ALL mobile browsers)
   --------------------------------------------------------------------------
   - Popup HAR mobile browser pe aata hai (Android, iPhone, Chrome, Safari,
     Firefox, Samsung Internet, in-app browsers).
   - "Install" button:
        * Chromium browsers → native install dialog (beforeinstallprompt)
        * iOS Safari / Firefox / in-app → manual step-by-step instructions
   - "Deny" sirf current session ke liye; naye visit pe popup wapas.
   - App installed (standalone) → popup kabhi nahi.
   ========================================================================== */
(function () {
  'use strict';

  var CONFIG = {
    showOncePerSession: true,       // true = ek session me ek baar
    showDelayMs: 1800,              // popup dikhne se pehle delay
    sessionKey: 'faster_install_prompt_dismissed',
    manifestUrl: 'manifest.json',
    serviceWorkerUrl: './service-worker.js?v=2',
    iconUrl: 'icon-192.png'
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
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  }
  function isAndroid() {
    return /Android/i.test(navigator.userAgent);
  }
  function isInAppBrowser() {
    return /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger/i.test(navigator.userAgent || '');
  }
  function isDesktopChromeLike() {
    return /Chrome|Chromium|Edg\//i.test(navigator.userAgent || '') && !isAndroid() && !isIOS();
  }
  function isOAuthCallback() {
    return /[?&]code=/.test(location.search) || /access_token=/.test(location.hash);
  }
  function sessionDismissed() {
    try { return sessionStorage.getItem(CONFIG.sessionKey) === '1'; } catch (e) { return false; }
  }
  function markSessionDismissed() {
    try { sessionStorage.setItem(CONFIG.sessionKey, '1'); } catch (e) {}
  }

  // ---------- Ensure installability (manifest + SW) ----------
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
      .then(function (reg) {
        if (!reg) return navigator.serviceWorker.register(CONFIG.serviceWorkerUrl);
      })
      .catch(function () {});
  }

  // ---------- State ----------
  var deferredPrompt = null;
  var popupVisible = false;
  var installed = false;
  var uiBuilt = false;
  var overlay = null;
  var installInProgress = false;
  var prevOverflow = '';

  // Already installed app se khula hai → kuch mat karo
  if (isStandalone()) { installed = true; return; }

  // Browser se pucho agar PWA already installed hai (Chrome Android)
  if (navigator.getInstalledRelatedApps) {
    navigator.getInstalledRelatedApps().then(function (apps) {
      if (apps && apps.length > 0) { installed = true; hidePopup(); }
    }).catch(function () {});
  }

  ensureManifestLink();
  ensureServiceWorker();

  if (CONFIG.showOncePerSession && sessionDismissed()) return;

  // ---------- Events ----------
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    if (!popupVisible && !installed) showPopup();
  });

  window.addEventListener('appinstalled', function () {
    installed = true;
    hidePopup();
    markSessionDismissed();
  });

  // ---------- Schedule popup (HAR mobile browser pe) ----------
  function schedulePopup() {
    if (installed) return;
    if (CONFIG.showOncePerSession && sessionDismissed()) return;
    if (isOAuthCallback()) return;

    setTimeout(function () {
      if (!installed && !popupVisible) showPopup();
    }, CONFIG.showDelayMs);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedulePopup);
  } else {
    schedulePopup();
  }

  // ---------- UI ----------
  function injectStyles() {
    if (document.getElementById('faster-install-style')) return;
    var style = document.createElement('style');
    style.id = 'faster-install-style';
    style.textContent = `
      #faster-install-overlay {
        position: fixed; inset: 0; z-index: 2147483000;
        background: rgba(15,23,42,.58);
        display: flex; align-items: flex-end; justify-content: center;
        -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
        animation: faster-install-fade .2s ease-out;
      }
      @keyframes faster-install-fade { from { opacity:0 } to { opacity:1 } }
      @keyframes faster-install-slide { from { transform: translateY(100%) } to { transform: translateY(0) } }
      @media (min-width: 640px) {
        #faster-install-overlay { align-items: center; }
        #faster-install-card { border-radius: 24px; margin: 16px; }
      }
      #faster-install-card {
        width: 100%; max-width: 440px; background: #fff; color: #0f172a;
        border-radius: 24px 24px 0 0;
        padding: 24px 20px calc(20px + env(safe-area-inset-bottom, 0px));
        box-shadow: 0 -8px 30px rgba(0,0,0,.18);
        animation: faster-install-slide .28s cubic-bezier(.22,1,.36,1);
        box-sizing: border-box; text-align: center;
      }
      #faster-install-icon {
        width: 64px; height: 64px; border-radius: 16px;
        object-fit: cover; margin: 0 auto 12px; display: block;
        box-shadow: 0 6px 16px rgba(20,80,140,.25);
      }
      #faster-install-title { font-size: 19px; font-weight: 800; margin: 0 0 6px; line-height: 1.25; }
      #faster-install-subtitle { font-size: 13.5px; line-height: 1.5; color: #475569; margin: 0 0 20px; }
      #faster-install-actions { display: flex; gap: 10px; }
      #faster-install-actions button {
        flex: 1; border: 0; border-radius: 14px; padding: 13px 12px;
        font-size: 14.5px; font-weight: 800; cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: transform .12s ease, opacity .12s ease;
      }
      #faster-install-actions button:active { transform: scale(.97); }
      #faster-install-deny { background: #f1f5f9; color: #475569; }
      #faster-install-accept { background: #14508C; color: #fff; }
      #faster-install-close {
        margin-top: 12px; background: transparent; border: 0; color: #64748b;
        font-size: 13px; font-weight: 700; padding: 8px 12px; cursor: pointer;
      }
      #faster-install-instructions {
        text-align: left; background: #f8fafc; border: 1px solid #e2e8f0;
        border-radius: 14px; padding: 14px; margin: 0 0 16px;
        font-size: 13px; line-height: 1.55; color: #334155;
      }
      #faster-install-instructions b { color: #0f172a; }
      @media (prefers-reduced-motion: reduce) {
        #faster-install-overlay, #faster-install-card { animation: none !important; }
      }
    `;
    document.head.appendChild(style);
  }

  function buildUI() {
    if (uiBuilt) return;
    uiBuilt = true;
    injectStyles();
    overlay = document.createElement('div');
    overlay.id = 'faster-install-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'faster-install-title');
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
    overlay.querySelector('#faster-install-deny').addEventListener('click', onDenyClick);
    overlay.querySelector('#faster-install-accept').addEventListener('click', onInstallClick);
  }

  function showPopup() {
    if (installed || popupVisible) return;
    if (CONFIG.showOncePerSession && sessionDismissed()) return;
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', showPopup, { once: true });
      return;
    }
    if (document.visibilityState === 'hidden') {
      document.addEventListener('visibilitychange', function onVisible() {
        if (document.visibilityState === 'visible') {
          document.removeEventListener('visibilitychange', onVisible);
          showPopup();
        }
      });
      return;
    }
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

  function onDenyClick() {
    markSessionDismissed();
    hidePopup();
  }

  async function onInstallClick() {
    if (installInProgress) return;
    installInProgress = true;
    try {
      if (deferredPrompt) {
        var promptEvent = deferredPrompt;
        deferredPrompt = null;
        try {
          promptEvent.prompt();
          var choice = await promptEvent.userChoice;
          markSessionDismissed();
          hidePopup();
        } catch (e) {
          showInstructions();
        }
        return;
      }
      showInstructions();
    } finally {
      installInProgress = false;
    }
  }

  function showInstructions() {
    buildUI();
    var card = overlay.querySelector('#faster-install-card');
    if (!card) return;
    var html = '';

    if (isIOS()) {
      html = `
        <h2 id="faster-install-title">Install on iPhone / iPad</h2>
        <div id="faster-install-instructions">
          <b>1.</b> Is page ko <b>Safari</b> me kholo (agar doosre browser me ho).<br>
          <b>2.</b> Neeche <b>Share</b> button (square with arrow) dabao.<br>
          <b>3.</b> Neeche scroll karke <b>Add to Home Screen</b> par tap karo.<br>
          <b>4.</b> <b>Add</b> dabao — Faster home screen par aa jayega.
        </div>
        <button id="faster-install-close" type="button">Got it</button>
      `;
    } else if (isInAppBrowser()) {
      html = `
        <h2 id="faster-install-title">Open in your browser</h2>
        <div id="faster-install-instructions">
          Abhi aap in-app browser (WhatsApp / Facebook / Instagram) me ho.<br>
          <b>1.</b> Upar <b>menu (⋮ ya ⋯)</b> dabao.<br>
          <b>2.</b> <b>Open in Chrome</b> (ya <b>Open in Safari</b>) choose karo.<br>
          <b>3.</b> Phir browser menu se app install karo.
        </div>
        <button id="faster-install-close" type="button">Got it</button>
      `;
    } else if (isAndroid()) {
      html = `
        <h2 id="faster-install-title">Install on Android</h2>
        <div id="faster-install-instructions">
          <b>1.</b> Chrome ke top-right <b>⋮ menu</b> par tap karo.<br>
          <b>2.</b> <b>Install app</b> ya <b>Add to Home screen</b> choose karo.<br>
          <b>3.</b> Confirm karo — Faster home screen par aa jayega.
        </div>
        <button id="faster-install-close" type="button">Got it</button>
      `;
    } else if (isDesktopChromeLike()) {
      html = `
        <h2 id="faster-install-title">Install on this computer</h2>
        <div id="faster-install-instructions">
          <b>1.</b> Address bar me <b>install icon</b> (monitor with down arrow) dhundo.<br>
          <b>2.</b> Ya browser menu (<b>⋮</b>) se <b>Install Faster</b> choose karo.<br>
          <b>3.</b> Confirm karo — Faster normal desktop app ki tarah khulega.
        </div>
        <button id="faster-install-close" type="button">Got it</button>
      `;
    } else {
      html = `
        <h2 id="faster-install-title">Install Faster App</h2>
        <div id="faster-install-instructions">
          Ye browser automatic install support nahi karta.<br>
          Is page ko <b>Chrome</b> (Android/desktop) ya <b>Safari</b> (iPhone/iPad) me kholo aur browser menu se <b>Add to Home Screen</b> karo.
        </div>
        <button id="faster-install-close" type="button">Got it</button>
      `;
    }
    card.innerHTML = html;
    var closeBtn = card.querySelector('#faster-install-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        markSessionDismissed();
        hidePopup();
      });
    }
  }
     // =====================================================================
  // STEP 2: Service worker ko phone bhejo (quick reply ke liye)
  // ---------------------------------------------------------------------
  // Service worker me localStorage nahi hota. Isliye page se phone
  // bhejna zaroori hai taaki jab notification me reply likha jaye to
  // SW ko pata ho kis phone se bhejna hai.
  //
  // Customer app: faster_phone (localStorage)
  // Rider app:    rider_phone (localStorage)
  // Dono keys try karo — jo mile wahi bhej do.
  // =====================================================================
  function getMyPhone() {
    try {
      return (
        (localStorage.getItem('faster_phone') || '').trim() ||
        (localStorage.getItem('rider_phone') || '').trim() ||
        ''
      );
    } catch (e) { return ''; }
  }

  function sendPhoneToSW() {
    var phone = getMyPhone();
    if (!phone) return;                    // login nahi hai to skip
    if (!('serviceWorker' in navigator)) return;

    navigator.serviceWorker.ready.then(function (reg) {
      var target = reg.active || navigator.serviceWorker.controller;
      if (target) {
        target.postMessage({ type: 'SET_PHONE', phone: phone });
      }
    }).catch(function () {});
  }

  // 1) Jab SW page ko control kare
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', sendPhoneToSW);
  }

  // 2) Page load pe (agar SW pehle se active hai)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sendPhoneToSW);
  } else {
    sendPhoneToSW();
  }

  // 3) Har 30 second me dobara bhejo (safety — agar SW restart hua to
  //    uska __myPhone variable reset ho jata hai)
  setInterval(sendPhoneToSW, 30000);

  // 4) Visibility change pe bhi bhejo (jab user app pe wapas aaye)
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') sendPhoneToSW();
  });
})();
