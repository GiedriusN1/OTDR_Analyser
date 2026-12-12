// ── Įvykių matavimo patikimumo ir ORL fizikinio modelio pagalbinės funkcijos ──
// Grynos (be UI): priima SOR duomenis, grąžina skaičius. Ribos - RULES (rules.js).
import { RULES } from './rules.js';

// km, kuriuos šviesos impulsas užima skaiduloje (c / 2n · τ)
export function pulseLengthKm(pulseNs, ior) {
    return (pulseNs || 0) * (299792.458 / (2 * (ior || 1.4676))) * 1e-9;
}

/**
 * Idealus (be jungčių atspindžių) ORL, dB - fizikinė viršutinė riba linijai.
 * @param lengthKm  linijos ilgis
 * @param wavelengthNm bangos ilgis
 * @param attDbKm   vidutinis pilnas slopinimas (dB/km)
 * @param endReflDb galo atspindys (dB, neigiamas) arba null
 */
export function expectedOrlDb(lengthKm, wavelengthNm, attDbKm, endReflDb = null) {
    if (!(lengthKm > 0) || !(wavelengthNm > 0)) return null;
    const m = RULES.orl_model;
    const alphaS = m.rayleigh_1550_dbkm * Math.pow(1550 / wavelengthNm, 4); // dB/km
    const alphaDb = Math.max(attDbKm || 0, alphaS);
    const a = alphaDb / 4.343;                                  // 1/km
    const leff = (1 - Math.exp(-2 * a * lengthKm)) / (2 * a);   // km
    const endTerm = (typeof endReflDb === 'number' && endReflDb < 0)
        ? Math.pow(10, endReflDb / 10) * Math.exp(-2 * a * lengthKm)
        : 0;
    return -10 * Math.log10(m.capture * (alphaS / 4.343) * leff + endTerm);
}

// ORL įspėjimo riba šiai linijai: standartinė, bet ne aukščiau fizikinės ribos - 2 dB
export function effectiveOrlWarn(lengthKm, wavelengthNm, attDbKm, endReflDb = null) {
    const ideal = expectedOrlDb(lengthKm, wavelengthNm, attDbKm, endReflDb);
    if (ideal === null) return { warn: RULES.orl.warn, ideal: null };
    return { warn: Math.min(RULES.orl.warn, ideal - RULES.orl_model.warn_margin_db), ideal };
}

/**
 * Slopinimo negyvosios zonos (ADZ) įvertis po įvykio, km. Žr. RULES.dead_zone.
 * Atspindintis įvykis (refl < 0) turi ilgą uodegą, neatspindintis - tik impulso ilgį.
 */
export function estimateAdzKm(pulseNs, ior, refl) {
    const dz = RULES.dead_zone;
    const p = pulseLengthKm(pulseNs, ior);
    if (typeof refl === 'number' && refl < 0) {
        const mult = refl > dz.strong_refl_db ? dz.strong_refl_mult : 1;
        return Math.max(dz.min_km, dz.pulse_factor * p * mult);
    }
    return Math.max(dz.min_km, dz.nonreflective_factor * p);
}

/**
 * Ar įvykio nuostolis (kritimas po jo) patikimai išmatuotas, atsižvelgiant į
 * matavimo parametrus? Nepatikimas, jei:
 *  - kitas įvykis yra arčiau nei šio įvykio negyvoji zona (kritimas neišsiskleidžia), arba
 *  - prieš tai buvęs ATSPINDINTIS įvykis per arti (jo atspindžio uodega dar nesibaigė).
 * events turi būti surikiuoti pagal atstumą.
 */
export function eventLossReliability(ev, events, pulseNs, ior) {
    const idx = events.indexOf(ev);
    const adz = estimateAdzKm(pulseNs, ior, ev.refl);
    let reason = null, gap = Infinity, needed = adz;
    const next = idx >= 0 ? events[idx + 1] : null;
    if (next) {
        gap = next.distance - ev.distance;
        if (gap < adz) reason = 'next';
    }
    const prev = idx > 0 ? events[idx - 1] : null;
    if (!reason && prev && typeof prev.refl === 'number' && prev.refl < 0) {
        const prevAdz = estimateAdzKm(pulseNs, ior, prev.refl);
        const g = ev.distance - prev.distance;
        if (g < prevAdz) { reason = 'prev'; gap = g; needed = prevAdz; }
    }
    return { reliable: !reason, reason, gapKm: gap, adzKm: needed };
}

/**
 * Prisotintas (nupjautas) atspindžio pikas: aukšta smailė su plokščia viršūne,
 * ne trumpesne už impulsą. Tada OTDR rodomas atspindys yra tik apatinė riba.
 * @returns {{plateauKm:number, ampDb:number}|null}
 */
export function detectSaturation(ev, trace, pulseNs, ior) {
    const sat = RULES.saturation;
    if (!trace || trace.length < 20 || !(pulseNs > 0)) return null;
    const pulseKm = pulseLengthKm(pulseNs, ior);
    const lo = ev.distance - 0.02;
    const hi = ev.distance + Math.max(0.05, 6 * pulseKm);
    const win = [];
    let bgSum = 0, bgN = 0;
    for (const p of trace) {
        if (p.x > hi) break;
        if (p.x >= lo) win.push(p);
        else if (p.x >= ev.distance - 0.25 && p.x <= ev.distance - 0.08) { bgSum += p.y; bgN++; }
    }
    if (win.length < 5 || !bgN) return null;
    let peakIdx = 0;
    for (let i = 1; i < win.length; i++) if (win[i].y > win[peakIdx].y) peakIdx = i;
    const peak = win[peakIdx].y;
    const amp = peak - bgSum / bgN;
    if (amp < sat.min_amp_db) return null;
    let n = 1;
    for (let k = peakIdx + 1; k < win.length && peak - win[k].y <= sat.flat_tol_db; k++) n++;
    for (let k = peakIdx - 1; k >= 0 && peak - win[k].y <= sat.flat_tol_db; k--) n++;
    const spacing = (win[win.length - 1].x - win[0].x) / (win.length - 1);
    const plateauKm = n * spacing;
    if (plateauKm < sat.min_plateau_pulse_ratio * pulseKm) return null;
    return { plateauKm, ampDb: amp };
}

function _linFit(pts) {
    const n = pts.length;
    if (n < 4) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-12) return null;
    const m = (n * sxy - sx * sy) / den;
    return { m, c: (sy - m * sx) / n };
}

/**
 * Įvykio nuostolis iš pačios trasos: tiesė prieš įvykį ir tiesė po jo (už atspindžio
 * negyvosios zonos) ekstrapoliuojamos iki įvykio vietos; skirtumas = nuostolis (dB).
 * Naudojama, kai prietaiso nurodytas nuostolis nepatikimas (pvz. 0.00 'E' įvykiui).
 * @returns {number|null}
 */
// Pačios skaidulos slopinimas BE suvirinimų/jungčių nuostolių. Norma (pvz. 0.25 dB/km ties 1550 nm)
// taikoma skaidulai; suvirinimai ir jungtys vertinami atskirai savo ribomis. Trumpoje linijoje
// (pvz. 1.3 km su trimis suvirinimais) jų nuostoliai sudaro didelę vidurkio dalį. Grąžina null, jei
// ruožas per trumpas patikimam skaičiavimui (tada naudojamas paprastas vidurkis).
export function fibreAttenuation(sor) {
    const att = sor.avg_attenuation || 0;
    const events = sor.events || [];
    if (att <= 0 || !events.length) return null;
    const dzKm = (sor.launch_artifact_m || 0) / 1000;
    const declEnd = events.find(e => e.typeStr && e.typeStr.length > 1 && e.typeStr[1] === 'E');
    const endKm = declEnd ? declEnd.distance : Math.max(...events.map(e => e.distance));
    const spanKm = endKm - 0.05 - dzKm;   // tas pats ruožas kaip parser.js avg_attenuation
    if (spanKm <= 0.2) return null;
    const evLossDb = events.filter(e => e.distance > dzKm && e.distance < endKm - 0.05 && typeof e.loss === 'number')
        .reduce((s, e) => s + e.loss, 0);
    return { fibre: att - evLossDb / spanKm, evLossDb, spanKm };
}

export function traceStepLoss(trace, x, adzKm) {
    const before = _linFit(trace.filter(p => p.x >= x - 0.6 && p.x <= x - 0.05));
    const from = x + Math.max(0.15, adzKm) + 0.1;
    const after = _linFit(trace.filter(p => p.x >= from && p.x <= from + 0.8));
    if (!before || !after) return null;
    return (before.m * x + before.c) - (after.m * x + after.c);
}

/**
 * Ar už prietaiso deklaruoto galo ('E' žyma) trasoje signalas tęsiasi? Tikras galas
 * trasoje palieka tik palaipsniui slūgstantį atspindžio atsigavimą, o jei už jo skaidulos
 * foninė sklaida tebėra iki aiškaus skardžio (signalas >= min_signal_db virš triukšmo
 * grindų staiga krenta iki grindys + floor_margin_db), tai už galo yra dar viena
 * skaidulos atkarpa: prijungtas tolesnis kabelis / kilpa / patch, arba 'E' žymėjo ne
 * galą, o didelio nuostolio vietą. Atskirti galima tik su žinomu linijos ilgiu (pvz. GIS),
 * todėl tik pranešame (nieko nekeičiame). Tikimasi sor, kurio event'ų ir trasos
 * x ašys sutampa (po apply1kmCorrection arba be ritės).
 * @returns {{endKm:number, cliffKm:number, stepLossDb:number|null, isEcho:boolean, echoEndKm:number, endRefl:number}|null}
 */
export function findSignalBeyondDeclaredEnd(sor) {
    try {
        if (!sor || !sor.events || !sor.trace || sor.trace.length < 100) return null;
        const ev = sor.events.find(e => e.typeStr && e.typeStr.length > 1 && e.typeStr[1] === 'E');
        if (!ev) return null;
        const cfg = RULES.declared_end;
        const tr = sor.trace;
        const x = ev.distance;
        const lastX = Math.max(...sor.events.map(e => e.distance));
        if (lastX <= x + 0.3) return null; // už 'E' nėra jokio įvykio

        const n = tr.length, pre = new Float64Array(n + 1);
        for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + tr[i].y;
        const lowerBound = v => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (tr[m].x < v) lo = m + 1; else hi = m; } return lo; };
        const mean = (a, b) => { const i = lowerBound(a), j = lowerBound(b); return j - i >= 5 ? (pre[j] - pre[i]) / (j - i) : null; };

        const floor = mean(lastX + cfg.noise_tail_km, tr[n - 1].x + 1e-6);
        if (floor === null) return null;
        const adz = estimateAdzKm(sor.pulse_width, sor.ior, ev.refl) * 1.5;
        const scanFrom = x + Math.max(cfg.min_distance_km, 3 * adz);
        for (let cx = scanFrom; cx <= lastX + 0.15; cx += 0.05) {
            const before = mean(cx - 0.4, cx - 0.05), after = mean(cx + 0.05, cx + 0.4);
            if (before === null || after === null) continue;
            if (before >= floor + cfg.min_signal_db && after <= floor + cfg.floor_margin_db) {
                const step = traceStepLoss(tr, x, adz);
                // Dvigubo atspindžio aidas: stiprus galo atspindys grįžta į OTDR prievadą (arba ritės
                // jungtį), atsispindi dar kartą ir už galo nupiešia visos linijos "kopiją", kuri baigiasi
                // ties 2 x galas + ritės ilgis (be ritės - ties 2 x galas). Patikrinta su 40+ Nemuno g.
                // skaidulų, kurių GIS ilgiai žinomi: galas visada atitiko kabelio ilgį +1.4-1.8 %.
                const echoEnd = 2 * x + (typeof sor.launch_line_km === 'number' ? sor.launch_line_km : 0);
                return {
                    endKm: x, cliffKm: cx, stepLossDb: (step !== null && step > 0.3) ? step : null,
                    isEcho: Math.abs(cx - echoEnd) <= cfg.echo_tol_km, echoEndKm: echoEnd, endRefl: ev.refl
                };
            }
        }
    } catch (e) {
        console.warn('Signalo už galo patikra nepavyko:', e.message);
    }
    return null;
}
