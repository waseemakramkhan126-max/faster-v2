// =========================================================
// service-worker.js - Faster App
// Kaam: (1) offline/fast loading caching
//       (2) push notifications + inline quick reply (bina app khole)
// =========================================================

const CACHE_NAME = 'faster-shell-v5'; // v5 bump kiya taaki naya SW turant update ho
const SHELL_FILES = [
  './index.html',
  './home.html',
  './home.css',
  './home.js',
  './contacts.html',
  './contacts.css',
  './contacts.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

// ---- Install ----
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(SHELL_FILES).catch(err => {
        console.warn('Kuch shell files cache nahi ho payi:', err);
      });
    })
  );
  self.skipWaiting();
});

// ---- Activate ----
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ---- Fetch ----
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// ---- PUSH NOTIFICATION RECEIVE ----
self.addEventListener('push', (event) => {
  let payload = { title: 'Faster', body: 'Naya message aaya hai', url: './contacts.html' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      const fields = parsed.data || parsed;
      payload = { ...payload, ...fields };
    }
  } catch (e) {}

  const msgType = payload.type || payload.mode || '';
  const replyableTypes = ['order_chat', 'chat_room', 'quick_reply'];
  const isReplyable = replyableTypes.includes(msgType);

  const orderId = payload.order_id || payload.conversation_id || null;

    const options = {
    body: payload.body,
    icon: './icon-192.png',
    badge: './icon-192.png',
    vibrate: [200, 100, 200],
    data: {
      url: payload.url || './home.html',
      orderId: orderId,
      conversationId: payload.conversation_id || payload.order_id || null,
      type: msgType,
      senderName: payload.sender_name || payload.title || 'Faster',
      toPhone: payload.to_phone || '',
      toCustomerId: payload.to_customer_id || ''
    },
        // ✅ Har message ke liye UNIQUE tag → purane messages replace nahi honge
    tag: 'faster-msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    // ✅ Har naye notification pe bell/vibration
    renotify: true

  if (isReplyable) {
    options.actions = [
      {
        action: 'reply',
        type: 'text',
        title: 'Reply',
        placeholder: 'Type a reply...'
      }
    ];
  }

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

// ---- NOTIFICATION CLICK / REPLY ----
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const action = event.action;
  const replyText = (event.reply || '').trim();
  const notifData = event.notification.data || {};

  // Case 1: Inline Quick Reply
  if (action === 'reply' && replyText && notifData.orderId) {
    event.waitUntil(sendQuickReply(notifData, replyText));
    return;
  }

  // Case 2: Normal tap → app kholo
  const targetUrl = notifData.url || './contacts.html';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(targetUrl.replace('./', '')) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

// ---- QUICK REPLY KO EDGE FUNCTION KO BHEJO ----
async function sendQuickReply(notifData, replyText) {
  try {
    const SB_URL = 'https://hkabhikizdlbavfkualt.supabase.co';
    const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhrYWJoaWtpemRsYmF2Zmt1YWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0ODgyMjUsImV4cCI6MjA5MjA2NDIyNX0.iMlS6-M1aylW8K915LPYDHOg7qUxwu5GelH_CPHLP2U';

    // Push data me "to_phone" aaya hota hai (jo push receive karne wala hai, wahi reply bhej raha hai)
    // Fallback: page se sync kiya hua self.__myPhone
    const senderPhone = (notifData.toPhone || self.__myPhone || '').trim();

    let endpoint = null;
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) endpoint = sub.endpoint;
    } catch (_) {}

    const resp = await fetch(SB_URL + '/functions/v1/send-push-notification', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + SB_KEY,
        'apikey': SB_KEY
      },
      body: JSON.stringify({
        mode: 'quick_reply',
        order_id: notifData.orderId,
        conversation_id: notifData.conversationId || notifData.orderId,
        sender_phone: senderPhone,
        to_phone: senderPhone,
        to_customer_id: notifData.toCustomerId || null,
        subscription_endpoint: endpoint,
        message: replyText,
        type: notifData.type
      })
    });

    console.log('Quick reply sent:', resp.status, await resp.text());
  } catch (e) {
    console.warn('Quick reply failed:', e);
  }
}

// ---- PAGE SE PHONE SYNC RECEIVE KARO ----
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SET_PHONE') {
    self.__myPhone = (event.data.phone || '').trim();
    console.log('SW: phone set to', self.__myPhone);
  }
});
