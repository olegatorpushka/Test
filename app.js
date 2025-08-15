import {
  ensureDefaultCategoryExists,
  getAllCategories,
  createCategory,
  renameCategory,
  deleteCategory,
  getNotesByCategory,
  getNote,
  createNote,
  updateNote,
  deleteNote,
  getAttachmentsByNote,
  addAttachments,
  deleteAttachment,
  getAttachmentBlob,
} from './db.js';

const state = {
  selectedCategoryId: null,
  selectedNoteId: null,
  categories: [],
  notes: [],
  attachmentUrls: new Map(), // id -> objectURL
};

// DOM refs
const refs = {
  categoryList: document.getElementById('categoryList'),
  addCategoryBtn: document.getElementById('addCategoryBtn'),
  newNoteBtn: document.getElementById('newNoteBtn'),
  notesList: document.getElementById('notesList'),
  currentCategoryTitle: document.getElementById('currentCategoryTitle'),
  noteTitle: document.getElementById('noteTitle'),
  noteCategory: document.getElementById('noteCategory'),
  noteContent: document.getElementById('noteContent'),
  deleteNoteBtn: document.getElementById('deleteNoteBtn'),
  addFilesBtn: document.getElementById('addFilesBtn'),
  fileInput: document.getElementById('fileInput'),
  dropZone: document.getElementById('dropZone'),
  attachmentsList: document.getElementById('attachmentsList'),
  toast: document.getElementById('toast'),
};

function showToast(message) {
  refs.toast.textContent = message;
  refs.toast.classList.add('show');
  setTimeout(() => refs.toast.classList.remove('show'), 1800);
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = 0; let num = bytes;
  while (num >= 1024 && i < units.length - 1) { num /= 1024; i++; }
  return `${num.toFixed(num >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function clearAttachmentUrls() {
  for (const url of state.attachmentUrls.values()) URL.revokeObjectURL(url);
  state.attachmentUrls.clear();
}

async function init() {
  await ensureDefaultCategoryExists();
  await loadCategories();
  if (state.categories.length > 0) {
    selectCategory(state.categories[0].id);
  }
  bindEvents();
  setEditorEnabled(false);
}

document.addEventListener('DOMContentLoaded', init);

function bindEvents() {
  refs.addCategoryBtn.addEventListener('click', onAddCategory);
  refs.newNoteBtn.addEventListener('click', onNewNote);

  refs.noteTitle.addEventListener('input', debounce(onEditorInput, 700));
  refs.noteContent.addEventListener('input', debounce(onEditorInput, 800));
  refs.noteCategory.addEventListener('change', onChangeNoteCategory);

  refs.deleteNoteBtn.addEventListener('click', onDeleteNote);
  refs.addFilesBtn.addEventListener('click', () => refs.fileInput.click());
  refs.fileInput.addEventListener('change', onFilesSelected);

  // Drag & Drop
  ;['dragenter', 'dragover'].forEach((evt) => refs.dropZone.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); refs.dropZone.classList.add('dragover'); }));
  ;['dragleave', 'drop'].forEach((evt) => refs.dropZone.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); refs.dropZone.classList.remove('dragover'); }));
  refs.dropZone.addEventListener('drop', (e) => { const files = e.dataTransfer.files; if (state.selectedNoteId && files && files.length) handleAddFiles(files); });
}

async function loadCategories() {
  state.categories = await getAllCategories();
  renderCategories();
  renderCategorySelect();
}

function renderCategories() {
  refs.categoryList.innerHTML = '';
  state.categories.forEach((cat) => {
    const li = document.createElement('li');
    li.className = 'category-item' + (state.selectedCategoryId === cat.id ? ' active' : '');
    li.dataset.id = String(cat.id);

    const name = document.createElement('div');
    name.className = 'category-name';
    name.textContent = cat.name || 'Без названия';

    const actions = document.createElement('div');
    actions.className = 'category-actions';

    const editBtn = document.createElement('button');
    editBtn.className = 'icon-button';
    editBtn.title = 'Переименовать';
    editBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 21h4l11-11a2.828 2.828 0 10-4-4L4 17v4z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    editBtn.addEventListener('click', (e) => { e.stopPropagation(); onRenameCategory(cat.id, cat.name); });

    const delBtn = document.createElement('button');
    delBtn.className = 'icon-button danger';
    delBtn.title = 'Удалить раздел';
    delBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m1 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    delBtn.addEventListener('click', (e) => { e.stopPropagation(); onDeleteCategory(cat.id); });

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    li.appendChild(name);
    li.appendChild(actions);

    li.addEventListener('click', () => selectCategory(cat.id));

    refs.categoryList.appendChild(li);
  });
}

function renderCategorySelect() {
  const selectedId = state.selectedCategoryId;
  refs.noteCategory.innerHTML = '';
  state.categories.forEach((cat) => {
    const opt = document.createElement('option');
    opt.value = String(cat.id);
    opt.textContent = cat.name;
    if (selectedId === cat.id) opt.selected = true;
    refs.noteCategory.appendChild(opt);
  });
}

async function selectCategory(categoryId) {
  state.selectedCategoryId = Number(categoryId);
  const category = state.categories.find((c) => c.id === state.selectedCategoryId);
  refs.currentCategoryTitle.textContent = category ? `Заметки • ${category.name}` : 'Заметки';

  await loadNotes();
  setEditorEnabled(false);
}

async function loadNotes() {
  if (state.selectedCategoryId == null) { refs.notesList.innerHTML = ''; return; }
  state.notes = await getNotesByCategory(state.selectedCategoryId);
  renderNotes();
}

function renderNotes() {
  refs.notesList.innerHTML = '';
  if (!state.notes.length) {
    const empty = document.createElement('div');
    empty.style.color = '#94a3b8';
    empty.style.padding = '12px';
    empty.textContent = 'Нет заметок в этом разделе. Нажмите «Добавить заметку»';
    refs.notesList.appendChild(empty);
    return;
  }
  state.notes.forEach((n) => {
    const li = document.createElement('li');
    li.className = 'note-card' + (state.selectedNoteId === n.id ? ' active' : '');
    li.dataset.id = String(n.id);

    const title = document.createElement('div');
    title.className = 'note-title';
    title.textContent = n.title || 'Без названия';

    const meta = document.createElement('div');
    meta.className = 'note-meta';
    const date = new Date(n.updatedAt || n.createdAt || Date.now());
    meta.textContent = `Обновлено: ${date.toLocaleString()}`;

    li.appendChild(title);
    li.appendChild(meta);

    li.addEventListener('click', () => openNote(n.id));

    refs.notesList.appendChild(li);
  });
}

async function onAddCategory() {
  const name = prompt('Название раздела:');
  if (!name) return;
  await createCategory(name.trim());
  await loadCategories();
  showToast('Раздел создан');
}

async function onRenameCategory(id, currentName) {
  const name = prompt('Новое название раздела:', currentName || '');
  if (!name || name === currentName) return;
  await renameCategory(id, name.trim());
  await loadCategories();
  renderNotes();
  showToast('Раздел переименован');
}

async function onDeleteCategory(id) {
  if (!confirm('Удалить раздел и все его заметки и вложения?')) return;
  await deleteCategory(id);
  await loadCategories();
  if (state.categories.length) {
    selectCategory(state.categories[0].id);
  } else {
    state.selectedCategoryId = null;
    refs.currentCategoryTitle.textContent = 'Заметки';
    refs.notesList.innerHTML = '';
    setEditorEnabled(false);
  }
  showToast('Раздел удален');
}

async function onNewNote() {
  if (state.selectedCategoryId == null) {
    await ensureDefaultCategoryExists();
    await loadCategories();
    if (state.categories.length) state.selectedCategoryId = state.categories[0].id;
  }
  const created = await createNote({ categoryId: state.selectedCategoryId, title: 'Без названия', content: '' });
  await loadNotes();
  await openNote(created.id);
  showToast('Заметка создана');
}

async function openNote(noteId) {
  state.selectedNoteId = Number(noteId);
  setEditorEnabled(true);
  const note = await getNote(state.selectedNoteId);
  if (!note) return;
  refs.noteTitle.value = note.title || '';
  refs.noteContent.value = note.content || '';
  refs.noteCategory.value = String(note.categoryId);
  renderNotes();
  await loadAttachments();
}

function setEditorEnabled(enabled) {
  refs.noteTitle.disabled = !enabled;
  refs.noteContent.disabled = !enabled;
  refs.noteCategory.disabled = !enabled;
  refs.deleteNoteBtn.disabled = !enabled;
  refs.addFilesBtn.disabled = !enabled;
  refs.dropZone.tabIndex = enabled ? 0 : -1;
}

const saveEditsDebounced = debounce(async () => {
  if (state.selectedNoteId == null) return;
  const title = refs.noteTitle.value.trim();
  const content = refs.noteContent.value;
  await updateNote({ id: state.selectedNoteId, title, content });
  await loadNotes();
}, 200);

function onEditorInput() {
  saveEditsDebounced();
}

async function onChangeNoteCategory() {
  if (state.selectedNoteId == null) return;
  const newCategoryId = Number(refs.noteCategory.value);
  await updateNote({ id: state.selectedNoteId, categoryId: newCategoryId });
  // If moved out of current category, reload and deselect
  if (newCategoryId !== state.selectedCategoryId) {
    await loadNotes();
    setEditorEnabled(false);
    showToast('Заметка перемещена в другой раздел');
  } else {
    await loadNotes();
  }
}

async function onDeleteNote() {
  if (state.selectedNoteId == null) return;
  if (!confirm('Удалить эту заметку и её вложения?')) return;
  await deleteNote(state.selectedNoteId);
  state.selectedNoteId = null;
  await loadNotes();
  setEditorEnabled(false);
  clearAttachmentUrls();
  refs.attachmentsList.innerHTML = '';
  showToast('Заметка удалена');
}

async function onFilesSelected(e) {
  const files = e.target.files;
  if (!files || !files.length || state.selectedNoteId == null) return;
  await handleAddFiles(files);
  e.target.value = '';
}

async function handleAddFiles(files) {
  await addAttachments(state.selectedNoteId, files);
  await loadAttachments();
  showToast('Файлы добавлены');
}

async function loadAttachments() {
  if (state.selectedNoteId == null) return;
  clearAttachmentUrls();
  const items = await getAttachmentsByNote(state.selectedNoteId);
  refs.attachmentsList.innerHTML = '';

  if (!items.length) {
    const empty = document.createElement('div');
    empty.style.color = '#94a3b8';
    empty.textContent = 'Нет вложений';
    refs.attachmentsList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'attachment-card';

    const preview = document.createElement('div');
    preview.className = 'attachment-preview';

    if (item.type && item.type.startsWith('image/')) {
      const blob = await getAttachmentBlob(item.id);
      if (blob) {
        const url = URL.createObjectURL(blob);
        state.attachmentUrls.set(item.id, url);
        const img = document.createElement('img');
        img.src = url;
        img.alt = item.name;
        img.className = 'attachment-preview';
        preview.replaceWith(img);
      } else {
        preview.textContent = 'Изображение недоступно';
      }
    } else {
      preview.textContent = (item.name.split('.').pop() || item.type || 'файл').toUpperCase();
    }

    const name = document.createElement('div');
    name.className = 'attachment-name';
    name.title = item.name;
    name.textContent = item.name;

    const meta = document.createElement('div');
    meta.className = 'attachment-meta';
    meta.textContent = `${formatBytes(item.size)}${item.type ? ' • ' + item.type : ''}`;

    const actions = document.createElement('div');
    actions.className = 'attachment-actions';

    const downloadBtn = document.createElement('a');
    downloadBtn.className = 'btn';
    downloadBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="margin-right:6px"><path d="M12 3v12m0 0l4-4m-4 4l-4-4M4 21h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Скачать';
    downloadBtn.href = '#';
    downloadBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      const blob = await getAttachmentBlob(item.id);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name || 'file';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    });

    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn danger';
    removeBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="margin-right:6px"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m1 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Удалить';
    removeBtn.addEventListener('click', async () => {
      await deleteAttachment(item.id);
      await loadAttachments();
      showToast('Вложение удалено');
    });

    actions.appendChild(downloadBtn);
    actions.appendChild(removeBtn);

    card.appendChild(preview);
    card.appendChild(name);
    card.appendChild(meta);
    card.appendChild(actions);

    refs.attachmentsList.appendChild(card);
  }
}