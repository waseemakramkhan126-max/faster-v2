// =========================================================
// fcm-init.js - Faster Push Notification Setup (v17)
// =========================================================
(function () {
  'use strict';

  const firebaseConfig = {
    apiKey: "AIzaSyDYPlg6nM02i2eJnztb-CxptAe7KeH9-Ng",
    authDomain: "studio-5291940585-6ed7f.firebaseapp.com",
    projectId: "studio-5291940585-6ed7f",
    storageBucket: "studio-5291940585-6ed7f.firebasestorage.app",
    messagingSenderId: "238685932805",
    appId: "1:238685932805:web:fda3ff5d054909d483bb6c"
  };

  const VAPID_KEY = "BHwX2M_srnqnPXiRCn4eYqZ59Nipih665V2E2sJEBgEtYiDyHesfYUvk-RQLib60gU8X-AyAmzO6jYIXNUNnbCE";

  const SB_URL = "https://hkabhikizdlbavfkualt.supabase.co";
  const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhrYWJoaWtpemRsYmF2Zmt1YWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0ODgyMjUsImV4cCI6MjA5MjA2NDIyNX0.iMlS6-M1aylW8K915LPYDHOg7qUxwu5GelH_CPHLP2U";

  let initialized = false;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  function getSupabaseClient() {
    try {
      if (typeof _supabase !== 'undefined' && _supabase) return _supabase;
      if (window.supabase && typeof window.supabase.createClient === 'function') {
        window.__fasterFcmSb = window.__fasterFcmSb || window.supabase.createClient(SB_URL, SB_KEY);
        return window.__fasterFcmSb;
      }
    } catch (e) {}
    return null;
  }

  async function saveFcmTokenToSupabase(customerId, token) {
    try {
      const client = getSupabaseClient();
      if (!client) return;
      await client.from('customers').update({ fcm_token: token }).eq('customer_id', customerId);
    } catch (err) {
      console.error('FCM token save nahi hua:', err);
    }
  }

  async function initPushNotifications(forceRequest = false) {
    const customerId = localStorage.getItem('faster_customer_id');
    if (!customerId) return false;

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      console.warn('Yeh browser push notifications support nahi karta.');
      return false;
    }

    // Permission pehle se granted ho to silent init
    if (Notification.permission !== 'granted') {
      if (!forceRequest) return false;
      try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') return false;
      } catch (e) {
        return false;
      }
    }

    if (initialized) return true;
    initialized = true;

    try {
      if (!window.firebase) {
        await loadScript('https://www.gstatic.com/firebasejs/10.7.0/firebase-app-compat.js');
        await loadScript('https://www.gstatic.com/firebasejs/10.7.0/firebase-messaging-compat.js');
      }

      if (!firebase.apps || !firebase.apps.length) {
        firebase.initializeApp(firebaseConfig);
      }

      const messaging = firebase.messaging();
      const registration = await navigator.serviceWorker.ready;
      const token = await messaging.getToken({
        vapidKey: VAPID_KEY,
        serviceWorkerRegistration: registration
      });

      if (token) {
        await saveFcmTokenToSupabase(customerId, token);
      }

      messaging.onMessage((payload) => {
  const data = payload?.data || {};
  if (String(data.type || '').toLowerCase() === 'heartbeat' || String(data.silent || '') === '1') {
    return; // heartbeat par koi sound/notification nahi
  }
  const sound = document.getElementById('notifSound');
  if (sound) { sound.currentTime = 0; sound.play().catch(() => {}); }
});

      return true;
    } catch (err) {
      initialized = false;
      console.error('Push notification setup fail:', err);
      return false;
    }
  }

  window.FasterPush = {
    init: initPushNotifications,
    requestAndInit: function () { return initPushNotifications(true); },
    isSupported: function () {
      return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
    }
  };

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  onReady(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./service-worker.js?v=17')
        .catch(err => console.error('Service worker register nahi hua:', err));
    }

    // Agar pehle se permission granted hai to token silently refresh karo
    if ('Notification' in window && Notification.permission === 'granted') {
      initPushNotifications(false);
    }
  });

})();
