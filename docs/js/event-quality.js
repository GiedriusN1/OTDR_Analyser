// ── Įvykių matavimo patikimumo ir ORL fizikinio modelio pagalbinės funkcijos ──
// Grynos (be UI): priima SOR duomenis, grąžina skaičius. Ribos - RULES (rules.js).
import { RULES } from './rules.js';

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
