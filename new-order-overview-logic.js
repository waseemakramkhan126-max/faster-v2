// State Management unique to Overview Workflow
let currentExtractedSummary = "";
// =========================================================
// GUEST LOCATION DROPDOWNS: City → Area → Block (searchable)
// =========================================================
let guestCitiesLoaded = false;
let guestAreaBlocks = [];
let _overviewHistoryPushed = false;
let _prefillingOverview = false;

async function loadGuestCities() {
    if (guestCitiesLoaded) return;
    const sel = document.getElementById('guestCitySelect');
    if (!sel) return;
    try {
        const { data, error } = await _supabase
            .from('delivery_areas')
            .select('city, is_active');
        if (error) throw error;
        const cities = [...new Set(
            (data || [])
                .filter(r => r.city && r.is_active !== false)
                .map(r => r.city)
        )].sort();
        sel.innerHTML = '<option value="">Select city</option>' +
            cities.map(c => `<option value="${c}">${c}</option>`).join('');
        guestCitiesLoaded = true;
    } catch (e) {
        console.error("City load error:", e);
        sel.innerHTML = '<option value="">Error loading cities</option>';
    }
}

async function onGuestCityChange() {
    // ✅ User-initiated change par address detail clear karo
    if (!_prefillingOverview) {
        const detailEl = document.getElementById('guestAddressDetail');
        if (detailEl) detailEl.value = '';
    }
    const city = document.getElementById('guestCitySelect').value;
    const areaSel = document.getElementById('guestAreaSelect');
    const blockInput = document.getElementById('guestBlockSearch');
    const blockDrop = document.getElementById('guestBlockDropdown');
    const blockSelected = document.getElementById('guestBlockSelected');
    const blockLabel = document.getElementById('guestBlockSelectedLabel');

    areaSel.innerHTML = '<option value="">Select area</option>';
    areaSel.disabled = true;
    blockInput.value = '';
    blockInput.disabled = true;
    blockDrop.classList.add('hidden');
    blockDrop.innerHTML = '';
    blockSelected.value = '';
    if (blockLabel) blockLabel.classList.add('hidden');
    guestAreaBlocks = [];

    if (!city) return;

    try {
        const { data, error } = await _supabase
            .from('delivery_areas')
            .select('area_name, is_active')
            .ilike('city', city);
        if (error) throw error;
        const areas = [...new Set(
            (data || [])
                .filter(r => r.area_name && r.is_active !== false)
                .map(r => r.area_name)
        )].sort();
        areaSel.innerHTML = '<option value="">Select area</option>' +
            areas.map(a => `<option value="${a}">${a}</option>`).join('');
        areaSel.disabled = false;
    } catch (e) {
        console.error("Area load error:", e);
        areaSel.innerHTML = '<option value="">Error</option>';
    }
}

async function onGuestAreaChange() {
    const area = document.getElementById('guestAreaSelect').value;
    const blockInput = document.getElementById('guestBlockSearch');
    const blockDrop = document.getElementById('guestBlockDropdown');
    const blockSelected = document.getElementById('guestBlockSelected');
    const blockLabel = document.getElementById('guestBlockSelectedLabel');

    blockInput.value = '';
    blockDrop.classList.add('hidden');
    blockDrop.innerHTML = '';
    blockSelected.value = '';
    if (blockLabel) blockLabel.classList.add('hidden');
    guestAreaBlocks = [];

    if (!area) { blockInput.disabled = true; return; }

    try {
        const { data, error } = await _supabase
            .from('delivery_blocks')
            .select('block_name, delivery_fee')
            .ilike('area_name', area);
        if (error) throw error;
        guestAreaBlocks = (data || [])
            .filter(b => b.block_name && Number(b.delivery_fee) > 0)
            .sort((a, b) => a.block_name.localeCompare(b.block_name));
        blockInput.disabled = false;
        filterGuestBlocks('');
    } catch (e) {
        console.error("Block load error:", e);
    }
}

function filterGuestBlocks(query) {
    const drop = document.getElementById('guestBlockDropdown');
    if (!drop) return;

    document.getElementById('guestBlockSelected').value = '';
    const lbl = document.getElementById('guestBlockSelectedLabel');
    if (lbl) lbl.classList.add('hidden');

    const q = (query || '').toLowerCase().trim();
    const filtered = guestAreaBlocks.filter(b =>
        !q || b.block_name.toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
        drop.innerHTML = '<div class="px-3 py-2 text-xs text-gray-400 italic">No block found</div>';
        drop.classList.remove('hidden');
        return;
    }

    // ✅ FIXED: Sirf block name, koi Rs amount nahi
    drop.innerHTML = filtered.map((b, i) => `
        <div class="guest-block-item px-3 py-2 text-[13px] hover:bg-orange-50 cursor-pointer border-b border-gray-50 last:border-0"
             data-idx="${i}">
            <span class="font-medium text-gray-800">${b.block_name}</span>
        </div>
    `).join('');

    drop.querySelectorAll('.guest-block-item').forEach(el => {
        el.addEventListener('click', () => {
            const idx = parseInt(el.getAttribute('data-idx'));
            const b = filtered[idx];
            selectGuestBlock(b.block_name, b.delivery_fee);
        });
    });

    drop.classList.remove('hidden');
}

function showGuestBlockList() {
    if (guestAreaBlocks.length > 0) {
        filterGuestBlocks(document.getElementById('guestBlockSearch').value);
    }
}

function selectGuestBlock(blockName, fee) {
    // ✅ User-initiated block change par address detail clear karo
    if (!_prefillingOverview) {
        const detailEl = document.getElementById('guestAddressDetail');
        if (detailEl) detailEl.value = '';
    }
    document.getElementById('guestBlockSearch').value = blockName;
    document.getElementById('guestBlockSelected').value = blockName;
    document.getElementById('guestBlockDropdown').classList.add('hidden');
    const label = document.getElementById('guestBlockSelectedLabel');
    if (label) label.classList.add('hidden');
    const feeEl = document.getElementById('overviewDcAmount');
    if (feeEl) feeEl.innerText = `Rs. ${fee}`;
}

// Close block dropdown on outside click
document.addEventListener('click', (e) => {
    const drop = document.getElementById('guestBlockDropdown');
    const input = document.getElementById('guestBlockSearch');
    if (!drop || !input) return;
    if (!drop.contains(e.target) && !input.contains(e.target)) {
        drop.classList.add('hidden');
    }
});
// -----------------------------------------------------
// ORDER OVERVIEW POPUP & PROMPT MANAGEMENT
// -----------------------------------------------------
async function handleConfirmPrompt() {
    // ⚡ INSTANT: double-click guard
    const finalBtn = document.getElementById('finalSubmitBtn');
    if (finalBtn) {
        if (finalBtn.dataset.processing === 'true') return;
        finalBtn.dataset.processing = 'true';
    }

    try {
        if (!navigator.onLine) {
            Dialog.show("No Internet", "Connect to the internet to submit your order.", "alert");
            return;
        }

        // ⚡ SYNCHRONOUS: guest fields + address hide
        const guestFields = document.getElementById('guestOrderFields');
        if (guestFields) guestFields.classList.remove('hidden');
        const overviewAddr = document.getElementById('overviewAddress');
        if (overviewAddr) overviewAddr.style.display = 'none';

        // ⚡ SYNCHRONOUS: summary build
        const customerBubbles = document.querySelectorAll('.customer-bubble');
        let manualSummaryList = [];
        customerBubbles.forEach(bubble => {
            let text = bubble.innerText.trim();
            if (text) manualSummaryList.push("👉 " + text);
        });
        const captionData = draftData.images.filter(i => i.data.caption).map(i => "🖼️ Photo: " + i.data.caption);
        manualSummaryList = [...manualSummaryList, ...captionData];
        currentExtractedSummary = manualSummaryList.join("\n");

        if (!currentExtractedSummary && draftData.voices.length === 0 && draftData.images.length === 0 && draftData.videos.length === 0) {
            Dialog.show("Order Required", "Please enter order details or attach a file first.", "alert");
            return;
        }
        if (!currentExtractedSummary) {
            currentExtractedSummary = "Order details are in attached voice notes/images.";
        }

        // ⚡ SYNCHRONOUS: Step 1 content fill
        document.getElementById('overviewSummaryText').innerText = currentExtractedSummary;

        const imgContainer = document.getElementById('overviewImages');
        imgContainer.innerHTML = '';
        draftData.images.forEach(imgObj => {
            const objUrl = URL.createObjectURL(imgObj.data.file || imgObj.data);
            const cap = (imgObj.data.caption || "").replace(/'/g, "\\'").replace(/"/g, "&quot;");
            imgContainer.innerHTML += `
                <div class="relative w-[70px] h-[70px] rounded-lg overflow-hidden border border-gray-200 shadow-sm cursor-pointer active:scale-95 transition-transform"
                     onclick="openFullWithCaption('${objUrl}', '${cap}')">
                    <img src="${objUrl}" class="w-full h-full object-cover">
                    ${cap ? `<div class="absolute bottom-0 w-full bg-black/60 text-white text-[8px] p-0.5 text-center truncate">Caption</div>` : ''}
                </div>
            `;
        });

        const voiceContainer = document.getElementById('overviewVoices');
        voiceContainer.innerHTML = '';
        draftData.voices.forEach((vceObj, index) => {
            voiceContainer.innerHTML += `
                <div class="flex items-center gap-2 bg-blue-100 text-[#14508C] px-3 py-2 rounded-lg text-xs font-bold border border-blue-200">
                    <i class="fas fa-microphone"></i> Voice Note attached (${index + 1})
                </div>
            `;
        });

        // ⚡ SYNCHRONOUS: Step 2 ke sync fields fill
        const nameEl = document.getElementById('overviewName');
        if (nameEl) nameEl.value =
            localStorage.getItem('faster_name') || document.getElementById('editName').value || "";

        const phoneInput = document.getElementById('guestPhone');
        if (phoneInput) {
            phoneInput.value = localStorage.getItem('faster_phone') || '';
            const fromLink = sessionStorage.getItem('faster_phone_from_link') === 'true';
            if (fromLink && phoneInput.value) {
                phoneInput.readOnly = true;
                phoneInput.classList.add('bg-gray-100', 'cursor-not-allowed', 'text-gray-500');
            } else {
                phoneInput.readOnly = false;
                phoneInput.classList.remove('bg-gray-100', 'cursor-not-allowed', 'text-gray-500');
            }
        }

        const detailInput = document.getElementById('guestAddressDetail');
        if (detailInput) detailInput.value = localStorage.getItem('faster_address_detail') || '';

        // ⚡ INSTANT: Step 1 modal show
        document.getElementById('customerInfoModal').classList.add('hidden');
        document.getElementById('customerInfoModal').classList.remove('flex');
        document.getElementById('orderDetailsModal').classList.remove('hidden');
        document.getElementById('orderDetailsModal').classList.add('flex');

        // 🛡️ History push for mobile back button
        history.pushState({ modal: 'details' }, '');
        _overviewHistoryPushed = true;

        // 🔓 Guard release (modal khul gaya, button hidden hai)
        if (finalBtn) finalBtn.dataset.processing = 'false';

        // 🌐 BACKGROUND: async prefill (user ko block nahi karta)
        prefillCustomerInfoAsync();

    } catch (err) {
        console.error("[handleConfirmPrompt] error:", err);
        if (finalBtn) finalBtn.dataset.processing = 'false';
        Dialog.show("Error", err.message || "Kuch masla ho gaya.", "alert");
    }
}

// 🌐 BACKGROUND async prefill (city/area/block + fee)
async function prefillCustomerInfoAsync() {
    _prefillingOverview = true;   // ✅ Flag ON — clear logic skip hoga
    try {
        if (!navigator.onLine) return;
        await loadGuestCities();

        const savedCity  = localStorage.getItem('faster_city')  || '';
        const savedArea  = localStorage.getItem('faster_area')  || '';
        const savedBlock = localStorage.getItem('faster_block') || '';
        const citySel    = document.getElementById('guestCitySelect');
        if (!savedCity || !citySel) return;
        if (!Array.from(citySel.options).some(o => o.value === savedCity)) return;

        citySel.value = savedCity;
        await onGuestCityChange();

        const areaSel = document.getElementById('guestAreaSelect');
        if (!savedArea || !areaSel) return;
        if (!Array.from(areaSel.options).some(o => o.value === savedArea)) return;

        areaSel.value = savedArea;
        await onGuestAreaChange();

        if (savedBlock) {
            const blk = guestAreaBlocks.find(b => b.block_name === savedBlock);
            if (blk) selectGuestBlock(blk.block_name, blk.delivery_fee);
        }

        const city   = citySel.value || '';
        const area   = areaSel.value || '';
        const block  = document.getElementById('guestBlockSelected')?.value || '';
        const detail = document.getElementById('guestAddressDetail')?.value.trim() || '';
        const fee = await getFinalDeliveryFee(city, area, block, detail);
        const feeEl = document.getElementById('overviewDcAmount');
        if (feeEl) feeEl.innerText = `Rs. ${fee}`;
    } catch (e) {
        console.warn("Background prefill error:", e);
    } finally {
        _prefillingOverview = false;   // ✅ Flag OFF — user change pe clear hoga
    }
}

// 🛡️ Force-close (bypass history — success path ke liye)
function _forceCloseOverviewModals() {
    ['orderDetailsModal', 'customerInfoModal'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.classList.add('hidden'); el.classList.remove('flex'); }
    });
    _overviewHistoryPushed = false;
    const finalBtn = document.getElementById('finalSubmitBtn');
    if (finalBtn) finalBtn.dataset.processing = 'false';
}

// Header back arrow (Step 1) → browser history back
function closeOrderOverview(force = false) {
    if (force || !_overviewHistoryPushed) {
        _forceCloseOverviewModals();
        return;
    }
    history.back();  // popstate handler close karega
}

// Step 1 → Step 2
function goToCustomerInfo() {
    document.getElementById('orderDetailsModal').classList.add('hidden');
    document.getElementById('orderDetailsModal').classList.remove('flex');
    document.getElementById('customerInfoModal').classList.remove('hidden');
    document.getElementById('customerInfoModal').classList.add('flex');

    history.pushState({ modal: 'customer' }, '');
}

// Step 2 header back arrow → browser history back
function backToOrderDetails() {
    history.back();  // popstate handler Step 1 show karega
}

// 🛡️ Mobile back button handler
window.addEventListener('popstate', (e) => {
    const step1 = document.getElementById('orderDetailsModal');
    const step2 = document.getElementById('customerInfoModal');
    if (!step1 || !step2) return;

    const step1Open = !step1.classList.contains('hidden');
    const step2Open = !step2.classList.contains('hidden');
    if (!step1Open && !step2Open) return;

    const state = e.state;
    if (state && state.modal === 'details') {
        // Step 2 → Step 1
        step2.classList.add('hidden');
        step2.classList.remove('flex');
        step1.classList.remove('hidden');
        step1.classList.add('flex');
    } else {
        // Step 1 → close all
        _forceCloseOverviewModals();
    }
});

function openFullWithCaption(srcUrl, captionText) {
    const fv = document.getElementById('fullView'); 
    const fc = document.getElementById('fullCaption');
    fv.style.display = 'flex';
    document.getElementById('fullContent').innerHTML = `<img src="${srcUrl}" class="max-w-full max-h-[85vh] rounded object-contain transition-transform duration-300">`;
    
    if (captionText) {
        fc.innerText = captionText;
        fc.classList.remove('hidden');
    } else {
        fc.classList.add('hidden');
    }

    fv.onclick = function() {
        this.style.display = 'none';
        fc.classList.add('hidden');
    };
}

// Final Submission Execution Flow
async function confirmOrderFromOverview() {
    const { data: { session } } = await _supabase.auth.getSession();
    const isGuest = !session;
    const btn = document.getElementById('overviewSubmitBtn');

    // Inline Error Display Helper
    function showInlineError(title, message) {
        let existingError = document.getElementById('inlineOrderError');
        if(existingError) existingError.remove();

        const errDiv = document.createElement('div');
        errDiv.id = 'inlineOrderError';
        errDiv.className = 'bg-red-50 border border-red-200 p-3 mb-4 rounded-xl w-full flex gap-3 items-start shadow-sm transition-all';
        errDiv.innerHTML = `
            <i class="fas fa-exclamation-circle text-red-500 text-xl mt-0.5"></i>
            <div>
                <h3 class="text-sm font-extrabold text-red-800">${title}</h3>
                <p class="text-xs font-semibold text-red-600 mt-0.5">${message}</p>
            </div>
        `;
        btn.parentNode.insertBefore(errDiv, btn); 
        setTimeout(() => {
            let errorToRemove = document.getElementById('inlineOrderError');
            if(errorToRemove) errorToRemove.remove();
        }, 8000); 
    }

    let customerCity = localStorage.getItem('faster_city');
    let customerArea = localStorage.getItem('faster_area');

    if (isGuest) {
    customerCity = (document.getElementById('guestCitySelect')?.value || '').trim();
    customerArea = (document.getElementById('guestAreaSelect')?.value || '').trim();
    const guestBlock = (document.getElementById('guestBlockSelected')?.value || '').trim();
    if (!customerCity || !customerArea || !guestBlock) {
        showInlineError("Location Required", "City, area aur block select karein.");
        return;
    }
    localStorage.setItem('faster_city', customerCity);
    localStorage.setItem('faster_area', customerArea);
    localStorage.setItem('faster_block', guestBlock);
} else if (!customerArea || customerArea === "null" || !customerCity) {   // ✅ FIXED
        if (!customerId || customerId.trim() === '' || isNaN(customerId)) {
            await Dialog.show("Area Missing 📍", "Apna delivery area profile mein set karein.", "alert");
            window.location.href = "profile.html";
            return;
        }
        try {
            const { data: custData } = await _supabase.from('customers').select('city, area').eq('customer_id', customerId).single();
            if (custData && custData.area) {
                customerCity = custData.city; customerArea = custData.area;
                localStorage.setItem('faster_city', customerCity); localStorage.setItem('faster_area', customerArea);
            } else {
                await Dialog.show("Area Missing 📍", "Apna delivery area profile mein set karein.", "alert");
                window.location.href = "profile.html"; return;
            }
        } catch(e) { showInlineError("Network Error", "Area fetch nahi ho saka, internet check karein."); return; }
    }

    const safeAreaToSave = (customerArea || "").trim().toLowerCase();

    if (customerCity === "Other City" || customerArea === "Other Area") {
        showInlineError("🚀 Coming Soon!", "Maaf kijiye, abhi hamari service aapke ilaqay mein dastiyab nahi hai.");
        return; 
    }

    // Supabase Se Operation Timing Context Fetching
    let openHour = 8; 
    let closeHour = 1; 
    let realDBAreaName = customerArea; 

    try {
        const { data: areaData } = await _supabase
            .from('delivery_areas')
            .select('area_name, is_active, open_hour, close_hour') 
            .eq('city', customerCity)
            .ilike('area_name', customerArea) 
            .maybeSingle();

        if (areaData) {
            realDBAreaName = areaData.area_name;

            if (areaData.is_active === false) {
                showInlineError("⚠️ Service Unavailable", `Abhi ${realDBAreaName} mein hamari delivery service aarzi taur par band hai.`);
                return; 
            }
            if (areaData.open_hour !== null) openHour = areaData.open_hour;
            if (areaData.close_hour !== null) closeHour = areaData.close_hour;
        }
    } catch (err) {
        console.error("Area & Time check error: ", err);
    }

        const name = document.getElementById('overviewName').value.trim();

const city   = document.getElementById('guestCitySelect').value;
const area   = document.getElementById('guestAreaSelect').value;
const block  = document.getElementById('guestBlockSelected').value;
const detail = document.getElementById('guestAddressDetail')?.value.trim() || '';

let addr = [block, area, city].filter(Boolean).join(', ');
if (detail) addr += ', ' + detail;

const scheduleTime = document.getElementById('overviewSchedule').value;

if (!name || !addr) {
    showInlineError("Missing Information", "Name, city, area, block aur address detail zaroori hain.");
    return;
}
if (!detail) {
    showInlineError("Address Detail Required", "Ghar / street ki tafseel likhein.");
    return;
}
if (isGuest) {
    const guestPhone = document.getElementById('guestPhone')?.value.trim() || '';
    if (!guestPhone || guestPhone.length < 7) {
        showInlineError("Phone Required", "Valid WhatsApp phone number enter karein.");
        return;
    }
}

    // Dynamic Operating Hours Time Check Logic
    function timeToMinutes(val, fallback) {
        if (val === null || val === undefined || val === '') return fallback * 60;
        if (typeof val === 'string' && val.includes(':')) {
            const parts = val.split(':');
            return parseInt(parts[0]) * 60 + parseInt(parts[1]);
        }
        return parseInt(val) * 60;
    }

    function formatTimeMsg(val, fallback) {
        let h = fallback;
        let m = 0;
        if (val != null && val !== '') {
            if (typeof val === 'string' && val.includes(':')) {
                const parts = val.split(':');
                h = parseInt(parts[0]);
                m = parseInt(parts[1]);
            } else {
                h = parseInt(val);
            }
        }
        let ampm = h >= 12 ? 'PM' : 'AM';
        let h12 = h % 12;
        h12 = h12 ? h12 : 12;
        let mStr = m < 10 ? '0' + m : m;
        return `${h12}:${mStr} ${ampm}`;
    }

    const openMins = timeToMinutes(openHour, 8); 
    const closeMins = timeToMinutes(closeHour, 17); 
    
    const now = new Date();
    const currentMins = now.getHours() * 60 + now.getMinutes();

    let isShopClosed = false;
    if (openMins <= closeMins) {
        isShopClosed = (currentMins < openMins) || (currentMins >= closeMins);
    } else {
        isShopClosed = (currentMins >= closeMins) && (currentMins < openMins);
    }

    const openStr = formatTimeMsg(openHour, 8);
    const closeStr = formatTimeMsg(closeHour, 17);

    if (isShopClosed && !scheduleTime) {
        const msg = `Is waqt service time khatm hogya hai, aap apna order schedule kar sakte hain. (Timings: ${openStr} se ${closeStr})`;
        showInlineError("🕒 Service Closed", msg);
        return; 
    }

    if (scheduleTime) {
        const schedDate = new Date(scheduleTime);
        const schedMins = schedDate.getHours() * 60 + schedDate.getMinutes();
        
        let isSchedClosed = false;
        if (openMins <= closeMins) {
            isSchedClosed = (schedMins < openMins) || (schedMins >= closeMins);
        } else {
            isSchedClosed = (schedMins >= closeMins) && (schedMins < openMins);
        }

        if (isSchedClosed) {
            showInlineError("🕒 Invalid Schedule Time", `Aap band waqt mein order schedule nahi kar sakte. Hamari service ${openStr} se ${closeStr} tak open rehti hai, kripya open hour ke mutabiq time chunein.`);
            return; 
        }
    }

    btn.disabled = true; 
    btn.innerHTML = `<i class="fas fa-circle-notch fa-spin"></i> Processing...`; 
    btn.classList.replace('bg-orange-600', 'bg-gray-400');
    
    try {
        const editNameEl = document.getElementById('editName');
        if (editNameEl) editNameEl.value = name;
        
        const editAddressEl = document.getElementById('editAddress');
        if (editAddressEl) editAddressEl.value = addr;
        
        fullSavedAddress = addr;
        
        if (session) {
            await _supabase.from('customers').update({ name: name, address: addr }).eq('email', session.user.email);
        }

        // Safe Media Cloud Upload Handling - ab errors chup nahi rahenge, list mein collect hote hain
        const uploadErrors = [];
        const uploadAll = async (items, prefix, defaultExt) => {
            if (!items || items.length === 0) return "";
            const promises = items.map(async (item) => {
                try {
                    const file = item.data.file || item.data;
                    return await uploadToR2(file, "order-media", { mediaType: prefix });
                } catch (err) {
                    console.error(`Upload fail (${prefix}):`, err);
                    uploadErrors.push(`${prefix}: ${err.message || err}`);
                    return null; 
                }
            });
            const urls = await Promise.all(promises);
            return urls.filter(url => url !== null).join(","); 
        };
        
        const [imgURLs, vidURLs, vceURLs, docURLs] = await Promise.all([
            uploadAll(draftData.images, 'image', 'jpg'), uploadAll(draftData.videos, 'video', 'mp4'),
            uploadAll(draftData.voices, 'voice', 'webm'), uploadAll(draftData.docs, 'docs', 'pdf')
        ]);

        // Agar koi bhi file upload fail hui to order place hone se PEHLE customer ko dikhao
        if (uploadErrors.length > 0) {
            const proceed = await Dialog.show(
                "⚠️ Media Upload Failed",
                `Kuch files upload nahi ho saki:\n${uploadErrors.join("\n")}\n\nKya order text ke saath aage badhayein?`,
                "confirm"
            );
            if (!proceed) {
                btn.disabled = false;
                btn.innerHTML = `Confirm & Place Order <i class="fas fa-check-circle ml-1"></i>`;
                btn.classList.replace('bg-gray-400', 'bg-orange-600');
                return;
            }
        }

        let finalStatus = 'pending';
        let scheduledAtValue = null;
        if (scheduleTime) {
            finalStatus = 'scheduled'; 
            scheduledAtValue = new Date(scheduleTime).toISOString();
        }

                const userBlock = localStorage.getItem('faster_block') || "";
        const finalFee = await getFinalDeliveryFee(customerCity, customerArea, userBlock, addr);
                // Returning guest/customer: saari details yaad rakho
        localStorage.setItem('faster_name', name);
        localStorage.setItem('faster_city', customerCity);
        localStorage.setItem('faster_area', customerArea);
        localStorage.setItem('faster_block', block);
        localStorage.setItem('faster_address_detail', detail);

        // =========================================================
        // ✅ GUEST CUSTOMER ENSURE: customer_id har haal mein mile
        // =========================================================
        let finalCustomerId = customerId;
        const guestPhoneForOrder = isGuest 
            ? (document.getElementById('guestPhone')?.value.trim() || '') 
            : userPhone;

        if (isGuest && guestPhoneForOrder) {
            try {
                // 1. Phone se existing customer check karo
                const { data: existingCust, error: lookupErr } = await _supabase
                    .from('customers')
                    .select('customer_id')
                    .eq('phone', guestPhoneForOrder)
                    .maybeSingle();

                if (lookupErr) throw lookupErr;

                if (existingCust && existingCust.customer_id) {
                    finalCustomerId = existingCust.customer_id;
                    console.log("♻️ Existing customer reused:", finalCustomerId);
                } else {
                    // 2. Naya customer record banao
                    const { data: newCust, error: custErr } = await _supabase
                        .from('customers')
                        .insert([{
                            phone: guestPhoneForOrder,
                            name: name,
                            city: customerCity,
                            area: realDBAreaName,
                            block: userBlock
                        }])
                        .select('customer_id')
                        .single();

                    if (custErr) throw custErr;
                    finalCustomerId = newCust.customer_id;
                    console.log("🆕 New guest customer created:", finalCustomerId);
                }

                // 3. localStorage mein save karo (agli baar same user same id use karega)
                localStorage.setItem('faster_customer_id', String(finalCustomerId));
                localStorage.setItem('faster_phone', guestPhoneForOrder);
                localStorage.setItem('faster_name', name);
                localStorage.setItem('faster_city', customerCity);
                localStorage.setItem('faster_area', customerArea);
                customerId = String(finalCustomerId);

            } catch (custError) {
                console.error("Guest customer setup failed:", custError);
                showInlineError("Customer Setup Failed", "Aapka record set nahi ho saka. Baraye meharbani dobara koshish karein.");
                btn.disabled = false;
                btn.innerHTML = `Confirm & Place Order <i class="fas fa-check-circle ml-1"></i>`;
                btn.classList.replace('bg-gray-400', 'bg-orange-600');
                return;
            }
        }

        // Non-guest fallback: agar customerId khali hai to session se laao
        if (!isGuest && !finalCustomerId && session?.user?.email) {
            try {
                const { data: sessCust } = await _supabase
                    .from('customers')
                    .select('customer_id')
                    .eq('email', session.user.email)
                    .maybeSingle();
                if (sessCust?.customer_id) {
                    finalCustomerId = String(sessCust.customer_id);
                    customerId = finalCustomerId;
                    localStorage.setItem('faster_customer_id', finalCustomerId);
                }
            } catch (e) { console.warn("Session customer fetch failed:", e); }
        }

        // 4. Order insert karo — customer_id GUARANTEED
        const { error } = await _supabase.from('orders').insert([{
            customer_phone: guestPhoneForOrder, 
            customer_id: finalCustomerId || null,
            customer_name: name, 
            delivery_address: addr, 
            area: realDBAreaName, 
            order_details: currentExtractedSummary, 
            image_url: imgURLs, 
            video_url: vidURLs, 
            voice_url: vceURLs, 
            doc_url: docURLs, 
            status: finalStatus, 
            scheduled_at: scheduledAtValue, 
            dc_amount: finalFee 
        }]);
        
                if(error) throw error;
        
        _forceCloseOverviewModals();
        
        await Dialog.show("Success", "Your order has been placed successfully! ✅", "alert");
        window.location.href = "home.html";
        
    } catch (err) { 
        console.error("System Error: ", err);
        showInlineError("System Error", err.message || "Order place nahi ho saka.");
        
        btn.disabled = false; 
        btn.innerHTML = `Confirm & Place Order <i class="fas fa-check-circle ml-1"></i>`; 
        btn.classList.replace('bg-gray-400', 'bg-orange-600');
    }
}

// -----------------------------------------------------
// HYBRID DELIVERY FEE CALCULATION ENGINE & UTILS
// -----------------------------------------------------
function normalizeString(str) {
    if (!str) return "";
    return str.toLowerCase().replace(/\s+/g, ''); 
}

function levenshtein(a, b) {
    const an = a.length, bn = b.length;
    const matrix = Array.from({ length: an + 1 }, () => Array(bn + 1).fill(0));
    for (let i = 0; i <= an; i++) matrix[i][0] = i;
    for (let j = 0; j <= bn; j++) matrix[0][j] = j;
    for (let i = 1; i <= an; i++) {
        for (let j = 1; j <= bn; j++) {
            matrix[i][j] = Math.min(
                matrix[i - 1][j] + 1,
                matrix[i][j - 1] + 1,
                matrix[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
            );
        }
    }
    return matrix[an][bn];
}

async function getFinalDeliveryFee(cityName, areaName, userInputBlock, addressText = "") {
    const cleanCity = (cityName || "").trim();
    const cleanArea = (areaName || "").trim();

    // Customer override profile fee verification check
    if (customerId && !isNaN(customerId) && typeof userPhone !== 'undefined' && userPhone) {
        try {
            const { data: cust } = await _supabase
                .from('customers')
                .select('custom_delivery_fee')
                .eq('customer_id', customerId)
                .maybeSingle();
            if (cust && cust.custom_delivery_fee !== null && cust.custom_delivery_fee > 0) {
                console.log("🎯 Customer-specific delivery fee applied:", cust.custom_delivery_fee);
                return Number(cust.custom_delivery_fee);
            }
        } catch (e) {
            console.warn("Customer override fetch failed, falling back.", e);
        }
    }

    const cleanText = (text) => (text || "").trim()
        .replace(/[^a-zA-Z\s]/g, ' ')
        .replace(/\bblock\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const cleanBlockInput = cleanText(userInputBlock);
    const cleanAddress = cleanText(addressText);
    matchedBlockName = null;

    console.log("🔍 Fee lookup:", { cleanCity, cleanArea, blockInput: cleanBlockInput, address: cleanAddress });

    try {
        const { data: blocks, error: blockError } = await _supabase
            .from('delivery_blocks')
            .select('block_name, delivery_fee')
            .ilike('area_name', cleanArea);

        if (blockError) console.error("Block fetch error:", blockError);

        if (blocks && blocks.length > 0) {
            const allBlocks = blocks
                .map(b => ({
                    original: b.block_name.trim(),
                    tokens: (b.block_name || "").trim().toLowerCase().replace(/\bblock\b/gi, '').trim().split(/\s+/).filter(t => t.length > 0),
                    fee: Number(b.delivery_fee) || 0
                }))
                .filter(b => b.fee > 0) 
                .sort((a, b) => b.tokens.length - a.tokens.length);

            function normalizeToken(t) {
                if (!t) return '';
                let nt = t.toLowerCase();
                nt = nt.replace(/ee/g, 'i');
                nt = nt.replace(/oo/g, 'u');
                return nt;
            }

            const findBlock = (text, allowSingleLetters = true) => {
                if (!text) return null;
                const inputTokens = text.split(/\s+/).filter(t => t.length > 0);
                const normalizedInput = inputTokens.map(normalizeToken);

                for (const block of allBlocks) {
                    if (!allowSingleLetters && block.tokens.length === 1 && block.tokens[0].length === 1) continue;

                    const normalizedBlock = block.tokens.map(normalizeToken);

                    if (normalizedBlock.every(bt => normalizedInput.includes(bt))) {
                        return block;
                    }

                    if (block.tokens.every(bt => {
                        return inputTokens.some(it => {
                            if (it === bt) return true;
                            if (bt.length >= 4 && it.length >= 4 && levenshtein(bt, it) <= 1) return true;
                            return false;
                        });
                    })) {
                        return block;
                    }
                }
                return null;
            };

            if (cleanBlockInput) {
                const match = findBlock(cleanBlockInput, true);
                if (match) {
                    matchedBlockName = match.original;   
                    console.log("✅ Block matched from input:", match.original, match.fee);
                    return match.fee;
                }
            }
            if (cleanAddress) {
                const match = findBlock(cleanAddress, false);
                if (match) {
                    matchedBlockName = match.original;   
                    console.log("✅ Block detected from address:", match.original, match.fee);
                    return match.fee;
                }
            }

            console.warn("⚠️ No block matched. Falling back to area fee.");
        }

        const { data: areaData, error: areaError } = await _supabase
            .from('delivery_areas')
            .select('customer_delivery_fee')
            .ilike('city', cleanCity)
            .ilike('area_name', cleanArea)
            .maybeSingle();

        if (!areaError && areaData) {
            const fee = Number(areaData.customer_delivery_fee) || 0;
            console.log("🏠 Area fee fallback:", fee);
            return fee;
        }

        return 0;
    } catch (err) {
        console.error("Fee calculation error:", err);
        return 0;
    }
}
