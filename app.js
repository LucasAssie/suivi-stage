const SUPABASE_URL = 'https://binzdcveoinqrgianhke.supabase.co';
const SUPABASE_KEY = 'sb_publishable_FIjG5CFziizWmM11QavlrQ_hizLAhg3';
const supabaseClient = window.supabase?.createClient(SUPABASE_URL, SUPABASE_KEY);

const STATUTS = [
  'À postuler',
  'Candidature envoyée',
  'Relancée',
  'Entretien programmé',
  'Entretien passé',
  'Offre reçue',
  'Sans réponse',
  'Refusée',
  'Abandonnée'
];

const ACTIVE_ATTENTE_STATUTS = new Set([
  'Candidature envoyée',
  'Relancée',
  'Sans réponse',
  'Entretien programmé',
  'Entretien passé'
]);

const ACTIVE_RELANCE_STATUTS = new Set(['Candidature envoyée', 'Sans réponse', 'Relancée']);
const PRIO_ORDER = { Haute: 0, Moyenne: 1, Basse: 2 };

let currentUser = null;
let allRows = [];
let authMode = 'signin';
let activeView = 'veille';
let veilleChannelFilter = 'all';
let pendingConfirmAction = null;
let linkedRootHandle = null;

const $ = (id) => document.getElementById(id);
const todayIso = () => new Date().toISOString().slice(0, 10);
const addDaysIso = (iso, days) => {
  const d = new Date(`${iso || todayIso()}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};
const cleanLetterText = (text) => String(text || '').replaceAll('lucas-assi%C3%A9', 'lucas-assié').trim();
const safeFileSlug = (text) =>
  String(text || 'Offre')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 45) || 'Offre';
const getOfferFolderName = (row) => `${safeFileSlug(row.entreprise)}_${row.id}`;
const getFreshnessInfo = (createdAt) => {
  if (!createdAt) return null;
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return null;
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startCreated = new Date(created.getFullYear(), created.getMonth(), created.getDate());
  const days = Math.max(0, Math.round((startToday - startCreated) / 86400000));
  if (days === 0) return { label: "Aujourd'hui", cls: 'chip-fresh' };
  if (days === 1) return { label: 'Hier', cls: 'chip-fresh' };
  if (days <= 5) return { label: `Il y a ${days} j`, cls: 'chip-mid' };
  return { label: `Il y a ${days} j`, cls: 'chip-old' };
};

// --- ARIA & validation sync ---
const initValidationSync = () => {
  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.classList.add('visually-hidden');
  document.body.append(announcer);
  let announceTimer;
  const flagged = new WeakSet();
  const announced = new WeakSet();
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');

  const syncAria = (el, announce = false) => {
    if (!el.matches?.('input, select, textarea') || !el.dataset.error) return;
    const invalid = supportsUserInvalid ? el.matches(':user-invalid') : el.classList.contains('user-invalid-fallback');
    if (invalid) {
      if (announce && !announced.has(el)) {
        const err = document.getElementById(el.dataset.error);
        if (err) {
          clearTimeout(announceTimer);
          announcer.textContent = '';
          announceTimer = setTimeout(() => { announcer.textContent = err.textContent.trim(); }, 400);
        }
        announced.add(el);
      }
      el.setAttribute('aria-invalid', 'true');
      linkError(el, true);
      flagged.add(el);
    } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      linkError(el, false);
      flagged.delete(el);
      announced.delete(el);
    }
  };

  document.querySelectorAll('input[data-error], select[data-error], textarea[data-error]').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });

  document.addEventListener('blur', (e) => {
    if (!supportsUserInvalid && e.target.checkValidity) {
      const ok = e.target.validity.valid;
      e.target.classList.toggle('user-invalid-fallback', !ok);
      e.target.classList.toggle('user-valid-fallback', ok);
    }
    syncAria(e.target, true);
  }, true);

  document.addEventListener('input', (e) => {
    if (!supportsUserInvalid && e.target.classList?.contains('user-invalid-fallback')) {
      const ok = e.target.validity.valid;
      e.target.classList.toggle('user-invalid-fallback', !ok);
      e.target.classList.toggle('user-valid-fallback', ok);
    }
    if (e.target.hasAttribute('aria-invalid')) syncAria(e.target);
  });

  document.addEventListener('invalid', (e) => {
    if (!supportsUserInvalid) e.target.classList.add('user-invalid-fallback');
    announced.add(e.target);
    syncAria(e.target);
  }, true);
};

// --- Safari fallback for <dialog closedby="any"> ---
const initDialogLightDismiss = () => {
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => {
      if (dialog.id === 'candidature-dialog') dialog.returnValue = '';
    });
  }
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
    }
  }
};

// --- Navigation entre les 3 pages ---
const switchView = (viewName) => {
  activeView = viewName;
  for (const v of ['veille', 'attente', 'recap']) {
    $(`view-${v}`).hidden = v !== viewName;
  }
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    if (btn.dataset.navView === viewName) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
};

document.querySelectorAll('[data-nav-view]').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.navView));
});

// --- Lettre PDF, Mail & Dossier local ---
const parseLetterParts = (poste, entreprise, text) => {
  const cleaned = cleanLetterText(text);
  const lines = cleaned ? cleaned.split(/\r?\n/) : [];
  let objet = `Candidature Stage Data (4 mois, mars–juin 2027) – ${poste || entreprise || ''}`;
  let body = cleaned;
  if (lines[0]?.toLowerCase().startsWith('objet')) {
    objet = lines[0].replace(/^objet\s*:\s*/i, '').trim();
    body = lines.slice(1).join('\n').trim();
  }
  return { objet, body };
};

const pdfSafe = (text) =>
  String(text || '')
    .replaceAll('œ', 'oe')
    .replaceAll('Œ', 'OE')
    .replaceAll('’', "'")
    .replaceAll('‘', "'")
    .replaceAll('“', '"')
    .replaceAll('”', '"')
    .replaceAll('–', '-')
    .replaceAll('—', '-')
    .replaceAll('…', '...')
    .replaceAll('€', 'EUR')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '');

const buildLetterPdfDoc = ({ entreprise, lieu, poste, text }) => {
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) return null;
  const { objet, body } = parseLetterParts(poste, entreprise, text);
  if (!body) return null;

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const left = 20;
  const maxW = 170;
  let y = 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(pdfSafe('Lucas ASSIÉ'), left, y);

  doc.setFontSize(10.5);
  doc.text(pdfSafe(entreprise || ''), 190, y, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  const contactLine = currentUser?.user_metadata?.contact_line || currentUser?.email || '';
  const headerLines = [
    'Étudiant BUT3 Informatique (AGED) · Recherche stage Data 4 mois (mars-juin 2027)',
    contactLine,
    'LinkedIn : linkedin.com/in/lucas-assié · GitHub : github.com/LucasAssie · Portfolio : lucasassie.github.io/PortfolioSite'
  ].filter(Boolean);
  headerLines.forEach((line, idx) => {
    doc.text(pdfSafe(line), left, y + 5.5 + idx * 4.5);
  });

  const dateStr = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  if (lieu) doc.text(pdfSafe(lieu), 190, y + 5.5, { align: 'right' });
  doc.text(pdfSafe(dateStr), 190, y + (lieu ? 10 : 5.5), { align: 'right' });

  y += 22;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(left, y, 190, y);

  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  const objetLines = doc.splitTextToSize(pdfSafe(`Objet : ${objet}`), maxW);
  doc.text(objetLines, left, y);
  y += objetLines.length * 5.2 + 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  const bodyLines = doc.splitTextToSize(pdfSafe(body), maxW);
  for (const line of bodyLines) {
    if (y > 276) {
      doc.addPage();
      y = 20;
    }
    doc.text(line, left, y);
    y += 5.1;
  }

  return { doc, filename: `LM_${safeFileSlug(entreprise)}_Lucas_Assie.pdf` };
};

const exportLetterPdf = (entreprise, lieu, poste, text) => {
  const cleaned = cleanLetterText(text);
  if (!cleaned) {
    alert('Aucune lettre renseignée pour cette offre.');
    return;
  }
  const built = buildLetterPdfDoc({ entreprise, lieu, poste, text: cleaned });
  if (built) {
    built.doc.save(built.filename);
    return;
  }
  const { objet, body } = parseLetterParts(poste, entreprise, cleaned);
  if ($('pl-contact')) $('pl-contact').textContent = currentUser?.user_metadata?.contact_line || currentUser?.email || '';
  $('pl-entreprise').textContent = entreprise || '';
  $('pl-lieu').textContent = lieu || '';
  $('pl-date').textContent = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  $('pl-objet').textContent = objet;
  $('pl-body').textContent = body;
  $('print-letter').hidden = false;
  window.print();
};

window.addEventListener('afterprint', () => {
  $('print-letter').hidden = true;
});

const extractEmail = (val) => {
  const m = String(val || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return m ? m[0] : '';
};

const buildMailtoHref = (row) => {
  const to = extractEmail(row.email_tel);
  const parsed = parseLetterParts(row.poste, row.entreprise, row.lettre_motivation);
  let body = parsed.body;
  if (!body) {
    const sig = currentUser?.user_metadata?.mail_signature || currentUser?.email || '';
    body = `Bonjour,\n\nVeuillez trouver ci-joint mon CV pour le poste ${row.poste || ''} chez ${row.entreprise || ''}.\n\nCordialement,\nLucas ASSIÉ\n${sig}`;
  }
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(parsed.objet)}&body=${encodeURIComponent(body.slice(0, 1700))}`;
};

// --- Synchronisation dossier local (Chrome / Edge desktop) ---
const supportsLocalFolders = () => 'showDirectoryPicker' in window;

const openHandleDb = () =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open('suivi-stage-fs', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('handles')) req.result.createObjectStore('handles');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const getSavedDirHandle = async () => {
  try {
    const db = await openHandleDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('handles', 'readonly');
      const req = tx.objectStore('handles').get('rootDir');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
};

const saveDirHandle = async (handle) => {
  try {
    const db = await openHandleDb();
    await new Promise((resolve) => {
      const tx = db.transaction('handles', 'readwrite');
      tx.objectStore('handles').put(handle, 'rootDir');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage errors in private mode
  }
};

const setFolderUi = (btnLabel, statusText) => {
  const btn = $('btn-folder-sync');
  const status = $('folder-sync-status');
  if (!supportsLocalFolders()) {
    if (btn) btn.hidden = true;
    if (status) status.hidden = true;
    return;
  }
  if (btn) {
    btn.hidden = false;
    btn.textContent = btnLabel;
  }
  if (status) {
    status.hidden = !statusText;
    status.textContent = statusText || '';
  }
};

const writeBytesIfChanged = async (dirHandle, filename, bytes) => {
  try {
    const existing = await dirHandle.getFileHandle(filename);
    const file = await existing.getFile();
    if (file.size === bytes.byteLength) return;
  } catch {
    // File does not exist yet
  }
  const fh = await dirHandle.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  await writable.write(bytes);
  await writable.close();
};

const readOptionalFileBytes = async (dirHandle, filename) => {
  try {
    const fh = await dirHandle.getFileHandle(filename);
    const f = await fh.getFile();
    return new Uint8Array(await f.arrayBuffer());
  } catch {
    return null;
  }
};

const removeOfferFolder = async (row) => {
  if (!supportsLocalFolders() || !row?.id) return;
  const handle = linkedRootHandle || (await getSavedDirHandle());
  if (!handle) return;
  try {
    if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') return;
    linkedRootHandle = handle;
    const apDir = await handle.getDirectoryHandle('A_Postuler');
    await apDir.removeEntry(getOfferFolderName(row), { recursive: true });
  } catch {
    // Folder already absent or not created yet
  }
};

const syncLocalFolders = async ({ interactive = false, pickNew = false } = {}) => {
  if (!supportsLocalFolders()) {
    setFolderUi('', '');
    return;
  }

  let handle = pickNew ? null : linkedRootHandle || (await getSavedDirHandle());
  if (!handle) {
    if (!interactive) {
      setFolderUi('📁 Lier dossier Recherche stage', 'Dossier local non lié (optionnel sur PC)');
      return;
    }
    try {
      handle = await window.showDirectoryPicker({ id: 'recherche-stage', mode: 'readwrite' });
      await saveDirHandle(handle);
    } catch {
      return;
    }
  }

  let perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted' && interactive) {
    perm = await handle.requestPermission({ mode: 'readwrite' });
  }
  if (perm !== 'granted') {
    linkedRootHandle = handle;
    setFolderUi('📁 Reconnecter dossier CV', 'Clique sur « Reconnecter dossier CV » pour synchroniser A_Postuler/');
    return;
  }

  linkedRootHandle = handle;
  setFolderUi('↻ Sync dossier CV', 'Synchronisation de A_Postuler/…');

  const [cvClassique, cvData] = await Promise.all([
    readOptionalFileBytes(handle, 'CV_Lucas_Assie.pdf'),
    readOptionalFileBytes(handle, 'CV_Lucas_Assie_Data.pdf')
  ]);

  const apDir = await handle.getDirectoryHandle('A_Postuler', { create: true });
  const todoRows = allRows.filter((r) => r.statut === 'À postuler');
  const activeFolders = new Set(todoRows.map(getOfferFolderName));

  for await (const [name, entry] of apDir.entries()) {
    if (entry.kind === 'directory' && !activeFolders.has(name)) {
      await apDir.removeEntry(name, { recursive: true });
    }
  }

  for (const row of todoRows) {
    const sub = await apDir.getDirectoryHandle(getOfferFolderName(row), { create: true });
    const wantClassique = row.cv_utilise === 'CV_Lucas_Assie.pdf';
    const cvName = wantClassique ? 'CV_Lucas_Assie.pdf' : 'CV_Lucas_Assie_Data.pdf';
    const cvBytes = wantClassique ? cvClassique || cvData : cvData || cvClassique;
    if (cvBytes) {
      await writeBytesIfChanged(sub, cvName, cvBytes);
    }
    if (row.lettre_motivation) {
      const built = buildLetterPdfDoc({
        entreprise: row.entreprise,
        lieu: row.lieu,
        poste: row.poste,
        text: row.lettre_motivation
      });
      if (built) {
        const lmBytes = new Uint8Array(built.doc.output('arraybuffer'));
        await writeBytesIfChanged(sub, built.filename, lmBytes);
      }
    }
  }

  const cvWarn = !cvClassique && !cvData ? ' (CV PDF introuvables à la racine : choisis bien « Recherche stage »)' : '';
  setFolderUi('↻ Sync dossier CV', `✅ A_Postuler/ prêt (${todoRows.length} dossiers)${cvWarn}`);
};

// --- Auth ---
const setAuthFeedback = (msg, isError = false) => {
  const el = $('auth-feedback');
  el.textContent = msg;
  el.classList.toggle('is-error', isError);
};

$('tab-signin').addEventListener('click', () => {
  authMode = 'signin';
  $('tab-signin').classList.add('active');
  $('tab-signin').setAttribute('aria-selected', 'true');
  $('tab-signup').classList.remove('active');
  $('tab-signup').setAttribute('aria-selected', 'false');
  $('auth-password').setAttribute('autocomplete', 'current-password');
  $('auth-submit').textContent = 'Se connecter';
  setAuthFeedback('');
});

$('tab-signup').addEventListener('click', () => {
  authMode = 'signup';
  $('tab-signup').classList.add('active');
  $('tab-signup').setAttribute('aria-selected', 'true');
  $('tab-signin').classList.remove('active');
  $('tab-signin').setAttribute('aria-selected', 'false');
  $('auth-password').setAttribute('autocomplete', 'new-password');
  $('auth-submit').textContent = 'Créer mon compte';
  setAuthFeedback('');
});

$('toggle-password').addEventListener('click', () => {
  const input = $('auth-password');
  const shown = input.type === 'text';
  input.type = shown ? 'password' : 'text';
  $('toggle-password').setAttribute('aria-pressed', String(!shown));
  $('toggle-password').textContent = shown ? 'Afficher' : 'Masquer';
});

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  const email = $('auth-email').value.trim();
  const password = $('auth-password').value;
  setAuthFeedback(authMode === 'signin' ? 'Connexion en cours…' : 'Création du compte…');

  const res = authMode === 'signin'
    ? await supabaseClient.auth.signInWithPassword({ email, password })
    : await supabaseClient.auth.signUp({ email, password });

  if (res.error) {
    setAuthFeedback(res.error.message, true);
    return;
  }
  if (authMode === 'signup' && !res.data.session) {
    setAuthFeedback('Compte créé ! Vérifie ton mail de confirmation puis connecte-toi.');
    return;
  }
  setAuthFeedback('');
});

$('btn-signout').addEventListener('click', async () => {
  await supabaseClient.auth.signOut();
});

// --- Data loading ---
const loadCandidatures = async () => {
  const { data, error } = await supabaseClient
    .from('candidatures')
    .select('*')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (error) {
    console.error(error);
    return;
  }
  allRows = data || [];
  $('seed-banner').hidden = allRows.length > 0;
  renderAll();
  syncLocalFolders({ interactive: false });
};

const canFollowUp = (row) =>
  Boolean(extractEmail(row.email_tel) || String(row.contact || '').trim() || row.source === 'Réseau / Recommandation');

const isRelanceDue = (row) => {
  if (!canFollowUp(row)) return false;
  if (!row.relance_prevue) return false;
  if (!ACTIVE_RELANCE_STATUTS.has(row.statut)) return false;
  return row.relance_prevue <= todayIso();
};

const updateBadgesAndKPIs = () => {
  const visibleRows = allRows.filter((r) => r.statut !== 'Abandonnée');
  const veilleRows = visibleRows.filter((r) => r.statut === 'À postuler');
  const attenteRows = visibleRows.filter((r) => ACTIVE_ATTENTE_STATUTS.has(r.statut));
  const dueRows = attenteRows.filter(isRelanceDue);
  const entretiens = visibleRows.filter((r) => ['Entretien programmé', 'Entretien passé', 'Offre reçue'].includes(r.statut));
  const refus = visibleRows.filter((r) => r.statut === 'Refusée');

  $('badge-veille').textContent = veilleRows.length;
  $('badge-attente').textContent = attenteRows.length;
  $('badge-recap').textContent = visibleRows.length;
  $('mob-badge-veille').textContent = veilleRows.length;
  $('mob-badge-attente').textContent = attenteRows.length;
  $('mob-badge-recap').textContent = visibleRows.length;
  $('attente-due-count').textContent = dueRows.length;

  $('kpi-total').textContent = visibleRows.length;
  $('kpi-todo').textContent = veilleRows.length;
  $('kpi-active').textContent = attenteRows.length;
  $('kpi-relance').textContent = dueRows.length;
  $('kpi-entretien').textContent = entretiens.length;
  $('kpi-refus').textContent = refus.length;
};

// --- Page 1 : À traiter (3 étapes simples) ---
const requestCardIgnore = (row) => {
  pendingConfirmAction = { type: 'ignore', row };
  $('confirm-title').textContent = `Supprimer « ${row.entreprise} » ?`;
  $('confirm-text').textContent = "Elle disparaîtra de ton suivi (et de A_Postuler/), et la veille du matin ne la reproposera pas.";
  $('confirm-dialog').showModal();
};

const renderVeille = () => {
  const allVeille = allRows.filter((r) => r.statut === 'À postuler');
  const mailCount = allVeille.filter((r) => Boolean(extractEmail(r.email_tel))).length;
  const portalCount = allVeille.length - mailCount;
  if ($('vf-count-all')) $('vf-count-all').textContent = allVeille.length;
  if ($('vf-count-mail')) $('vf-count-mail').textContent = mailCount;
  if ($('vf-count-portal')) $('vf-count-portal').textContent = portalCount;

  const rows = allVeille.filter((r) => {
    const hasEmail = Boolean(extractEmail(r.email_tel));
    if (veilleChannelFilter === 'mail') return hasEmail;
    if (veilleChannelFilter === 'portal') return !hasEmail;
    return true;
  });

  rows.sort((a, b) => {
    const pa = PRIO_ORDER[a.priorite] ?? 1;
    const pb = PRIO_ORDER[b.priorite] ?? 1;
    return pa !== pb ? pa - pb : b.id - a.id;
  });

  const container = $('veille-cards');
  container.replaceChildren();
  const emptyEl = $('veille-empty');
  emptyEl.hidden = rows.length > 0;
  if (rows.length === 0) {
    emptyEl.textContent =
      veilleChannelFilter === 'mail' && allVeille.length > 0
        ? 'Aucune offre par mail direct à traiter (toutes les offres actuelles passent par un portail).'
        : 'Aucune offre à traiter pour le moment.';
  }

  for (const row of rows) {
    const email = extractEmail(row.email_tel);
    const card = document.createElement('article');
    card.className = 'offer-card';

    const top = document.createElement('div');
    top.className = 'card-top';
    const titleBox = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.className = 'card-company';
    h3.textContent = row.entreprise;
    const roleP = document.createElement('p');
    roleP.className = 'card-role';
    roleP.textContent = row.poste;
    titleBox.append(h3, roleP);

    const prio = document.createElement('span');
    prio.className = `badge prio-${row.priorite || 'Moyenne'}`;
    prio.textContent = row.priorite || 'Moyenne';
    top.append(titleBox, prio);
    card.appendChild(top);

    const meta = document.createElement('div');
    meta.className = 'card-meta';

    const channelChip = document.createElement('span');
    channelChip.className = `chip ${email ? 'chip-mail' : 'chip-portal'}`;
    channelChip.textContent = email ? `✉️ Mail : ${email}` : '🌐 Portail';
    meta.appendChild(channelChip);

    const fresh = getFreshnessInfo(row.created_at);
    if (fresh) {
      const fChip = document.createElement('span');
      fChip.className = `chip ${fresh.cls}`;
      fChip.textContent = fresh.label;
      meta.appendChild(fChip);
    }

    for (const label of [row.lieu, row.source].filter(Boolean)) {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = label;
      meta.appendChild(c);
    }
    if (row.cv_utilise) {
      const cvChip = document.createElement('span');
      cvChip.className = 'chip chip-cv';
      cvChip.textContent = row.cv_utilise;
      meta.appendChild(cvChip);
    }
    card.appendChild(meta);

    if (row.analyse_entreprise) {
      const ana = document.createElement('p');
      ana.className = 'card-analysis';
      ana.textContent = row.analyse_entreprise;
      card.appendChild(ana);
    }

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    if (email) {
      const mailBtn = document.createElement('a');
      mailBtn.href = buildMailtoHref(row);
      mailBtn.className = 'btn btn-primary btn-sm';
      mailBtn.textContent = '1. Envoyer mail ✉';
      actions.appendChild(mailBtn);
    }

    if (row.lien_offre) {
      const link = document.createElement('a');
      link.href = row.lien_offre;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = `btn ${email ? 'btn-secondary' : 'btn-primary'} btn-sm`;
      link.textContent = email ? 'Offre ↗' : "1. Voir l'offre ↗";
      actions.appendChild(link);
    }

    if (row.lettre_motivation) {
      const pdfBtn = document.createElement('button');
      pdfBtn.type = 'button';
      pdfBtn.className = 'btn btn-secondary btn-sm';
      pdfBtn.textContent = '⬇️ Lettre PDF';
      pdfBtn.addEventListener('click', () => exportLetterPdf(row.entreprise, row.lieu, row.poste, row.lettre_motivation));
      actions.appendChild(pdfBtn);
    }

    const prepBtn = document.createElement('button');
    prepBtn.type = 'button';
    prepBtn.className = 'btn btn-secondary btn-sm';
    prepBtn.textContent = '2. Modifier / Lettre';
    prepBtn.addEventListener('click', () => openDialog(row));
    actions.appendChild(prepBtn);

    const sentBtn = document.createElement('button');
    sentBtn.type = 'button';
    sentBtn.className = 'btn btn-success btn-sm';
    sentBtn.textContent = "3. C'est envoyé ✓";
    sentBtn.addEventListener('click', async () => {
      const today = todayIso();
      const relance = canFollowUp(row) ? addDaysIso(today, 7) : null;
      const { error } = await supabaseClient
        .from('candidatures')
        .update({ statut: 'Candidature envoyée', date_candidature: today, relance_prevue: relance })
        .eq('id', row.id);
      if (!error) {
        await removeOfferFolder(row);
        await loadCandidatures();
      }
    });
    actions.appendChild(sentBtn);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger-soft btn-sm';
    delBtn.textContent = '🗑️ Supprimer';
    delBtn.addEventListener('click', () => requestCardIgnore(row));
    actions.appendChild(delBtn);

    card.appendChild(actions);
    container.appendChild(card);
  }
};

// --- Page 2 : En attente ---
const renderAttente = () => {
  const onlyDue = $('attente-only-due').checked;
  const q = ($('attente-search')?.value || '').trim().toLowerCase();
  let rows = allRows.filter((r) => ACTIVE_ATTENTE_STATUTS.has(r.statut));
  if (onlyDue) rows = rows.filter(isRelanceDue);
  if (q) {
    rows = rows.filter((r) => `${r.entreprise} ${r.poste} ${r.lieu || ''}`.toLowerCase().includes(q));
  }

  rows.sort((a, b) => {
    const da = isRelanceDue(a) ? 0 : 1;
    const db = isRelanceDue(b) ? 0 : 1;
    if (da !== db) return da - db;
    return (a.relance_prevue || '9999-12-31').localeCompare(b.relance_prevue || '9999-12-31');
  });

  const container = $('attente-cards');
  container.replaceChildren();
  $('attente-empty').hidden = rows.length > 0;

  for (const row of rows) {
    const followable = canFollowUp(row);
    const due = isRelanceDue(row);
    const card = document.createElement('article');
    card.className = `offer-card${due ? ' is-due' : ''}`;

    const top = document.createElement('div');
    top.className = 'card-top';
    const titleBox = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.className = 'card-company';
    h3.textContent = row.entreprise;
    const roleP = document.createElement('p');
    roleP.className = 'card-role';
    roleP.textContent = row.poste;
    titleBox.append(h3, roleP);

    const stChip = document.createElement('span');
    stChip.className = `chip${due ? ' chip-due' : ''}`;
    stChip.textContent = due ? 'À relancer' : row.statut;
    top.append(titleBox, stChip);
    card.appendChild(top);

    const meta = document.createElement('div');
    meta.className = 'card-meta';
    for (const label of [
      row.lieu,
      row.date_candidature ? `Envoyée : ${row.date_candidature}` : null,
      followable && row.relance_prevue ? `Relance : ${row.relance_prevue}` : null,
      !followable ? '🌐 Portail (sans relance mail)' : null
    ].filter(Boolean)) {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = label;
      meta.appendChild(c);
    }
    card.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    if (followable && (due || ACTIVE_RELANCE_STATUTS.has(row.statut))) {
      const relBtn = document.createElement('button');
      relBtn.type = 'button';
      relBtn.className = 'btn btn-primary btn-sm';
      relBtn.textContent = 'Relancée (+7j) ↻';
      relBtn.addEventListener('click', async () => {
        const nextRel = addDaysIso(todayIso(), 7);
        const { error } = await supabaseClient
          .from('candidatures')
          .update({ statut: 'Relancée', relance_prevue: nextRel })
          .eq('id', row.id);
        if (!error) await loadCandidatures();
      });
      actions.appendChild(relBtn);
    } else if (row.lien_offre) {
      const siteBtn = document.createElement('a');
      siteBtn.href = row.lien_offre;
      siteBtn.target = '_blank';
      siteBtn.rel = 'noopener noreferrer';
      siteBtn.className = 'btn btn-secondary btn-sm';
      siteBtn.textContent = "Voir l'offre ↗";
      actions.appendChild(siteBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-sm';
    editBtn.textContent = 'Modifier statut';
    editBtn.addEventListener('click', () => openDialog(row));
    actions.appendChild(editBtn);

    const refusBtn = document.createElement('button');
    refusBtn.type = 'button';
    refusBtn.className = 'btn btn-danger-soft btn-sm';
    refusBtn.textContent = '❌ Refusée';
    refusBtn.addEventListener('click', async () => {
      refusBtn.disabled = true;
      const { error } = await supabaseClient
        .from('candidatures')
        .update({ statut: 'Refusée', relance_prevue: null })
        .eq('id', row.id);
      if (error) {
        refusBtn.disabled = false;
        alert(`Erreur : ${error.message}`);
        return;
      }
      await loadCandidatures();
    });
    actions.appendChild(refusBtn);

    card.appendChild(actions);
    container.appendChild(card);
  }
};

// --- Page 3 : Historique complet ---
const renderRecap = () => {
  const q = $('filter-search').value.trim().toLowerCase();
  const st = $('filter-statut').value;

  const filtered = allRows.filter((r) => {
    if (st === '__relance__') {
      if (!isRelanceDue(r)) return false;
    } else if (st) {
      if (r.statut !== st) return false;
    } else if (r.statut === 'Abandonnée') {
      return false;
    }
    if (q) {
      const hay = `${r.entreprise} ${r.poste} ${r.lieu || ''} ${r.source || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const tbody = $('candidatures-tbody');
  tbody.replaceChildren();
  $('empty-state').hidden = filtered.length > 0;

  for (const row of filtered) {
    const tr = document.createElement('tr');

    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = row.entreprise;
    tr.appendChild(th);

    const tdPoste = document.createElement('td');
    tdPoste.textContent = row.poste;
    tr.appendChild(tdPoste);

    const tdLieu = document.createElement('td');
    tdLieu.textContent = row.lieu || '—';
    tr.appendChild(tdLieu);

    const tdStatut = document.createElement('td');
    const sel = document.createElement('select');
    sel.className = 'inline-status';
    sel.setAttribute('aria-label', `Statut pour ${row.entreprise}`);
    for (const s of STATUTS) {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === row.statut) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', async () => {
      const { error } = await supabaseClient.from('candidatures').update({ statut: sel.value }).eq('id', row.id);
      if (!error) {
        row.statut = sel.value;
        if (sel.value !== 'À postuler') await removeOfferFolder(row);
        else await syncLocalFolders({ interactive: false });
        updateBadgesAndKPIs();
        renderVeille();
        renderAttente();
        renderRecap();
      }
    });
    tdStatut.appendChild(sel);
    tr.appendChild(tdStatut);

    const tdDate = document.createElement('td');
    tdDate.textContent = row.date_candidature || '—';
    tr.appendChild(tdDate);

    const tdRelance = document.createElement('td');
    tdRelance.textContent = row.relance_prevue || '—';
    if (isRelanceDue(row)) tdRelance.classList.add('relance-due');
    tr.appendChild(tdRelance);

    const tdAct = document.createElement('td');
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-sm';
    editBtn.textContent = 'Ouvrir';
    editBtn.addEventListener('click', () => openDialog(row));
    tdAct.appendChild(editBtn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);
  }
};

const renderAll = () => {
  updateBadgesAndKPIs();
  renderVeille();
  renderAttente();
  renderRecap();
};

// --- Event listeners ---
$('attente-only-due').addEventListener('change', renderAttente);
$('attente-search')?.addEventListener('input', renderAttente);
document.querySelectorAll('.btn-refresh-trigger').forEach((b) => b.addEventListener('click', loadCandidatures));

for (const id of ['filter-search', 'filter-statut']) {
  $(id).addEventListener('input', renderRecap);
  $(id).addEventListener('change', renderRecap);
}

document.querySelectorAll('[data-kpi-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.kpiFilter;
    $('filter-search').value = '';
    $('filter-statut').value = '';
    if (mode === 'todo') $('filter-statut').value = 'À postuler';
    if (mode === 'active') $('filter-statut').value = 'Sans réponse';
    if (mode === 'entretien') $('filter-statut').value = 'Entretien programmé';
    if (mode === 'refus') $('filter-statut').value = 'Refusée';
    if (mode === 'relance') {
      switchView('attente');
      $('attente-only-due').checked = true;
      renderAttente();
      return;
    }
    renderRecap();
  });
});

// --- Dialog CRUD ---
const openDialog = (row = null) => {
  $('dialog-title').textContent = row ? `${row.entreprise}` : 'Nouvelle candidature';
  $('f-id').value = row?.id || '';
  $('f-entreprise').value = row?.entreprise || '';
  $('f-poste').value = row?.poste || '';
  $('f-lieu').value = row?.lieu || '';
  $('f-mode').value = row?.mode_travail || 'Présentiel';
  $('f-source').value = row?.source || "Site de l'entreprise";
  $('f-priorite').value = row?.priorite || 'Moyenne';
  $('f-statut').value = row?.statut || 'À postuler';
  $('f-cv').value = row?.cv_utilise || '';
  $('f-date').value = row?.date_candidature || '';
  $('f-relance').value = row?.relance_prevue || '';
  $('f-entretien').value = row?.date_entretien || '';
  $('f-lien').value = row?.lien_offre || '';
  $('f-contact').value = row?.contact || '';
  $('f-email-tel').value = row?.email_tel || '';
  $('f-action').value = row?.action_a_faire || '';
  $('f-analyse').value = row?.analyse_entreprise || '';
  $('f-lettre').value = cleanLetterText(row?.lettre_motivation);
  $('f-notes').value = row?.notes || '';
  $('dialog-cv-hint').textContent = row?.cv_utilise ? `CV conseillé : ${row.cv_utilise}` : '';
  const syncDialogLinks = (data) => {
    const email = extractEmail(data.email_tel);
    $('btn-mailto-dialog').hidden = !email;
    if (email) $('btn-mailto-dialog').href = buildMailtoHref(data);
    const site = String(data.lien_offre || '').trim();
    $('btn-site-dialog').hidden = !site;
    if (site) $('btn-site-dialog').href = site;
  };
  syncDialogLinks(row || {});
  $('btn-delete').hidden = !row;
  pendingConfirmAction = row ? { type: 'delete', row } : null;
  $('candidature-dialog').showModal();
};

$('f-date').addEventListener('change', () => {
  if ($('f-date').value && !$('f-relance').value) {
    $('f-relance').value = addDaysIso($('f-date').value, 7);
  }
});

$('btn-new').addEventListener('click', () => openDialog(null));
$('mob-new').addEventListener('click', () => openDialog(null));
$('btn-close-dialog').addEventListener('click', () => $('candidature-dialog').close());
$('btn-cancel-dialog').addEventListener('click', () => $('candidature-dialog').close());

$('btn-copy-letter').addEventListener('click', async () => {
  const txt = $('f-lettre').value;
  if (!txt) return;
  await navigator.clipboard.writeText(txt);
  $('btn-copy-letter').textContent = 'Copié !';
  setTimeout(() => { $('btn-copy-letter').textContent = 'Copier'; }, 1500);
});

$('btn-print-letter').addEventListener('click', () => {
  exportLetterPdf($('f-entreprise').value, $('f-lieu').value, $('f-poste').value, $('f-lettre').value);
});

for (const id of ['f-entreprise', 'f-poste', 'f-email-tel', 'f-lien', 'f-lettre']) {
  $(id).addEventListener('input', () => {
    const data = {
      entreprise: $('f-entreprise').value,
      poste: $('f-poste').value,
      email_tel: $('f-email-tel').value,
      lien_offre: $('f-lien').value,
      lettre_motivation: $('f-lettre').value
    };
    const email = extractEmail(data.email_tel);
    $('btn-mailto-dialog').hidden = !email;
    if (email) $('btn-mailto-dialog').href = buildMailtoHref(data);
    const site = String(data.lien_offre || '').trim();
    $('btn-site-dialog').hidden = !site;
    if (site) $('btn-site-dialog').href = site;
  });
}

// --- Hub Recherche simple ---
$('btn-semi-auto').addEventListener('click', () => $('search-hub-dialog').showModal());
$('btn-close-search-hub').addEventListener('click', () => $('search-hub-dialog').close());

$('quick-offer-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;
  const payload = {
    entreprise: $('qo-entreprise').value.trim(),
    poste: $('qo-poste').value.trim(),
    lieu: $('qo-lieu').value.trim() || 'Toulouse',
    lien_offre: $('qo-lien').value.trim(),
    statut: 'À postuler',
    priorite: 'Haute',
    cv_utilise: 'CV_Lucas_Assie_Data.pdf'
  };
  const { error } = await supabaseClient.from('candidatures').insert(payload);
  if (error) {
    alert(`Erreur : ${error.message}`);
    return;
  }
  e.target.reset();
  $('qo-lieu').value = 'Toulouse';
  $('search-hub-dialog').close();
  switchView('veille');
  await loadCandidatures();
});

$('candidature-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!e.target.reportValidity()) return;

  const payload = {
    entreprise: $('f-entreprise').value.trim(),
    poste: $('f-poste').value.trim(),
    lieu: $('f-lieu').value.trim() || null,
    mode_travail: $('f-mode').value,
    source: $('f-source').value,
    priorite: $('f-priorite').value,
    statut: $('f-statut').value,
    cv_utilise: $('f-cv').value || null,
    date_candidature: $('f-date').value || null,
    relance_prevue: $('f-relance').value || null,
    date_entretien: $('f-entretien').value || null,
    lien_offre: $('f-lien').value.trim() || null,
    contact: $('f-contact').value.trim() || null,
    email_tel: $('f-email-tel').value.trim() || null,
    action_a_faire: $('f-action').value.trim() || null,
    analyse_entreprise: $('f-analyse').value.trim() || null,
    lettre_motivation: cleanLetterText($('f-lettre').value) || null,
    notes: $('f-notes').value.trim() || null
  };

  const id = $('f-id').value;
  const { error } = id
    ? await supabaseClient.from('candidatures').update(payload).eq('id', Number(id))
    : await supabaseClient.from('candidatures').insert(payload);

  if (error) {
    alert(`Erreur : ${error.message}`);
    return;
  }
  if (id && payload.statut !== 'À postuler') {
    await removeOfferFolder({ id: Number(id), entreprise: payload.entreprise });
  }
  $('candidature-dialog').close();
  await loadCandidatures();
});

$('btn-delete').addEventListener('click', () => {
  if (!pendingConfirmAction) return;
  $('confirm-title').textContent = 'Supprimer définitivement cette candidature ?';
  $('confirm-text').textContent = 'Cette action la supprime complètement de la base de données.';
  $('confirm-dialog').showModal();
});

$('btn-folder-sync')?.addEventListener('click', (e) => {
  syncLocalFolders({ interactive: true, pickNew: e.shiftKey });
});

document.querySelectorAll('[data-veille-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    veilleChannelFilter = btn.dataset.veilleFilter || 'all';
    document.querySelectorAll('[data-veille-filter]').forEach((b) => {
      b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
    renderVeille();
  });
});

$('confirm-dialog').addEventListener('close', async () => {
  const choice = $('confirm-dialog').returnValue;
  $('confirm-dialog').returnValue = '';
  const action = pendingConfirmAction;
  if (choice !== 'delete' || !action?.row?.id) return;
  pendingConfirmAction = null;

  if (action.type === 'ignore') {
    await supabaseClient.from('candidatures').update({ statut: 'Abandonnée' }).eq('id', action.row.id);
    await removeOfferFolder(action.row);
    await loadCandidatures();
    return;
  }

  if (action.type === 'delete') {
    await supabaseClient.from('candidatures').delete().eq('id', action.row.id);
    await removeOfferFolder(action.row);
    $('candidature-dialog').close();
    await loadCandidatures();
  }
});

// --- Seed import ---
$('btn-import-seed').addEventListener('click', async () => {
  $('btn-import-seed').disabled = true;
  $('btn-import-seed').textContent = 'Import…';
  let rows = window.SEED_CANDIDATURES;
  if (!rows) {
    const resp = await fetch('./seed_sheet.json');
    if (!resp.ok) {
      alert('Aucun fichier d’import local disponible en ligne.');
      $('btn-import-seed').disabled = false;
      $('btn-import-seed').textContent = 'Importer';
      return;
    }
    rows = await resp.json();
  }
  const { error } = await supabaseClient.from('candidatures').insert(rows);
  if (error) {
    alert(`Erreur d'import : ${error.message}`);
    $('btn-import-seed').disabled = false;
    $('btn-import-seed').textContent = 'Importer';
    return;
  }
  await loadCandidatures();
});

// --- CSV Export ---
$('btn-export-csv').addEventListener('click', () => {
  const cols = ['entreprise', 'poste', 'lieu', 'mode_travail', 'source', 'lien_offre', 'priorite', 'statut', 'date_candidature', 'relance_prevue', 'contact', 'email_tel', 'date_entretien', 'action_a_faire', 'cv_utilise', 'notes'];
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const lines = [cols.join(','), ...allRows.map((r) => cols.map((c) => esc(r[c])).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `suivi_stages_${todayIso()}.csv`;
  a.click();
});

// --- Session listener ---
const applySession = async (session) => {
  currentUser = session?.user || null;
  const loggedIn = Boolean(currentUser);
  $('auth-section').hidden = loggedIn;
  $('app-section').hidden = !loggedIn;
  $('top-nav').hidden = !loggedIn;
  $('header-actions').hidden = !loggedIn;
  $('mobile-bar').hidden = !loggedIn;
  if (loggedIn) {
    switchView(activeView);
    await loadCandidatures();
  }
};

if (location.protocol !== 'file:') {
  const m = document.createElement('link');
  m.rel = 'manifest';
  m.href = 'manifest.webmanifest';
  document.head.appendChild(m);
}
initValidationSync();
initDialogLightDismiss();
if (!supabaseClient) {
  setAuthFeedback('Impossible de charger Supabase. Vérifie ta connexion internet puis recharge la page.', true);
} else {
  supabaseClient.auth.onAuthStateChange((_event, session) => applySession(session));
  supabaseClient.auth.getSession().then(({ data }) => applySession(data.session));
}
