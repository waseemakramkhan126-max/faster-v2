console.log("🚀 Independent Order Chat Script Loaded Successfully!");
// =========================================================
// ORDER CHAT CORE - separate module; data stays in order_chats
// =========================================================
const SB_URL = "https://hkabhikizdlbavfkualt.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhrYWJoaWtpemRsYmF2Zmt1YWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0ODgyMjUsImV4cCI6MjA5MjA2NDIyNX0.iMlS6-M1aylW8K915LPYDHOg7qUxwu5GelH_CPHLP2U";
const _supabase = supabase.createClient(SB_URL, SB_KEY);

const myPhone = (localStorage.getItem('faster_phone') || '').trim();
const myId = myPhone; // order_chats uses sender_phone, not customer_id
const myName = localStorage.getItem('faster_name') || 'Me';
const urlParams = new URLSearchParams(window.location.search);
const orderId = urlParams.get('orderId');
const conversationId = orderId; // attachment modules use this stable per-order folder identifier

if (!orderId) {
    alert('Invalid order chat. Missing order ID.');
    history.back();
    throw new Error('Missing orderId');
}
if (!myPhone) {
    alert('Session expired. Please login again.');
    location.replace('index.html');
    throw new Error('Missing phone');
}

let otherPartyPhone = null;
let otherUserName = 'Rider';
let orderStatus = null;
let isTyping = false;
let typingTimeout = null;
let typingBroadcastChannel = null;
let realtimeChannel = null;
let messageContainer = document.getElementById('messagesContainer');
let page = 0;
const LIMIT = 30;
let isLoadingMore = false;
let hasMoreMessages = true;
let audioRecorder = null;
let isUploading = false;
let audioChunks = [];
let voiceTimerInterval = null;
let voiceSeconds = 0;
let lastDateLabel = null;

const headerName = document.getElementById('headerName');
const headerStatus = document.getElementById('headerStatus');
const headerAvatar = document.getElementById('headerAvatar');
const msgInput = document.getElementById('msgInput');
const sendBtn = document.getElementById('sendMsgBtn');
const typingIndicator = document.getElementById('typingIndicator');
const loadMoreLoader = document.getElementById('loadMoreLoader');
const sound = document.getElementById('notifSound');
const HEADER_CACHE_KEY = 'faster_order_chat_header_' + orderId;
const CHAT_CACHE_KEY = 'faster_order_chat_cache_' + orderId;
let cachedMessages = [];

function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
}

// Convert the order_chats database row to the same in-memory shape used by the chat UI.
function normalizeOrderChatRow(row) {
    if (!row) return row;
    return {
        ...row,
        conversation_id: row.order_id,
        sender_id: (row.sender_phone || '').trim(),
        content: row.message || '',
        read_at: row.status === 'seen' ? (row.updated_at || row.created_at || true) : null,
        type: ((row.type || 'text').toLowerCase() === 'audio' ? 'voice' : (row.type || 'text').toLowerCase())
    };
}

function toOrderChatPayload(message) {
    return {
        order_id: orderId,
        sender_phone: myPhone,
        receiver_phone: otherPartyPhone || null,
        message: message.content || '',
        type: message.type === 'audio' ? 'voice' : (message.type || 'text'),
        file_url: message.file_url || null,
        status: 'sent'
    };
}

function ring() {
    if (!sound) return;
    sound.currentTime = 0;
    sound.play().catch(() => {
        if (navigator.vibrate) navigator.vibrate([200, 80, 200]);
    });
}

function renderHeaderInfo(name, phone, avatarUrl) {
    otherUserName = name || 'Rider';
    headerName.textContent = otherUserName;
    if (phone) headerStatus.textContent = '+' + phone;
    if (avatarUrl) {
        const img = document.createElement('img');
        img.src = avatarUrl;
        img.alt = '';
        img.className = 'w-full h-full rounded-full object-cover';
        img.onerror = () => { headerAvatar.textContent = otherUserName.charAt(0).toUpperCase(); };
        headerAvatar.replaceChildren(img);
    } else {
        headerAvatar.textContent = otherUserName.charAt(0).toUpperCase();
    }
}

async function discoverOtherPartyFromMessages() {
    const { data, error } = await _supabase.from('order_chats')
        .select('sender_phone, receiver_phone')
        .eq('order_id', orderId)
        .order('created_at', { ascending: false }).limit(30);
    if (error || !data) return;
    for (const row of data) {
        if (row.sender_phone && row.sender_phone.trim() !== myPhone) { otherPartyPhone = row.sender_phone.trim(); return; }
        if (row.receiver_phone && row.receiver_phone.trim() !== myPhone) { otherPartyPhone = row.receiver_phone.trim(); return; }
    }
}

async function fetchOtherUser() {
    try {
        const cached = JSON.parse(localStorage.getItem(HEADER_CACHE_KEY) || 'null');
        if (cached) {
            renderHeaderInfo(cached.name, cached.phone, cached.avatarUrl);
            otherPartyPhone = cached.phone || otherPartyPhone;
        }
    } catch (_) { /* ignore invalid local cache */ }

    try {
        const { data: order, error } = await _supabase.from('orders').select('*').eq('id', orderId).maybeSingle();
        if (error || !order) {
            if (!headerName.textContent || headerName.textContent === 'Order Chat') headerName.textContent = 'Order #' + orderId;
            headerStatus.textContent = 'Chat';
            await discoverOtherPartyFromMessages();
            return;
        }
        orderStatus = order.status || null;
        const riderPhoneKeys = ['rider_phone', 'assigned_rider_phone', 'rider_contact'];
        const riderIdKeys = ['rider_id', 'assigned_rider_id', 'rider_customer_id', 'assigned_to'];
        let riderPhone = null, riderId = null;
        for (const key of riderPhoneKeys) if (order[key]) { riderPhone = String(order[key]).trim(); break; }
        for (const key of riderIdKeys) if (order[key]) { riderId = order[key]; break; }

        let user = null;
        if (riderPhone) {
            const result = await _supabase.from('customers').select('name, phone, avatar_url').eq('phone', riderPhone).maybeSingle();
            user = result.data || null;
        } else if (riderId) {
            const result = await _supabase.from('customers').select('name, phone, avatar_url').eq('customer_id', riderId).maybeSingle();
            user = result.data || null;
        }
        if (user) {
            otherPartyPhone = user.phone || riderPhone || null;
            const name = user.name || 'Rider';
            renderHeaderInfo(name, user.phone, user.avatar_url);
            localStorage.setItem(HEADER_CACHE_KEY, JSON.stringify({ name, phone: user.phone || '', avatarUrl: user.avatar_url || '' }));
        } else if (riderPhone) {
            otherPartyPhone = riderPhone;
            headerName.textContent = 'Rider';
            headerStatus.textContent = '+' + riderPhone;
        } else {
            await discoverOtherPartyFromMessages();
            if (!otherPartyPhone) headerName.textContent = 'Order #' + orderId;
        }
        headerStatus.textContent = (user?.phone ? '+' + user.phone + ' • ' : '') + 'Order #' + orderId;
        if (!user && !headerAvatar.textContent.trim()) headerAvatar.textContent = 'R';
    } catch (err) {
        console.warn('Order chat header load failed:', err);
        await discoverOtherPartyFromMessages();
        if (!headerName.textContent || headerName.textContent === 'Order Chat') headerName.textContent = 'Order #' + orderId;
        headerStatus.textContent = 'Chat';
    }
}

// =========================================================
// 2. DATE FORMATTER
// =========================================================
function getDateLabel(dateStr) {
    const date = new Date(dateStr);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);

    if (date.toDateString() === today.toDateString()) return "Today";
    if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
    
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatTime(dateStr) {
    const d = new Date(dateStr);
    let hours = d.getHours();
    const minutes = d.getMinutes().toString().padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${hours}:${minutes} ${ampm}`;
}

// =========================================================
// 3. RENDER MESSAGES (WITH DATE GROUPING)
// =========================================================
function renderMessages(messages, appendAtTop = false) {
    if (!messages || messages.length === 0) return;

    let lastDate = appendAtTop ? '' : (lastDateLabel || '');
    const fragment = document.createDocumentFragment();

    messages.forEach((msg, index) => {
        if (msg.id && messageContainer.querySelector(`[data-msg-id="${String(msg.id)}"]`)) return;
        const msgDate = getDateLabel(msg.created_at);
        
        if (msgDate !== lastDate) {
            lastDate = msgDate;
            const div = document.createElement('div');
            div.className = 'date-divider';
            div.innerHTML = `<span>${msgDate}</span>`;
            fragment.appendChild(div);
        }

        const isMe = msg.sender_id === myId || msg.sender_id === myPhone;
        const bubble = document.createElement('div');
        bubble.className = `bubble ${isMe ? 'bubble-sent' : 'bubble-received'} animate-pop`;
        if (msg.id) bubble.dataset.msgId = msg.id; // live "seen" (blue tick) update + edit/delete ke liye tag
        bubble.dataset.msgType = msg.type;
        bubble.dataset.createdAt = msg.created_at;

        let contentHTML = '';
        
        if (msg.type === 'text') {
            const safeContent = String(msg.content || '');
            const urlMatch = safeContent.match(/https:\/\/maps\.google\.com\/maps\?q=([-\d.]+),([-\d.]+)/);
            
            if (urlMatch) {
                const fullUrl = urlMatch[0];
                const lat = urlMatch[1];
                const lng = urlMatch[2];
                const textWithoutUrl = safeContent.replace(fullUrl, '').trim();

                const primaryMapUrl = `https://static-maps.yandex.ru/1.x/?l=map&z=15&size=600,300&pt=${lng},${lat},pm2rdm`;
                const fallbackMapUrl = `https://staticmap.openstreetmap.de/staticmap.php?center=${lat},${lng}&zoom=15&size=600x300&markers=${lat},${lng},red-pushpin`;

                contentHTML = `
                    <div class="cursor-pointer" onclick="event.stopPropagation(); window.open('${escapeHtml(fullUrl)}', '_blank')">
                        ${textWithoutUrl ? `<p class="whitespace-pre-wrap font-medium mb-1">${escapeHtml(textWithoutUrl)}</p>` : ''}
                        <div class="mt-2 rounded-xl overflow-hidden shadow-md border border-gray-200 relative bg-gray-100" style="max-width:280px;">
                            <img src="${primaryMapUrl}" class="w-full h-36 object-cover" alt="Location Map" 
                                 onerror="this.onerror=null; this.src='${fallbackMapUrl}';">
                        </div>
                        <div class="mt-2 bg-blue-600/20 border border-blue-500/30 rounded-lg px-3 py-2 flex items-center gap-2">
                            <i class="fas fa-map-marker-alt text-blue-400"></i>
                            <span class="text-blue-300 text-xs font-medium">📍 Tap to open in Maps</span>
                        </div>
                    </div>
                `;
            } else {
                contentHTML = `<p class="whitespace-pre-wrap">${escapeHtml(msg.content)}</p>`;
            }
        } else if (msg.type === 'image' && msg.file_url) {
            contentHTML = `
                <img src="${escapeHtml(msg.file_url)}" class="max-w-full max-h-64 rounded-lg object-contain cursor-pointer mt-1" onclick="openMediaViewer('${escapeHtml(msg.file_url)}', 'image')">
                ${msg.content ? `<p class="mt-1 text-sm whitespace-pre-wrap">${escapeHtml(msg.content)}</p>` : ''}
            `;
        } else if (msg.type === 'video' && msg.file_url) {
            contentHTML = `
                <video src="${escapeHtml(msg.file_url)}" controls class="max-w-full max-h-64 rounded-lg mt-1"></video>
                ${msg.content ? `<p class="mt-1 text-sm whitespace-pre-wrap">${escapeHtml(msg.content)}</p>` : ''}
            `;
        } else if ((msg.type === 'document' || msg.type === 'file') && msg.file_url) {
            contentHTML = `
                <div class="flex items-center gap-3 bg-white/10 rounded-xl p-3 cursor-pointer" onclick="window.open('${escapeHtml(msg.file_url)}', '_blank')">
                    <div class="w-10 h-10 rounded-lg bg-orange-500 flex items-center justify-center flex-shrink-0">
                        <i class="fas fa-file-alt text-white"></i>
                    </div>
                    <div class="flex-1 min-w-0">
                        <p class="text-sm font-bold truncate">${escapeHtml(msg.content || 'Document')}</p>
                        <p class="text-[10px] opacity-70">Tap to download</p>
                    </div>
                </div>
            `;
        } else if (msg.type === 'voice' && msg.file_url) {
            contentHTML = `
                <div class="voice-player-container flex items-center gap-2 bg-[#14508C] px-3 h-10 rounded-full shadow-sm max-w-[320px] my-1" style="border-radius: 50px 50px 0px 50px;">
                    <button class="play-btn-custom flex items-center justify-center w-7 h-7 bg-[#e0532b] rounded-full text-white active:scale-95 transition-transform">
                        <i class="fas fa-play text-[10px] ml-0.5 pointer-events-none"></i>
                    </button>
                    <div class="flex items-center flex-grow gap-[3px] opacity-70 px-1">
                        <div class="w-[3px] h-3 bg-white rounded-full"></div>
                        <div class="w-[3px] h-5 bg-white rounded-full"></div>
                        <div class="w-[3px] h-3 bg-white rounded-full"></div>
                        <div class="w-[3px] h-6 bg-white rounded-full"></div>
                        <div class="w-[3px] h-3 bg-white rounded-full"></div>
                        <div class="w-[3px] h-5 bg-white rounded-full"></div>
                        <div class="w-[3px] h-3 bg-white rounded-full"></div>
                    </div>
                    <div class="text-[10px] text-white font-medium min-w-[35px] text-right">
                        <span class="time-current">0:00</span>
                    </div>
                    <audio src="${escapeHtml(msg.file_url)}" playsinline preload="auto" style="display:none;"></audio>
                    <div class="text-white pl-1">
                        <i class="fas fa-microphone text-sm"></i>
                    </div>
                </div>
            `;
        } else {
            contentHTML = `<p class="whitespace-pre-wrap break-words">${escapeHtml(msg.content || '')}</p>`;
        }

        bubble.innerHTML = contentHTML;

        const meta = document.createElement('div');
        meta.className = 'bubble-meta';
        meta.innerHTML = `
            <span>${formatTime(msg.created_at)}</span>
            ${isMe ? `<i class="fas ${msg.read_at ? 'fa-check-double read-receipt' : 'fa-check read-receipt unread'}"></i>` : ''}
        `;
        bubble.appendChild(meta);

        fragment.appendChild(bubble);
    });

    if (appendAtTop) {
        messageContainer.prepend(fragment);
    } else {
        messageContainer.appendChild(fragment);
        lastDateLabel = lastDate;
    }
}

// =========================================================
// 4. LOAD MESSAGES (ORDER-SCOPED PAGINATION)
// =========================================================
async function loadMessages(loadMore = false) {
    if (isLoadingMore || (!loadMore && !hasMoreMessages)) return;
    isLoadingMore = true;
    if (loadMore) {
        loadMoreLoader.classList.remove('hidden');
        page++;
    } else {
        page = 0;
        messageContainer.innerHTML = '';
        lastDateLabel = null;
        messageContainer.appendChild(loadMoreLoader);
        hasMoreMessages = true;
    }

    const from = page * LIMIT;
    const to = from + LIMIT - 1;
    const { data, error } = await _supabase.from('order_chats')
        .select('*').eq('order_id', orderId)
        .order('created_at', { ascending: false }).range(from, to);

    isLoadingMore = false;
    loadMoreLoader.classList.add('hidden');
    if (error) {
        console.error('Order chat load error:', error);
        if (!loadMore) messageContainer.insertAdjacentHTML('beforeend', '<p class="text-center text-red-500 text-sm mt-8">Failed to load messages.</p>');
        return;
    }
    if (!data || data.length === 0) {
        if (loadMore) hasMoreMessages = false;
        else if (cachedMessages.length === 0) messageContainer.insertAdjacentHTML('beforeend', '<p class="text-center text-gray-400 text-xs mt-8">No messages yet. Say hi 👋</p>');
        return;
    }

    const messages = data.reverse().map(normalizeOrderChatRow);
    if (loadMore) {
        renderMessages(messages, true);
    } else {
        renderMessages(messages, false);
        scrollToBottom();
        markMessagesAsRead(messages);
        cachedMessages = messages;
        saveChatCache();
    }
}

// =========================================================
// 5. MARK ORDER MESSAGES AS SEEN
// =========================================================
async function markMessagesAsRead(messages) {
    const unreadIds = (messages || [])
        .filter(msg => msg.sender_id !== myPhone && !msg.read_at)
        .map(msg => msg.id).filter(Boolean);
    if (!unreadIds.length) return;
    await _supabase.from('order_chats').update({ status: 'seen' })
        .eq('order_id', orderId).in('id', unreadIds);
}

// =========================================================
// 6. SCROLL HELPER
// =========================================================
function scrollToBottom() {
    setTimeout(() => {
        messageContainer.scrollTop = messageContainer.scrollHeight;
    }, 100);
}

// =========================================================
// 7. ORDER CHAT REALTIME + TYPING
// =========================================================
function subscribeToChat() {
    if (realtimeChannel) _supabase.removeChannel(realtimeChannel);
    realtimeChannel = _supabase.channel('order-chat-' + orderId)
        .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'order_chats',
            filter: `order_id=eq.${orderId}`
        }, (payload) => {
            const msg = normalizeOrderChatRow(payload.new);
            if (!msg || msg.sender_id === myPhone) return;
            const empty = messageContainer.querySelector('p.text-gray-400');
            if (empty) empty.remove();
            renderMessages([msg], false);
            scrollToBottom();
            ring();
            if (!cachedMessages.some(item => String(item.id) === String(msg.id))) cachedMessages.push(msg);
            saveChatCache();
            markMessagesAsRead([msg]);
        })
        .on('postgres_changes', {
            event: 'UPDATE', schema: 'public', table: 'order_chats',
            filter: `order_id=eq.${orderId}`
        }, (payload) => {
            const msg = normalizeOrderChatRow(payload.new);
            if (!msg || !msg.id) return;
            const bubble = messageContainer.querySelector(`[data-msg-id="${msg.id}"]`);
            if (msg.sender_id === myPhone) {
                if (msg.read_at && bubble) {
                    const tick = bubble.querySelector('.read-receipt');
                    if (tick) {
                        tick.classList.remove('fa-check', 'unread');
                        tick.classList.add('fa-check-double');
                    }
                }
            } else if (bubble) {
                const textEl = bubble.querySelector('p');
                if (textEl && textEl.textContent !== msg.content) textEl.textContent = msg.content;
            }
            const cachedEntry = cachedMessages.find(m => String(m.id) === String(msg.id));
            if (cachedEntry) {
                cachedEntry.content = msg.content;
                cachedEntry.message = msg.message;
                cachedEntry.status = msg.status;
                cachedEntry.read_at = msg.read_at;
                saveChatCache();
            }
        })
        .on('postgres_changes', {
            event: 'DELETE', schema: 'public', table: 'order_chats',
            filter: `order_id=eq.${orderId}`
        }, (payload) => {
            const deletedId = payload.old?.id;
            if (!deletedId) return;
            messageContainer.querySelector(`[data-msg-id="${deletedId}"]`)?.remove();
            cachedMessages = cachedMessages.filter(m => String(m.id) !== String(deletedId));
            saveChatCache();
        })
        .subscribe();

    if (typingBroadcastChannel) _supabase.removeChannel(typingBroadcastChannel);
    typingBroadcastChannel = _supabase.channel('order-chat-typing-' + orderId);
    typingBroadcastChannel.on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload?.sender && payload.sender !== myPhone) {
            showTypingIndicator(true);
            clearTimeout(typingTimeout);
            typingTimeout = setTimeout(() => showTypingIndicator(false), 2500);
        }
    }).subscribe();
}

// 🔥 PUSH NOTIFICATION HELPER
async function triggerOrderPush(text, msgType, fileUrl = null) {
    try {
        let receiverPhone = otherPartyPhone;
        if (!receiverPhone || receiverPhone === myPhone) {
            await discoverOtherPartyFromMessages();
            receiverPhone = otherPartyPhone;
        }
        
        // Agar receiver phone nahi mila to screen par popup dikhado
        if (!receiverPhone || receiverPhone === myPhone) {
            alert("DEBUG 1: Receiver phone nahi mila! otherPartyPhone = " + otherPartyPhone);
            return;
        }

        let preview = text || '';
        if (msgType === 'image') preview = '📷 Photo';
        else if (msgType === 'video') preview = '🎥 Video';
        else if (msgType === 'voice' || msgType === 'audio') preview = '🎤 Voice message';
        else if (msgType === 'document' || msgType === 'file') preview = '📄 Document';

        const { data: pushData, error: pushError } = await _supabase.functions.invoke('send-push-notification', {
            body: {
                mode: 'order_chat',
                order_id: orderId,
                sender_phone: myPhone,
                receiver_phone: receiverPhone,
                content: preview,
                type: msgType
            }
        });

        // Edge function se jo jawab aaya wo screen par popup me dikhado
        alert("DEBUG 2 - Function ka Jawab:\n" + JSON.stringify(pushData || pushError, null, 2));

    } catch (err) {
        alert("DEBUG 3 - Error: " + err.message);
        console.warn('Order push trigger failed:', err);
    }
}
// =========================================================
// 8. SEND ORDER CHAT MESSAGE
// =========================================================
async function sendMessage(text, fileUrl = null, msgType = 'text') {
    if (!text && !fileUrl) return;
    sendBtn.disabled = true;
    sendBtn.innerHTML = '<i class="fas fa-spinner fa-spin text-sm"></i>';

    messageContainer.querySelector('p.text-gray-400')?.remove();
    const draft = { content: text || '', type: msgType, file_url: fileUrl || null };
    const payload = toOrderChatPayload(draft);
    const { data, error } = await _supabase.from('order_chats').insert([payload]).select().single();

    sendBtn.disabled = false;
    sendBtn.innerHTML = '<i class="fas fa-paper-plane text-sm ml-0.5"></i>';
    if (error) {
        console.error('Order message send error:', error);
        alert('Message send nahi hua. Internet check karein. ' + (error.message || ''));
        return;
    }

    const newMsg = normalizeOrderChatRow(data || { ...payload, id: null, created_at: new Date().toISOString() });
    renderMessages([newMsg], false);
    scrollToBottom();
    if (newMsg.id && !cachedMessages.some(item => String(item.id) === String(newMsg.id))) cachedMessages.push(newMsg);
    saveChatCache();
    msgInput.value = '';
    msgInput.style.height = 'auto';
    updateSendVoiceButtonState();
    localStorage.setItem('faster_order_chats_dirty', JSON.stringify({ orderId, lastMessage: text || '', lastType: msgType, sentAt: newMsg.created_at }));
    
    // 🔥 PUSH TRIGGER (TEXT MESSAGE)
    triggerOrderPush(text, msgType, fileUrl);
}

// =========================================================
// 9. TYPING INDICATOR
// =========================================================
function showTypingIndicator(show) {
    if (show) {
        typingIndicator.classList.remove('hidden');
        typingIndicator.innerHTML = `<div class="typing-dots"><span></span><span></span><span></span></div>`;
    } else {
        typingIndicator.classList.add('hidden');
    }
}

// =========================================================
// 10. MEDIA UPLOAD
// =========================================================
async function uploadChatFile(file) {
    return await uploadToR2(file, "chat-media", { idFolder: "order-" + orderId });
}

async function sendMessageWithProgress(text, fileOrFilePromise, msgType, instantPreviewUrl = null) {
    if (!text && !fileOrFilePromise) return;
    messageContainer.querySelector('p.text-gray-400')?.remove();
    const tempMsg = {
        conversation_id: conversationId, sender_id: myId, type: (msgType === 'audio' ? 'voice' : msgType),
        content: text || '', file_url: instantPreviewUrl || null,
        created_at: new Date().toISOString(), isTemp: true, uploadProgress: 0
    };
    const tempBubble = renderTempMessage(tempMsg);
    scrollToBottom();

    try {
        const file = (fileOrFilePromise && typeof fileOrFilePromise.then === 'function')
            ? await fileOrFilePromise : fileOrFilePromise;
        if (!instantPreviewUrl && file) {
            const localUrl = URL.createObjectURL(file);
            const previewEl = tempBubble.querySelector('img, video');
            if (previewEl) previewEl.src = localUrl;
        }
        let fileUrl = null;
        if (file) {
            fileUrl = await uploadChatFileWithProgress(file, progress => {
                tempMsg.uploadProgress = progress;
                updateProgressBar(tempBubble, progress);
            });
        }

        const draft = { content: text || '', type: msgType, file_url: fileUrl || null };
        const { data, error } = await _supabase.from('order_chats')
            .insert([toOrderChatPayload(draft)]).select().single();
        if (error) throw error;

        tempBubble.remove();
        const newMsg = normalizeOrderChatRow(data);
        renderMessages([newMsg], false);
        scrollToBottom();
        if (!cachedMessages.some(item => String(item.id) === String(newMsg.id))) cachedMessages.push(newMsg);
        saveChatCache();
        localStorage.setItem('faster_order_chats_dirty', JSON.stringify({ orderId, lastMessage: text || '', lastType: msgType, sentAt: newMsg.created_at }));
        
        // 🔥 PUSH TRIGGER (MEDIA MESSAGE)
        triggerOrderPush(text, msgType, fileUrl);
        
    } catch (err) {
        console.error('Order chat upload failed:', err);
        const spinner = tempBubble?.querySelector('.upload-spinner');
        if (spinner) spinner.innerHTML = '<i class="fas fa-exclamation-circle text-red-500"></i> Failed';
        alert('Upload/message send nahi hua: ' + (err.message || err));
    }

    msgInput.value = '';
    msgInput.style.height = 'auto';
    updateSendVoiceButtonState();
}

function renderTempMessage(msg) {
    const bubble = document.createElement('div');
    bubble.className = 'bubble bubble-sent animate-pop';
    
    let contentHTML = '';
    if (msg.type === 'image') {
        contentHTML = `
            <div class="relative">
                <img src="${escapeHtml(msg.file_url)}" class="max-w-full max-h-48 rounded-lg object-contain opacity-60 blur-sm">
                <div class="upload-spinner absolute inset-0 flex items-center justify-center">
                    <div class="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center">
                        <i class="fas fa-spinner fa-spin text-white text-lg"></i>
                    </div>
                </div>
                <div class="upload-progress-bar absolute bottom-0 left-0 h-1 bg-[#14508C] rounded-full" style="width:0%"></div>
            </div>
            ${msg.content ? `<p class="mt-1 text-sm whitespace-pre-wrap">${escapeHtml(msg.content)}</p>` : ''}
        `;
    } else if (msg.type === 'video') {
        contentHTML = `
            <div class="relative bg-black/20 rounded-lg" style="min-width:180px; min-height:120px;">
                ${msg.file_url ? `<video src="${escapeHtml(msg.file_url)}" class="max-w-full max-h-48 rounded-lg object-contain opacity-60 blur-sm w-full"></video>` : ''}
                <div class="upload-spinner absolute inset-0 flex items-center justify-center">
                    <div class="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center">
                        <i class="fas fa-spinner fa-spin text-white text-lg"></i>
                    </div>
                </div>
                <div class="upload-progress-bar absolute bottom-0 left-0 h-1 bg-[#14508C] rounded-full" style="width:0%"></div>
            </div>
            ${msg.content ? `<p class="mt-1 text-sm whitespace-pre-wrap">${escapeHtml(msg.content)}</p>` : ''}
        `;
    } else if (msg.type === 'document' || msg.type === 'file') {
        contentHTML = `
            <div class="flex items-center gap-3 bg-white/10 rounded-xl p-3">
                <div class="w-10 h-10 rounded-lg bg-orange-500 flex items-center justify-center flex-shrink-0">
                    <i class="fas fa-spinner fa-spin text-white"></i>
                </div>
                <div class="flex-1 min-w-0">
                    <p class="text-sm font-bold truncate">${escapeHtml(msg.content || 'Document')}</p>
                    <p class="text-[10px] opacity-70 upload-doc-status">Uploading...</p>
                </div>
            </div>
        `;
    } else if (msg.type === 'voice') {
        contentHTML = `
            <div class="flex items-center gap-2">
                <div class="upload-spinner w-6 h-6 rounded-full bg-black/30 flex items-center justify-center">
                    <i class="fas fa-spinner fa-spin text-white text-xs"></i>
                </div>
                <span class="text-white text-xs">Uploading voice...</span>
            </div>
        `;
    }
    
    bubble.innerHTML = contentHTML;
    messageContainer.appendChild(bubble);
    return bubble;
}

function updateProgressBar(bubble, progress) {
    const bar = bubble.querySelector('.upload-progress-bar');
    if (bar) bar.style.width = progress + '%';
    if (progress === 100) {
        const spinner = bubble.querySelector('.upload-spinner');
        if (spinner) spinner.innerHTML = '<i class="fas fa-check text-green-400 text-lg"></i>';
    }
}

async function uploadChatFileWithProgress(file, onProgress) {
    return await uploadToR2(file, "chat-media", { idFolder: "order-" + orderId, onProgress });
}

// =========================================================
// 11. VOICE RECORDING
// =========================================================
async function startVoiceRecording() {
    if (!navigator.mediaDevices) return alert("Microphone access blocked.");
    try {
        const aStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        let options = {};
        if (MediaRecorder.isTypeSupported('audio/mp4')) options = { mimeType: 'audio/mp4' };
        else if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) options = { mimeType: 'audio/webm;codecs=opus' };
        else if (MediaRecorder.isTypeSupported('audio/webm')) options = { mimeType: 'audio/webm' };

        audioRecorder = new MediaRecorder(aStream, options);
        audioChunks = [];
        audioRecorder.ondataavailable = e => {
            if (e.data && e.data.size > 0) audioChunks.push(e.data);
        };
        
        audioRecorder.onstop = async () => {
            const finalMime = audioRecorder.mimeType || "audio/webm";
            const audioBlob = new Blob(audioChunks, { type: finalMime });
            aStream.getTracks().forEach(track => track.stop());
            stopVoiceTimer();
            const micIcon = document.getElementById("micIcon");
            micIcon.className = "fas fa-microphone text-white";
            const vBtn = document.getElementById("chatVoiceBtn");
            vBtn.classList.remove("voice-active");
            window.recordedVoiceBlob = audioBlob;
        };
        
        audioRecorder.start();
        startVoiceTimer();
        return true;
    } catch (e) {
        alert("Please allow microphone permission.");
        return false;
    }
}

function stopVoiceRecording() {
    if (audioRecorder && audioRecorder.state !== 'inactive') {
        audioRecorder.stop();
    }
}

// =========================================================
// 12. EVENT LISTENERS
// =========================================================
msgInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendBtn.click();
    }
});

msgInput.addEventListener('input', () => {
    if (!isTyping) {
        isTyping = true;
        if (typingBroadcastChannel) typingBroadcastChannel.send({ type: 'broadcast', event: 'typing', payload: { sender: myPhone } });
        setTimeout(() => { isTyping = false; }, 2000);
    }
});

msgInput.addEventListener('input', () => {
    msgInput.style.height = 'auto';
    msgInput.style.height = Math.min(msgInput.scrollHeight, 112) + 'px';
});

function updateSendVoiceButtonState() {
    const hasText = msgInput.value.trim().length > 0;
    const sendMsgBtnEl = document.getElementById('sendMsgBtn');
    const chatVoiceBtnEl = document.getElementById('chatVoiceBtn');
    if (hasText) {
        sendMsgBtnEl.classList.remove('hidden');
        chatVoiceBtnEl.classList.add('hidden');
    } else {
        sendMsgBtnEl.classList.add('hidden');
        chatVoiceBtnEl.classList.remove('hidden');
    }
}
msgInput.addEventListener('input', updateSendVoiceButtonState);
updateSendVoiceButtonState();

messageContainer.addEventListener('scroll', () => {
    if (messageContainer.scrollTop === 0 && hasMoreMessages) {
        loadMessages(true);
    }
});

// =========================================================
// 13. MEDIA VIEWER
// =========================================================
function openMediaViewer(src, type) {
    const viewer = document.getElementById('mediaViewer');
    const content = document.getElementById('mediaViewerContent');
    viewer.classList.remove('hidden');
    viewer.classList.add('flex');
    if (type === 'image') {
        content.innerHTML = `<img src="${src}" class="max-w-full max-h-[85vh] rounded object-contain">`;
    } else {
        content.innerHTML = `<video src="${src}" controls autoplay playsinline class="max-w-full max-h-[85vh] rounded"></video>`;
    }
}

function closeMediaViewer() {
    document.getElementById('mediaViewer').classList.add('hidden');
    document.getElementById('mediaViewer').classList.remove('flex');
}

// =========================================================
// ORDER CHAT CACHE - only this order's recent messages
// =========================================================
function loadChatCache() {
    try {
        const raw = localStorage.getItem(CHAT_CACHE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
}
function saveChatCache() {
    try { localStorage.setItem(CHAT_CACHE_KEY, JSON.stringify(cachedMessages.slice(-50))); }
    catch (e) { console.warn('Order chat cache save failed:', e); }
}
async function fetchNewMessagesSinceCache() {
    if (!cachedMessages.length) return;
    const lastMsg = cachedMessages[cachedMessages.length - 1];
    const { data, error } = await _supabase.from('order_chats').select('*')
        .eq('order_id', orderId).gt('created_at', lastMsg.created_at)
        .order('created_at', { ascending: true });
    if (error || !data?.length) return;
    const fresh = data.map(normalizeOrderChatRow);
    renderMessages(fresh, false);
    scrollToBottom();
    markMessagesAsRead(fresh);
    for (const item of fresh) {
        if (!cachedMessages.some(existing => String(existing.id) === String(item.id))) cachedMessages.push(item);
    }
    saveChatCache();
}

async function init() {
    window.addEventListener('offline', () => { document.getElementById('offlineBanner').style.top = '0'; });
    window.addEventListener('online', () => {
        document.getElementById('offlineBanner').style.top = '-50px';
        hasMoreMessages = true;
        loadMessages(false);
    });

    fetchOtherUser().catch(err => console.warn('Order participant lookup failed:', err));
    const cached = loadChatCache();
    if (cached?.length) {
        cachedMessages = cached.map(m => ({ ...m, sender_id: m.sender_id || m.sender_phone, content: m.content ?? m.message ?? '', read_at: m.read_at || (m.status === 'seen' ? true : null) }));
        renderMessages(cachedMessages, false);
        scrollToBottom();
        markMessagesAsRead(cachedMessages);
        hasMoreMessages = true;
        await fetchNewMessagesSinceCache();
    } else {
        await loadMessages(false);
    }
    subscribeToChat();
}
init();

function updateChatHeight() {
    document.documentElement.style.setProperty('--app-height', (window.visualViewport?.height || window.innerHeight) + 'px');
}

window.addEventListener("resize", updateChatHeight);
window.addEventListener("orientationchange", updateChatHeight);
updateChatHeight();

// =========================================================
// 15. FOOTER FUNCTIONS
// =========================================================
function sendChatMessage() {
    const text = msgInput.value.trim();
    if (!text) return;
    if (editingMessageId) {
        saveEditedMessage(editingMessageId, text);
    } else {
        sendMessage(text);
    }
}

function handleChatVoice() {
    const vBtn = document.getElementById('chatVoiceBtn');
    const micIcon = document.getElementById('micIcon');
    
    if (audioRecorder && audioRecorder.state === 'recording') {
        stopVoiceRecording();
        stopVoiceTimer();
        vBtn.classList.remove('voice-active');
        micIcon.className = 'fas fa-microphone text-white';
    } else {
        startVoiceRecording();
        vBtn.classList.add('voice-active');
        micIcon.className = 'fas fa-stop text-red-500';
    }
}

// =========================================================
// 16. VOICE RECORDER UI
// =========================================================
function startVoiceTimer() {
    if (!voiceRecorderUI) return;
    voiceSeconds = 0;
    voiceRecorderUI.style.display = 'flex';
    voiceRecorderUI.style.transform = 'translateY(0)';
    voiceTimerDisplay.textContent = '00:00';
    isVoicePaused = false;
    voicePauseIcon.className = 'fas fa-pause text-sm';
    voicePauseText.textContent = 'Pause';
    
    voiceWaveform.innerHTML = '';
    for (let i = 0; i < 40; i++) {
        const bar = document.createElement('div');
        bar.className = 'w-[2px] bg-white rounded-full';
        bar.style.height = '3px';
        bar.style.animationDelay = (i * 0.05) + 's';
        voiceWaveform.appendChild(bar);
    }
    voiceWaveform.classList.add('recording');

    if (voiceTimerInterval) clearInterval(voiceTimerInterval);
    voiceTimerInterval = setInterval(() => {
        voiceSeconds++;
        const mins = Math.floor(voiceSeconds / 60).toString().padStart(2, '0');
        const secs = (voiceSeconds % 60).toString().padStart(2, '0');
        voiceTimerDisplay.textContent = `${mins}:${secs}`;
    }, 1000);
}

function stopVoiceTimer() {
    clearInterval(voiceTimerInterval);
    voiceTimerInterval = null;
    voiceSeconds = 0;
    voiceWaveform.classList.remove('recording');
    voiceRecorderUI.style.display = '';
    voiceRecorderUI.style.transform = '';
    voiceRecorderUI.classList.add('hidden');
}

function cancelVoiceRecording() {
    if (audioRecorder) {
        audioRecorder.onstop = null; 
        audioRecorder.stop();
        audioRecorder = null;
        audioChunks = [];
    }
    stopVoiceTimer();
    const micIcon = document.getElementById('micIcon');
    micIcon.className = 'fas fa-microphone text-white';
    const vBtn = document.getElementById('chatVoiceBtn');
    vBtn.classList.remove('voice-active');
    window.recordedVoiceBlob = null;
}

function toggleVoicePause() {
    if (!audioRecorder) return;

    if (audioRecorder.state === 'recording') {
        audioRecorder.pause();
        isVoicePaused = true;
        voicePauseIcon.className = 'fas fa-play text-sm';
        voicePauseText.textContent = 'Resume';
        if (voiceTimerInterval) {
            clearInterval(voiceTimerInterval);
            voiceTimerInterval = null;
        }
    } else if (audioRecorder.state === 'paused') {
        audioRecorder.resume();
        isVoicePaused = false;
        voicePauseIcon.className = 'fas fa-pause text-sm';
        voicePauseText.textContent = 'Pause';
        if (voiceTimerInterval) clearInterval(voiceTimerInterval);
        voiceTimerInterval = setInterval(() => {
            voiceSeconds++;
            const mins = Math.floor(voiceSeconds / 60).toString().padStart(2, '0');
            const secs = (voiceSeconds % 60).toString().padStart(2, '0');
            voiceTimerDisplay.textContent = `${mins}:${secs}`;
        }, 1000);
    }
}

async function sendRecordedVoice() {
    if (audioRecorder && audioRecorder.state !== 'inactive') {
        const blobPromise = new Promise(resolve => {
            const originalOnStop = audioRecorder.onstop;
            audioRecorder.onstop = async (e) => {
                if (originalOnStop) await originalOnStop.call(audioRecorder, e);
                resolve(window.recordedVoiceBlob);
            };
        });
        audioRecorder.stop();
        await blobPromise;
    }

    if (!window.recordedVoiceBlob) return;

    try {
        const voiceFile = new File([window.recordedVoiceBlob], 'voice_' + Date.now() + '.webm', { type: 'audio/webm' });
        await sendMessageWithProgress('', voiceFile, 'voice');
    } catch (e) {
        alert('Voice upload failed.');
    }

    window.recordedVoiceBlob = null;
    stopVoiceTimer();
    const micIcon = document.getElementById('micIcon');
    micIcon.className = 'fas fa-microphone text-white';
    const vBtn = document.getElementById('chatVoiceBtn');
    vBtn.classList.remove('voice-active');
}

const voiceRecorderUI = document.getElementById('voiceRecorderUI');
const voiceTimerDisplay = document.getElementById('voiceTimerDisplay');
const voiceWaveform = document.getElementById('voiceWaveform');
const voicePauseBtn = document.getElementById('voicePauseBtn');
const voicePauseIcon = document.getElementById('voicePauseIcon');
const voicePauseText = document.getElementById('voicePauseText');
let isVoicePaused = false;

// =========================================================
// 17. ATTACHMENT POPUP
// =========================================================
function toggleAttachMenu() {
    const popup = document.getElementById('attachPopup');
    const overlay = document.getElementById('attachPopupOverlay');
    popup.classList.remove('hidden');
    overlay.classList.remove('hidden');
    void popup.offsetWidth;
    popup.style.transform = 'translateY(0)';
}

function closeAttachPopup() {
    const popup = document.getElementById('attachPopup');
    const overlay = document.getElementById('attachPopupOverlay');
    popup.style.transform = 'translateY(100%)';
    setTimeout(() => {
        popup.classList.add('hidden');
        overlay.classList.add('hidden');
    }, 300);
}

function openGallery() {
    closeAttachPopup();
    setTimeout(() => document.getElementById('hiddenGalleryInput').click(), 350);
}

function openCamera() {
    closeAttachPopup();
    setTimeout(() => document.getElementById('hiddenCameraInput').click(), 350);
}

// =========================================================
// 18. LONG PRESS COPY
// =========================================================
let longPressTimer;
let longPressTarget;

document.addEventListener('touchstart', function(e) {
    const contactBubble = e.target.closest('.bubble-sent, .bubble-received');
    if (!contactBubble) return;
    const text = contactBubble.textContent || '';
    const phoneMatch = text.match(/📞\s*([+\d\s-]+)/);
    if (!phoneMatch) return;
    longPressTarget = phoneMatch[1].replace(/\s+/g, '');
    longPressTimer = setTimeout(() => {
        if (longPressTarget) {
            copyToClipboard(longPressTarget);
            showCopyToast(contactBubble);
        }
    }, 800);
});

document.addEventListener('touchend', () => { clearTimeout(longPressTimer); longPressTarget = null; });
document.addEventListener('touchmove', () => { clearTimeout(longPressTimer); longPressTarget = null; });

function copyToClipboard(text) {
    if (navigator.clipboard) {
        navigator.clipboard.writeText(text).catch(() => {});
    } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
    }
}

function showCopyToast(element) {
    const toast = document.createElement('div');
    toast.className = 'fixed bg-black/80 text-white text-xs px-3 py-2 rounded-full z-[100000] animate-pop';
    toast.textContent = '📋 Phone number copied!';
    toast.style.left = '50%';
    toast.style.transform = 'translateX(-50%)';
    toast.style.bottom = '100px';
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2000);
}

// =========================================================
// 19. VOICE PLAYER CLICK
// =========================================================
document.addEventListener("click", function(e) {
    const btn = e.target.closest(".play-btn-custom");
    if (!btn) return;
    const container = btn.closest(".voice-player-container");
    const audio = container.querySelector("audio");
    const icon = btn.querySelector("i");
    const timer = container.querySelector(".time-current");

    document.querySelectorAll(".voice-player-container audio").forEach(a => {
        if (a !== audio) {
            a.pause();
            a.currentTime = 0;
            const c = a.closest(".voice-player-container");
            c.querySelector(".play-btn-custom i").className = "fas fa-play text-[10px] ml-0.5";
            c.querySelector(".time-current").textContent = "0:00";
        }
    });

    if (audio.paused) {
        audio.play();
        icon.className = "fas fa-pause text-[10px]";
    } else {
        audio.pause();
        icon.className = "fas fa-play text-[10px] ml-0.5";
    }

    audio.ontimeupdate = () => {
        const m = Math.floor(audio.currentTime / 60);
        const s = Math.floor(audio.currentTime % 60);
        timer.textContent = `${m}:${String(s).padStart(2,"0")}`;
    };

    audio.onended = () => {
        icon.className = "fas fa-play text-[10px] ml-0.5";
        timer.textContent = "0:00";
    };
});

// =========================================================
// 20. MESSAGE EDIT & DELETE (10-minute edit window)
// =========================================================
const EDIT_WINDOW_MS = 10 * 60 * 1000; // 10 minute
let editingMessageId = null;

function isWithinEditWindow(createdAt) {
    return (Date.now() - new Date(createdAt).getTime()) < EDIT_WINDOW_MS;
}

function showMessageActions(bubble) {
    document.getElementById('msgActionSheet')?.remove();

    const msgId = bubble.dataset.msgId;
    if (!msgId) return;
    const isMe = bubble.classList.contains('bubble-sent');
    const msgType = bubble.dataset.msgType;
    const createdAt = bubble.dataset.createdAt;
    const canEdit = isMe && msgType === 'text' && isWithinEditWindow(createdAt);

    const sheet = document.createElement('div');
    sheet.id = 'msgActionSheet';
    sheet.className = 'fixed inset-0 z-[100000] flex items-end';
    sheet.innerHTML = `
        <div class="absolute inset-0 bg-black/40" onclick="document.getElementById('msgActionSheet').remove()"></div>
        <div class="relative w-full bg-white rounded-t-2xl p-2 pb-safe shadow-2xl">
            ${canEdit ? `
            <button onclick="startEditMessage('${msgId}')" class="w-full text-left py-3 px-4 flex items-center gap-3 text-gray-800 font-semibold border-b border-gray-100 active:bg-gray-50">
                <i class="fas fa-pen text-[#14508C] w-5"></i> Edit
            </button>` : ''}
            ${isMe ? `
            <button onclick="confirmDeleteMessage('${msgId}')" class="w-full text-left py-3 px-4 flex items-center gap-3 text-red-600 font-semibold active:bg-red-50">
                <i class="fas fa-trash w-5"></i> Delete
            </button>` : `
            <p class="text-center text-gray-400 text-xs py-3 px-4">Sirf apni bheji hui messages edit/delete kar sakte hain</p>
            `}
            <button onclick="document.getElementById('msgActionSheet').remove()" class="w-full text-center py-3 mt-1 text-gray-500 font-bold border-t border-gray-100 active:bg-gray-50">
                Cancel
            </button>
        </div>
    `;
    document.body.appendChild(sheet);
}

let msgActionLongPressTimer;
function startMsgActionLongPress(e) {
    const bubble = e.target.closest('.bubble-sent, .bubble-received');
    if (!bubble || !bubble.dataset.msgId) return;
    msgActionLongPressTimer = setTimeout(() => showMessageActions(bubble), 550);
}
function cancelMsgActionLongPress() {
    clearTimeout(msgActionLongPressTimer);
}
messageContainer.addEventListener('touchstart', startMsgActionLongPress, { passive: true });
messageContainer.addEventListener('touchend', cancelMsgActionLongPress);
messageContainer.addEventListener('touchmove', cancelMsgActionLongPress);
messageContainer.addEventListener('mousedown', startMsgActionLongPress);
messageContainer.addEventListener('mouseup', cancelMsgActionLongPress);
messageContainer.addEventListener('mouseleave', cancelMsgActionLongPress);

async function confirmDeleteMessage(msgId) {
    document.getElementById('msgActionSheet')?.remove();
    if (!confirm('Yeh message delete karna hai?')) return;

    const { error } = await _supabase.from('order_chats').delete().eq('order_id', orderId).eq('id', msgId);
    if (error) {
        alert('Delete nahi hui: ' + error.message);
        return;
    }

    const bubble = messageContainer.querySelector(`[data-msg-id="${msgId}"]`);
    if (bubble) bubble.remove();
    cachedMessages = cachedMessages.filter(m => String(m.id) !== String(msgId));
    saveChatCache();
}

function startEditMessage(msgId) {
    document.getElementById('msgActionSheet')?.remove();
    const bubble = messageContainer.querySelector(`[data-msg-id="${msgId}"]`);
    if (!bubble) return;
    if (!isWithinEditWindow(bubble.dataset.createdAt)) {
        alert('10 minute ki edit window guzar chuki hai.');
        return;
    }

    const cachedEntry = cachedMessages.find(m => String(m.id) === String(msgId));
    const rawContent = cachedEntry ? cachedEntry.content : (bubble.querySelector('p')?.textContent || '');

    editingMessageId = msgId;
    msgInput.value = rawContent;
    msgInput.style.height = 'auto';
    msgInput.style.height = Math.min(msgInput.scrollHeight, 112) + 'px';
    msgInput.focus();
    updateSendVoiceButtonState();
    showEditingBanner();
}

function showEditingBanner() {
    document.getElementById('editingBanner')?.remove();
    const banner = document.createElement('div');
    banner.id = 'editingBanner';
    banner.className = 'fixed left-0 right-0 bg-blue-50 border-t border-blue-200 px-4 py-2 flex items-center justify-between z-[9998]';
    banner.style.bottom = '64px';
    banner.innerHTML = `
        <span class="text-xs font-bold text-[#14508C]"><i class="fas fa-pen mr-1"></i> Editing message</span>
        <i class="fas fa-times text-gray-500 cursor-pointer p-1" onclick="cancelEditingMode()"></i>
    `;
    document.body.appendChild(banner);
}

function cancelEditingMode() {
    editingMessageId = null;
    msgInput.value = '';
    msgInput.style.height = 'auto';
    updateSendVoiceButtonState();
    document.getElementById('editingBanner')?.remove();
}

async function saveEditedMessage(msgId, newText) {
    const bubble = messageContainer.querySelector(`[data-msg-id="${msgId}"]`);
    if (!isWithinEditWindow(bubble?.dataset.createdAt)) {
        alert('10 minute ki edit window guzar chuki hai.');
        cancelEditingMode();
        return;
    }

    const { error } = await _supabase.from('order_chats').update({ message: newText }).eq('order_id', orderId).eq('id', msgId);
    cancelEditingMode();

    if (error) {
        alert('Edit save nahi hui: ' + error.message);
        return;
    }

    if (bubble) {
        const textEl = bubble.querySelector('p');
        if (textEl) textEl.textContent = newText;
    }
    const cachedEntry = cachedMessages.find(m => String(m.id) === String(msgId));
    if (cachedEntry) cachedEntry.content = newText;
    saveChatCache();
}

function confirmDeleteAllChat() {
    document.getElementById('headerMenuSheet')?.remove();
    if (!confirm('Poori chat delete karni hai? Yeh wapas nahi ho sakta.')) return;
    deleteAllChatMessages();
}

async function deleteAllChatMessages() {
    const { error } = await _supabase.from('order_chats').delete().eq('order_id', orderId);
    if (error) {
        alert('Delete nahi hui: ' + error.message);
        return;
    }
    messageContainer.innerHTML = '';
    messageContainer.appendChild(loadMoreLoader);
    lastDateLabel = null;
    cachedMessages = [];
    localStorage.removeItem(CHAT_CACHE_KEY);
}

function toggleHeaderMenu() {
    const existing = document.getElementById('headerMenuSheet');
    if (existing) { existing.remove(); return; }

    const sheet = document.createElement('div');
    sheet.id = 'headerMenuSheet';
    sheet.className = 'fixed inset-0 z-[100000] flex items-start justify-end p-2';
    sheet.innerHTML = `
        <div class="absolute inset-0" onclick="document.getElementById('headerMenuSheet').remove()"></div>
        <div class="relative bg-white rounded-xl shadow-2xl mt-14 mr-2 py-1 w-52">
            <button onclick="confirmDeleteAllChat()" class="w-full text-left px-4 py-3 flex items-center gap-3 text-red-600 font-semibold text-sm active:bg-red-50">
                <i class="fas fa-trash-alt w-4"></i> Delete all messages
            </button>
        </div>
    `;
    document.body.appendChild(sheet);
}

Object.assign(window, {
    sendChatMessage,
    handleChatVoice,
    toggleAttachMenu,
    closeAttachPopup,
    updateSendVoiceButtonState,
    toggleHeaderMenu,
    confirmDeleteAllChat,
    cancelVoiceRecording,
    toggleVoicePause,
    sendRecordedVoice,
    closeMediaViewer
});
