// =========================================================
// service-worker.js - Faster App (v16 - WhatsApp-like clean)
// =========================================================

const CACHE_NAME = 'faster-shell-v16';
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

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(SHELL_FILES).catch(err => {
        console.warn('Shell cache warn:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// ---- PUSH NOTIFICATION ----
self.addEventListener('push', (event) => {
  let payload = { title: 'Faster', body: 'Naya message aaya hai', url: './home.html' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      const fields = parsed.data || parsed;
      payload = { ...payload, ...fields };
    }
  } catch (e) {}
    // 🔥 Silent heartbeat guard: koi notification show na karo
  if (String(payload.type || '').toLowerCase() === 'heartbeat' || String(payload.silent || '') === '1') {
    console.log('SW: silent heartbeat received');
    return;
  }

  const msgType = payload.type || payload.mode || '';
  const replyableTypes = ['order_chat', 'chat_room', 'quick_reply', 'csr_chat'];
  const isReplyable = replyableTypes.includes(msgType);

  const orderId = payload.order_id || payload.conversation_id || null;

  const options = {
    body: payload.body,
    icon: './icon-192.png',       // Right side full-color Faster logo
    badge: './badge.png',         // Left gol box white transparent logo
    vibrate: [200, 100, 200],
    timestamp: Date.now(),        // Sorting/time WhatsApp style
    data: {
      url: payload.url || './home.html',
      orderId: orderId,
      conversationId: payload.conversation_id || payload.order_id || null,
      type: msgType,
      senderName: payload.sender_name || payload.title || 'Faster',
      toPhone: payload.to_phone || '',
      toCustomerId: payload.to_customer_id || ''
    },
    tag: 'faster-msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    renotify: true
  };

  // Sirf Reply button (WhatsApp jaisa single inline reply)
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

// ---- CLICK / REPLY ----
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const action = event.action;
  const replyText = (event.reply || '').trim();
  const notifData = event.notification.data || {};

  if (action === 'reply' && replyText && notifData.orderId) {
    event.waitUntil(sendQuickReply(notifData, replyText));
    return;
  }

  const targetUrl = notifData.url || './home.html';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(targetUrl.replace('./', '')) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});

async function sendQuickReply(notifData, replyText) {
  try {
    const SB_URL = 'https://hkabhikizdlbavfkualt.supabase.co';
    const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhrYWJoaWtpemRsYmF2Zmt1YWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0ODgyMjUsImV4cCI6MjA5MjA2NDIyNX0.iMlS6-M1aylW8K915LPYDHOg7qUxwu5GelH_CPHLP2U';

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

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SET_PHONE') {
    self.__myPhone = (event.data.phone || '').trim();
    console.log('SW: phone set to', self.__myPhone);
  }
});
