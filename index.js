/* =====================================================
   Faster Delivery — index.js
   Google sign-in + customer Name/Number registration.
   ===================================================== */

const _supabase = supabase.createClient(
    "https://hkabhikizdlbavfkualt.supabase.co",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhrYWJoaWtpemRsYmF2Zmt1YWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0ODgyMjUsImV4cCI6MjA5MjA2NDIyNX0.iMlS6-M1aylW8K915LPYDHOg7qUxwu5GelH_CPHLP2U"
);

function showLoader(show) {
    document.getElementById('mainLoader')?.classList.toggle('hidden', !show);
}

function showGoogleLogin() {
    document.getElementById('googleLoginSection')?.classList.remove('hidden');
    document.getElementById('profileFormSection')?.classList.add('hidden');
}

function showProfileForm() {
    document.getElementById('googleLoginSection')?.classList.add('hidden');
    document.getElementById('profileFormSection')?.classList.remove('hidden');
}

// ==== AUTH & REDIRECTION ====
async function checkAuthState() {
    try {
        if (!navigator.onLine) {
            showGoogleLogin();
            return;
        }

        const { data: { session }, error } = await _supabase.auth.getSession();
        if (error) throw error;

        if (!session?.user) {
            showGoogleLogin();
            return;
        }

        const userEmail = String(session.user.email || '').trim().toLowerCase();
        if (!userEmail) throw new Error('Google account email was not returned. Please try again.');

        const googleName = session.user.user_metadata?.full_name
            || session.user.user_metadata?.name
            || '';
        const loggedOutFlag = localStorage.getItem('faster_logged_out');

        const { data: cust, error: customerError } = await _supabase
            .from('customers')
            .select('customer_id, phone, name')
            .eq('email', userEmail)
            .maybeSingle();

        if (customerError) throw customerError;

        // Existing registered customers go directly to the app as before.
        if (cust?.phone && loggedOutFlag !== 'true') {
            localStorage.setItem('faster_phone', cust.phone);
            localStorage.setItem('faster_name', cust.name || googleName || '');
            if (cust.customer_id) {
                localStorage.setItem('faster_customer_id', String(cust.customer_id));
            }
            window.location.replace('home.html');
            return;
        }

        if (loggedOutFlag === 'true') {
            localStorage.removeItem('faster_logged_out');
        }

        document.getElementById('nameInput').value = cust?.name || googleName;
        document.getElementById('phoneInput').value = cust?.phone || '';
        showProfileForm();
    } catch (err) {
        console.error('Auth check error:', err);
        showGoogleLogin();
    } finally {
        showLoader(false);
    }
}

async function loginWithGoogle() {
    if (!navigator.onLine) {
        alert('No internet connection. Please try again.');
        return;
    }

    const { error } = await _supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
            redirectTo: 'https://waseemakramkhan126-max.github.io/faster-v2/index.html'
        }
    });

    if (error) alert(error.message);
}

function normalizePhoneNumber(value) {
    let phone = String(value || '').replace(/\D/g, '');

    // Convert Pakistani local format (03xx...) to international format (923xx...).
    if (phone.startsWith('0')) {
        phone = '92' + phone.substring(1);
    } else if (!phone.startsWith('92') && phone.length === 10) {
        phone = '92' + phone;
    }

    return phone;
}

function showSaveButtonError() {
    const btn = document.getElementById('saveBtn');
    btn.disabled = false;
    document.getElementById('btnIcon').className = 'fas fa-arrow-right';
    document.getElementById('btnText').textContent = 'Save & Continue';
}

// ==== SAVE CUSTOMER NAME + NUMBER ====
async function saveProfile() {
    const name = document.getElementById('nameInput').value.trim();
    const phone = normalizePhoneNumber(document.getElementById('phoneInput').value);

    if (!name || !phone) {
        alert('Please enter your name and phone number.');
        return;
    }

    if (phone.length < 11 || phone.length > 15) {
        alert('Please enter a valid phone number.');
        return;
    }

    const btn = document.getElementById('saveBtn');
    btn.disabled = true;
    document.getElementById('btnIcon').className = 'fas fa-spinner fa-spin';
    document.getElementById('btnText').textContent = 'Saving...';

    try {
        const { data: { session }, error: sessionError } = await _supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.user?.email) {
            throw new Error('Your Google session has expired. Please sign in again.');
        }

        const userEmail = session.user.email.trim().toLowerCase();

        // Find a customer/guest already using this phone number.
        const { data: guestRecord, error: phoneLookupError } = await _supabase
            .from('customers')
            .select('customer_id, email')
            .eq('phone', phone)
            .maybeSingle();
        if (phoneLookupError) throw phoneLookupError;

        // Find this Google account's existing customer record.
        const { data: emailRecord, error: emailLookupError } = await _supabase
            .from('customers')
            .select('customer_id')
            .eq('email', userEmail)
            .maybeSingle();
        if (emailLookupError) throw emailLookupError;

        let finalCustomerId = null;
        const customerDetails = { name, phone };

        if (guestRecord) {
            if (guestRecord.email === userEmail) {
                // Same Google account and phone: update only the two form fields.
                const { data, error } = await _supabase
                    .from('customers')
                    .update(customerDetails)
                    .eq('customer_id', guestRecord.customer_id)
                    .select('customer_id');
                if (error) throw error;
                if (data?.[0]) finalCustomerId = data[0].customer_id;
            } else if (guestRecord.email && !guestRecord.email.includes('@faster.local')) {
                throw new Error('This phone number is already registered with another account. Please enter your own number.');
            } else {
                // Link an existing guest/WhatsApp customer to this Google account.
                if (emailRecord && emailRecord.customer_id !== guestRecord.customer_id) {
                    const { error: deleteError } = await _supabase
                        .from('customers')
                        .delete()
                        .eq('customer_id', emailRecord.customer_id);
                    if (deleteError) throw deleteError;
                }

                const { data, error } = await _supabase
                    .from('customers')
                    .update({ email: userEmail, ...customerDetails })
                    .eq('customer_id', guestRecord.customer_id)
                    .select('customer_id');
                if (error) throw error;
                if (data?.[0]) finalCustomerId = data[0].customer_id;
            }
        } else if (emailRecord) {
            // Existing email record: add/update its phone and name.
            const { data, error } = await _supabase
                .from('customers')
                .update(customerDetails)
                .eq('customer_id', emailRecord.customer_id)
                .select('customer_id');
            if (error) {
                if (error.code === '23505') {
                    throw new Error('This phone number is already registered with another account.');
                }
                throw error;
            }
            if (data?.[0]) finalCustomerId = data[0].customer_id;
        } else {
            // New Google customer: only email, name and phone are required here.
            const { data, error } = await _supabase
                .from('customers')
                .insert([{ email: userEmail, ...customerDetails }])
                .select('customer_id');
            if (error) {
                if (error.code === '23505') {
                    throw new Error('This phone number is already registered with another account.');
                }
                throw error;
            }
            if (data?.[0]) finalCustomerId = data[0].customer_id;
        }

        // Link older orders that were created before the customer_id was assigned.
        if (finalCustomerId) {
            const { error: backfillError } = await _supabase
                .from('orders')
                .update({ customer_id: finalCustomerId })
                .eq('customer_phone', phone)
                .is('customer_id', null);
            if (backfillError) {
                console.warn('Could not link older customer orders:', backfillError);
            }
        }

        localStorage.setItem('faster_phone', phone);
        localStorage.setItem('faster_name', name);
        if (finalCustomerId) {
            localStorage.setItem('faster_customer_id', String(finalCustomerId));
        }

        window.location.replace('home.html');
    } catch (err) {
        console.error('Customer save error:', err);
        alert(err.message || 'Could not save your details. Please try again.');
        showSaveButtonError();
    }
}

// ==== INIT ====
window.addEventListener('DOMContentLoaded', checkAuthState);
