/* Order Chat footer controls. This file is intentionally separate from chat-room files. */
(function bindOrderChatFooter() {
    'use strict';

    function callPageFunction(name) {
        const fn = window[name];
        if (typeof fn !== 'function') {
            console.error('[Order Chat] Missing handler:', name);
            return;
        }
        try {
            const result = fn();
            if (result && typeof result.catch === 'function') {
                result.catch(error => console.error('[Order Chat] ' + name + ' failed:', error));
            }
        } catch (error) {
            console.error('[Order Chat] ' + name + ' failed:', error);
        }
    }

    function bindButton(id, handlerName) {
        const button = document.getElementById(id);
        if (!button) {
            console.warn('[Order Chat] Footer button not found:', id);
            return;
        }
        button.removeAttribute('onclick');
        button.addEventListener('click', event => {
            event.preventDefault();
            callPageFunction(handlerName);
        });
    }

    bindButton('plusBtn', 'toggleAttachMenu');
    bindButton('sendMsgBtn', 'sendChatMessage');
    bindButton('chatVoiceBtn', 'handleChatVoice');
    bindButton('closeAttachPopupBtn', 'closeAttachPopup');

    const overlay = document.getElementById('attachPopupOverlay');
    if (overlay) {
        overlay.removeAttribute('onclick');
        overlay.addEventListener('click', event => {
            event.preventDefault();
            callPageFunction('closeAttachPopup');
        });
    }

    const actionHandlers = {
        gallery: 'openGallery',
        camera: 'openCamera',
        location: 'shareLocation',
        contact: 'shareContact',
        documents: 'openDocuments',
        audio: 'openAudio'
    };

    document.querySelectorAll('[data-order-chat-action]').forEach(button => {
        const action = button.dataset.orderChatAction;
        const handlerName = actionHandlers[action];
        if (!handlerName) return;
        button.removeAttribute('onclick');
        button.addEventListener('click', event => {
            event.preventDefault();
            callPageFunction(handlerName);
        });
    });
})();
