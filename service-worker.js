// =========================================================
// service-worker.js - Faster App
// Kaam: (1) offline/fast loading ke liye basic caching
//       (2) push notifications receive + dikhana (app band ho tab bhi)
// =========================================================

const CACHE_NAME = 'faster-shell-v2';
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

// ---- Install: app-shell files cache karo ----
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(SHELL_FILES).catch(err => {
        console.warn('Kuch shell files cache nahi ho payi (theek hai, baaki kaam karega):', err);
      });
    })
  );
  self.skipWaiting();
});

// ---- Activate: purani cache versions saaf karo ----
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ---- Fetch: pehle network try karo, fail ho to cache se do (data hamesha fresh chahiye) ----
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// ---- PUSH NOTIFICATION receive karo (app band/background ho tab bhi yeh chalta hai) ----
self.addEventListener('push', (event) => {
  let payload = { title: 'Faster', body: 'Naya message aaya hai', url: './contacts.html' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      // FCM "data" message ka format: asal fields "data" ke andar nested hote hain
      const fields = parsed.data || parsed;
      payload = { ...payload, ...fields };
    }
  } catch (e) { /* plain text ho to default hi use karo */ }

  // ─── Reply action support ─────────────────────────
  const replyableTypes = ['order_chat', 'chat_room', 'quick_reply'];
  const msgType = payload.type || payload.mode || '';
  const isReplyable = replyableTypes.includes(msgType);
  const orderId = payload.order_id || payload.conversation_id || null;

  const options = {
    body: payload.body,
    icon: './icon-192.png',
    badge: './icon-192.png',
    vibrate: [200, 100, 200],
    data: {
      url: payload.url,
      orderId: orderId,
      type: msgType,
      senderName: payload.sender_name || payload.title || 'Faster'
    },
    tag: 'faster-message'
  };

  // Sirf chat notifications me reply box dikhao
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

// ---- Notification pe tap karne pe sahi page kholo, ya reply bhejo ----
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const action = event.action;
  const replyText = (event.reply || '').trim();
  const notifData = event.notification.data || {};
  const orderId = notifData.orderId;
  const msgType = notifData.type;

  // Case 1: Inline reply → server pe bhejo, app na kholo
  if (action === 'reply' && replyText && orderId) {
    event.waitUntil(sendQuickReply(orderId, msgType, replyText));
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

// ---- Quick reply ko Supabase edge function ko bhejo ----
async function sendQuickReply(orderId, msgType, replyText) {
  try {
    const SB_URL = 'https://hkabhikizdlbavfkualt.supabase.co';
    const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhrYWJoaWtpemRsYmF2Zmt1YWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0ODgyMjUsImV4cCI6MjA5MjA2NDIyNX0.iMlS6-M1aylW8K915LPYDHOg7qUxwu5GelH_CPHLP2U';

    // Service worker me localStorage nahi hota,
    // phone page se postMessage ke zariye aata hai (Change 1.4 + Step 5)
    const senderPhone = self.__myPhone || null;

    // Push subscription ka endpoint bhi bhejo (edge function fallback resolve kare)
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
        order_id: orderId,
        conversation_id: orderId,
        sender_phone: senderPhone,
        subscription_endpoint: endpoint,
        message: replyText,
        type: msgType
      })
    });
    console.log('Quick reply sent:', resp.status, await resp.text());
  } catch (e) {
    console.warn('Quick reply failed:', e);
  }
}

// ---- Page se phone set karne ka message receive karo ----
// (Service worker me localStorage nahi hota — isliye page se bhejte hain)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SET_PHONE') {
    self.__myPhone = (event.data.phone || '').trim();
    console.log('SW: phone set to', self.__myPhone);
  }
});
