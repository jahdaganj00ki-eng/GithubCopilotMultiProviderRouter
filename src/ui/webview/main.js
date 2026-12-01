(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let state = null;

  window.addEventListener('message', (event) => {
    const msg = event.data || {};
    if (msg.type === 'state') {
      state = msg.state;
      render();
    } else if (msg.type === 'error') {
      showError(msg.message);
    }
  });

  function send(type, extra) {
    vscode.postMessage(Object.assign({ type: type }, extra || {}));
  }

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function showError(message) {
    const d = el('div', 'error', escapeHtml(message));
    app.prepend(d);
    setTimeout(() => d.remove(), 5000);
  }

  function render() {
    if (!state) return;
    app.innerHTML = '';
    const header = el('div', 'header');
    header.appendChild(el('h2', null, 'Multi-Provider Router'));
    const refresh = el('button', 'primary', 'Refresh Models');
    refresh.onclick = () => send('refresh');
    header.appendChild(refresh);
    app.appendChild(header);

    const modeLabels = state.modeLabels || {};
    for (const p of state.providers || []) {
      app.appendChild(providerCard(p, modeLabels));
    }
    if (!state.providers || state.providers.length === 0) {
      app.appendChild(el('div', 'muted', 'No providers configured.'));
    }
  }

  function providerCard(p, modeLabels) {
    const card = el('div', 'card');

    const title = el('div', 'card-title');
    title.appendChild(el('strong', null, escapeHtml(p.displayName)));
    title.appendChild(el('span', 'muted', '(' + (p.models || 0) + ' models)'));
    card.appendChild(title);

    const baseRow = el('div', 'row');
    const baseInput = el('input', 'input');
    baseInput.value = p.baseUrl || '';
    baseInput.placeholder = 'https://host/v1';
    const baseBtn = el('button', null, 'Save URL');
    baseBtn.onclick = () => send('setProviderBaseUrl', { key: p.key, baseUrl: baseInput.value });
    baseRow.appendChild(baseInput);
    baseRow.appendChild(baseBtn);
    card.appendChild(baseRow);

    const modeRow = el('div', 'row');
    modeRow.appendChild(document.createTextNode('Mode:'));
    const sel = el('select', 'input');
    Object.keys(modeLabels).forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = modeLabels[m];
      if (p.mode === m) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.onchange = () => send('setMode', { key: p.key, mode: sel.value });
    modeRow.appendChild(sel);
    card.appendChild(modeRow);

    (p.accounts || []).forEach((a) => card.appendChild(accountRow(p, a)));
    card.appendChild(addAccountForm(p));
    return card;
  }

  function accountRow(p, a) {
    const row = el('div', 'row account');
    const status = a.userDisabled ? 'disabled' : a.cooling ? 'cooling' : a.enabled ? 'active' : 'off';
    const label = el('span', 'label', escapeHtml(a.label) + ' <span class="muted">[' + status + ']</span>');

    const activate = el('button', p.activeAccountId === a.id ? 'primary' : null, p.activeAccountId === a.id ? 'Active' : 'Set active');
    activate.onclick = () => send('setActive', { key: p.key, id: a.id });

    const toggle = el('button', null, a.userDisabled ? 'Enable' : 'Disable');
    toggle.onclick = () => send('setUserDisabled', { id: a.id, disabled: !a.userDisabled });

    const keyBtn = el('button', null, 'Set key');
    keyBtn.onclick = () => {
      const key = window.prompt('API key for ' + a.label);
      if (key != null) send('setKey', { id: a.id, key: key });
    };

    const rm = el('button', 'danger', 'Remove');
    rm.onclick = () => send('removeAccount', { id: a.id });

    row.appendChild(label);
    row.appendChild(activate);
    row.appendChild(toggle);
    row.appendChild(keyBtn);
    row.appendChild(rm);
    return row;
  }

  function addAccountForm(p) {
    const box = el('div', 'row add');
    const label = el('input', 'input');
    label.placeholder = 'label';
    const base = el('input', 'input');
    base.placeholder = 'baseUrl (optional)';
    const key = el('input', 'input');
    key.type = 'password';
    key.placeholder = 'API key';
    const add = el('button', 'primary', 'Add');
    add.onclick = () =>
      send('addAccount', { providerKey: p.key, label: label.value, baseUrl: base.value, key: key.value });
    box.appendChild(label);
    box.appendChild(base);
    box.appendChild(key);
    box.appendChild(add);
    return box;
  }

  send('refresh');
})();