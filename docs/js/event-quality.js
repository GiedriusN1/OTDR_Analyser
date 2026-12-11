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
