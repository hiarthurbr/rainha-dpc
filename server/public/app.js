// Rainha DPC admin dashboard. Plain ES module, no build step.
// Every value that comes from the API is written with textContent, never innerHTML.

const state = { csrf: null, username: null };
const view = document.getElementById('view');

const COMMANDS = {
  sync: 'Sincronizar agora',
  lock_now: 'Bloquear tela',
  reboot: 'Reiniciar',
  reset_local_password: 'Redefinir senha local'
};

// ---- helpers ------------------------------------------------------------------------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function toast(message, bad = false) {
  const node = document.getElementById('toast');
  node.textContent = message;
  node.className = bad ? 'toast bad' : 'toast';
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 4000);
}

async function api(method, path, body, { raw, contentType } = {}) {
  const headers = {};
  if (method !== 'GET') headers['x-csrf-token'] = state.csrf ?? '';
  let payload;
  if (raw) {
    payload = raw;
    headers['content-type'] = contentType ?? 'application/octet-stream';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  const response = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  const text = await response.text();
  const data = text ? safeJson(text) : {};
  if (response.status === 401 && path !== '/api/auth/login') {
    state.csrf = null;
    location.hash = '#/login';
    throw new Error(data.error || 'Sessão expirada');
  }
  if (!response.ok) {
    const details = Array.isArray(data.details) ? `: ${data.details.join('; ')}` : '';
    throw new Error(`${data.error || `Erro ${response.status}`}${details}`);
  }
  return data;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR');
}

function badge(text, kind = '') {
  return el('span', { class: `badge ${kind}`.trim(), text });
}

function lines(value) {
  return String(value ?? '').split('\n').map((item) => item.trim()).filter(Boolean);
}

function guarded(handler) {
  return async (event) => {
    const button = event?.currentTarget;
    if (button) button.disabled = true;
    try {
      await handler(event);
    } catch (error) {
      toast(error.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  };
}

function setView(...nodes) {
  view.replaceChildren(...nodes);
}

function setNav(active) {
  document.querySelectorAll('#nav a').forEach((link) => {
    link.classList.toggle('active', link.getAttribute('href') === `#/${active}`);
  });
}

// ---- session & routing ------------------------------------------------------------------

async function ensureSession() {
  try {
    const me = await api('GET', '/api/auth/me');
    state.csrf = me.csrfToken;
    state.username = me.username;
    document.getElementById('nav').hidden = false;
    document.getElementById('session').hidden = false;
    document.getElementById('who').textContent = me.username;
    return true;
  } catch {
    document.getElementById('nav').hidden = true;
    document.getElementById('session').hidden = true;
    return false;
  }
}

const routes = [
  [/^#\/login$/, () => loginView(), 'login'],
  [/^#\/overview$/, () => overviewView(), 'overview'],
  [/^#\/profiles$/, () => profilesView(), 'profiles'],
  [/^#\/profiles\/([^/]+)$/, (m) => profileView(decodeURIComponent(m[1])), 'profiles'],
  [/^#\/devices$/, () => devicesView(), 'devices'],
  [/^#\/devices\/([^/]+)$/, (m) => deviceView(decodeURIComponent(m[1])), 'devices'],
  [/^#\/enrollment$/, () => enrollmentView(), 'enrollment'],
  [/^#\/policy$/, () => policyView(), 'policy'],
  [/^#\/apps$/, () => appsView(), 'apps'],
  [/^#\/audit$/, () => auditView(), 'audit']
];

async function route() {
  const hash = location.hash || '#/overview';
  const signedIn = await ensureSession();
  if (!signedIn && hash !== '#/login') {
    location.hash = '#/login';
    return;
  }
  if (signedIn && hash === '#/login') {
    location.hash = '#/overview';
    return;
  }
  const match = routes.find(([pattern]) => pattern.test(hash));
  if (!match) {
    location.hash = '#/overview';
    return;
  }
  setNav(match[2]);
  const result = match[1](match[0].exec(hash));
  try {
    await result;
  } catch (error) {
    setView(el('div', { class: 'panel' }, el('h2', { text: 'Algo deu errado' }), el('p', { text: error.message })));
  }
}

window.addEventListener('hashchange', route);
document.getElementById('logout').addEventListener('click', guarded(async () => {
  await api('POST', '/api/auth/logout', {});
  state.csrf = null;
  location.hash = '#/login';
}));

// ---- login -------------------------------------------------------------------------------

function loginView() {
  const error = el('div', { class: 'error', role: 'alert' });
  const username = el('input', { type: 'text', id: 'u', autocomplete: 'username', required: true });
  const password = el('input', { type: 'password', id: 'p', autocomplete: 'current-password', required: true });
  const form = el('form', {
    class: 'panel login',
    onsubmit: async (event) => {
      event.preventDefault();
      const submit = form.querySelector('button');
      submit.disabled = true;
      error.textContent = '';
      try {
        const result = await api('POST', '/api/auth/login', { username: username.value, password: password.value });
        state.csrf = result.csrfToken;
        state.username = result.username;
        location.hash = '#/overview';
        route();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        submit.disabled = false;
      }
    }
  },
  el('h1', { text: 'Entrar' }),
  el('p', { class: 'muted', text: 'Painel de gestão de dispositivos Rainha DPC.' }),
  el('label', { for: 'u', text: 'Usuário' }), username,
  el('label', { for: 'p', text: 'Senha' }), password,
  el('div', { class: 'actions' }, el('button', { type: 'submit', text: 'Entrar' })),
  error);
  setView(el('div', {}, form));
  username.focus();
}

// ---- devices ------------------------------------------------------------------------------

function deviceStateBadges(device) {
  if (device.retired) return badge('aposentado', 'bad');
  return [
    device.online ? badge('online', 'ok') : badge('offline', 'warn'),
    device.inSync ? badge('política em dia', 'ok') : badge('política pendente', 'warn'),
    device.localChanges ? badge('alteração local', 'warn') : null
  ];
}

async function devicesView() {
  const { devices } = await api('GET', '/api/devices');
  const refresh = el('button', { class: 'ghost', type: 'button', text: 'Atualizar', onclick: () => route() });
  const table = el('table', {},
    el('thead', {}, el('tr', {},
      el('th', { text: 'Nome' }), el('th', { text: 'Perfil' }), el('th', { text: 'Modelo' }), el('th', { text: 'Android' }),
      el('th', { text: 'Estado' }), el('th', { text: 'Último contato' }))),
    el('tbody', {}, devices.map((device) => el('tr', {
      class: 'clickable',
      onclick: () => { location.hash = `#/devices/${encodeURIComponent(device.id)}`; }
    },
    el('td', {}, device.name, device.hasOverride ? el('span', { class: 'small muted', text: '  · override' }) : null),
    el('td', { text: device.profileName ?? 'Padrão' }),
    el('td', { text: [device.manufacturer, device.model].filter(Boolean).join(' ') || '—' }),
    el('td', { text: device.androidVersion ?? '—' }),
    el('td', {}, deviceStateBadges(device)),
    el('td', { text: formatDate(device.lastSeenAt) })))));
  setView(
    el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: 'Dispositivos' }), el('p', { class: 'muted', text: `${devices.length} cadastrado(s)` })),
      refresh),
    el('div', { class: 'panel' }, devices.length ? table : el('p', { class: 'muted', text: 'Nenhum dispositivo ainda. Gere um QR em "Enrollment" e provisione um aparelho.' }))
  );
}

async function deviceView(id) {
  const [device, { apps }, { profiles }] = await Promise.all([
    api('GET', `/api/devices/${encodeURIComponent(id)}`),
    api('GET', '/api/apps'),
    api('GET', '/api/profiles')
  ]);
  const panels = [];

  // Identity
  const nameInput = el('input', { type: 'text', value: device.name, maxlength: 100 });
  const profileSelect = el('select', {},
    el('option', { value: '', text: 'Padrão (política global)' }),
    profiles.map((profile) => el('option', { value: profile.id, text: profile.name })));
  profileSelect.value = device.profileId ?? '';
  panels.push(el('section', { class: 'panel' },
    el('h2', { text: 'Dispositivo' }),
    el('dl', { class: 'kv' },
      el('dt', { text: 'Fabricante / modelo' }), el('dd', { text: [device.manufacturer, device.model].filter(Boolean).join(' ') || '—' }),
      el('dt', { text: 'Android' }), el('dd', { text: device.androidVersion ? `${device.androidVersion} (API ${device.sdkInt ?? '?'})` : '—' }),
      el('dt', { text: 'Perfil' }), el('dd', { text: device.profileName ?? 'Padrão (política global)' }),
      el('dt', { text: 'Inscrito em' }), el('dd', { text: formatDate(device.enrolledAt) }),
      el('dt', { text: 'Último contato' }), el('dd', { text: formatDate(device.lastSeenAt) }),
      el('dt', { text: 'Política aplicada' }), el('dd', { text: device.appliedRevision ?? 'nenhuma' }),
      el('dt', { text: 'Política esperada' }), el('dd', { text: device.effectiveRevision })),
    el('label', { text: 'Nome' }), nameInput,
    device.retired ? null : [
      el('label', { text: 'Perfil de política' }),
      el('div', { class: 'row' }, profileSelect,
        el('button', {
          type: 'button',
          class: 'ghost',
          text: 'Aplicar perfil',
          onclick: guarded(async () => {
            await api('PUT', `/api/devices/${encodeURIComponent(id)}/profile`, { profileId: profileSelect.value || null });
            toast('Perfil aplicado. O dispositivo receberá a política no próximo check-in.');
            route();
          })
        }))
    ],
    el('div', { class: 'actions' },
      el('button', {
        type: 'button',
        text: 'Salvar nome',
        onclick: guarded(async () => {
          await api('PATCH', `/api/devices/${encodeURIComponent(id)}`, { name: nameInput.value });
          toast('Nome salvo.');
        })
      }),
      device.retired ? null : el('button', {
        type: 'button',
        class: 'danger',
        text: 'Aposentar dispositivo',
        onclick: guarded(async () => {
          if (!confirm('Aposentar este dispositivo? Ele deixará de receber políticas e comandos.')) return;
          await api('DELETE', `/api/devices/${encodeURIComponent(id)}`);
          toast('Dispositivo aposentado.');
          location.hash = '#/devices';
        })
      })
    )
  ));

  // Status reported by the device
  const status = device.status ?? {};
  panels.push(el('section', { class: 'panel' },
    el('h2', { text: 'Status reportado' }),
    el('dl', { class: 'kv' },
      el('dt', { text: 'Origem da política' }), el('dd', { text: status.policySource ?? '—' }),
      el('dt', { text: 'Alterações locais' }), el('dd', { text: status.localChanges ? 'sim' : 'não' }),
      el('dt', { text: 'Modo quiosque' }), el('dd', { text: status.kioskActive ? 'ativo' : 'inativo' }),
      el('dt', { text: 'Bateria' }), el('dd', { text: status.batteryPercent === undefined ? '—' : `${status.batteryPercent}%` }),
      el('dt', { text: 'Versão do DPC' }), el('dd', { text: status.appVersion ?? '—' }),
      el('dt', { text: 'Erro' }), el('dd', { text: status.lastError ?? 'nenhum' })
    )
  ));

  // Commands
  const installSelect = el('select', {},
    el('option', { value: '', text: apps.length ? 'Escolha um aplicativo…' : 'Catálogo vazio — envie um APK em "Aplicativos"' }),
    apps.map((app) => el('option', { value: app.id, text: `${app.label} · ${app.packageName} ${app.versionName ?? ''}`.trim() })));
  const uninstallInput = el('input', { type: 'text', placeholder: 'com.exemplo.app' });
  const sendCommand = (type, payload = {}) => guarded(async () => {
    await api('POST', `/api/devices/${encodeURIComponent(id)}/commands`, { type, payload });
    toast('Comando enfileirado. O dispositivo o executará no próximo contato.');
    route();
  });
  panels.push(el('section', { class: 'panel' },
    el('h2', { text: 'Comandos' }),
    el('p', { class: 'muted small', text: 'Comandos são entregues no próximo check-in do dispositivo (normalmente até 15 minutos).' }),
    el('div', { class: 'actions' },
      device.retired ? el('span', { class: 'muted', text: 'Dispositivo aposentado.' }) : Object.entries(COMMANDS).map(([type, label]) =>
        el('button', { type: 'button', class: 'ghost', text: label, onclick: sendCommand(type) }))),
    el('label', { text: 'Instalar aplicativo' }),
    el('div', { class: 'row' }, installSelect,
      el('button', {
        type: 'button',
        text: 'Instalar',
        onclick: (event) => {
          if (!installSelect.value) return toast('Escolha um aplicativo do catálogo.', true);
          return sendCommand('install_app', { appId: installSelect.value })(event);
        }
      })),
    el('label', { text: 'Desinstalar aplicativo (nome do pacote)' }),
    el('div', { class: 'row' }, uninstallInput,
      el('button', {
        type: 'button',
        class: 'danger',
        text: 'Desinstalar',
        onclick: (event) => {
          if (!uninstallInput.value.trim()) return toast('Informe o nome do pacote.', true);
          return sendCommand('uninstall_app', { packageName: uninstallInput.value.trim() })(event);
        }
      }))
  ));

  // Command history
  panels.push(el('section', { class: 'panel wide' },
    el('h2', { text: 'Histórico de comandos' }),
    device.commands.length
      ? el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Criado' }), el('th', { text: 'Comando' }), el('th', { text: 'Estado' }), el('th', { text: 'Resultado' }))),
        el('tbody', {}, device.commands.map((command) => el('tr', {},
          el('td', { text: formatDate(command.createdAt) }),
          el('td', { text: `${command.type}${command.payload.packageName ? ` · ${command.payload.packageName}` : ''}` }),
          el('td', {}, badge(command.status, command.status === 'succeeded' ? 'ok' : command.status === 'failed' ? 'bad' : 'warn')),
          el('td', { text: command.resultMessage ?? '' })))))
      : el('p', { class: 'muted', text: 'Nenhum comando enviado.' })
  ));

  // Policy override
  const overrideText = el('textarea', { class: 'mono', rows: 8, spellcheck: false },
    JSON.stringify(device.override, null, 2));
  panels.push(el('section', { class: 'panel' },
    el('h2', { text: 'Override desta máquina' }),
    el('p', { class: 'muted small', text: 'JSON parcial mesclado sobre a política do perfil do aparelho (ou a global, se ele não tiver perfil). Use null para voltar ao valor global. Ex.: {"allowedPackages": ["com.exemplo.pos"]}' }),
    overrideText,
    el('div', { class: 'actions' },
      el('button', {
        type: 'button',
        text: 'Salvar override',
        onclick: guarded(async () => {
          let body;
          try {
            body = JSON.parse(overrideText.value || '{}');
          } catch {
            throw new Error('O override precisa ser JSON válido.');
          }
          await api('PUT', `/api/devices/${encodeURIComponent(id)}/override`, body);
          toast('Override salvo. O dispositivo aplicará no próximo check-in.');
          route();
        })
      }),
      el('button', {
        type: 'button',
        class: 'ghost',
        text: 'Remover override',
        onclick: guarded(async () => {
          await api('PUT', `/api/devices/${encodeURIComponent(id)}/override`, {});
          toast('Override removido.');
          route();
        })
      }))
  ));

  // Effective policy and installed packages
  panels.push(el('section', { class: 'panel' },
    el('h2', { text: 'Política efetiva' }),
    el('pre', { text: JSON.stringify(device.effectivePolicy, null, 2) })));
  panels.push(el('section', { class: 'panel' },
    el('h2', { text: `Aplicativos instalados (${device.installedPackages.length})` }),
    el('pre', { text: device.installedPackages.join('\n') || 'Nenhum informado ainda.' })));

  setView(
    el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: device.name }), el('p', { class: 'muted', text: device.id })),
      el('div', { class: 'actions' }, deviceStateBadges(device), el('a', { href: '#/devices', text: '← Voltar' }))),
    el('div', { class: 'grid' }, panels)
  );
}

// ---- enrollment ---------------------------------------------------------------------------

async function enrollmentView() {
  const [, release, { profiles }] = await Promise.all([
    api('GET', '/api/enrollments'),
    api('GET', '/api/settings/dpc-release'),
    api('GET', '/api/profiles')
  ]);
  const result = el('div', { class: 'panel', hidden: true });

  const label = el('input', { type: 'text', value: 'Dispositivo', maxlength: 100 });
  const hours = el('input', { type: 'number', min: 1, max: 168, value: 24 });
  const profile = el('select', {},
    el('option', { value: '', text: 'Padrão (política global)' }),
    profiles.map((item) => el('option', { value: item.id, text: item.name })));
  const create = el('button', {
    type: 'button',
    text: 'Gerar QR de provisionamento',
    onclick: guarded(async () => {
      const created = await api('POST', '/api/enrollments', {
        label: label.value,
        expiresInHours: Number(hours.value),
        profileId: profile.value || null
      });
      result.hidden = false;
      result.replaceChildren(
        el('h2', { text: `QR para "${created.enrollment.label}"` }),
        el('div', { class: 'qr' },
          el('img', { src: created.qrDataUrl, alt: 'QR code de provisionamento' }),
          el('div', {},
            el('p', { text: 'Escaneie na tela de boas-vindas do aparelho novo (após restaurar de fábrica). Esta é a única vez que o token é exibido.' }),
            el('p', { class: 'small muted', text: `Expira em ${formatDate(created.enrollment.expiresAt)}. Uso único.` }),
            el('div', { class: 'token', text: created.token }))),
        el('label', { text: 'Payload do QR (JSON)' }),
        el('pre', { text: JSON.stringify(created.provisioning, null, 2) }));
      toast('Enrollment criado.');
      enrollmentRefresh();
    })
  });
  const list = el('div', {});
  async function enrollmentRefresh() {
    const fresh = await api('GET', '/api/enrollments');
    list.replaceChildren(fresh.enrollments.length
      ? el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Rótulo' }), el('th', { text: 'Perfil' }), el('th', { text: 'Criado' }), el('th', { text: 'Expira' }), el('th', { text: 'Estado' }), el('th', {}))),
        el('tbody', {}, fresh.enrollments.map((item) => el('tr', {},
          el('td', { text: item.label }),
          el('td', { text: item.profileName ?? 'Padrão' }),
          el('td', { text: formatDate(item.createdAt) }),
          el('td', { text: formatDate(item.expiresAt) }),
          el('td', {}, badge(item.status, item.status === 'used' ? 'ok' : item.status === 'active' ? 'warn' : 'bad')),
          el('td', {}, item.status === 'active'
            ? el('button', { type: 'button', class: 'ghost small-btn', text: 'Revogar', onclick: guarded(async () => {
              await api('DELETE', `/api/enrollments/${encodeURIComponent(item.id)}`);
              toast('Token revogado.');
              enrollmentRefresh();
            }) })
            : null)))))
      : el('p', { class: 'muted', text: 'Nenhum enrollment criado.' }));
  }
  await enrollmentRefresh();

  const releaseForm = {
    packageName: el('input', { type: 'text', value: release.packageName }),
    receiver: el('input', { type: 'text', value: release.receiver }),
    apkUrl: el('input', { type: 'url', value: release.apkUrl, placeholder: 'https://downloads.exemplo.com/rainha-dpc.apk' }),
    signatureChecksum: el('input', { type: 'text', value: release.signatureChecksum, placeholder: 'SHA-256 do certificado (URL-safe Base64)' }),
    serverUrl: el('input', { type: 'url', value: release.serverUrl, placeholder: 'https://dpc.exemplo.com' })
  };

  setView(
    el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: 'Enrollment' }), el('p', { class: 'muted', text: 'Gere QR codes para inscrever aparelhos como dispositivos totalmente gerenciados.' }))),
    el('div', { class: 'grid' },
      el('section', { class: 'panel' },
        el('h2', { text: 'Novo enrollment' }),
        el('label', { text: 'Rótulo (para identificar o aparelho)' }), label,
        el('label', { text: 'Perfil de política do aparelho' }), profile,
        el('label', { text: 'Validade (horas, 1 a 168)' }), hours,
        el('div', { class: 'actions' }, create)),
      el('section', { class: 'panel' },
        el('h2', { text: 'Release do DPC' }),
        el('p', { class: 'muted small', text: 'Usado para montar o QR: URL do APK assinado, checksum do certificado (saída da CI) e URL pública deste servidor.' }),
        el('label', { text: 'Nome do pacote' }), releaseForm.packageName,
        el('label', { text: 'Receiver de administrador' }), releaseForm.receiver,
        el('label', { text: 'URL HTTPS do APK' }), releaseForm.apkUrl,
        el('label', { text: 'Checksum do certificado de assinatura' }), releaseForm.signatureChecksum,
        el('label', { text: 'URL pública deste servidor (HTTPS)' }), releaseForm.serverUrl,
        el('div', { class: 'actions' },
          el('button', {
            type: 'button',
            text: 'Salvar release',
            onclick: guarded(async () => {
              const body = Object.fromEntries(Object.entries(releaseForm).map(([key, input]) => [key, input.value.trim()]));
              await api('PUT', '/api/settings/dpc-release', body);
              toast('Release salvo.');
            })
          }))),
      el('section', { class: 'panel wide' }, result),
      el('section', { class: 'panel wide' }, el('h2', { text: 'Tokens de enrollment' }), list)
    )
  );
}

// ---- global policy --------------------------------------------------------------------------

/** Form for a complete policy. Shared by the global policy page and the profile pages. */
function policyEditor(p) {
  const allowed = el('textarea', { class: 'mono', rows: 9, spellcheck: false }, p.allowedPackages.join('\n'));
  const toggles = {
    blockUnlistedApps: ['Bloquear todos os aplicativos fora da lista', 'Oculta do aparelho qualquer app que não esteja na lista acima (inclusive os de sistema com ícone). Recomendado.'],
    kioskMode: ['Modo quiosque (lock task)', 'Só os apps permitidos podem ser abertos em primeiro plano.'],
    disableStatusBar: ['Desabilitar barra de status e painel de notificações', ''],
    restrictSystemSettings: ['Bloquear configurações críticas', 'Impede reset de fábrica, modo de segurança, novos usuários, contas, data/hora e desinstalação. Ver README para a lista completa.'],
    allowLocalChanges: ['Permitir alterações locais na tela de administração', 'Se desmarcado, o administrador local não consegue alterar a política do aparelho.']
  };
  const checkboxes = Object.fromEntries(Object.entries(toggles).map(([key, [title, help]]) => {
    const input = el('input', { type: 'checkbox', checked: p[key] });
    return [key, { input, node: el('label', { class: 'check' }, input, el('span', {}, title, help ? el('span', { class: 'small muted', text: ` — ${help}` }) : null)) }];
  }));
  const interval = el('input', { type: 'number', min: 15, max: 1440, value: p.checkinIntervalMinutes });
  const homepage = el('input', { type: 'url', value: p.chrome.homepage, placeholder: 'https://portal.exemplo.com' });
  const blocklist = el('textarea', { class: 'mono', rows: 4, spellcheck: false }, p.chrome.blocklist.join('\n'));
  const allowlist = el('textarea', { class: 'mono', rows: 4, spellcheck: false }, p.chrome.allowlist.join('\n'));
  const incognito = el('input', { type: 'checkbox', checked: p.chrome.disableIncognito });

  const panels = [
    el('section', { class: 'panel' },
      el('h2', { text: 'Aplicativos permitidos' }),
      el('p', { class: 'muted small', text: 'Um nome de pacote por linha (ex.: com.android.chrome). O launcher de casa e o próprio DPC são sempre mantidos.' }),
      allowed),
    el('section', { class: 'panel' },
      el('h2', { text: 'Controles' }),
      Object.values(checkboxes).map((entry) => entry.node),
      el('label', { text: 'Intervalo de check-in (minutos, 15 a 1440)' }), interval),
    el('section', { class: 'panel' },
      el('h2', { text: 'Chrome' }),
      el('label', { text: 'Página inicial (https)' }), homepage,
      el('label', { text: 'Bloquear URLs (um padrão por linha)' }), blocklist,
      el('label', { text: 'Exceções (um padrão por linha)' }), allowlist,
      el('label', { class: 'check' }, incognito, el('span', { text: 'Desabilitar modo anônimo' })))
  ];

  const collect = () => ({
    allowedPackages: lines(allowed.value),
    ...Object.fromEntries(Object.entries(checkboxes).map(([key, { input }]) => [key, input.checked])),
    checkinIntervalMinutes: Number(interval.value),
    chrome: {
      homepage: homepage.value.trim(),
      blocklist: lines(blocklist.value),
      allowlist: lines(allowlist.value),
      disableIncognito: incognito.checked
    }
  });
  return { panels, collect };
}

async function policyView() {
  const saved = await api('GET', '/api/policy');
  const editor = policyEditor(saved.policy);
  setView(
    el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: 'Política global' }),
        el('p', { class: 'muted', text: `Revisão ${saved.revision}${saved.updatedBy ? ` · alterada por ${saved.updatedBy} em ${formatDate(saved.updatedAt)}` : ' · padrão (ainda não salva)'}` }),
        el('p', { class: 'muted small', text: 'Vale para os aparelhos que não têm perfil. Para grupos com regras diferentes, crie um perfil.' }))),
    el('div', { class: 'grid' },
      editor.panels,
      el('section', { class: 'panel' },
        el('h2', { text: 'Ações' }),
        el('p', { class: 'muted small', text: 'Salvar cria uma nova revisão. Cada aparelho recebe a política na próxima sincronização, a menos que tenha um override.' }),
        el('div', { class: 'actions' },
          el('button', {
            type: 'button',
            text: 'Salvar política global',
            onclick: guarded(async () => {
              const updated = await api('PUT', '/api/policy', editor.collect());
              toast(`Política salva (revisão ${updated.revision}).`);
              policyView();
            })
          }))
      )
    )
  );
}

// ---- profiles --------------------------------------------------------------------------------

async function profilesView() {
  const { profiles } = await api('GET', '/api/profiles');
  const name = el('input', { type: 'text', maxlength: 80, placeholder: 'Ex.: Caixa, Estoque, Quiosque' });
  const description = el('input', { type: 'text', maxlength: 300, placeholder: 'Para que serve este perfil (opcional)' });
  const create = guarded(async () => {
    const created = await api('POST', '/api/profiles', { name: name.value, description: description.value });
    toast('Perfil criado como cópia da política global. Ajuste as regras abaixo.');
    location.hash = `#/profiles/${encodeURIComponent(created.id)}`;
  });
  const table = el('table', {},
    el('thead', {}, el('tr', {}, el('th', { text: 'Perfil' }), el('th', { text: 'Descrição' }), el('th', { text: 'Aparelhos' }),
      el('th', { text: 'Apps permitidos' }), el('th', { text: 'Revisão' }), el('th', { text: 'Atualizado' }))),
    el('tbody', {}, profiles.map((profile) => el('tr', {
      class: 'clickable',
      onclick: () => { location.hash = `#/profiles/${encodeURIComponent(profile.id)}`; }
    },
    el('td', { text: profile.name }),
    el('td', { text: profile.description || '—' }),
    el('td', { text: String(profile.deviceCount) }),
    el('td', { text: String(profile.policy.allowedPackages.length) }),
    el('td', {}, el('code', { class: 'small', text: profile.revision })),
    el('td', { text: formatDate(profile.updatedAt) })))));
  setView(
    el('div', { class: 'page-head' }, el('div', {}, el('h1', { text: 'Perfis' }),
      el('p', { class: 'muted', text: 'Um perfil é uma política com nome (por exemplo, "Caixa" ou "Estoque") que vários aparelhos podem seguir. Aparelhos sem perfil seguem a política global.' }))),
    el('div', { class: 'grid' },
      el('section', { class: 'panel' },
        el('h2', { text: 'Novo perfil' }),
        el('label', { text: 'Nome' }), name,
        el('label', { text: 'Descrição' }), description,
        el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Criar perfil', onclick: create }))),
      el('section', { class: 'panel wide' }, profiles.length ? table : el('p', { class: 'muted', text: 'Nenhum perfil ainda.' }))
    )
  );
}

async function profileView(id) {
  const profile = await api('GET', `/api/profiles/${encodeURIComponent(id)}`);
  const editor = policyEditor(profile.policy);
  const name = el('input', { type: 'text', value: profile.name, maxlength: 80 });
  const description = el('input', { type: 'text', value: profile.description, maxlength: 300 });
  setView(
    el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: profile.name }),
        el('p', { class: 'muted', text: `${profile.deviceCount} aparelho(s) · revisão ${profile.revision}${profile.updatedBy ? ` · alterado por ${profile.updatedBy} em ${formatDate(profile.updatedAt)}` : ''}` })),
      el('a', { href: '#/profiles', text: '← Voltar' })),
    el('div', { class: 'grid' },
      el('section', { class: 'panel' },
        el('h2', { text: 'Identificação' }),
        el('label', { text: 'Nome' }), name,
        el('label', { text: 'Descrição' }), description),
      editor.panels,
      el('section', { class: 'panel' },
        el('h2', { text: 'Ações' }),
        el('p', { class: 'muted small', text: 'Salvar envia a nova política aos aparelhos deste perfil no próximo check-in. Para excluir, mova antes os aparelhos para outro perfil.' }),
        el('div', { class: 'actions' },
          el('button', {
            type: 'button',
            text: 'Salvar perfil',
            onclick: guarded(async () => {
              const updated = await api('PUT', `/api/profiles/${encodeURIComponent(id)}`, {
                name: name.value,
                description: description.value,
                policy: editor.collect()
              });
              toast(`Perfil salvo (revisão ${updated.revision}).`);
              profileView(id);
            })
          }),
          el('button', {
            type: 'button',
            class: 'danger',
            text: 'Excluir perfil',
            onclick: guarded(async () => {
              if (!confirm(`Excluir o perfil "${profile.name}"? Enrollments pendentes que usam este perfil serão revogados.`)) return;
              await api('DELETE', `/api/profiles/${encodeURIComponent(id)}`);
              toast('Perfil excluído.');
              location.hash = '#/profiles';
            })
          })))
    )
  );
}

// ---- overview ----------------------------------------------------------------------------------

async function overviewView() {
  const summary = await api('GET', '/api/summary');
  const tile = (label, value, href, kind = '') => el('a', { class: `tile ${kind}`.trim(), href },
    el('strong', { text: String(value) }), el('span', { text: label }));
  const devices = summary.recentDevices.length
    ? el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: 'Nome' }), el('th', { text: 'Perfil' }), el('th', { text: 'Estado' }), el('th', { text: 'Último contato' }))),
      el('tbody', {}, summary.recentDevices.map((device) => el('tr', {
        class: 'clickable',
        onclick: () => { location.hash = `#/devices/${encodeURIComponent(device.id)}`; }
      },
      el('td', { text: device.name }),
      el('td', { text: device.profileName ?? 'Padrão' }),
      el('td', {}, deviceStateBadges(device)),
      el('td', { text: formatDate(device.lastSeenAt) })))))
    : el('p', { class: 'muted', text: 'Nenhum dispositivo ainda. Gere um QR em "Enrollment".' });
  const activity = summary.recentActivity.length
    ? el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: 'Quando' }), el('th', { text: 'Quem' }), el('th', { text: 'Ação' }))),
      el('tbody', {}, summary.recentActivity.map((entry) => el('tr', {},
        el('td', { text: formatDate(entry.createdAt) }), el('td', { text: entry.actor }), el('td', { text: entry.action })))))
    : el('p', { class: 'muted', text: 'Sem atividade.' });
  setView(
    el('div', { class: 'page-head' }, el('div', {}, el('h1', { text: 'Visão geral' }),
      el('p', { class: 'muted', text: 'Situação da frota. Online = contato nos últimos 60 minutos.' }))),
    el('div', { class: 'tiles' },
      tile('Dispositivos', summary.devices, '#/devices'),
      tile('Online', summary.online, '#/devices', 'ok'),
      tile('Offline', summary.offline, '#/devices', summary.offline ? 'warn' : ''),
      tile('Política pendente', summary.outOfSync, '#/devices', summary.outOfSync ? 'warn' : ''),
      tile('Alterações locais', summary.withLocalChanges, '#/devices', summary.withLocalChanges ? 'warn' : ''),
      tile('Perfis', summary.profiles, '#/profiles'),
      tile('Enrollments ativos', summary.pendingEnrollments, '#/enrollment')),
    el('div', { class: 'grid' },
      el('section', { class: 'panel' }, el('h2', { text: 'Contatos recentes' }), devices),
      el('section', { class: 'panel' }, el('h2', { text: 'Atividade recente' }), activity))
  );
}

// ---- apps (APK catalog) ------------------------------------------------------------------------

async function appsView() {
  const { apps } = await api('GET', '/api/apps');
  const file = el('input', { type: 'file', accept: '.apk,application/vnd.android.package-archive' });
  const pkg = el('input', { type: 'text', placeholder: 'com.exemplo.pos' });
  const label = el('input', { type: 'text', placeholder: 'POS' });
  const version = el('input', { type: 'text', placeholder: '1.2.0' });
  const code = el('input', { type: 'number', min: 0, placeholder: '12' });
  const progress = el('p', { class: 'muted small' });

  const upload = guarded(async () => {
    if (!file.files[0]) throw new Error('Escolha um arquivo .apk');
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(pkg.value.trim())) throw new Error('Nome de pacote inválido');
    const params = new URLSearchParams({ packageName: pkg.value.trim(), label: label.value.trim(), versionName: version.value.trim() });
    if (code.value) params.set('versionCode', code.value);
    progress.textContent = 'Enviando…';
    await api('POST', `/api/apps?${params}`, undefined, { raw: file.files[0], contentType: 'application/vnd.android.package-archive' });
    toast('APK enviado ao catálogo.');
    appsView();
  });

  const table = el('table', {},
    el('thead', {}, el('tr', {}, el('th', { text: 'Aplicativo' }), el('th', { text: 'Pacote' }), el('th', { text: 'Versão' }), el('th', { text: 'Tamanho' }), el('th', { text: 'SHA-256' }), el('th', {}))),
    el('tbody', {}, apps.map((app) => el('tr', {},
      el('td', { text: app.label }),
      el('td', { text: app.packageName }),
      el('td', { text: app.versionName ?? (app.versionCode ?? '—') }),
      el('td', { text: `${(app.size / 1048576).toFixed(1)} MB` }),
      el('td', {}, el('code', { class: 'small', text: `${app.sha256.slice(0, 12)}…` })),
      el('td', {}, el('button', {
        type: 'button',
        class: 'ghost small-btn',
        text: 'Excluir',
        onclick: guarded(async () => {
          if (!confirm(`Excluir ${app.label} (${app.packageName}) do catálogo?`)) return;
          await api('DELETE', `/api/apps/${encodeURIComponent(app.id)}`);
          toast('Aplicativo removido do catálogo.');
          appsView();
        })
      })))))
  );

  setView(
    el('div', { class: 'page-head' }, el('div', {}, el('h1', { text: 'Aplicativos' }),
      el('p', { class: 'muted', text: 'APKs disponíveis para instalação remota. Instalar um app no aparelho não o libera: inclua o pacote na lista de permitidos da política.' }))),
    el('div', { class: 'grid' },
      el('section', { class: 'panel' },
        el('h2', { text: 'Enviar APK' }),
        el('label', { text: 'Arquivo .apk' }), file,
        el('label', { text: 'Nome do pacote' }), pkg,
        el('label', { text: 'Rótulo' }), label,
        el('div', { class: 'row' },
          el('div', {}, el('label', { text: 'Versão' }), version),
          el('div', {}, el('label', { text: 'Código da versão' }), code)),
        progress,
        el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Enviar', onclick: upload }))),
      el('section', { class: 'panel wide' }, apps.length ? table : el('p', { class: 'muted', text: 'Catálogo vazio.' }))
    )
  );
}

// ---- audit ----------------------------------------------------------------------------------------

async function auditView() {
  const { entries } = await api('GET', '/api/audit');
  setView(
    el('div', { class: 'page-head' }, el('div', {}, el('h1', { text: 'Auditoria' }), el('p', { class: 'muted', text: 'Últimas 200 ações administrativas e eventos de enrollment.' }))),
    el('div', { class: 'panel' },
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Quando' }), el('th', { text: 'Quem' }), el('th', { text: 'Ação' }), el('th', { text: 'Alvo' }))),
        el('tbody', {}, entries.map((entry) => el('tr', {},
          el('td', { text: formatDate(entry.createdAt) }),
          el('td', { text: entry.actor }),
          el('td', { text: entry.action }),
          el('td', { text: entry.target ?? '' }))))))
  );
}

route();
