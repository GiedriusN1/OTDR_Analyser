// ══════════════════════════════════════════════════════════════
// RULES – vienintelis diagnostikos ribų šaltinis.
// Norint pakeisti bet kokią ribą (slopinimas, suvirinimas,
// atspindys, WDM, priėmimo kriterijai ir t.t.) - keiskite TIK ČIA.
// ══════════════════════════════════════════════════════════════

export const RULES = {
    version: '2.1',
    standard: 'ITU-T G.652D / IEC 61280-4-1',
    attenuation: {
        1310: { max: 0.40, warn: 0.35 },
        1383: { max: 0.40, warn: 0.35 },
        1490: { max: 0.30, warn: 0.25 },
        1550: { max: 0.25, warn: 0.22 },
        1625: { max: 0.25, warn: 0.22 },
        default: { max: 0.35, warn: 0.30 },
    },
    // Slopinimo matavimo paklaida: skaidulos slopinimas iki tiek virš normos (dB/km) laikomas ribiniu -
    // rodoma pastaba be baudos, nes tokio skirtumo matavimas pats nepatikimas.
    attenuation_tolerance: 0.01,
    orl: { critical: 27, warn: 32 },
    // ORL fizikinis modelis (Listvin, "Рефлектометрия оптических волокон", 2005, 3.20):
    // ORL = -10·lg(S·αs·L_eff + R_end·e^(-2αL)). Realūs failai (399 matavimų) yra
    // vidutiniškai 0.6-1.4 dB žemiau šios idealios ribos, tad ilgose linijose (~33 dB)
    // fiksuota 32 dB įspėjimo riba pasiekiama vos ne idealiu atveju.
    orl_model: {
        capture: 1.2e-3,           // S - atgal išsklaidytos šviesos pagavimo koeficientas
        rayleigh_1550_dbkm: 0.17,  // Rayleigh dalis slopinime ties 1550 nm (∝ λ^-4)
        warn_margin_db: 2.0,       // įspėjame tik jei ORL > 2 dB žemiau fizikinės ribos
    },
    // Negyvoji zona po atspindinčio įvykio (slopinimo / nuostolio matavimui).
    // Empiriškai: parseris randa OTDR prievado artefaktą ≈ 6.4 × impulso ilgis
    // (275 ns -> 180 m, 500 ns -> 327 m), stipresnis atspindys - ilgesnė uodega.
    dead_zone: {
        pulse_factor: 6,            // ADZ ≈ 6 × impulso ilgis (atspindys ~ -50 dB)
        nonreflective_factor: 2,    // neatspindintis įvykis ≈ 2 × impulso ilgis
        strong_refl_db: -35,        // stipresniam atspindžiui uodega ilgesnė
        strong_refl_mult: 1.5,
        min_km: 0.02,
    },
    // Atspindžio smailės prisotinimas: plokščia viršūnė (≥ 1 impulso ilgio),
    // aukšta virš fono. Tada rodomas atspindys yra tik apatinė riba.
    // Paleidimo (launch) artefakto šleifas laikomas per ilgu (bloga OTDR jungtis), jei jis ilgesnis už
    // teorinę mirtinąją zoną (žr. estimateAdzKm) bent tiek kartų IR bent tiek metrų.
    launch_tail: { ratio: 2, min_excess_m: 15 },
    saturation: { min_amp_db: 6, min_plateau_pulse_ratio: 1.0, flat_tol_db: 0.03 },
    splice: { critical: 0.50, warn: 0.20, typical: 0.05 },
    connector: { critical: 1.00, warn: 0.50 },
    reflection: { critical: -40, warn: -50 },
    wdm: {
        loss_min: 2.5,
        loss_max: 8.0,
        refl_threshold: -45,
        keywords: ['wdm', 'mux', 'oadm', 'roadm', 'cwdm', 'dwdm', 'multiplex', 'splitter', 'coupler', 'tap'],
    },
    gain_artifact: { threshold: -0.10 },
    // Prietaiso deklaruoto galo ('E') tikrinimas: ar už jo trasoje tęsiasi signalas iki skardžio
    // (žr. event-quality.js findSignalBeyondDeclaredEnd). Tik informacinis pranešimas.
    declared_end: { min_signal_db: 6, floor_margin_db: 2, min_distance_km: 1.5, noise_tail_km: 0.4, echo_tol_km: 0.15 },
    // Ghost (dviguba atspindžio aidas) atpažinimas: žr. isGhostEvent (diagnostics.js).
    ghost: {
        max_loss_db: 0.2,          // ghost'as nesukuria nuostolio (trasa po jo nenukrenta)
        min_weaker_db: 1.0,        // ghost'o atspindys turi būti bent tiek silpnesnis už šaltinį
        min_source_refl_db: -55,   // šaltinis - tikras atspindys (silpnesni nesukuria matomo aido)
        distance_tol_km: 0.02,     // 2·d / d1+d2 sutapimo tolerancija
    },
    wavelength_comparison: {
        // E: warn_diff pakelta nuo 0.01 iki 0.05 dB/km - 0.01 buvo per griežta,
        // realaus matavimo triukšmas (segmentų vidurkinimas, launch/end efektai)
        // dažnai svyruoja ±0.02-0.05 dB/km net sveikoje trasoje, todėl 0.01
        // generuodavo klaidingus makrolenkimo įspėjimus vien dėl matavimo paklaidos.
        loss_1550_vs_1310: { critical_diff: 0.05, warn_diff: 0.05 },
        event_1550_not_1310_loss: 0.15,
        event_ratio_threshold: 3.0,
        // Vandens smailės (1383nm) riba pagal IEC 60793-2-50: santykinė, ne
        // absoliuti - Δα(1383 vs 1310) ≤ 0.03 dB/km realiam LWP (low water
        // peak) pluoštui. water_peak_ratio paliktas suderinamumui, bet
        // diagnostics.js dabar naudoja water_peak_max_diff (žr. diagnoseCrossWl).
        water_peak_ratio: 1.30,
        water_peak_max_diff: 0.03,
        // NUSTATYTA per DIDELĖ (0.15 = 150m) - naudojama TIEK tikrai to paties
        // fizinio įvykio suradimui KITOJE bangoje, TIEK consolidateEvents()
        // event'ų grupavimui (Event'ų juostai/lentelei/grafikui). Realiuose
        // failuose ta pati suvirinimo vieta tarp 1310/1550nm dažniausiai
        // skiriasi ~0-2 m, bet pasitaiko ir iki ~12-13 m (patikrinta keliuose
        // realiuose failuose) - 150m toleravimas klaidingai sulydydavo KELIS
        // skirtingus, arti vienas kito esančius, realius event'us (pvz.
        // suvirinimus, nutolusius vos 26-60 m) į VIENĄ pseudo-event'ą. 0.01
        // (10m) buvo per griežta - realiai tą patį suvirinimą kartais
        // išskirdavo į du. 0.015 (15m) - saugi tarpinė vertė: virš stebėto
        // tikro tarp-bangų nuokrypio (~12.5m), bet gerokai žemiau mažiausio
        // stebėto tikrai atskirų event'ų atstumo (~26m).
        event_distance_tolerance: 0.015,
        event_loss_threshold: 0.15,
        loss_1625_vs_1550: { warn_diff: 0.05 },
    },
    diagnostics: {
        macro_bend: {
            confidence_high: 0.90,
            confidence_medium: 0.70,
            diagnosis_lt: 'Tikėtinas makrolenkimas',
            recommendation_lt: 'Patikrinti movą arba kabelio tiesimo vietą ties nurodytu atstumu. Min. lenkimo spindulys G.652: 30 mm.',
        },
        pon_splitter: {
            ratios: {
                '1:2': { loss: 3.5, tol: 1.0 },
                '1:4': { loss: 7.2, tol: 1.2 },
                '1:8': { loss: 10.5, tol: 1.5 },
                '1:16': { loss: 13.8, tol: 1.8 },
                '1:32': { loss: 17.0, tol: 2.0 },
                '1:64': { loss: 20.5, tol: 2.5 },
            },
            max_reflectance: -50,
            min_loss: 3.0,
        },
        fiber_break: {
            reflectance_threshold: -25,
            diagnosis_lt: 'Tikėtinas skaidulos nutrūkimas arba atviras galas',
            recommendation_lt: 'Patikrinti movą arba ODF ties nurodytu atstumu.',
        },
        apc: { good: -60, warn: -50, critical: -45 },
        // Linijos GALO atspindžio juostos (dB, stipresnis = arčiau 0): tik paaiškinimui, ką galas
        // tikriausiai yra - jokio balo neatima. Žemesnės juostos ribos naudoja apc.critical / apc.good.
        // Tai euristika (Frenelio stiklas-ora ≈ -14 dB; švari prijungta jungtis dažniausiai -30...-60 dB).
        end_reflection: { open_glass: -14, open_pc: -20, break_or_pc: -30 },
        ghost: { trigger_reflectance: -35, amplitude_ratio_max: 0.85 },
    },
    // Ruožo (segmento) slopinimo pranešimas rodomas tik jei ruožas praranda bent tiek dB DAUGIAU nei
    // leidžia norma (pagal slopinimo normą ir ruožo ilgį). Trumpame (pvz. 0.1 km) lange keli šimtosios dB
    // yra triukšmas, o ne "3x viršijama norma". Iškart po OTDR paleidimo zonos (atsigavimo šleifas)
    // laukiama dvigubai daugiau.
    segment_min_excess_db: 0.05,
    segment_min_excess_after_dz_db: 0.10,
    // Minimali vidurkinimo (averaging) trukmė sekundėmis pagal linijos ilgį. Iki 30 km - pagal OTDR
    // mokymų ekspertą pakanka 5-10 s (triukšmas krinta tik ~sqrt(t)). Virš 30 km - PRIELAIDA (10 s),
    // nepatvirtinta: EXFO AN194 nurodo, kad ilgas vidurkinimas didina dinaminį diapazoną ilgoms linijoms.
    measurement_quality: {
        averaging_min_s: [{ max_km: 30, min_s: 5 }, { max_km: Infinity, min_s: 10 }]
    },
    quality_score: {
        deductions: { critical: 40, warning: 20, info: 0 },
        // Žemiau šio linijos kokybės balo rodomas raudonas kryžius (Apžvalga, PDF)
        // ir pranešimas "linijos parametrai neatitinka reikalavimų" (= grade "Bloga")
        fail_below: 50,
        grades: [
            { min: 90, label_lt: 'Puiki', label_en: 'Excellent', color: '#00d4aa' },
            { min: 70, label_lt: 'Gera', label_en: 'Good', color: '#4f8ef7' },
            { min: 50, label_lt: 'Patenkinama', label_en: 'Satisfactory', color: '#f0c84f' },
            { min: 0, label_lt: 'Bloga', label_en: 'Poor', color: '#e05c5c' },
        ],
    },

    // ── PRIĖMIMO (acceptance) RIBOS – naujai sumontuotų/pervirintų movų vertinimui ──
    // TODO: paderinti pagal įmonės priėmimo standartą (ribos 0.25/0.10 dB - laikinos).
    // Paderinkite pagal savo įmonės priėmimo standartą (dažnai griežtesnis nei
    // bendra eksploatacijos norma, pvz. 0.10/0.30 dB vietoj 0.20/0.50 dB).
    acceptance: {
        splice: { critical: 0.25, warn: 0.10 },
    },
};
