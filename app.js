(function () {
  const SESSION_MINUTES = 30;
  const INTERNAL_BUCKET = 'internal-files';
  const MEMBERSHIP_SUCCESS_PARAM = 'checkout';
  const CONTACT_EMAIL = window.PUCO_CONTACT_EMAIL || 'admin@pkuco.org';

  const state = {
    supabase: null,
    activityBound: false,
    logoutTimer: null,
  };

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

  function fmt(value) {
    if (!value) return '—';
    try {
      return new Date(value).toLocaleString();
    } catch {
      return value;
    }
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function setText(el, text, hidden = false) {
    if (!el) return;
    el.hidden = hidden;
    el.textContent = text || '';
  }

  function showError(form, text) {
    const error = form?.querySelector('.form-error, .auth-error');
    if (!error) return;
    error.hidden = false;
    error.textContent = text || 'Something went wrong.';
  }

  function clearFormState(form) {
    if (!form) return;
    form.querySelectorAll('.form-error, .auth-error, .form-success').forEach((node) => {
      node.hidden = true;
      node.textContent = '';
    });
  }

  function setupMenu() {
    const menuToggle = document.querySelector('.menu-toggle');
    const nav = document.querySelector('.main-nav');
    if (menuToggle && nav) {
      menuToggle.addEventListener('click', () => nav.classList.toggle('show'));
    }
  }

  async function setupContactForm() {
    const form = document.querySelector('.contact-form[data-ajax="true"]');
    if (!form) return;
    const notice = form.querySelector('.form-success');
    const errorBox = form.querySelector('.form-error');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (notice) notice.hidden = true;
      if (errorBox) errorBox.hidden = true;
      const button = form.querySelector('button[type="submit"]');
      const original = button ? button.textContent : '';
      if (button) {
        button.disabled = true;
        button.textContent = 'Sending...';
      }
      try {
        const endpoint = (window.PUCO_CONTACT_FORM_ENDPOINT || form.getAttribute('action') || '').trim();
        const name = form.querySelector('[name="name"]')?.value?.trim() || '';
        const email = form.querySelector('[name="email"]')?.value?.trim() || '';
        const message = form.querySelector('[name="message"]')?.value?.trim() || '';

        const isPlaceholder = !endpoint || endpoint.includes('your-form-id');
        if (isPlaceholder) {
          const subject = encodeURIComponent(`COPKU website contact from ${name || 'visitor'}`);
          const body = encodeURIComponent(`Name: ${name}
Email: ${email}

${message}`);
          window.location.href = `mailto:${encodeURIComponent(CONTACT_EMAIL)}?subject=${subject}&body=${body}`;
          form.reset();
          if (notice) {
            notice.hidden = false;
            notice.textContent = `Your mail app has been opened. If it did not open, please email ${CONTACT_EMAIL} directly.`;
          }
          return;
        }

        const response = await fetch(endpoint, {
          method: 'POST',
          body: new FormData(form),
          headers: { Accept: 'application/json' },
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || payload?.errors?.[0]?.message || 'Submission failed');
        form.reset();
        if (notice) {
          notice.hidden = false;
          notice.textContent = 'Sent successfully.';
        }
      } catch (error) {
        if (errorBox) {
          errorBox.hidden = false;
          errorBox.textContent = error?.message || `Message could not be sent right now. Please email ${CONTACT_EMAIL} directly.`;
        }
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = original || 'Send Message';
        }
      }
    });
  }

  function getSupabase() {
    if (state.supabase) return state.supabase;
    if (!window.supabase || !window.PUCO_SUPABASE_URL || !window.PUCO_SUPABASE_ANON_KEY) return null;
    state.supabase = window.supabase.createClient(window.PUCO_SUPABASE_URL, window.PUCO_SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    return state.supabase;
  }

  async function getSession() {
    const supabase = getSupabase();
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession();
    return data.session || null;
  }

  async function getCurrentUser() {
    const session = await getSession();
    return session?.user || null;
  }

  async function signOutAndRedirect() {
    const supabase = getSupabase();
    if (supabase) await supabase.auth.signOut();
    window.location.href = '/login/';
  }

  function resetAutoLogoutCountdown() {
    clearTimeout(state.logoutTimer);
    state.logoutTimer = setTimeout(async () => {
      alert('You have been logged out due to inactivity.');
      await signOutAndRedirect();
    }, SESSION_MINUTES * 60 * 1000);
  }

  function bindSessionWatch() {
    if (state.activityBound) return;
    state.activityBound = true;
    ['click', 'keydown', 'mousemove', 'scroll', 'touchstart'].forEach((eventName) => {
      window.addEventListener(eventName, resetAutoLogoutCountdown, { passive: true });
    });
    resetAutoLogoutCountdown();
  }

  function requireSupabaseMessage(container, text) {
    if (!container) return;
    container.innerHTML = `<div class="panel"><h3>Supabase is not configured yet.</h3><p>${escapeHtml(text)}</p></div>`;
  }

  async function fetchMyProfile() {
    const supabase = getSupabase();
    const user = await getCurrentUser();
    if (!supabase || !user) return null;
    const { data, error } = await supabase.from('profiles').select('*').eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function fetchVisibleContacts(me) {
    const supabase = getSupabase();
    if (!supabase || !me) return [];
    if (me.role === 'admin') {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .in('role', ['admin', 'internal'])
        .neq('user_id', me.user_id)
        .order('role')
        .order('full_name');
      if (error) throw error;
      return data || [];
    }

    const { data: admins, error: adminError } = await supabase
      .from('profiles')
      .select('*')
      .eq('role', 'admin')
      .order('full_name');
    if (adminError) throw adminError;

    if (!me.can_contact_members) return (admins || []).filter((row) => row.user_id !== me.user_id);

    const { data: members, error: memberError } = await supabase
      .from('profiles')
      .select('*')
      .eq('role', 'internal')
      .neq('user_id', me.user_id)
      .order('full_name');
    if (memberError) throw memberError;

    return [...(admins || []), ...(members || [])].filter((row) => row.user_id !== me.user_id);
  }

  async function fetchAdminAccountList() {
    const supabase = getSupabase();
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .in('role', ['admin', 'internal'])
      .order('role')
      .order('full_name');
    if (error) throw error;
    return data || [];
  }

  async function uploadInternalAttachment(file, folder) {
    const supabase = getSupabase();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${folder}/${Date.now()}-${safeName}`;
    const { error } = await supabase.storage.from(INTERNAL_BUCKET).upload(path, file, {
      cacheControl: '3600',
      upsert: false,
    });
    if (error) throw error;
    return path;
  }

  async function getSignedFileUrl(path) {
    if (!path) return '';
    const supabase = getSupabase();
    const { data, error } = await supabase.storage.from(INTERNAL_BUCKET).createSignedUrl(path, 60 * 10);
    if (error) throw error;
    return data?.signedUrl || '';
  }

  async function fetchAnnouncementInbox(me) {
    const supabase = getSupabase();
    if (me.role === 'admin') {
      const { data, error } = await supabase.from('internal_messages').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    }

    const [{ data: recipientRows, error: recipientError }, { data: broadcasts, error: broadcastError }] = await Promise.all([
      supabase.from('internal_message_recipients').select('message_id').eq('user_id', me.user_id),
      supabase.from('internal_messages').select('*').eq('broadcast', true).order('created_at', { ascending: false }),
    ]);
    if (recipientError) throw recipientError;
    if (broadcastError) throw broadcastError;

    const ids = [...new Set((recipientRows || []).map((row) => row.message_id))];
    let directMessages = [];
    if (ids.length) {
      const { data, error } = await supabase.from('internal_messages').select('*').in('id', ids).order('created_at', { ascending: false });
      if (error) throw error;
      directMessages = data || [];
    }

    const map = new Map();
    [...(broadcasts || []), ...directMessages].forEach((item) => map.set(item.id, item));
    return [...map.values()].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  function renderAttachmentBlock(item) {
    if (!item?.signedUrl) return '';
    const isImage = (item.attachment_type || '').startsWith('image/');
    return `
      <div class="attachment-box">
        ${isImage ? `<img src="${item.signedUrl}" alt="${escapeHtml(item.attachment_name || 'attachment')}" class="attachment-preview" />` : ''}
        <a class="text-link" href="${item.signedUrl}" download="${escapeHtml(item.attachment_name || 'attachment')}">Download ${escapeHtml(item.attachment_name || 'attachment')}</a>
      </div>
    `;
  }

  async function fetchThreadMessages(me, selectedContactId) {
    const supabase = getSupabase();
    const [sent, received] = await Promise.all([
      supabase.from('internal_chat_messages').select('*').eq('sender_user_id', me.user_id).eq('recipient_user_id', selectedContactId).order('created_at', { ascending: true }),
      supabase.from('internal_chat_messages').select('*').eq('sender_user_id', selectedContactId).eq('recipient_user_id', me.user_id).order('created_at', { ascending: true }),
    ]);
    if (sent.error) throw sent.error;
    if (received.error) throw received.error;
    const merged = [...(sent.data || []), ...(received.data || [])].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    return await Promise.all(merged.map(async (item) => {
      if (!item.attachment_path) return { ...item, signedUrl: '' };
      try {
        return { ...item, signedUrl: await getSignedFileUrl(item.attachment_path) };
      } catch {
        return { ...item, signedUrl: '' };
      }
    }));
  }

  async function renderInternalPortal() {
    const root = $('#internal-portal');
    if (!root) return;
    const supabase = getSupabase();
    if (!supabase) {
      requireSupabaseMessage(root, 'Open site/config.js, fill in your Supabase URL and anon key, then refresh the page.');
      return;
    }

    const user = await getCurrentUser();
    if (!user) {
      window.location.href = '/login/';
      return;
    }

    let me;
    try {
      me = await fetchMyProfile();
    } catch (error) {
      requireSupabaseMessage(root, error.message || 'Could not load profile.');
      return;
    }

    if (!me || !['admin', 'internal'].includes(me.role)) {
      await supabase.auth.signOut();
      window.location.href = '/login/';
      return;
    }

    bindSessionWatch();

    let contacts = [];
    let announcements = [];
    let accountsForAdmin = [];
    let contactsError = '';
    let announcementsError = '';

    try { contacts = await fetchVisibleContacts(me); } catch (error) { contactsError = error.message || 'Could not load contacts.'; }
    try { announcements = await fetchAnnouncementInbox(me); } catch (error) { announcementsError = error.message || 'Could not load announcements.'; }
    if (me.role === 'admin') {
      try { accountsForAdmin = await fetchAdminAccountList(); } catch (error) { contactsError = contactsError || error.message || 'Could not load internal accounts.'; }
    }

    const announcementItems = await Promise.all(announcements.map(async (item) => {
      if (!item.attachment_path) return { ...item, signedUrl: '' };
      try {
        return { ...item, signedUrl: await getSignedFileUrl(item.attachment_path) };
      } catch {
        return { ...item, signedUrl: '' };
      }
    }));

    const selectedContactId = root.dataset.selectedContactId && contacts.some((c) => c.user_id === root.dataset.selectedContactId)
      ? root.dataset.selectedContactId
      : contacts[0]?.user_id || '';
    root.dataset.selectedContactId = selectedContactId;
    const selectedContact = contacts.find((item) => item.user_id === selectedContactId) || null;

    let threadMessages = [];
    if (selectedContact) {
      try {
        threadMessages = await fetchThreadMessages(me, selectedContact.user_id);
      } catch (error) {
        requireSupabaseMessage(root, error.message || 'Could not load conversation.');
        return;
      }
    }

    if (me.role !== 'admin') accountsForAdmin = [];

    root.innerHTML = `
      <div class="dashboard-shell">
        <aside class="dashboard-sidebar panel">
          <span class="tag">${me.role === 'admin' ? 'Administrator' : 'Internal member'}</span>
          <h2>${escapeHtml(me.full_name || me.email)}</h2>
          <p>${escapeHtml(me.email)}</p>
          <p class="small-note">Automatic logout after ${SESSION_MINUTES} minutes of inactivity.</p>
          ${me.role === 'internal' && !me.can_contact_members ? '<p class="small-note">Your member-to-member messaging is currently limited to the administrator.</p>' : ''}
          <button class="btn btn-secondary logout-btn" type="button">Logout</button>
        </aside>
        <div class="dashboard-main">
          <section class="panel">
            <p class="eyebrow">Announcements</p>
            <h3>${me.role === 'admin' ? 'Internal notices and files you have sent' : 'Files and notices from the administrator'}</h3>
            ${announcementsError ? `<p class="form-error small-note">${escapeHtml(announcementsError)}</p>` : ''}
            <div class="inbox-list">
              ${announcementItems.length ? announcementItems.map((item) => `
                <article class="message-card">
                  <div class="message-top">
                    <strong>${escapeHtml(item.title || 'Untitled')}</strong>
                    <span>${fmt(item.created_at)}</span>
                  </div>
                  <p>${escapeHtml(item.body || '')}</p>
                  ${renderAttachmentBlock(item)}
                  <p class="small-note">From: ${escapeHtml(item.from_email || 'admin@pkuco.org')}</p>
                </article>
              `).join('') : '<p>No files or messages yet.</p>'}
            </div>
          </section>

          <section class="panel">
            <div class="panel-head-split">
              <div>
                <p class="eyebrow">Messages</p>
                <h3>Internal chat</h3>
              </div>
              <p class="small-note">${me.role === 'admin' ? 'You can contact every internal account.' : 'Select a contact to read or send messages.'}</p>
            </div>
            <div class="chat-layout">
              <div class="chat-contacts">
                ${contactsError ? `<p class="form-error small-note">${escapeHtml(contactsError)}</p>` : ''}
                ${contacts.length ? contacts.map((item) => `
                  <button class="contact-item ${item.user_id === selectedContactId ? 'active' : ''}" type="button" data-contact-id="${item.user_id}">
                    <strong>${escapeHtml(item.full_name || item.email)}</strong>
                    <span>${escapeHtml(item.role === 'admin' ? 'Administrator' : 'Internal member')}</span>
                  </button>
                `).join('') : '<p class="small-note">No contacts available yet.</p>'}
              </div>
              <div class="chat-thread-wrap">
                ${selectedContact ? `
                  <div class="chat-thread-head">
                    <div>
                      <strong>${escapeHtml(selectedContact.full_name || selectedContact.email)}</strong>
                      <p>${escapeHtml(selectedContact.email)}</p>
                    </div>
                  </div>
                  <div class="chat-thread">
                    ${threadMessages.length ? threadMessages.map((item) => `
                      <article class="chat-bubble ${item.sender_user_id === me.user_id ? 'mine' : ''}">
                        <div class="chat-meta">${item.sender_user_id === me.user_id ? 'You' : escapeHtml(selectedContact.full_name || selectedContact.email)} · ${fmt(item.created_at)}</div>
                        ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
                        ${renderAttachmentBlock(item)}
                      </article>
                    `).join('') : '<p class="small-note">No messages in this conversation yet.</p>'}
                  </div>
                  <form id="internal-chat-form" class="stack-form compact-form" enctype="multipart/form-data">
                    <input type="hidden" name="recipientId" value="${selectedContact.user_id}" />
                    <textarea name="body" rows="4" placeholder="Write a message"></textarea>
                    <input type="file" name="attachment" />
                    <button class="btn btn-primary" type="submit">Send message</button>
                    <p class="form-success small-note" hidden></p>
                    <p class="form-error small-note" hidden></p>
                  </form>
                ` : '<p class="small-note">Choose a contact to start reading or sending messages.</p>'}
              </div>
            </div>
          </section>

          <section class="panel">
            <p class="eyebrow">Security</p>
            <h3>Change your password</h3>
            <form id="change-password-form" class="stack-form compact-form">
              <input type="password" name="newPassword" placeholder="New password" minlength="8" required />
              <button class="btn btn-primary" type="submit">Update password</button>
              <p class="form-success small-note" hidden></p>
              <p class="form-error small-note" hidden></p>
            </form>
          </section>

          ${me.role === 'admin' ? `
          <section class="panel">
            <p class="eyebrow">Create account</p>
            <h3>Add a new internal member</h3>
            <form id="create-internal-account" class="stack-form compact-form">
              <input type="text" name="name" placeholder="Member name" required />
              <input type="email" name="email" placeholder="Initial username / email" required />
              <input type="text" name="password" placeholder="Initial password" minlength="8" required />
              <button class="btn btn-primary" type="submit">Create internal account</button>
              <p class="form-success small-note" hidden></p>
              <p class="form-error small-note" hidden></p>
            </form>
          </section>

          <section class="panel">
            <p class="eyebrow">Internal accounts</p>
            <h3>Manage members and messaging permissions</h3>
            <div class="account-table">
              ${accountsForAdmin.map((item) => `
                <div class="account-row">
                  <div>
                    <strong>${escapeHtml(item.full_name || item.email)}</strong>
                    <p>${escapeHtml(item.email)}</p>
                  </div>
                  <div class="account-actions">
                    ${item.role === 'admin' ? '<span class="tag">Admin</span>' : `<button class="btn btn-secondary btn-sm toggle-contact" data-user-id="${item.user_id}" data-enabled="${item.can_contact_members ? 'yes' : 'no'}" type="button">${item.can_contact_members ? 'Disable member messaging' : 'Enable member messaging'}</button>`}
                    ${item.user_id !== me.user_id ? `<button class="btn btn-secondary btn-sm delete-account" data-user-id="${item.user_id}" data-email="${escapeHtml(item.email)}" type="button">Delete</button>` : ''}
                  </div>
                </div>
              `).join('')}
            </div>
          </section>

          <section class="panel">
            <p class="eyebrow">Send updates</p>
            <h3>Send text, image, or file to members</h3>
            <form id="send-announcement-form" class="stack-form compact-form" enctype="multipart/form-data">
              <input type="text" name="title" placeholder="Title" required />
              <textarea name="body" rows="5" placeholder="Message"></textarea>
              <div class="recipient-box">
                <label class="checkline"><input type="checkbox" name="broadcast" value="yes" /> Broadcast to all internal members</label>
                <div class="recipient-grid">
                  ${accountsForAdmin.filter((item) => item.role === 'internal').map((item) => `<label class="checkline"><input type="checkbox" name="recipients" value="${item.user_id}" /> ${escapeHtml(item.full_name || item.email)}</label>`).join('') || '<p class="small-note">Create members first to choose recipients.</p>'}
                </div>
              </div>
              <input type="file" name="attachment" />
              <button class="btn btn-primary" type="submit">Send to selected members</button>
              <p class="form-success small-note" hidden></p>
              <p class="form-error small-note" hidden></p>
            </form>
          </section>` : ''}
        </div>
      </div>
    `;

    $$('.logout-btn', root).forEach((btn) => btn.addEventListener('click', signOutAndRedirect));

    $$('.contact-item', root).forEach((btn) => btn.addEventListener('click', async () => {
      root.dataset.selectedContactId = btn.dataset.contactId || '';
      await renderInternalPortal();
    }));

    const passwordForm = $('#change-password-form', root);
    passwordForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(passwordForm);
      try {
        const { error } = await supabase.auth.updateUser({ password: passwordForm.newPassword.value });
        if (error) throw error;
        passwordForm.reset();
        setText($('.form-success', passwordForm), 'Password updated successfully.', false);
      } catch (error) {
        setText($('.form-error', passwordForm), error.message || 'Could not update password.', false);
      }
    });

    const chatForm = $('#internal-chat-form', root);
    chatForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(chatForm);
      const body = chatForm.body.value.trim();
      const file = $('input[name="attachment"]', chatForm).files?.[0] || null;
      if (!body && !file) {
        setText($('.form-error', chatForm), 'Write a message or attach a file before sending.', false);
        return;
      }
      const button = $('button[type="submit"]', chatForm);
      const original = button?.textContent || 'Send message';
      if (button) {
        button.disabled = true;
        button.textContent = 'Sending...';
      }
      try {
        let attachmentPath = null;
        if (file) attachmentPath = await uploadInternalAttachment(file, `chat/${me.user_id}`);
        const { error } = await supabase.from('internal_chat_messages').insert({
          sender_user_id: me.user_id,
          recipient_user_id: chatForm.recipientId.value,
          body,
          attachment_path: attachmentPath,
          attachment_name: file?.name || null,
          attachment_type: file?.type || null,
        });
        if (error) throw error;
        chatForm.reset();
        await renderInternalPortal();
        const thread = document.querySelector('.chat-thread');
        if (thread) thread.scrollTop = thread.scrollHeight;
      } catch (error) {
        setText($('.form-error', chatForm), error.message || 'Could not send message.', false);
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
      }
    });

    const createForm = $('#create-internal-account', root);
    createForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(createForm);
      const button = $('button[type="submit"]', createForm);
      const original = button?.textContent || 'Create internal account';
      if (button) {
        button.disabled = true;
        button.textContent = 'Creating...';
      }
      try {
        const response = await supabase.functions.invoke('create-internal-user', {
          body: {
            full_name: createForm.name.value.trim(),
            email: createForm.email.value.trim().toLowerCase(),
            password: createForm.password.value,
          },
        });
        if (response.error) throw response.error;
        createForm.reset();
        setText($('.form-success', createForm), 'Internal account created.', false);
        await renderInternalPortal();
      } catch (error) {
        setText($('.form-error', createForm), error.message || 'Could not create account.', false);
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
      }
    });

    $$('.toggle-contact', root).forEach((btn) => btn.addEventListener('click', async () => {
      const nextEnabled = btn.dataset.enabled !== 'yes';
      try {
        const { error } = await supabase.from('profiles').update({ can_contact_members: nextEnabled }).eq('user_id', btn.dataset.userId);
        if (error) throw error;
        await renderInternalPortal();
      } catch (error) {
        alert(error.message || 'Could not update messaging permission.');
      }
    }));

    $$('.delete-account', root).forEach((btn) => btn.addEventListener('click', async () => {
      const email = btn.dataset.email || 'this account';
      if (!window.confirm(`Delete ${email}? This cannot be undone.`)) return;
      try {
        const response = await supabase.functions.invoke('delete-internal-user', {
          body: { user_id: btn.dataset.userId },
        });
        if (response.error) throw response.error;
        await renderInternalPortal();
      } catch (error) {
        alert(error.message || 'Could not delete account.');
      }
    }));

    const sendForm = $('#send-announcement-form', root);
    sendForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(sendForm);
      const button = $('button[type="submit"]', sendForm);
      const original = button?.textContent || 'Send to selected members';
      if (button) {
        button.disabled = true;
        button.textContent = 'Sending...';
      }
      try {
        const broadcast = $('input[name="broadcast"]', sendForm).checked;
        const recipientIds = $$('input[name="recipients"]:checked', sendForm).map((input) => input.value);
        if (!broadcast && recipientIds.length === 0) throw new Error('Choose at least one recipient or enable broadcast.');
        const messageId = crypto.randomUUID();
        const file = $('input[name="attachment"]', sendForm).files?.[0] || null;
        let attachmentPath = null;
        if (file) attachmentPath = await uploadInternalAttachment(file, `announcement/${messageId}`);

        const { error: insertError } = await supabase.from('internal_messages').insert({
          id: messageId,
          title: sendForm.title.value.trim(),
          body: sendForm.body.value.trim(),
          from_user_id: me.user_id,
          from_email: me.email,
          broadcast,
          attachment_path: attachmentPath,
          attachment_name: file?.name || null,
          attachment_type: file?.type || null,
        });
        if (insertError) throw insertError;

        if (!broadcast && recipientIds.length) {
          const rows = recipientIds.map((userId) => ({ message_id: messageId, user_id: userId }));
          const { error: recipientsError } = await supabase.from('internal_message_recipients').insert(rows);
          if (recipientsError) throw recipientsError;
        }
        sendForm.reset();
        setText($('.form-success', sendForm), 'Announcement sent.', false);
        await renderInternalPortal();
      } catch (error) {
        setText($('.form-error', sendForm), error.message || 'Could not send message.', false);
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
      }
    });
  }

  async function setupInternalLogin() {
    const form = $('#internal-login-form');
    if (!form) return;
    const supabase = getSupabase();
    if (!supabase) {
      showError(form, 'Supabase is not configured yet. Please add your project URL and anon key in config.js.');
      return;
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(form);
      const button = $('button[type="submit"]', form);
      const original = button?.textContent || 'Login';
      if (button) {
        button.disabled = true;
        button.textContent = 'Logging in...';
      }
      try {
        const email = form.email.value.trim().toLowerCase();
        const password = form.password.value;
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        const profile = await fetchMyProfile();
        if (!profile || !['admin', 'internal'].includes(profile.role)) {
          await supabase.auth.signOut();
          throw new Error('This account is not an internal account.');
        }
        window.location.href = '/portal/internal/';
      } catch (error) {
        showError(form, error.message || 'Incorrect email or password.');
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
      }
    });
  }

  async function setupMembershipAuth() {
    const supabase = getSupabase();
    const checkoutForm = $('#membership-checkout-form');
    const loginForm = $('#membership-login-form');
    const checkoutSuccess = $('#membership-checkout-success');
    const checkoutError = $('#membership-checkout-error');
    const activationHint = $('#membership-activation-hint');

    if ((checkoutForm || loginForm) && !supabase) {
      const host = document.querySelector('.page-hero .container') || document.body;
      const message = document.createElement('p');
      message.className = 'small-note';
      message.textContent = 'Supabase is not configured yet. Open site/config.js and fill in your project details first.';
      host.prepend(message);
      return;
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get(MEMBERSHIP_SUCCESS_PARAM) === 'success' && checkoutSuccess) {
      checkoutSuccess.hidden = false;
      checkoutSuccess.textContent = 'Payment received. Your membership account is now being created with the email and password you submitted.';
    }
    if (params.get(MEMBERSHIP_SUCCESS_PARAM) === 'cancel' && checkoutError) {
      checkoutError.hidden = false;
      checkoutError.textContent = 'Payment was cancelled. You can choose a plan and try again.';
    }

    checkoutForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(checkoutForm);
      const button = $('button[type="submit"]', checkoutForm);
      const original = button?.textContent || 'Continue to payment';
      if (button) {
        button.disabled = true;
        button.textContent = 'Preparing payment...';
      }
      try {
        const email = checkoutForm.email.value.trim().toLowerCase();
        const password = checkoutForm.password.value;
        const tier = checkoutForm.tier.value;
        if (password.length < 8) throw new Error('Password must be at least 8 characters.');
        const response = await supabase.functions.invoke('create-checkout-session', {
          body: {
            email,
            password,
            plan_slug: tier,
            return_url: `${window.location.origin}/membership/`,
          },
        });
        if (response.error) throw response.error;
        const checkoutUrl = response.data?.url;
        if (!checkoutUrl) throw new Error('Checkout URL was not returned. Please verify that the create-checkout-session function is deployed and Stripe is configured.');
        window.location.href = checkoutUrl;
      } catch (error) {
        setText($('.form-error', checkoutForm), error.message || 'Could not start payment.', false);
        checkoutForm.querySelector('.form-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
      }
    });

    if (activationHint) {
      activationHint.hidden = false;
      activationHint.textContent = 'Your password is set during checkout before payment. After payment succeeds, use the shared login page or go directly to your membership portal.';
    }

    loginForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(loginForm);
      const button = $('button[type="submit"]', loginForm);
      const original = button?.textContent || 'Sign in';
      if (button) {
        button.disabled = true;
        button.textContent = 'Signing in...';
      }
      try {
        const email = loginForm.email.value.trim().toLowerCase();
        const password = loginForm.password.value;
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        const profile = await fetchMyProfile();
        if (!profile || profile.role !== 'member' || profile.membership_status !== 'active') {
          await supabase.auth.signOut();
          throw new Error('Membership is not active yet. Please complete payment and activate your account first.');
        }
        window.location.href = '/portal/membership/';
      } catch (error) {
        showError(loginForm, error.message || 'Incorrect email or password.');
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
      }
    });
  }

  async function renderMembershipPortal() {
    const root = $('#membership-portal');
    if (!root) return;
    const supabase = getSupabase();
    if (!supabase) {
      requireSupabaseMessage(root, 'Open site/config.js, fill in your Supabase URL and anon key, then refresh the page.');
      return;
    }
    const user = await getCurrentUser();
    if (!user) {
      window.location.href = '/login/';
      return;
    }
    let member;
    try {
      member = await fetchMyProfile();
    } catch (error) {
      requireSupabaseMessage(root, error.message || 'Could not load profile.');
      return;
    }
    if (!member || member.role !== 'member' || member.membership_status !== 'active') {
      window.location.href = '/login/';
      return;
    }

    bindSessionWatch();

    const { data: latestOrder } = await supabase
      .from('membership_orders')
      .select('plan_name, amount_cents, currency, paid_at')
      .eq('user_id', member.user_id)
      .eq('payment_status', 'paid')
      .order('paid_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const benefits = [
      'Regular COPKU magazine and member updates',
      'Discounted ticketing and selected service access such as practice-room use',
      'Priority access to souvenirs, commemorative items, and selected shop discounts',
    ];

    root.innerHTML = `
      <div class="dashboard-shell">
        <aside class="dashboard-sidebar panel">
          <span class="tag">${escapeHtml(member.membership_tier || 'Membership')}</span>
          <h2>Membership Portal</h2>
          <p>${escapeHtml(member.email)}</p>
          <p class="small-note">Paid through ${fmt(member.paid_through)}</p>
          <button class="btn btn-secondary logout-btn" type="button">Logout</button>
        </aside>
        <div class="dashboard-main">
          <section class="panel">
            <p class="eyebrow">Benefits</p>
            <h3>Your current membership</h3>
            <div class="cards-3 compact-grid">
              ${benefits.map((perk) => `<article class="detail-card"><h4>${escapeHtml(perk)}</h4><p>Included with your active ${escapeHtml(member.membership_tier || 'COPKU')} membership.</p></article>`).join('')}
            </div>
          </section>
          <section class="panel">
            <p class="eyebrow">Billing</p>
            <h3>Latest paid membership</h3>
            <ul class="detail-list">
              <li><i class="fa-solid fa-receipt"></i><span>Plan: ${escapeHtml(latestOrder?.plan_name || member.membership_tier || 'Membership')}</span></li>
              <li><i class="fa-solid fa-wallet"></i><span>Amount: ${latestOrder ? `${(latestOrder.amount_cents / 100).toFixed(2)} ${escapeHtml((latestOrder.currency || 'CNY').toUpperCase())}` : '—'}</span></li>
              <li><i class="fa-solid fa-calendar-check"></i><span>Paid at: ${fmt(latestOrder?.paid_at)}</span></li>
            </ul>
          </section>
          <section class="panel">
            <p class="eyebrow">Security</p>
            <h3>Change your password</h3>
            <form id="membership-password-form" class="stack-form compact-form">
              <input type="password" name="newPassword" placeholder="New password" minlength="8" required />
              <button class="btn btn-primary" type="submit">Update password</button>
              <p class="form-success small-note" hidden></p>
              <p class="form-error small-note" hidden></p>
            </form>
          </section>
        </div>
      </div>
    `;

    $$('.logout-btn', root).forEach((btn) => btn.addEventListener('click', signOutAndRedirect));

    const form = $('#membership-password-form', root);
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormState(form);
      try {
        const { error } = await supabase.auth.updateUser({ password: form.newPassword.value });
        if (error) throw error;
        form.reset();
        setText($('.form-success', form), 'Password updated successfully.', false);
      } catch (error) {
        setText($('.form-error', form), error.message || 'Could not update password.', false);
      }
    });
  }

  async function hydrateAuthNav() {
    const supabase = getSupabase();
    const links = $$('.login-link');
    if (!supabase) return;
    const session = await getSession();
    if (!session) {
      links.forEach((link) => {
        link.textContent = 'Login';
        link.href = '/login/';
      });
      return;
    }
    let profile = null;
    try {
      profile = await fetchMyProfile();
    } catch {
      profile = null;
    }
    const target = profile?.role === 'member' ? '/portal/membership/' : profile?.role ? '/portal/internal/' : '/login/';
    links.forEach((link) => {
      link.textContent = 'Portal';
      link.href = target;
    });
  }

  async function bootSupabaseAwarePages() {
    await hydrateAuthNav();
    await setupInternalLogin();
    await setupMembershipAuth();
    await renderInternalPortal();
    await renderMembershipPortal();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    setupMenu();
    setupContactForm();
    await bootSupabaseAwarePages();
  });
})();
