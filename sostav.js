/* API состава. URL Worker задаётся после его развёртывания. */
const ROSTER_API_URL = 'https://shinigami-roster-api.kostini125.workers.dev';

const POSITIONS = {
  shinigami: ['Хашира', 'Цугуко', 'Инструктор', 'Истребитель', 'Ученик'],
  death: ['Хашира', 'Цугуко', 'Инструктор', 'Истребитель', 'Ученик']
};

const RANKS = [
  'Seito', 'Midzunoto', 'Midzunoe', 'Kanoto', 'Kanoe',
  'Tsuchinoto', 'Tsuchinoe', 'Hinoto', 'Hinoe',
  'Kinoto', 'Kinoe', 'Hashira'
];

const POSITION_ORDER = POSITIONS;
let membersCache = [];
let adminToken = null;
let editingId = null;

const $ = id => document.getElementById(id);
const apiUrl = path => `${ROSTER_API_URL.replace(/\/$/, '')}${path}`;

async function apiRequest(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
  const response = await fetch(apiUrl(path), { ...options, headers });
  const text = await response.text();
  let result = {};
  try { result = text ? JSON.parse(text) : {}; } catch { result = { error: text }; }
  if (!response.ok) throw new Error(result.error || `Ошибка API (${response.status})`);
  return result;
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function setupSelects() {
  const division = $('member-division');
  const position = $('member-position');
  const fill = () => {
    position.innerHTML = POSITIONS[division.value]
      .map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
  };
  $('member-rank').innerHTML = RANKS
    .map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
  division.addEventListener('change', fill);
  fill();
}

function updateAdminUI() {
  $('admin-status').textContent = adminToken ? 'Режим редактирования включён' : 'Режим просмотра';
  $('admin-login').hidden = !!adminToken;
  $('admin-logout').hidden = !adminToken;
  document.querySelectorAll('[data-open-form]').forEach(button => {
    button.hidden = !adminToken;
  });
  renderAll();
}

async function loginAdmin() {
  const password = prompt('Введите пароль администратора:');
  if (password === null) return;
  try {
    const result = await apiRequest('/login', {
      method: 'POST',
      body: JSON.stringify({ password })
    });
    adminToken = result.token;
    updateAdminUI();
    await loadMembers();
  } catch (error) {
    alert(error.message === 'Неверный пароль.' ? 'Неверный пароль.' : `Не удалось войти: ${error.message}`);
  }
}

function logoutAdmin() {
  adminToken = null;
  updateAdminUI();
}

function openModal(division, member = null) {
  if (!adminToken) return alert('Сначала войдите в режим редактирования.');
  $('member-form').reset();
  editingId = member?.id ?? null;
  $('member-division').value = member?.division || division;
  $('member-division').dispatchEvent(new Event('change'));
  $('member-souls').value = member?.souls ?? 0;
  if (member) {
    $('member-name').value = member.name || '';
    $('member-position').value = member.position;
    $('member-rank').value = member.rank;
    $('member-steam').value = member.steam_id || '';
  }
  $('form-title').textContent = editingId ? 'Изменение участника' : 'Добавление в состав';
  $('save-member').textContent = editingId ? 'Сохранить изменения' : 'Сохранить участника';
  $('form-error').hidden = true;
  $('member-modal').hidden = false;
  document.body.style.overflow = 'hidden';
  $('member-name').focus();
}

function closeModal() {
  $('member-modal').hidden = true;
  document.body.style.overflow = '';
  editingId = null;
}

function pluralize(n, one, few, many) {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}

function renderDivision(division) {
  const target = $(division === 'shinigami' ? 'shinigami-groups' : 'death-groups');
  const members = membersCache.filter(member => member.division === division);

  target.innerHTML = POSITION_ORDER[division].map(position => {
    const group = members.filter(member => member.position === position)
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const rows = group.length ? group.map(member => `
      <tr>
        <td><strong>${escapeHtml(member.name)}</strong></td>
        <td><span class="rank-chip">${escapeHtml(member.rank)}</span></td>
        <td>${Number(member.souls ?? 0)}</td>
        <td>${member.steam_id ? escapeHtml(member.steam_id) : '—'}</td>
        ${adminToken ? `<td class="admin-actions">
          <button type="button" class="secondary-button" data-edit-id="${escapeHtml(member.id)}">Изменить</button>
          <button type="button" class="secondary-button danger-button" data-delete-id="${escapeHtml(member.id)}">Удалить</button>
        </td>` : ''}
      </tr>`).join('') : `
      <tr><td class="empty-row" colspan="${adminToken ? 5 : 4}">В этой должности пока нет участников</td></tr>`;

    return `
      <section class="position-group">
        <h3 class="position-title"><span>${escapeHtml(position)}</span></h3>
        <div class="table-scroll"><table class="roster-table">
          <thead><tr><th>Имя</th><th>Ранг</th><th>Души</th><th>Steam ID</th>${adminToken ? '<th>Действия</th>' : ''}</tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section>`;
  }).join('');

  $(division === 'shinigami' ? 'shinigami-count' : 'death-count').textContent = members.length;
  $(division === 'shinigami' ? 'shinigami-section-count' : 'death-section-count').textContent =
    `${members.length} ${pluralize(members.length, 'участник', 'участника', 'участников')}`;
}

function renderAll() {
  renderDivision('shinigami');
  renderDivision('death');
  $('total-count').textContent = membersCache.length;
}

async function loadMembers() {
  $('status-message').textContent = 'Загрузка состава…';
  $('status-message').classList.remove('error');
  try {
    const data = await apiRequest('/members');
    if (!Array.isArray(data)) throw new Error('API вернул некорректный формат списка.');
    membersCache = data;
    $('status-message').textContent = membersCache.length ? 'Состав успешно загружен.' : 'Состав пока пуст.';
  } catch (error) {
    $('status-message').textContent = `Не удалось загрузить состав: ${error.message}. Проверьте адрес API и его настройки.`;
    $('status-message').classList.add('error');
    membersCache = [];
  }
  renderAll();
}

function payloadFromForm() {
  const form = new FormData($('member-form'));
  return {
    name: String(form.get('name') || '').trim(),
    division: String(form.get('division') || ''),
    position: String(form.get('position') || ''),
    rank: String(form.get('rank') || ''),
    souls: Number(form.get('souls') || 0),
    steam_id: String(form.get('steam_id') || '').trim() || null
  };
}

async function saveMember(event) {
  event.preventDefault();
  if (!adminToken) {
    $('form-error').textContent = 'Войдите в режим редактирования.';
    $('form-error').hidden = false;
    return;
  }
  const member = payloadFromForm();
  if (!member.name || !Number.isSafeInteger(member.souls) || member.souls < 0) {
    $('form-error').textContent = 'Введите имя и целое количество душ не меньше 0.';
    $('form-error').hidden = false;
    return;
  }
  const button = $('save-member');
  const isEditing = editingId !== null;
  button.disabled = true;
  button.textContent = 'Сохранение…';
  $('form-error').hidden = true;
  try {
    await apiRequest(isEditing ? `/members/${encodeURIComponent(editingId)}` : '/members', {
      method: isEditing ? 'PUT' : 'POST',
      body: JSON.stringify(member)
    });
    closeModal();
    await loadMembers();
  } catch (error) {
    $('form-error').textContent = `Не удалось сохранить: ${error.message}`;
    $('form-error').hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = editingId ? 'Сохранить изменения' : 'Сохранить участника';
  }
}

async function deleteMember(id) {
  if (!adminToken) return alert('Сначала войдите в редактор.');
  const member = membersCache.find(item => String(item.id) === String(id));
  if (!member || !confirm(`Удалить участника «${member.name}»?`)) return;
  try {
    await apiRequest(`/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadMembers();
  } catch (error) {
    alert(`Не удалось удалить участника: ${error.message}`);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  setupSelects();
  $('refresh-members').addEventListener('click', async () => {
    const button = $('refresh-members');
    button.disabled = true;
    button.textContent = '↻ Обновление...';
    await loadMembers();
    button.disabled = false;
    button.textContent = '↻ Обновить состав';
  });
  document.querySelectorAll('[data-open-form]').forEach(button =>
    button.addEventListener('click', () => openModal(button.dataset.openForm))
  );
  $('admin-login').addEventListener('click', loginAdmin);
  $('admin-logout').addEventListener('click', logoutAdmin);
  $('close-modal').addEventListener('click', closeModal);
  $('cancel-form').addEventListener('click', closeModal);
  $('member-form').addEventListener('submit', saveMember);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('member-modal').hidden) closeModal();
  });
  document.body.addEventListener('click', event => {
    const edit = event.target.closest('[data-edit-id]');
    const remove = event.target.closest('[data-delete-id]');
    if (edit) {
      const member = membersCache.find(item => String(item.id) === edit.dataset.editId);
      if (member) openModal(member.division, member);
    }
    if (remove) deleteMember(remove.dataset.deleteId);
  });
  updateAdminUI();
  loadMembers();
});
