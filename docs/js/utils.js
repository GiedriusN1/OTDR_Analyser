import { state } from './state.js';
import { translations } from './translations.js';
import { RULES } from './rules.js';

let currentLang = 'lt';

export function setLang(lang) {
    if (translations[lang]) currentLang = lang;
}

export function getLang() {
    return currentLang;
}

export function t(key, params = {}) {
    const dict = translations[currentLang] || translations.lt;
    let text = dict[key] || key;
    for (const [k, v] of Object.entries(params)) {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
    }
    return text;
}

export function applyTranslations() {
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
        const key = el.getAttribute('data-i18n');
        const text = t(key);
        if (el.tagName === 'INPUT' && (el.type === 'text' || el.type === 'password' || el.type === 'search')) {
            el.placeholder = text;
        } else if (el.tagName === 'INPUT' && el.type === 'button') {
            el.value = text;
        } else {
            el.innerHTML = text;
        }
    });
}

export function escapeHtml(str) {
    if (!str) return '';
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return String(str).replace(/[&<>"']/g, function(m) { return map[m]; });
}

export function toast(msg, type = 'ok') {
    const wrap = document.getElementById('toastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.innerHTML = '<i class="ti ti-' + (type === 'ok' ? 'check' : 'alert-circle') + '"></i> ' + msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3500);
}

export function setStatus(msg) {
    const el = document.getElementById('statusMsg');
    if (el) el.textContent = msg;
}

export function setProgress(pct) {
    const bar = document.getElementById('progBar');
    const fill = document.getElementById('progFill');
    if (!bar || !fill) return;
    bar.style.display = pct > 0 ? 'block' : 'none';
    fill.style.width = pct + '%';
}

export function guessWl(name) {
    const m = name.match(/1[0-9]{3}/g) || [];
    for (const v of m) {
        const n = parseInt(v);
        if ([1310, 1383, 1490, 1550, 1625].includes(n)) return String(n);
    }
    return '';
}

export function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
}

// ── 1 km dirbtinė linija ── // ── Ar eventas yra dirbtinis (Launch Level) ──

/* Įjungus vatnelę "1 km dirbtinė linija" funkcija klaidingai nusprendžia, kad tai dirbtinis 1km linijos movos artefaktas, ir jį atfiltruoja, nebelieka Event #1.
export function isArtificial1kmEvent(ev) {
    if (!state.has1kmLine) return false;
    // Tikriname, ar originalDistance ≈ sveikas km skaičius (buvo 1 km launch fiber riba)
    const remainder = ev.originalDistance % 1;
    const nearBoundary = remainder < 0.05 || remainder > 0.95;
    if (!nearBoundary) return false;

    // Jei eventas turi reikšmingą nuostolį arba atspindį – tai realus įrenginys
    // (pvz. WDM/PON, prijungtas per 1 km liniją), o NE vien paleidimo kabelio
    // movos artefaktas. Tokio nefiltruojame, net jei jis arti km ribos.
    const loss = Math.abs(ev.loss || 0);
    const refl = ev.refl || 0;
    const isRealDevice = loss > RULES.splice.typical || (refl !== 0 && refl > -55);
    return !isRealDevice;
}
*/

// pataisyta
export function isArtificial1kmEvent(ev) {
    if (!state.has1kmLine) return false;
    // Tikrasis OTDR prijungimo taškas (km 0) niekada nėra dirbtinis 1km artefaktas —
    // jis natūraliai turi originalDistance≈0, kas trivialiai "arti" bet kurios km ribos.
    if (typeof ev.originalDistance === 'number' && ev.originalDistance < 0.01) return false;
    const remainder = ev.originalDistance % 1;
    const nearBoundary = remainder < 0.05 || remainder > 0.95;
    if (!nearBoundary) return false;

    const loss = Math.abs(ev.loss || 0);
    const refl = ev.refl || 0;
    const isRealDevice = loss > RULES.splice.typical || (refl !== 0 && refl > -55);
    return !isRealDevice;
}





export function filterEvents(events) {
    // if (!state.has1kmLine) return events;
    // return events.filter(e => !isArtificial1kmEvent(e));
	return events; // grąžiname visus eventus
}

export function isLaunchLevel(ev) {
    if (!state.has1kmLine) return false;
    return ev.distance < 0.01; // bandyti mažinti ? ****************
}

// Jei uždėta varnelė ant WDM, paliekame 2 ženklus po kablelio
export function formatWavelength(wl) {
    const num = parseFloat(wl);
    if (isNaN(num)) return String(wl);

    // Jei WDM įjungta – rodyti tiksliai su dviem dešimtainiais
    if (state.hasWdm) {
        return num.toFixed(2);
    }

    // Jei ne WDM – apvaliname iki artimiausio standartinio bangos ilgio
    const standards = [1310, 1383, 1490, 1550, 1625, 1650];
    
    // Saugus artimiausio radimas
    let closest = standards[0];
    for (const s of standards) {
        if (Math.abs(s - num) < Math.abs(closest - num)) {
            closest = s;
        }
    }
    
    // Apsauga nuo undefined
    if (closest === undefined) {
        return Math.round(num).toString();
    }
    return closest.toString();
}



// ── PRITAIKYTI 1 km KOREKCIJĄ ──

/* Funkcija kalidingai  neigiamą rezultatą apkarpo (clamp) iki 0
export function apply1kmCorrection(sors) {
    if (!state.has1kmLine) return sors;
    return sors.map(sor => {
        // Koreguojame tik distance, bet originalDistance lieka nepaliestas
        const correctedEvents = sor.events.map(ev => ({
            ...ev,
            distance: Math.max(0, parseFloat((ev.originalDistance - 1.0).toFixed(4)))
        }));
        const correctedTrace = sor.trace.map(pt => ({
            ...pt,
            x: Math.max(0, parseFloat((pt.x - 1.0).toFixed(4)))
        }));
        const correctedRange = Math.max(0, sor.range_km - 1.0);
        return {
            ...sor,
            events: correctedEvents,
            trace: correctedTrace,
            range_km: correctedRange
        };
    });
}
*/

// Dirbtinės (launch) ritės ilgis niekada nebūna lygiai 1000 m (realiuose failuose
// jungtis ties 0.999-1.034 km), todėl ritės pabaigos ieškome, o ne darome prielaidos.
// Realūs failai (patikrinta su 171 matavimu iš kelių prietaisų) turi DU variantus:
//  - 'absolute': event'ų atstumai matuojami nuo OTDR prievado, ritės jungtis yra
//    atskiras reflektyvus event'as ties ~1.0 km (pvz. SML_KLP_*);
//  - 'relative': prietaisas pats nustatė nulį ritės gale - event'ų atstumai JAU
//    skaičiuojami nuo ritės pabaigos (pirmas event'as = jungtis ties 0 km), o trasos
//    x ašis lieka nuo prievado (pvz. Nemuno g. F*; galo event'as 18.04 km, o galo
//    atspindys trasoje ties 19.06 km). Tokiu atveju event'ų stumti NEGALIMA.
// Jei neaptinkama nei viena - nominalus 1.0 km.
const LAUNCH_LINE_NOMINAL_KM = 1.0;
const LAUNCH_LINE_WINDOW_KM = [0.95, 1.10];
const TRACE_JUNCTION_WINDOW_KM = [0.95, 1.12];
const TRACE_JUNCTION_MIN_SPIKE_DB = 0.6;   // jungties atspindžio smailė virš fono
const EVENT_TRACE_MATCH_KM = 0.06;         // event'o ir trasos smailės sutapimo riba

// Ritės jungties smailė pačioje trasoje: ieškome staigiausio kilimo 0.95-1.12 km ruože.
function findTraceJunction(trace) {
    if (!trace || trace.length < 20) return null;
    const [a, z] = TRACE_JUNCTION_WINDOW_KM;
    let best = null;
    for (let i = 0; i < trace.length - 3; i++) {
        const x = trace[i].x;
        if (x < a) continue;
        if (x > z) break;
        const rise = trace[i + 3].y - trace[i].y;
        if (!best || rise > best.rise) best = { rise, i, riseX: x };
    }
    if (!best) return null;
    let peak = best.i;
    for (let j = best.i; j < trace.length && trace[j].x <= best.riseX + 0.12; j++) {
        if (trace[j].y > trace[peak].y) peak = j;
    }
    // fonas - vidurkis prieš smailę (0.25-0.10 km)
    const bg = trace.filter(p => p.x >= best.riseX - 0.25 && p.x <= best.riseX - 0.10);
    if (!bg.length) return null;
    const base = bg.reduce((s, p) => s + p.y, 0) / bg.length;
    if (trace[peak].y - base < TRACE_JUNCTION_MIN_SPIKE_DB) return null;
    return { riseX: best.riseX, peakX: trace[peak].x };
}

// Smailės aukštis trasoje ties x: aukščiausias taškas [x-0.04, x+0.06] virš fono [x-0.3, x-0.1]
function _spikeHeightAt(trace, x) {
    let mx = -Infinity, bgSum = 0, bgN = 0;
    for (const p of trace) {
        if (p.x > x + 0.06) break;
        if (p.x >= x - 0.04) { if (p.y > mx) mx = p.y; }
        else if (p.x >= x - 0.3 && p.x <= x - 0.1) { bgSum += p.y; bgN++; }
    }
    return (bgN && mx > -Infinity) ? mx - bgSum / bgN : null;
}

// Ar deklaruoto galo ('E') atspindžio smailė trasoje yra ties galas + ritė (o ne ties pačiu galu)?
function _endSpikeShiftedByLaunch(sor, launchKm) {
    const E = (sor.events || []).find(e => e.typeStr && e.typeStr.length > 1 && e.typeStr[1] === 'E');
    if (!E || !E.refl || E.refl < -45 || !sor.trace) return false;
    const at = _spikeHeightAt(sor.trace, E.distance);
    const shifted = _spikeHeightAt(sor.trace, E.distance + launchKm);
    return at !== null && shifted !== null && shifted - at >= 6;
}

export function detectLaunchLineEndKm(sor) {
    const junction = findTraceJunction(sor.trace);
    const cands = (sor.events || [])
        .filter(ev => typeof ev.originalDistance === 'number'
            && ev.originalDistance >= LAUNCH_LINE_WINDOW_KM[0]
            && ev.originalDistance <= LAUNCH_LINE_WINDOW_KM[1]
            && ev.refl && ev.refl < 0)               // bet koks matomas atspindys
        .sort((a, b) => a.originalDistance - b.originalDistance);
    const first = (sor.events || [])[0];
    if (cands.length && (!junction || Math.abs(cands[0].originalDistance - junction.peakX) <= EVENT_TRACE_MATCH_KM)) {
        // Dviprasmybė: silpnas atspindys ties ~1 km gali būti ir tikras linijos event'as 'relative'
        // režime (pvz. Nemuno F22: event'as 1.04 km, o ritės jungtis yra 0 km event'as). Tada
        // sprendžia galo atspindžio smailė trasoje: 'relative' režime ji yra ties galas + ritė,
        // 'absolute' - ties pačiu galu.
        if (junction && first && first.distance < 0.01 && _endSpikeShiftedByLaunch(sor, junction.riseX)) {
            return { km: junction.riseX, detected: true, mode: 'relative' };
        }
        return { km: cands[0].originalDistance, detected: true, mode: 'absolute' };
    }
    if (junction && first && first.distance < 0.01) {
        return { km: junction.riseX, detected: true, mode: 'relative' };
    }
    return { km: LAUNCH_LINE_NOMINAL_KM, detected: false, mode: 'nominal' };
}

// pataisyta
export function apply1kmCorrection(sors) {
    if (!state.has1kmLine) return sors;
    return sors.map(sor => {
        const launch = detectLaunchLineEndKm(sor);
        const offsetKm = launch.km;
        // Pašaliname eventus IR trasos taškus, kurie fiziškai yra pačioje
        // dirbtinėje 1km linijoje (originalDistance < 1.0) - jie nepriklauso
        // tikrai matuojamai linijai. Anksčiau tokie buvo tik apkarpomi iki
        // distance=0, todėl keli skirtingi įvykiai susigrūsdavo tame
        // pačiame taške ir sugadindavo bangų palyginimą bei segmentų ribas.
        //
        // BOUNDARY_TOLERANCE_KM: realios dirbtinės (launch) ritės niekada
        // nebūna lygiai 1000.000 m (gamybos/matavimo paklaida ± keliolika-
        // keliasdešimt metrų) - jungties eventas, žymintis ritės PABAIGĄ
        // (perėjimą į tikrąją liniją), dažnai atsiranda šiek tiek ANKSČIAU
        // nei lygiai 1.0 km (patikrinta su realiu failu: 0.999 km). Per
        // griežta (praktiškai lygybės) 1.0 km riba tokį eventą klaidingai
        // laikydavo "vis dar ritės viduje" ir jį PAŠALINDAVO - o tai kaip tik
        // svarbiausias eventas: pati jungtis tarp ritės ir tikros linijos.
        //
        // Kai ritės pabaiga aptikta pagal atspindį (offsetKm = tikroji jungties
        // vieta), jungties eventas yra TIKSLIAI ties offsetKm, todėl pakanka
        // minimalios tolerancijos; jis lieka kaip linijos pradžios (0 km) eventas.
        // Antraip (nominalus 1.0 km) naudojame senąją 0.03 km toleranciją.
        const BOUNDARY_TOLERANCE_KM = 0.03;
        const tolKm = launch.mode === 'absolute' ? 0.002 : BOUNDARY_TOLERANCE_KM;
        // 'relative': event'ų atstumai jau skaičiuojami nuo ritės pabaigos - paliekame
        // nepakeistus, o trasą stumiame, kad ji sutaptų su jais.
        const correctedEvents = launch.mode === 'relative'
            ? sor.events.map(ev => ({ ...ev }))
            : sor.events
                .filter(ev => ev.originalDistance >= offsetKm - tolKm - 1e-6)
                .map(ev => ({
                    ...ev,
                    distance: Math.max(0, parseFloat((ev.originalDistance - offsetKm).toFixed(4)))
                }));
        const correctedTrace = sor.trace
            .filter(pt => pt.x >= offsetKm - 1e-6)
            .map(pt => ({
                ...pt,
                x: parseFloat((pt.x - offsetKm).toFixed(4))
            }));
        const correctedRange = Math.max(0, sor.range_km - offsetKm);
        return {
            ...sor,
            events: correctedEvents,
            trace: correctedTrace,
            range_km: correctedRange,
            launch_line_km: offsetKm,
            launch_line_mode: launch.mode
        };
    });
}



export function getClosestStandardWavelength(wl) {
	const standards = [1310, 1383, 1490, 1550, 1625, 1650];
	let closest = standards[0];
	let minDiff = Infinity;
	for (const s of standards) {
		const diff = Math.abs(s - wl);
		if (diff < minDiff) {
			minDiff = diff;
			closest = s;
		}
	}
	return closest;
}

// ── OTDR PRIJUNGIMO (LAUNCH) ARTEFAKTO APTIKIMAS ──
// Po paleidimo jungties dažnai įvyksta stipri Frenelio atspindžio soties
// (saturation) atsigavimo "uodega" - trasa RODO padidėjusi slopinimą, nors
// tai tik matavimo artefaktas, ne reali skaidula. Vien impulso pločio
// formulė (Event Dead Zone) šio šleifo dažnai nepakankamai įvertina, nes
// atsigavimas vyksta laipsniškai ir netolygiai (priklauso nuo atspindžio
// stiprumo, ne vien impulso). Šis algoritmas ieško realaus taško trasoje,
// kur slopinimo greitis (regresija per 40m langą) nusistovi žemiau ribos.
function _regressionAttenuation(pts) {
    const n = pts.length;
    if (n < 2) return null;
    const mx = pts.reduce((s, p) => s + p.x, 0) / n;
    const my = pts.reduce((s, p) => s + p.y, 0) / n;
    const ss = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0);
    if (ss < 1e-10) return null;
    const sp = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
    return Math.abs(sp / ss);
}

/**
 * Randa OTDR prijungimo artefakto (launch saturation recovery) pabaigos
 * atstumą (km). Naudojama IR vidutinio slopinimo skaičiavime (parser.js),
 * IR segmentų diagnostikoje (diagnostics.js) - abu naudoja TĄ PATĮ rezultatą,
 * kad pranešimas ir skaičiavimas visada sutaptų.
 *
 * Grąžina: { endKm, endM, formulaFloorKm }
 */
export function detectLaunchArtifactEnd(trace, pulseWidthNs, ior) {
    const iorVal = ior || 1.4676;
    const c_over_2n_km_per_ns = (299792.458 / (2 * iorVal)) * 1e-9; // ≈ 0.0001021 km/ns
    const edz_km = (pulseWidthNs || 0) * c_over_2n_km_per_ns;
    const formulaFloorKm = Math.max(0.01, edz_km * 8) * 0.8; // apatinės saugos riba pagal impulso plotį

    if (!trace || trace.length < 5) {
        return { endKm: formulaFloorKm, endM: Math.round(formulaFloorKm * 1000), formulaFloorKm };
    }

    const WINDOW_KM = 0.025;   // 25 m regresijos langas 
    const STABLE_ATT = 0.4;    // dB/km - griežta riba; kalibruota su realiais matavimais taip, kad
                                // pirmas po-artefaktinis segmentas jau būtų tikrai "normal", ne "elevated"
    const NEED_STABLE = 2;     // kiek iš eilės langų turi būti stabilūs
    const MAX_SEARCH_KM = 0.50; // 500 m viršutinė paieškos riba (apsauga nuo begalinės paieškos)

    let stableCount = 0;
    let lastStableX = null;

    for (let i = 0; i < trace.length; i++) {
        const p1 = trace[i];
        if (p1.x > MAX_SEARCH_KM) break;

        const windowPts = [];
        for (let j = i; j < trace.length; j++) {
            if (trace[j].x > p1.x + WINDOW_KM) break;
            windowPts.push(trace[j]);
        }
        if (windowPts.length < 4) continue;

        const att = _regressionAttenuation(windowPts);
        if (att !== null && att < STABLE_ATT) {
            stableCount++;
            if (stableCount === 1) lastStableX = p1.x;
            if (stableCount >= NEED_STABLE) {
                const endKm = Math.max(formulaFloorKm, lastStableX);
                return { endKm, endM: Math.round(endKm * 1000), formulaFloorKm, found: true };
            }
        } else {
            stableCount = 0;
        }
    }

    // Nepavyko rasti stabilaus taško per MAX_SEARCH_KM - naudojame konservatyvią numatytąją reikšmę
    const endKm = Math.min(MAX_SEARCH_KM, Math.max(formulaFloorKm, MAX_SEARCH_KM * 0.5));
    return { endKm, endM: Math.round(endKm * 1000), formulaFloorKm, found: false };
}

// Realus linijos pasiekiamas atstumas (deklaruotas galas, arba, jei jo nėra,
// paskutinis įvykis) - NE tas pats, kas sor.range_km (dažnai sąmoningai
// 1.3-2x didesnis už realų linijos ilgį, dėl atsargos). Naudojama grafiko
// numatytajam X ašies rėžiui parinkti, kad trasa nebūtų 90% triukšmo uodegos.
export function estimateReachKm(sor) {
    const events = sor.events || [];
    if (!events.length) return sor.range_km || 0;
    const declaredEnd = events.find(e => e.typeStr && e.typeStr.length > 1 && e.typeStr[1] === 'E');
    if (declaredEnd) return declaredEnd.distance;
    const lastEv = events.reduce((a, b) => a.distance > b.distance ? a : b);
    return lastEv.distance || sor.range_km || 0;
}