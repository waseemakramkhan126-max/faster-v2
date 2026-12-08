/* Order Chat footer UI. Independent from chat-room files and resilient to cache updates. */
(function initOrderChatFooterUI() {
    'use strict';

    function updateSendVoiceButtonState() {
        const input = document.getElementById('msgInput');
        const sendButton = document.getElementById('sendMsgBtn');
        const voiceButton = document.getElementById('chatVoiceBtn');
        if (!input || !sendButton || !voiceButton) return;

        const hasText = input.value.trim().length > 0;
        sendButton.classList.toggle('hidden', !hasText);
        voiceButton.classList.toggle('hidden', hasText);
        sendButton.setAttribute('aria-hidden', String(!hasText));
        voiceButton.setAttribute('aria-hidden', String(hasText));
    }

    function init() {
        const input = document.getElementById('msgInput');
        if (input) {
            input.addEventListener('input', updateSendVoiceButtonState);
            input.addEventListener('keyup', updateSendVoiceButtonState);
            input.addEventListener('change', updateSendVoiceButtonState);
            input.addEventListener('paste', () => setTimeout(updateSendVoiceButtonState, 0));
            input.addEventListener('compositionend', updateSendVoiceButtonState);
            input.addEventListener('input', () => {
                input.style.height = 'auto';
                input.style.height = Math.min(input.scrollHeight, 112) + 'px';
            });
        }
        window.updateSendVoiceButtonState = updateSendVoiceButtonState;
        updateSendVoiceButtonState();

        // Keep taps from submitting a surrounding form or being swallowed by an overlay.
        ['plusBtn', 'sendMsgBtn', 'chatVoiceBtn', 'closeAttachPopupBtn'].forEach(id => {
            const button = document.getElementById(id);
            if (button) button.type = 'button';
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
