import { state, resetState } from './state.js';
import { toast, setStatus, setProgress, guessWl, t, setLang, applyTranslations, escapeHtml } from './utils.js';
import { parseSOR } from './parser.js';
import { diagnoseAll } from './diagnostics.js';
import { renderAll, renderEventStrip, evStripHover } from './render.js';
import { drawOverlay } from './chart.js';
import { runAiAnalysis } from './ai.js';
import { exportExcel, exportPdf, exportFolderSummaryPdf } from './export.js';

// ── DOM refs ──
const pickFiles = document.getElementById('pickFiles');
const pickDir = document.getElementById('pickDir');
const btnPickFiles = document.getElementById('btnPickFiles');
const btnPickDir = document.getElementById('btnPickDir');
const btnClear = document.getElementById('btnClear');
const btnAnalyze = document.getElementById('btnAnalyze');
const btnExcel = document.getElementById('btnExcel');
const btnPdf = document.getElementById('btnPdf');
const btnFolderPdf = document.getElementById('btnFolderPdf');
const btnNotes = document.createElement('button');
btnNotes.className = 'btn sm';
btnNotes.id = 'btnNotes';
btnNotes.disabled = true;
btnNotes.title = 'Eksportuoti eventų perrašymus ir pastabas kaip .notes.json';
btnNotes.innerHTML = '<i class="ti ti-notes"></i> Pastabos';
btnPdf.insertAdjacentElement('afterend', btnNotes);
const chkWdm = document.getElementById('chkWdm');
const chkPon = document.getElementById('chkPon');
const chk1kmLine = document.getElementById('chk1kmLine');
const chkIgnoreOrl = document.getElementById('chkIgnoreOrl');
const apiKeyInput = document.getElementById('apiKey');
const btnSaveKey = document.getElementById('btnSaveKey');
const btnAiAnalyze = document.getElementById('btnAiAnalyze');
const btnResetAB = document.getElementById('btnResetAB');
const emptyMain = document.getElementById('emptyMain');
const resultsWrap = document.getElementById('resultsWrap');

/* // ── Language toggle ── senas kodas, nepersijungia po analizės

langBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        langBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const lang = btn.dataset.lang;
        setLang(lang);
        applyTranslations();
        if (state.parsed.length > 0) {
            renderAll();
        }
    });
});
*/

// ── Language toggle ── naujas kodas Perskaičiuoja diagnostiką su nauja kalba
const langBtns = document.querySelectorAll('.lang-btn');
langBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        langBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const lang = btn.dataset.lang;
        setLang(lang);
        applyTranslations();
        if (state.parsed.length > 0) {
            // Perskaičiuojame diagnostiką su nauja kalba
            const ok = state.parsed.filter(p => p.ok);
            state.diagnostics = diagnoseAll(ok);
            renderAll();
            // SVARBI PATAISA: statuso juostos pranešimas ("Išanalizuota N
            // failų") anksčiau buvo nustatomas TIK VIENĄ KARTĄ po analizės ir
            // likdavo "įšaldytas" ta kalba, kuri buvo aktyvi analizės metu -
            // perjungus kalbą jis nebeatsinaujindavo. Dabar perpiešiame jį
            // kartu su likusiu turiniu.
            setStatus(t('status_done', { count: ok.length }));
        }
    });
});



// Init language
const activeLangBtn = document.querySelector('.lang-btn.active');
if (activeLangBtn) setLang(activeLangBtn.dataset.lang);
else setLang('lt');
applyTranslations();

// ── Tabs ──
document.querySelectorAll('.tab').forEach(t => {
    t.addEventListener('click', () => {
        document.querySelectorAll('.tab, .tab-content').forEach(x => x.classList.remove('active'));
        t.classList.add('active');
        document.getElementById('tab-' + t.dataset.tab).classList.add('active');
        if (t.dataset.tab === 'trace') setTimeout(drawOverlay, 100);
    });
});

// ── API Key ──
// Saugumo pastaba: raktas saugomas sessionStorage (ne localStorage), todėl
// jis automatiškai išnyksta uždarius naršyklės skirtuką/langą - taip
// sumažinama rizika, jei kada nors atsirastų XSS pažeidžiamumas (escapeHtml
// dengia žinomus vektorius, bet gynyba giluminiais sluoksniais nepakenks).
const API_KEY_STORAGE = 'otdr_api_key';
// Vienkartinė migracija: jei raktas buvo išsaugotas senuoju būdu
// (localStorage, prieš šį saugumo pataisymą), perkeliame į sessionStorage
// ir IŠTRINAME seną ilgalaikę kopiją, kad ji neliktų diske neribotą laiką.
const legacyKey = localStorage.getItem(API_KEY_STORAGE);
if (legacyKey) {
    sessionStorage.setItem(API_KEY_STORAGE, legacyKey);
    localStorage.removeItem(API_KEY_STORAGE);
}
const savedKey = sessionStorage.getItem(API_KEY_STORAGE);
if (savedKey) apiKeyInput.value = savedKey;
if (apiKeyInput) {
    apiKeyInput.title = 'Raktas saugomas tik šios naršyklės sesijoje (išnyks uždarius skirtuką/langą) - niekada nesiunčiamas jokiam serveriui, tik tiesiai į Anthropic API.';
}
btnSaveKey.addEventListener('click', () => {
    const k = apiKeyInput.value.trim();
    if (k) {
        sessionStorage.setItem(API_KEY_STORAGE, k);
        toast(t('toast_key_saved') + ' (raktas saugomas tik šioje naršyklės sesijoje)');
    }
});

// ── UI atnaujinimo funkcijos ──
function updateButtons() {
    const hasFiles = state.files.length > 0;
    if (btnAnalyze) btnAnalyze.disabled = !hasFiles;
    if (btnClear) btnClear.style.display = hasFiles ? 'flex' : 'none';
    if (btnExcel) btnExcel.disabled = true;  // bus įjungti po analizės
    if (btnPdf) btnPdf.disabled = true;
    if (btnFolderPdf) btnFolderPdf.disabled = true;
}

function renderSidebar() {
    try {
        const files = state.files;
        const fileCountEl = document.getElementById('fileCount');
        const fileListEl = document.getElementById('fileList');
        
        if (fileCountEl) {
            fileCountEl.textContent = files.length || '';
        }
        
        if (fileListEl) {
            if (files.length) {
                fileListEl.innerHTML = files.map((f, i) => {
                    const wl = guessWl(f.name);
                    const short = f.name.replace(/\.sor$/i, '');
                    return '<div class="file-item ' + (wl ? 'wl-' + wl : '') + '" title="' + escapeHtml(f.name) + '">' +
                        (wl ? '<span style="font-size:9px;font-weight:700">' + wl + '</span>' : '') +
                        '<span class="file-name">' + escapeHtml(short) + '</span>' +
                        '<i class="ti ti-x" style="font-size:9px;cursor:pointer;opacity:.6;margin-left:2px" onclick="window.removeFile(' + i + ')"></i>' +
                        '</div>';
                }).join('');
            } else {
                fileListEl.innerHTML = '<span style="font-size:11px;color:var(--muted)">' + t('label_no_files') + '</span>';
            }
        }
        
        updateButtons();
    } catch (e) {
        console.warn('renderSidebar klaida:', e);
    }
}

// ── Pastabų taikymas ir prisiminimas naršyklėje ──
// Pirmenybė: originalDistance (fizinis atstumas) - stabilus net jei parsavimo/klasifikavimo
// kodas pasikeitė ir dėl to pasikeitė aptiktų event'ų kiekis tame pačiame faile.
// Atsarginis variantas index - senų .notes.json (be originalDistance) atveju.
// Grąžina, kiek anotacijų pritaikyta.
const NOTE_DIST_TOLERANCE_KM = 0.005;
function findEventForAnnotation(sor, a) {
    let ev = null;
    if (typeof a.originalDistance === 'number') {
        let bestDiff = NOTE_DIST_TOLERANCE_KM;
        for (const e of sor.events) {
            const diff = Math.abs(e.originalDistance - a.originalDistance);
            if (diff <= bestDiff) { bestDiff = diff; ev = e; }
        }
    }
    return ev || sor.events.find(e => e.index === a.index) || null;
}
function applyAnnotations(sor, annotations) {
    let applied = 0;
    (annotations || []).forEach(a => {
        const ev = findEventForAnnotation(sor, a);
        if (ev) {
            if (a.overrideType) ev._overrideType = a.overrideType;
            if (a.comment) ev._userComment = a.comment;
            applied++;
        }
    });
    return applied;
}

// Eksportuojant NEperrašome, o papildome jau esamą failą: paliekame senas pastabas, kurių
// dabartinė sesija nepakeitė. Išimtis: jei sesijoje pastabos buvo įkeltos (sor._notesLoaded) ir
// jos event'as dabar išvalytas - tai sąmoningas pašalinimas, ją numetame. Pastabos, kurioms
// nebėra event'o (pasikeitė aptikimas), visada paliekamos.
function mergeAnnotations(sor, existing, current) {
    const same = (a, b) => (typeof a.originalDistance === 'number' && typeof b.originalDistance === 'number')
        ? Math.abs(a.originalDistance - b.originalDistance) <= NOTE_DIST_TOLERANCE_KM
        : a.index === b.index;
    const merged = [...current];
    (existing || []).forEach(old => {
        if (merged.some(c => same(c, old))) return;
        if (sor._notesLoaded && findEventForAnnotation(sor, old)) return;
        merged.push(old);
    });
    return merged.sort((a, b) => (a.originalDistance ?? 0) - (b.originalDistance ?? 0));
}

// Raktas: failo vardas + dydis (tas pats vardas skirtinguose aplankuose retai sutampa ir pagal dydį).
const NOTES_LS_PREFIX = 'otdr_notes_v1:';
function notesKey(fileName) {
    const f = state.files.find(x => x.name === fileName);
    return NOTES_LS_PREFIX + fileName + '|' + (f ? f.size : '');
}
function loadStoredNotes(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}
function storeNotes(fileName, payload) {
    try { localStorage.setItem(notesKey(fileName), JSON.stringify(payload)); } catch (e) { /* pilna atmintis / uždrausta */ }
}

// ── Failų pridėjimas ──
function handleFiles(fileList) {
    const sorFiles = [...fileList].filter(f => /\.sor$/i.test(f.name));
    const notesFiles = [...fileList].filter(f => /\.notes\.json$/i.test(f.name));
    if (!sorFiles.length) {
        toast(t('toast_no_sor') + (fileList.length ? ' (' + t('toast_dup_skipped') + ')' : ''), 'err');
        return;
    }
    const existing = new Set(state.files.map(f => f.name + f.size));
    const newFiles = sorFiles.filter(f => !existing.has(f.name + f.size));
    state.files = [...state.files, ...newFiles].sort((a, b) =>
        (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, 'lt', { numeric: true, sensitivity: 'base' }));
    if (!state.notesFiles) state.notesFiles = [];
    state.notesFiles = [...state.notesFiles, ...notesFiles];
    const skipped = sorFiles.length - newFiles.length;
    renderSidebar();
    toast('Pridėta: ' + newFiles.length + ' failŵ' + (skipped ? ' (' + skipped + ' dublikatų praleista)' : '') + (notesFiles.length ? ' + ' + notesFiles.length + ' pastabų failas(-ai)' : ''));
}

pickFiles.addEventListener('change', e => { handleFiles(e.target.files);
    e.target.value = ''; });
pickDir.addEventListener('change', e => { handleFiles(e.target.files);
    e.target.value = ''; });

// ── Pavienių failų pasirinkimas per File System Access API (Chrome/Edge) ──
// Skirtingai nuo <input type=file>, showOpenFilePicker() grąžina TIKRĄ
// FileSystemFileHandle - iš PAVIENIO failo aplanko naršyklė vis tiek
// neatskleidžia (saugumo apribojimas), BET patį failo handle vėliau galime
// paduoti showSaveFilePicker({startIn: handle}) kaip užuominą, kad Išsaugojimo
// dialogas atsidarytų TAME PAČIAME aplanke, o ne Documents/Downloads - taip
// nereikia prisiminti/naviguoti, kuriame iš kelių matavimų aplankų (SOR_2025,
// Matavimai, OTDR_matavimai...) yra šis konkretus .sor failas.
if (btnPickFiles) {
    btnPickFiles.addEventListener('click', async () => {
        if ('showOpenFilePicker' in window) {
            try {
                const handles = await window.showOpenFilePicker({
                    multiple: true,
                    types: [{ description: 'SOR / pastabos', accept: { 'application/octet-stream': ['.sor'], 'application/json': ['.json'] } }]
                });
                const files = [];
                for (const handle of handles) {
                    const file = await handle.getFile();
                    state.fileHandles.set(file.name, handle);
                    files.push(file);
                }
                handleFiles(files);
            } catch (e) {
                if (e.name === 'AbortError') return; // vartotojas atšaukė pasirinkimą
                console.warn('showOpenFilePicker klaida, grįžtama prie standartinio failų pasirinkimo:', e.message);
                pickFiles.click();
            }
            return;
        }
        pickFiles.click();
    });
}

// ── Aplanko pasirinkimas per File System Access API (Chrome/Edge) ──
// Skirtingai nuo <input webkitdirectory>, showDirectoryPicker() grąžina TIKRĄ
// aplanko rankeną, kurią vėliau galime naudoti .notes.json failams įrašyti
// TIESIOGIAI šalia atitinkamo .sor failo - be atsisiuntimo į Downloads ir be
// atskiro "Išsaugoti kaip" dialogo kiekvienam failui. mode:'readwrite' iškart
// paprašo rašymo teisės, kad vėliau (eksportuojant pastabas) nereikėtų antro
// leidimo klausimo. Nepalaikančiose naršyklėse (Firefox/Safari) tiesiog
// grįžtame prie senojo <input webkitdirectory> būdo.
async function collectDirFiles(dirHandle, prefix = '') {
    const files = [];
    for await (const [name, handle] of dirHandle.entries()) {
        const relPath = prefix ? prefix + '/' + name : name;
        if (handle.kind === 'directory') {
            files.push(...await collectDirFiles(handle, relPath));
        } else if (/\.(sor|json)$/i.test(name)) {
            const file = await handle.getFile();
            file._relPath = relPath;
            state.fileDirHandles.set(relPath, dirHandle);
            files.push(file);
        }
    }
    return files;
}

if (btnPickDir) {
    btnPickDir.addEventListener('click', async () => {
        if ('showDirectoryPicker' in window) {
            try {
                const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
                const files = await collectDirFiles(dirHandle);
                if (!files.length) {
                    toast('Pasirinktame aplanke nerasta .sor failų', 'err');
                    return;
                }
                state.sorDirHandle = dirHandle;
                handleFiles(files);
            } catch (e) {
                if (e.name === 'AbortError') return; // vartotojas atšaukė pasirinkimą
                console.warn('showDirectoryPicker klaida, grįžtama prie standartinio aplanko pasirinkimo:', e.message);
                pickDir.click();
            }
            return;
        }
        pickDir.click();
    });
}

// ── Išvalymas ──
btnClear.addEventListener('click', () => {
    if (!confirm(t('toast_clear_confirm', { count: state.files.length }))) return;
    resetState();
    state.notesFiles = [];
    btnNotes.disabled = true;
    renderSidebar();
    emptyMain.style.display = 'block';
    resultsWrap.style.display = 'none';
    toast(t('toast_cleared'));
});

// ── WDM ──
chkWdm.addEventListener('change', e => {
    state.hasWdm = e.target.checked;
    if (state.parsed.length) {
        state.diagnostics = diagnoseAll(state.parsed.filter(p => p.ok));
        renderAll();
        toast(state.hasWdm ? t('toast_wdm_on') : t('toast_wdm_off'));
    }
});

// ── PON splitteris ──
if (chkPon) {
    chkPon.addEventListener('change', e => {
        state.hasPon = e.target.checked;
        if (state.parsed.length) {
            state.diagnostics = diagnoseAll(state.parsed.filter(p => p.ok));
            renderAll();
            toast(state.hasPon ? t('toast_pon_on') : t('toast_pon_off'));
        }
    });
}

// ── 1 km dirbtinė linija ──

if (chk1kmLine) {
    chk1kmLine.addEventListener('change', e => {
        state.has1kmLine = e.target.checked;
        console.log('1 km linija:', state.has1kmLine); // ← pridedame
        if (state.parsed.length) {
            const ok = state.parsed.filter(p => p.ok);
            state.diagnostics = diagnoseAll(ok);
            renderAll();
            toast(state.has1kmLine ? '1 km linijos režimas įjungtas' : '1 km linijos režimas išjungtas');
        }
    });
}

// ── Ignoruoti ORL (matuojama po movos darbų) ──
if (chkIgnoreOrl) {
    chkIgnoreOrl.addEventListener('change', e => {
        state.ignoreOrl = e.target.checked;
        if (state.parsed.length) {
            const ok = state.parsed.filter(p => p.ok);
            state.diagnostics = diagnoseAll(ok);
            renderAll();
            toast(state.ignoreOrl ? t('toast_ignore_orl_on') : t('toast_ignore_orl_off'));
        }
    });
}




// ── Pašalinti failą (globali funkcija) ──
window.removeFile = (idx) => {
    state.files.splice(idx, 1);
    renderSidebar();
    if (!state.files.length) {
        btnAnalyze.disabled = true;
    }
};

// ── Analizė ──
btnAnalyze.addEventListener('click', async () => {
    btnAnalyze.disabled = true;
    btnAnalyze.innerHTML = '<span class="spinner"></span> ' + t('btn_analyzing');
    setProgress(5);
    setStatus(t('status_reading'));
    try {
        const parsed = [];
        const total = state.files.length;
        for (let i = 0; i < total; i++) {
            const f = state.files[i];
            try {
                const buf = await f.arrayBuffer();
                // Naudojame setTimeout, kad atlaisvintume UI giją
                await new Promise(resolve => setTimeout(resolve, 0));
                parsed.push(parseSOR(buf, f.name, f._relPath || f.webkitRelativePath || f.name));
            } catch (e) {
                parsed.push({ ok: false, file: f.name, error: e.message });
            }
            // Atnaujiname progresą dažniau
            const progress = 10 + 70 * (i + 1) / total;
            setProgress(progress);
            setStatus(t('status_reading') + ' (' + (i + 1) + '/' + total + ')');
            // Leidžiame UI atnaujinti
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        const ok = parsed.filter(p => p.ok);
        if (!ok.length) { 
            toast(t('toast_analyze_error'), 'err');
            btnAnalyze.disabled = false;
            btnAnalyze.innerHTML = '<i class="ti ti-search"></i> ' + t('btn_analyze'); 
            return; 
        }
        setProgress(85);
        setStatus(t('status_diagnosing'));
        state.parsed = parsed;
        // ── Pastabų pritaikymas ──
        // 1) .notes.json, pasirinkti kartu su .sor (turi pirmenybę);
        // 2) kitu atveju - naršyklės atmintyje išsaugotos pastabos (naršyklė negali pati
        //    perskaityti šalia .sor gulinčio .notes.json, jei jo nepasirinkta).
        const notesApplied = new Set();
        if (state.notesFiles && state.notesFiles.length) {
            for (const nf of state.notesFiles) {
                try {
                    const data = JSON.parse(await nf.text());
                    const sor = parsed.find(p => p.ok && p.file === data.sourceFile);
                    if (sor && Array.isArray(data.annotations)) {
                        applyAnnotations(sor, data.annotations);
                        notesApplied.add(sor.file);
                        sor._notesLoaded = true;
                    }
                } catch (e) {
                    console.warn('Nepavyko pritaikyti pastabų failo ' + nf.name + ':', e.message);
                }
            }
        }
        let fromMemory = 0;
        parsed.filter(p => p.ok && !notesApplied.has(p.file)).forEach(sor => {
            const stored = loadStoredNotes(notesKey(sor.file));
            if (stored && applyAnnotations(sor, stored.annotations)) { fromMemory++; sor._notesLoaded = true; }
        });
        if (fromMemory) toast('Pastabos pritaikytos iš naršyklės atminties: ' + fromMemory + ' fail.');
        state.diagnostics = diagnoseAll(ok);
        state.activeWls = new Set(ok.map(p => p.wavelength));
        setProgress(100);
        setStatus(t('status_done', { count: ok.length }));
        renderAll();
        emptyMain.style.display = 'none';
        resultsWrap.style.display = 'block';
        btnExcel.disabled = false;
        btnPdf.disabled = false;
        if (btnFolderPdf) btnFolderPdf.disabled = false;
        btnNotes.disabled = false;
        toast(t('toast_analyze_done', { count: ok.length }));
    } catch (e) {
        toast('Klaida: ' + e.message, 'err');
        console.error(e);
    } finally {
        btnAnalyze.disabled = false;
        btnAnalyze.innerHTML = '<i class="ti ti-search"></i> ' + t('btn_analyze');
        setTimeout(() => setProgress(0), 1500);
    }
});

// ── Export ──
btnExcel.addEventListener('click', exportExcel);
btnPdf.addEventListener('click', exportPdf);
if (btnFolderPdf) btnFolderPdf.addEventListener('click', exportFolderSummaryPdf);

// ── Pastabų (.notes.json) eksportas ──
btnNotes.addEventListener('click', async () => {
    const ok = state.parsed.filter(p => p.ok);
    const toExport = [];
    ok.forEach(sor => {
        const annotations = (sor.events || [])
            .filter(e => e._overrideType || e._userComment)
            .map(e => {
                // originalDistance (nekoreguotas fizinis atstumas nuo SOR failo) yra
                // stabilesnis identifikatorius nei index - jis nepriklauso nuo
                // parsavimo/klasifikavimo kodo pakeitimų, kurie gali pakeisti, kiek
                // event'ų iš viso aptinkama tame pačiame faile. index paliekamas
                // kaip atsarginis atpažinimo būdas SENIEMS .notes.json failams,
                // išsaugotiems prieš šį pakeitimą (žr. importo pusę btnAnalyze'e).
                const a = { index: e.index, originalDistance: e.originalDistance };
                if (e._overrideType) a.overrideType = e._overrideType;
                if (e._userComment) a.comment = e._userComment;
                return a;
            });
        // Nėra ką įrašyti, nebent sesijoje įkeltos pastabos buvo visos išvalytos (tada failą reikia atnaujinti).
        if (!annotations.length && !sor._notesLoaded) return;
        // sor.path yra '__picked__/' + relPath (žr. parser.js) - relPath yra
        // TAS PATS raktas, kurį collectDirFiles() naudojo state.fileDirHandles
        // žemėlapyje, tad iš jo galime rasti TIKSLŲ paaplankį, kuriame yra šis
        // .sor failas (net jei aplankas su pomapėmis - pvz. "Piliuona matavimai/").
        const relPath = (sor.path || '').startsWith('__picked__/') ? sor.path.slice('__picked__/'.length) : sor.file;
        toExport.push({
            filename: sor.file.replace(/\.sor$/i, '') + '.notes.json',
            dirHandle: state.fileDirHandles.get(relPath) || null,
            // Jei failas buvo atidarytas pavieniui ("Failai"), aplanko rankenos
            // neturime, bet TURIME paties .sor failo rankeną - ją naudosime kaip
            // showSaveFilePicker "startIn" užuominą (žr. žemiau).
            startInHint: state.fileHandles.get(sor.file) || null,
            sor,
            payload: { sourceFile: sor.file, exportedAt: new Date().toISOString(), annotations }
        });
    });
    if (!toExport.length) {
        toast('Nėra jokių perrašymų ar pastabų eksportui', 'err');
        return;
    }
    // Paruošia galutinį turinį: dabartinės pastabos + jau esamo failo (iš disko; jei neįmanoma - iš
    // naršyklės atminties) pastabos, kurių ši sesija nepakeitė. Taip pat įrašo į naršyklės atmintį,
    // kad kitą kartą atidarius vien .sor pastabos atsirastų pačios.
    const finalize = async (item, handle) => {
        let existing = null;
        if (handle) {
            try {
                const txt = await (await handle.getFile()).text();
                if (txt.trim()) {
                    const d = JSON.parse(txt);
                    if (d && d.sourceFile === item.payload.sourceFile && Array.isArray(d.annotations)) existing = d.annotations;
                }
            } catch (e) { /* naujas arba neperskaitomas failas */ }
        }
        if (!existing) {
            const stored = loadStoredNotes(notesKey(item.payload.sourceFile));
            if (stored && Array.isArray(stored.annotations)) existing = stored.annotations;
        }
        item.payload.annotations = mergeAnnotations(item.sor, existing, item.payload.annotations);
        storeNotes(item.payload.sourceFile, item.payload);
        return JSON.stringify(item.payload, null, 2);
    };
    // Pirmenybė: 1) tikslus paaplankis, kuriame yra šis .sor failas (jei
    // pasirinkta per "Aplankas" / showDirectoryPicker) - įrašoma TIESIOGIAI,
    // be jokio dialogo. 2) showSaveFilePicker (Chrome/Edge) - vartotojas pats
    // nurodo vietą pele. 3) <a download> - visada meta į Atsisiuntimus, be
    // galimybės to pakeisti iš scenarijaus (paskutinis atsarginis variantas).
    const supportsPicker = 'showSaveFilePicker' in window;
    let savedCount = 0;
    let savedDirectly = 0;
    for (const item of toExport) {
        if (item.dirHandle) {
            try {
                const fileHandle = await item.dirHandle.getFileHandle(item.filename, { create: true });
                const text = await finalize(item, fileHandle);
                const writable = await fileHandle.createWritable();
                await writable.write(text);
                await writable.close();
                savedCount++;
                savedDirectly++;
                continue;
            } catch (e) {
                console.warn('Nepavyko įrašyti tiesiai į pasirinktą aplanką (' + item.filename + '), bandoma showSaveFilePicker:', e.message);
            }
        }
        if (supportsPicker) {
            try {
                // SVARBU: sąmoningai NEnurodome "types" filtro (pvz. tik .json) -
                // toks filtras paslėptų .sor failus dialogo lange, ir vartotojas
                // nebematytų, ar iš viso yra tame pačiame aplanke, kur yra jo
                // analizuojamas .sor failas. Be filtro dialogas rodo VISUS
                // failus - .sor lieka matomas kaip orientyras.
                // startIn: startInHint (jei žinomas .sor failo handle iš "Failai"
                // pasirinkimo) atidaro dialogą IŠKART tame pačiame aplanke, kur
                // yra analizuojamas .sor - nereikia prisiminti/naviguoti tarp
                // kelių matavimų aplankų.
                const opts = { suggestedName: item.filename };
                if (item.startInHint) opts.startIn = item.startInHint;
                const handle = await window.showSaveFilePicker(opts);
                const text = await finalize(item, handle);
                const writable = await handle.createWritable();
                await writable.write(text);
                await writable.close();
                savedCount++;
                continue;
            } catch (e) {
                if (e.name === 'AbortError') continue; // vartotojas atšaukė šio failo išsaugojimą
                console.warn('showSaveFilePicker klaida, grįžtama prie standartinio atsisiuntimo:', e.message);
            }
        }
        const text = await finalize(item, null);
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = item.filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        savedCount++;
    }
    if (savedCount) {
        toast('Išsaugota pastabų failų: ' + savedCount +
            (savedDirectly ? ' (' + savedDirectly + ' tiesiai šalia .sor failo, be dialogo)' : ''));
    } else {
        toast('Nėra jokių perrašymų ar pastabų eksportui', 'err');
    }
});

// ── AI ──
btnAiAnalyze.addEventListener('click', runAiAnalysis);

// ── Reset A/B ──
btnResetAB.addEventListener('click', () => {
    state.markerA = 0.08;
    state.markerB = 0.92;
    drawOverlay();
});

// ── Init ──
renderSidebar();