// Shared helpers for every page.

export async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
  return data;
}

// Sends people to the sign-in page if they aren't signed in.
export async function requireSignIn() {
  try {
    const { user } = await api('/api/me');
    renderHeader(user);
    return user;
  } catch (err) {
    if (err.status === 401) location.href = '/login';
    throw err;
  }
}

function renderHeader(user) {
  const header = document.querySelector('header.top');
  if (!header) return;
  const here = location.pathname;
  const link = (href, text) =>
    `<a href="${href}" class="${here === href ? 'active' : ''}">${text}</a>`;
  header.innerHTML = `
    <a class="brand" href="/">MEDIA <span>GEEKS</span></a>
    <nav>
      ${link('/', 'Home')}
      ${user.role === 'owner' ? link('/settings', 'Settings') : ''}
      <span style="color:var(--muted)">${escapeHtml(user.name)}</span>
      <button class="ghost" id="signout">Sign out</button>
    </nav>`;
  header.querySelector('#signout').onclick = async () => {
    await api('/api/logout', { method: 'POST' });
    location.href = '/login';
  };
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
