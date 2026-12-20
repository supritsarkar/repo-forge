(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const state = { hasKey: false, hasFolder: false };
  let busy = false;
  let timer;

  function setStatus(text, kind) {
    const s = $('status');
    s.textContent = text || '';
    s.className = kind || '';
  }

  function setBusy(b) {
    busy = b;
    $('create').disabled = b;
    $('suggest').disabled = b || !state.hasKey;
  }

  function render() {
    const banner = $('aiBanner');
    banner.textContent = '';
    if (state.hasKey) {
      banner.textContent = '✨ AI is on';
    } else {
      banner.append('AI is off. ');
      const a = document.createElement('a');
      a.textContent = 'Add your Anthropic API key';
      a.onclick = () => vscode.postMessage({ type: 'setKey' });
      banner.append(a, ' for name ideas, README writing and smart setup.');
    }
    $('suggest').disabled = busy || !state.hasKey;
    $('aiReadme').disabled = !state.hasKey;
    if (!state.hasKey) { $('aiReadme').checked = false; }
    for (const id of ['gitignore', 'license']) {
      const sel = $(id);
      const auto = sel.querySelector('option[value="auto"]');
      auto.disabled = !state.hasKey;
      if (!state.hasKey && sel.value === 'auto') { sel.value = 'none'; }
    }
    $('folderRow').hidden = !state.hasFolder;
    if (state.hasFolder) {
      $('folderLabel').textContent = 'Publish open folder "' + state.folderName + '"';
    }
  }

  function showChips(names) {
    const box = $('chips');
    box.textContent = '';
    names.forEach((n) => {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = n;
      c.onclick = () => { $('name').value = n; checkName(); };
      box.appendChild(c);
    });
  }

  function checkName() {
    clearTimeout(timer);
    const name = $('name').value.trim();
    const hint = $('nameHint');
    hint.textContent = '';
    hint.className = 'hint';
    if (!name) { return; }
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      hint.textContent = 'Use letters, numbers, ".", "-" or "_" only';
      hint.className = 'hint bad';
      return;
    }
    timer = setTimeout(() => vscode.postMessage({ type: 'checkName', name }), 500);
  }

  $('name').addEventListener('input', checkName);

  $('suggest').addEventListener('click', () => {
    setBusy(true);
    setStatus('');
    vscode.postMessage({ type: 'suggest', idea: $('idea').value, useFolder: $('useFolder').checked });
  });

  $('create').addEventListener('click', () => {
    const name = $('name').value.trim();
    if (!name) { setStatus('Enter a repository name.', 'error'); return; }
    setBusy(true);
    setStatus('Starting…');
    vscode.postMessage({
      type: 'create',
      payload: {
        idea: $('idea').value,
        name,
        description: $('description').value,
        topics: $('topics').value,
        isPrivate: document.querySelector('input[name="vis"]:checked').value === 'private',
        readme: $('readme').checked,
        aiReadme: $('aiReadme').checked,
        gitignore: $('gitignore').value,
        license: $('license').value,
        useFolder: $('useFolder').checked
      }
    });
  });

  window.addEventListener('message', (e) => {
    const m = e.data;
    switch (m.type) {
      case 'state':
        Object.assign(state, m);
        if (!$('name').dataset.touched) {
          document.querySelector('input[name="vis"][value="' + (m.defaultPrivate ? 'private' : 'public') + '"]').checked = true;
          $('name').dataset.touched = '1';
        }
        render();
        break;
      case 'suggestions':
        showChips(m.names);
        if (m.names[0] && !$('name').value) { $('name').value = m.names[0]; checkName(); }
        $('description').value = m.description;
        $('topics').value = m.topics.join(', ');
        if ([...$('license').options].some((o) => o.value === m.license)) { $('license').value = m.license; }
        if ([...$('gitignore').options].some((o) => o.value === m.gitignore)) { $('gitignore').value = m.gitignore; }
        setBusy(false);
        break;
      case 'nameStatus':
        if (m.name === $('name').value.trim() && m.available !== null) {
          $('nameHint').textContent = m.available ? '✓ Available' : '✗ You already have a repo with this name';
          $('nameHint').className = 'hint ' + (m.available ? 'ok' : 'bad');
        }
        break;
      case 'progress':
        setStatus(m.text);
        break;
      case 'error':
        setStatus(m.text, 'error');
        setBusy(false);
        break;
      case 'done': {
        setBusy(false);
        const s = $('status');
        s.className = '';
        s.textContent = '✓ Created! ';
        const a = document.createElement('a');
        a.href = m.url;
        a.textContent = 'Open on GitHub';
        s.appendChild(a);
        break;
      }
    }
  });

  render();
  vscode.postMessage({ type: 'ready' });
})();
