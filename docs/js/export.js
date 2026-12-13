import { state } from './state.js';
import { toast, t, getLang, formatWavelength, getClosestStandardWavelength, filterEvents } from './utils.js';
import { classifyEvent, consolidateEvents, stripWavelengthSuffix, issueKey, endReflectionBands, endBandRange } from './diagnostics.js';
import { analyzeCableWide } from './fiber-analysis.js';
import { apply1kmCorrection } from './utils.js';
import { RULES } from './rules.js';
import { WL_COLORS } from './config.js';
import { NOTOSANS_REGULAR_BASE64, NOTOSANS_BOLD_BASE64 } from './fonts_data.js';
import { assessMeasurementQuality } from './measurement-quality.js';

// ── Bendras (total) nuostolis - naudojame prietaiso pateiktą reikšmę TIK
// jei ji apima visą realią liniją; kitu atveju (prietaisas "pasidavė"
// anksčiau dėl rimto pažeidimo trasoje) naudojame patys apskaičiuotą
// (žr. parser.js: total_loss_calculated / total_loss_covers_full_line).
// Ta pati logika kaip render.js, kad UI ir eksportai visada sutaptų.
function effectiveTotalLoss(p) {
    if (p.total_loss_covers_full_line === false && typeof p.total_loss_calculated === 'number') {
        return p.total_loss_calculated;
    }
    return p.total_loss || 0;
}

export async function exportExcel() {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
    const ok = state.parsed.filter(p => p.ok);
    const correctedOk = apply1kmCorrection(ok);
    const wb = XLSX.utils.book_new();
    const sum = [
        [t('metrics_files'), t('unit_nm'), t('unit_dB'), t('unit_dBkm'), 'ORL ' + t('unit_dB'), t('tab_events'), t('unit_km'), 'Data']
    ];
    correctedOk.forEach(s => sum.push([s.file, formatWavelength(s.wavelength), effectiveTotalLoss(s), s.avg_attenuation, s.orl || '', s.events.length, s.range_km, s.date]));
    const sumSheet = XLSX.utils.aoa_to_sheet(sum);
    sumSheet['!cols'] = [
        { wch: 32 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 18 }
    ];
    XLSX.utils.book_append_sheet(wb, sumSheet, 'Suvestine');

    const evs = [
        [t('metrics_files'), t('unit_nm'), 'Nr.', t('label_all_types'), t('unit_km'), t('unit_dB'), t('label_cumulative') + ' ' + t('unit_dB'), 'Refl ' + t('unit_dB')]
    ];
    correctedOk.forEach(s => s.events.slice().sort((a, b) => a.distance - b.distance).forEach((e, i) => evs.push([s.file, formatWavelength(s.wavelength), i + 1, classifyEvent(e), e.distance, e.loss, (typeof e.cumulative_loss === 'number' ? e.cumulative_loss : ''), e.refl])));
    const evsSheet = XLSX.utils.aoa_to_sheet(evs);
    evsSheet['!cols'] = [
        { wch: 32 }, { wch: 10 }, { wch: 6 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 10 }
    ];
    XLSX.utils.book_append_sheet(wb, evsSheet, 'Eventai');

    // ── Matavimo informacija (data/laikas, prietaisas, parametrai, cable ID, lokacijos) ──
    const meas = [
        [t('metrics_files'), t('unit_nm'), t('label_meas_datetime'), t('label_meas_instrument'), 'IOR', t('label_meas_pulse'), t('label_meas_range'), t('label_meas_avg'), t('label_meas_cable_id'), 'Location A', 'Location B']
    ];
    correctedOk.forEach(s => meas.push([
        s.file, formatWavelength(s.wavelength), s.date || '', s.otdr || s.supplier || '',
        s.ior ? s.ior.toFixed(5) : '', s.pulse_width || '', s.range_km,
        s.avg_time_s ? (s.avg_time_s + ' s') : (s.num_avg ? (s.num_avg + '×') : ''),
        s.cable_id || '', s.location_a || '', s.location_b || ''
    ]));
    const measSheet = XLSX.utils.aoa_to_sheet(meas);
    measSheet['!cols'] = [
        { wch: 32 }, { wch: 10 }, { wch: 20 }, { wch: 20 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 20 }, { wch: 20 }, { wch: 20 }
    ];
    XLSX.utils.book_append_sheet(wb, measSheet, 'Matavimo info');

    // ── Naudotos ribos - generuojama tiesiogiai iš RULES.js, kad visada
    // atspindėtų realiai naudojamas diagnostikos ribas (audito pėdsakas). ──
    const thr = [['Parametras', 'Įspėjimas', 'Kritinė']];
    Object.entries(RULES.attenuation).filter(([wl]) => wl !== 'default').forEach(([wl, lim]) => {
        thr.push([wl + ' nm slopinimas (dB/km)', lim.warn, lim.max]);
    });
    thr.push(['Suvirinimas (dB)', RULES.splice.warn, RULES.splice.critical]);
    thr.push(['Jungtis (dB)', RULES.connector.warn, RULES.connector.critical]);
    thr.push(['Atspindys (dB)', RULES.reflection.warn, RULES.reflection.critical]);
    thr.push(['ORL (dB)', RULES.orl.warn, RULES.orl.critical]);
    thr.push(['1550 vs 1310 nm Δ (dB/km)', RULES.wavelength_comparison.loss_1550_vs_1310.warn_diff, RULES.wavelength_comparison.loss_1550_vs_1310.critical_diff]);
    thr.push(['1625 vs 1550 nm Δ (dB/km)', RULES.wavelength_comparison.loss_1625_vs_1550.warn_diff, '']);
    thr.push(['Vandens smailė 1383 vs 1310 (dB/km)', '', RULES.wavelength_comparison.water_peak_max_diff]);
    thr.push(['Priėmimo ribos - suvirinimas (dB)', RULES.acceptance.splice.warn, RULES.acceptance.splice.critical]);
    thr.push([]);
    thr.push(['Standartas', RULES.standard || 'ITU-T G.652D', 'v' + (RULES.version || '-')]);
    const thrSheet = XLSX.utils.aoa_to_sheet(thr);
    thrSheet['!cols'] = [{ wch: 32 }, { wch: 14 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, thrSheet, 'Naudotos ribos');

    const diags = [
        ['Sunkumas', 'Kategorija', 'Failas', 'Problema', 'Rekomendacija']
    ];
    state.diagnostics.forEach(g => {
        // Kelių bangų (cross_wl) pranešimai apima visus grupės failus - išvardijame juos
        const allFiles = g.files ? Object.values(g.files).join(', ') : g.group;
        g.cross_wl.forEach(d => diags.push([d.sev, d.category, allFiles, d.msg, d.rec]));
        // Vieno bangos ilgio pranešimai - naudojame TIKRĄ to bangos ilgio failo vardą
        Object.entries(g.per_file).forEach(([wl, ds]) => {
            const fileName = (g.files && g.files[wl]) || g.group;
            ds.forEach(d => diags.push([d.sev, d.category, fileName, d.msg, d.rec]));
        });
    });
	// ── Kabelio lygmens diagnostika (kelios skaidulos) ──
    const xlsxLang = document.querySelector('.lang-btn.active')?.dataset.lang || 'lt';
    const cableDiags = analyzeCableWide(state.diagnostics, RULES, formatWavelength, xlsxLang);
    cableDiags.forEach(d => diags.push([d.sev, d.category, t('label_cable_scope'), d.msg, d.rec]));
	
    const diagsSheet = XLSX.utils.aoa_to_sheet(diags);
    diagsSheet['!cols'] = [
        { wch: 10 }, { wch: 26 }, { wch: 26 }, { wch: 60 }, { wch: 60 }
    ];
    XLSX.utils.book_append_sheet(wb, diagsSheet, 'Diagnostika');

    const xlsxName = deriveAnalysisName(correctedOk);
    XLSX.writeFile(wb, (xlsxName || 'otdr_analize') + '.xlsx');
    toast(t('toast_excel_download'));
}

// ── Įkelia įkomponuotą NotoSans šriftą (Regular + Bold) į jsPDF dokumentą.
//    Šriftas yra dalis projekto kodo (js/fonts_data.js) - jokios priklausomybės
//    nuo išorinio CDN, tad šis žingsnis visada pavyksta be tinklo užklausos. ──
function loadEmbeddedFont(doc) {
    doc.addFileToVFS('NotoSans-Regular.ttf', NOTOSANS_REGULAR_BASE64);
    doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
    doc.addFileToVFS('NotoSans-Bold.ttf', NOTOSANS_BOLD_BASE64);
    doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
    return 'NotoSans';
}

// ── Užfiksuoja ekrane matomą reflektogramos grafiką (Chart.js drobę +
// A/B žymeklių overlay) kaip PNG paveikslėlį PDF eksportui. Grąžina null,
// jei vartotojas dar neatidarė "Grafikai" skilties (canvas tada tuščias
// arba neegzistuoja). ──
// ── Sukuria ŠVIEŽIĄ, paslėptą, spausdinimui pritaikytą (baltas fonas, tamsus
// tekstas) grafiko canvas'ą specialiai PDF eksportui - vietoj to, kad
// fiksuotume ekrane jau nupieštą TAMSIOS temos grafiką (kuris turėtų baltą
// tekstą su juodu šešėliu, skirtą tamsiam fonui - PDF'e tai virsdavo
// nematomu "baltas ant balto" tekstu). Sunaikinama iškart po nuotraukos
// paėmimo, kad neliktų DOM'e. Event'ų žymeklių/atstumų overlay čia
// sąmoningai neperpiešiame (per daug spalvų/šešėlių logikos dubliuoti) -
// tikslūs skaičiai vis tiek yra Events/Diagnostika PDF puslapiuose. ──
// SVARBU: `ok` čia turi būti JAU pakoreguotas (apply1kmCorrection) masyvas -
// tiek trasos linijai, tiek event'ų žymekliams naudojame tą PATĮ masyvą, kad
// jie neišsiderintų tarpusavyje. Nekartojame korekcijos viduje, nes trasos
// taškams ji nėra idempotentiška (pt.x nėra saugomas originalas, kaip
// event'ų originalDistance) - antras pritaikymas nuslinktų liniją dar 1 km.
function renderPrintFriendlyChartImage(ok) {
    if (!window.Chart || !ok.length) return null;
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:900px;height:420px;';
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 650;
    holder.appendChild(canvas);
    document.body.appendChild(holder);
    let chart = null;
    try {
        chart = new Chart(canvas.getContext('2d'), {
            type: 'scatter',
            data: {
                datasets: ok.map(s => ({
                    label: s.file + ' (' + formatWavelength(s.wavelength) + 'nm)',
                    data: s.trace.map(p => ({ x: p.x, y: p.y })),
                    borderColor: WL_COLORS[getClosestStandardWavelength(s.wavelength)] || '#888',
                    borderWidth: 1.8,
                    pointRadius: 0,
                    tension: 0.05,
                    fill: false,
                    showLine: true,
                })),
            },
            options: {
                responsive: false,
                animation: false,
                backgroundColor: '#ffffff',
                plugins: { legend: { display: true, position: 'top', labels: { color: '#30323f', font: { size: 12 } } } },
                scales: {
                    x: {
                        type: 'linear',
                        ticks: { color: '#5a5a64', font: { size: 12 } },
                        grid: { color: 'rgba(0,0,0,0.08)' },
                        title: { display: true, text: t('chart_x_axis'), color: '#5a5a64', font: { size: 12 } }
                    },
                    y: {
                        ticks: { color: '#5a5a64', font: { size: 12 } },
                        grid: { color: 'rgba(0,0,0,0.08)' },
                        title: { display: true, text: t('chart_y_axis'), color: '#5a5a64', font: { size: 12 } }
                    }
                }
            },
            plugins: [{
                id: 'whiteBg',
                beforeDraw: (c) => {
                    const ctx = c.canvas.getContext('2d');
                    ctx.save();
                    ctx.globalCompositeOperation = 'destination-over';
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, c.width, c.height);
                    ctx.restore();
                }
            }]
        });
        // ── Event'ų žymekliai (vertikalios linijos + numeruoti ženkliukai) -
        // be jų grafikas atrodo tuščias/beprasmis. Ženkliukas pats turi
        // savo spalvotą foną (todėl baltas skaičius ant jo skaitomas
        // nepriklausomai nuo puslapio fono), bet atstumo/nuostolio etiketes
        // po ženkliuku piešiame TAMSIA spalva be šešėlio (ne baltai su
        // juodu šešėliu, kaip ekrano tamsios temos versijoje) - kitaip jos
        // vėl taptų nematomos baltame PDF fone. ──
        try {
            const xAxis = chart.scales.x, yAxis = chart.scales.y;
            const yT = yAxis.top, yB = yAxis.bottom;
            const filtered = ok.map(s => ({ ...s, events: filterEvents(s.events) }));
            const groups = consolidateEvents(filtered);
            const TYPE_COLORS = { splice: '#00a887', refl: '#e0762f', end: '#c94b4b', wdm: '#3f74d1', other: '#6a6f82' };
            const chartCtx = canvas.getContext('2d');
            groups.forEach((g, gi) => {
                const px = xAxis.getPixelForValue(g.dist);
                if (px < xAxis.left - 2 || px > xAxis.right + 2) return;
                const mainType = g.events[0] ? classifyEvent(g.events[0]) : 'other';
                const col = TYPE_COLORS[mainType] || '#6a6f82';

                chartCtx.save();
                chartCtx.strokeStyle = col;
                chartCtx.lineWidth = 1;
                chartCtx.beginPath();
                chartCtx.moveTo(px, yT);
                chartCtx.lineTo(px, yB);
                chartCtx.stroke();
                chartCtx.restore();

                const bW = 20, bH = 16, rowOffset = (gi % 2 === 1) ? (bH + 23) : 0, bY = yT + 3 + rowOffset;
                chartCtx.save();
                chartCtx.fillStyle = col;
                chartCtx.beginPath();
                chartCtx.roundRect ? chartCtx.roundRect(px - bW / 2, bY, bW, bH, 3) : chartCtx.rect(px - bW / 2, bY, bW, bH);
                chartCtx.fill();
                chartCtx.fillStyle = '#ffffff';
                chartCtx.font = 'bold 11px Inter,sans-serif';
                chartCtx.textAlign = 'center';
                chartCtx.textBaseline = 'middle';
                chartCtx.fillText(gi + 1, px, bY + bH / 2);
                chartCtx.restore();

                // Atstumas ir nuostolis - TAMSI spalva, be šešėlio (šviesiam fonui)
                chartCtx.save();
                chartCtx.fillStyle = '#3a3d4a';
                chartCtx.font = '9px JetBrains Mono,monospace';
                chartCtx.textAlign = 'left';
                chartCtx.textBaseline = 'top';
                chartCtx.fillText(g.dist.toFixed(3) + ' ' + t('unit_km'), px + 3, bY + bH + 3);
                const avgLoss = g.events.reduce((s, e) => s + e.loss, 0) / g.events.length;
                if (Math.abs(avgLoss) > 0.05) {
                    chartCtx.font = 'bold 9px JetBrains Mono,monospace';
                    chartCtx.fillText(avgLoss.toFixed(2) + ' ' + t('unit_dB'), px + 3, bY + bH + 23);
                }
                chartCtx.restore();
            });
        } catch (e) {
            console.warn('Nepavyko nupiešti event\u02bcų žymeklių PDF grafike:', e.message);
        }

        const dataUrl = canvas.toDataURL('image/png');
        return { dataUrl, width: canvas.width, height: canvas.height };
    } catch (e) {
        console.warn('Nepavyko sugeneruoti PDF grafiko:', e.message);
        return null;
    } finally {
        if (chart) chart.destroy();
        document.body.removeChild(holder);
    }
}

export async function exportPdf() {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const ok = state.parsed.filter(p => p.ok);
    const correctedOk = apply1kmCorrection(ok);

    const tableFont = loadEmbeddedFont(doc);

    // ── Spausdinimui draugiškas dizainas: baltas fonas, tamsus tekstas ──
    // (fono stačiakampio piešti nebereikia - jsPDF numatytasis fonas jau baltas)
    doc.setTextColor(0, 130, 100);
    doc.setFontSize(18);
    doc.setFont(tableFont, 'bold');
    doc.text(t('label_report_title'), 14, 15);
    doc.setTextColor(90, 90, 100);
    doc.setFontSize(10);
    doc.setFont(tableFont, 'normal');
    doc.text(t('label_generated') + ': ' + new Date().toLocaleString('lt-LT') + ' | ITU-T G.652D / IEC 61280-4-1', 14, 22);

    // Riebus raudonas kryžius + linijos kokybės balas, jei žemiau ribos (kaip Apžvalgoje)
    const lineGroups = state.diagnostics || [];
    if (lineGroups.length) {
        const avgScore = lineGroups.reduce((s, g) => s + g.score, 0) / lineGroups.length;
        if (avgScore < RULES.quality_score.fail_below) {
            const label = (t('metrics_line_quality') + ': ' + Math.round(avgScore) + '/100').toLocaleUpperCase(getLang() === 'en' ? 'en-US' : 'lt-LT');
            doc.setTextColor(190, 30, 30);
            doc.setFontSize(14);
            doc.setFont(tableFont, 'bold');
            const crossX = 289 - doc.getTextWidth(label) - 12;
            doc.setDrawColor(190, 30, 30);
            doc.setLineWidth(1.6);
            doc.setLineCap('round');
            doc.line(crossX, 9, crossX + 8, 17);
            doc.line(crossX + 8, 9, crossX, 17);
            doc.text(label, 289, 15.5, { align: 'right' });
        }
    }

    // Puslapio plotis (landscape A4) = 297mm. Paraštės 8+8=16mm -> turinio plotis 281mm.
    doc.autoTable({
        startY: 27,
        margin: { left: 8, right: 8 },
        head: [
            [t('metrics_files'), t('unit_nm'), t('unit_dB'), t('unit_dBkm'), 'ORL ' + t('unit_dB'), t('tab_events'), t('unit_km')]
        ],
        // Bangos ilgis formatuojamas per formatWavelength() - be to, žalias plaukiojantis
        // taškas (pvz. 1541.3000000000002) apvalinamas iki artimiausio standartinio ilgio,
        // nebent įjungtas WDM režimas (state.hasWdm) - tada rodomas tikslus DWDM kanalo ilgis.
        body: correctedOk.map(s => [s.file, formatWavelength(s.wavelength), effectiveTotalLoss(s).toFixed(3), (s.avg_attenuation || 0).toFixed(4), (s.orl || 0).toFixed(2), s.events.length, (s.range_km || 0).toFixed(3)]),
        styles: {
            fillColor: [255, 255, 255],
            textColor: [30, 32, 40],
            lineColor: [210, 213, 220],
            lineWidth: 0.1,
            fontSize: 10,
            cellPadding: 3,
            font: tableFont,
            overflow: 'linebreak'
        },
        headStyles: {
            fillColor: [0, 150, 120],
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            fontSize: 10,
            font: tableFont
        },
        alternateRowStyles: { fillColor: [242, 246, 245] },
        columnStyles: {
            0: { cellWidth: 'auto' },  // failo pavadinimas - automatinis plotis pagal turinį
            1: { cellWidth: 26 },
            2: { cellWidth: 34 },
            3: { cellWidth: 42 },
            4: { cellWidth: 34 },
            5: { cellWidth: 28 },
            6: { cellWidth: 34 }
        },
        tableWidth: 'auto'
    });

    // ── Matavimo informacija (data/laikas, prietaisas, IOR, pulse, cable ID, lokacijos) ──
    // Lieka TAME PAČIAME puslapyje kaip antraštė ir suvestinė. Jei suvestinė
    // nusidriekia per žemai (daug failų), saugumo dėlei pereiname į naują
    // puslapį, kad antraštė "Matavimo informacija" nesusipintų su lentele.
    const measStartY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 8 : 32;
    if (measStartY > 170) doc.addPage();
    const measTitleY = measStartY > 170 ? 14 : measStartY;
    doc.setTextColor(0, 130, 100);
    doc.setFontSize(13);
    doc.setFont(tableFont, 'bold');
    doc.text(t('label_measurement_info'), 14, measTitleY);
    doc.autoTable({
        startY: measTitleY + 5,
        margin: { left: 8, right: 8 },
        head: [[t('metrics_files'), t('unit_nm'), t('label_meas_datetime'), t('label_meas_instrument'), 'IOR', t('label_meas_pulse'), t('label_meas_avg'), t('label_meas_cable_id'), 'A→B']],
        body: correctedOk.map(s => [
            s.file, formatWavelength(s.wavelength), s.date || '—', s.otdr || s.supplier || '—',
            s.ior ? s.ior.toFixed(5) : '—', s.pulse_width ? s.pulse_width + ' ns' : '—',
            s.avg_time_s ? (s.avg_time_s + ' s') : (s.num_avg ? (s.num_avg + '×') : '—'),
            s.cable_id || '—', (s.location_a || s.location_b) ? (s.location_a || '—') + ' → ' + (s.location_b || '—') : '—'
        ]),
        styles: {
            fillColor: [255, 255, 255], textColor: [30, 32, 40], lineColor: [210, 213, 220],
            lineWidth: 0.1, fontSize: 9, cellPadding: 2.2, font: tableFont, overflow: 'linebreak'
        },
        headStyles: { fillColor: [60, 100, 160], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, font: tableFont },
        alternateRowStyles: { fillColor: [242, 246, 245] },
        tableWidth: 'auto'
    });

    // ── Puslapis: Reflektogramos grafikas (ekrano nuotrauka su A/B žymekliais) ──
    doc.addPage();
    doc.setTextColor(0, 130, 100);
    doc.setFontSize(15);
    doc.setFont(tableFont, 'bold');
    doc.text(t('tab_trace'), 14, 14);
    const chart = renderPrintFriendlyChartImage(correctedOk);
    if (chart) {
        const pageW = 297, pageH = 210;
        const maxW = pageW - 16, maxH = pageH - 30;
        const ratio = chart.height / chart.width;
        let w = maxW, h = w * ratio;
        if (h > maxH) { h = maxH; w = h / ratio; }
        const x = (pageW - w) / 2;
        doc.addImage(chart.dataUrl, 'PNG', x, 20, w, h);
    } else {
        doc.setTextColor(150, 150, 150);
        doc.setFontSize(10);
        doc.setFont(tableFont, 'normal');
        doc.text(t('label_chart_unavailable'), 14, 25);
    }

    // ── Event'ų lentelė - grupuota pagal failą (kaip web'e), su Kaupiamasis
    // dB stulpeliu, kad matytųsi be pertrūkio kiekvienai trasai atskirai. ──
    doc.addPage();
    doc.setTextColor(0, 130, 100);
    doc.setFontSize(15);
    doc.setFont(tableFont, 'bold');
    doc.text(t('tab_events'), 14, 14);
    let evY = 19;
    const TYPE_LABELS_PDF = {
        splice: t('event_splice'), refl: t('event_refl'), end: t('event_end'),
        wdm: t('event_wdm'), launch: t('launch_event'), event: t('event_other'), other: t('event_other')
    };
    correctedOk.forEach(s => {
        const sortedEvents = s.events.slice().sort((a, b) => a.distance - b.distance);
        if (!sortedEvents.length) return;
        // Jei nebetelpa iki puslapio apačios - naujas puslapis
        if (evY > 180) { doc.addPage(); evY = 14; }
        doc.setTextColor(30, 32, 40);
        doc.setFontSize(10);
        doc.setFont(tableFont, 'bold');
        doc.text(s.file + ' (' + formatWavelength(s.wavelength) + ' ' + t('unit_nm') + ')', 14, evY);
        doc.autoTable({
            startY: evY + 3,
            margin: { left: 8, right: 8 },
            head: [['Nr.', t('label_all_types'), t('unit_km'), t('unit_dB'), t('label_cumulative') + ' ' + t('unit_dB'), t('diag_reflection') + ' ' + t('unit_dB')]],
            body: sortedEvents.map((e, i) => [
                i + 1,
                TYPE_LABELS_PDF[classifyEvent(e)] || classifyEvent(e),
                e.distance.toFixed(4),
                (typeof e.loss === 'number' && !isNaN(e.loss)) ? e.loss.toFixed(3) : '—',
                (typeof e.cumulative_loss === 'number') ? e.cumulative_loss.toFixed(3) : '—',
                (typeof e.refl === 'number' && !isNaN(e.refl) && Math.abs(e.refl) > 0.1) ? e.refl.toFixed(2) : '—'
            ]),
            styles: {
                fillColor: [255, 255, 255], textColor: [30, 32, 40], lineColor: [210, 213, 220],
                lineWidth: 0.1, fontSize: 8.5, cellPadding: 1.8, font: tableFont, overflow: 'linebreak'
            },
            headStyles: { fillColor: [0, 150, 120], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5, font: tableFont },
            alternateRowStyles: { fillColor: [242, 246, 245] },
            tableWidth: 'auto'
        });
        evY = (doc.lastAutoTable.finalY || evY) + 8;
    });

    // ── Naudotos ribos (Pass/Fail Thresholds) - tiesiogiai iš RULES.js ──
    doc.addPage();
    doc.setTextColor(0, 130, 100);
    doc.setFontSize(15);
    doc.setFont(tableFont, 'bold');
    doc.text(t('label_thresholds'), 14, 14);
    const thrBody = [];
    Object.entries(RULES.attenuation).filter(([wl]) => wl !== 'default').forEach(([wl, lim]) => {
        thrBody.push([wl + ' nm ' + t('label_thresholds_attenuation'), '≤ ' + lim.warn, '≤ ' + lim.max]);
    });
    thrBody.push([t('diag_splice'), '≤ ' + RULES.splice.warn + ' dB', '≤ ' + RULES.splice.critical + ' dB']);
    thrBody.push([t('diag_connector'), '≤ ' + RULES.connector.warn + ' dB', '≤ ' + RULES.connector.critical + ' dB']);
    thrBody.push([t('diag_reflection'), '≤ ' + RULES.reflection.warn + ' dB', '≤ ' + RULES.reflection.critical + ' dB']);
    thrBody.push(['ORL', '≥ ' + RULES.orl.warn + ' dB', '≥ ' + RULES.orl.critical + ' dB']);
    thrBody.push(['1550 vs 1310 nm Δ', '≤ ' + RULES.wavelength_comparison.loss_1550_vs_1310.warn_diff + ' dB/km', '≤ ' + RULES.wavelength_comparison.loss_1550_vs_1310.critical_diff + ' dB/km']);
    thrBody.push([t('diag_water_peak') + ' (1383 vs 1310)', '—', '≤ ' + RULES.wavelength_comparison.water_peak_max_diff + ' dB/km']);
    doc.autoTable({
        startY: 19,
        margin: { left: 8, right: 8 },
        head: [[t('label_thresholds_attenuation'), t('label_thresholds_warn'), t('label_thresholds_critical')]],
        body: thrBody,
        styles: {
            fillColor: [255, 255, 255], textColor: [30, 32, 40], lineColor: [210, 213, 220],
            lineWidth: 0.1, fontSize: 9, cellPadding: 2.2, font: tableFont, overflow: 'linebreak'
        },
        headStyles: { fillColor: [0, 150, 120], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, font: tableFont },
        alternateRowStyles: { fillColor: [242, 246, 245] },
        tableWidth: 'auto'
    });
    // Kabelio galo atspindžio juostos (ką reiškia atspindžio dydis gale)
    doc.autoTable({
        startY: (doc.lastAutoTable.finalY || 19) + 8,
        margin: { left: 8, right: 8 },
        head: [[t('label_end_refl_col_refl'), t('label_end_refl_title')]],
        body: endReflectionBands().map(b => [endBandRange(b), t('end_band_' + b.id + '_name') + '. ' + t('end_band_' + b.id + '_meaning')]),
        styles: {
            fillColor: [255, 255, 255], textColor: [30, 32, 40], lineColor: [210, 213, 220],
            lineWidth: 0.1, fontSize: 9, cellPadding: 2.2, font: tableFont, overflow: 'linebreak'
        },
        headStyles: { fillColor: [0, 150, 120], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, font: tableFont },
        alternateRowStyles: { fillColor: [242, 246, 245] },
        columnStyles: { 0: { cellWidth: 32 } },
        tableWidth: 'auto'
    });
    doc.setTextColor(90, 90, 100);
    doc.setFontSize(8);
    doc.setFont(tableFont, 'normal');
    doc.text(t('label_end_refl_note'), 8, (doc.lastAutoTable.finalY || 19) + 5, { maxWidth: 190 });
    doc.text(t('label_thresholds_standard') + ': ' + (RULES.standard || 'ITU-T G.652D') + ' (v' + (RULES.version || '-') + ')', 8, (doc.lastAutoTable.finalY || 19) + 14);

    // ── Antras puslapis: Diagnostika ──
    // "Failas" stulpelis: cross_wl pranešimams (apima kelias bangas) rodome visus grupės
    // failus; per_file pranešimams - tikslų to bangos ilgio failo vardą (g.files[wl]).
    const allD = state.diagnostics.flatMap(g => {
        const allFiles = g.files ? Object.values(g.files).join(', ') : g.group;
        return [
            ...g.cross_wl.map(d => ({ ...d, _file: allFiles, _scope: 'λ palyginimas' })),
            ...Object.entries(g.per_file).flatMap(([wl, ds]) => {
                const fileName = (g.files && g.files[wl]) || g.group;
                return ds.map(d => ({ ...d, _file: fileName, _scope: formatWavelength(wl) + 'nm' }));
            })
        ];
    });

	const pdfLang = document.querySelector('.lang-btn.active')?.dataset.lang || 'lt';
		const cableDiags = analyzeCableWide(state.diagnostics, RULES, formatWavelength, pdfLang).map(d => ({
			...d,
			_file: t('label_cable_scope'),
			_scope: '🔗 ' + t('label_cable_level')
		}));
		allD.push(...cableDiags);

    if (allD.length) {
        doc.addPage();
        doc.setTextColor(0, 130, 100);
        doc.setFontSize(15);
        doc.setFont(tableFont, 'bold');
        doc.text(t('label_diag_recommendations_title'), 14, 14);

        const body = allD.map(d => [
            d.sev.toUpperCase(),
            d._scope + ' ' + d.category,
            d._file,
            d.msg,
            d.rec
        ]);

        // Turinio plotis (paraštės 5+5=10mm) = 287mm.
        doc.autoTable({
            startY: 19,
            margin: { left: 5, right: 5 },
			head: [
                [t('label_diag_severity'), t('label_diag_category'), t('label_diag_file'), t('label_diag_problem'), t('label_diag_recommendation')]
            ],
            body: body,
            styles: {
                fillColor: [255, 255, 255],
                textColor: [30, 32, 40],
                lineColor: [210, 213, 220],
                lineWidth: 0.1,
                fontSize: 9,
                cellPadding: 2.2,
                font: tableFont,
                overflow: 'linebreak'
            },
            headStyles: {
                fillColor: [40, 70, 120],
                textColor: [255, 255, 255],
                fontStyle: 'bold',
                fontSize: 9.5,
                font: tableFont
            },
            alternateRowStyles: { fillColor: [242, 246, 245] },
            columnStyles: {
                0: { cellWidth: 20 },
                1: { cellWidth: 42 },
                2: { cellWidth: 32 },
                3: { cellWidth: 'auto', overflow: 'linebreak' },
                4: { cellWidth: 'auto', overflow: 'linebreak' }
            },
            tableWidth: 'auto',
            didParseCell: (dt) => {
                if (dt.column.index === 0 && dt.row.index >= 0) {
                    const v = (dt.cell.raw || '').toLowerCase();
                    if (v.includes('crit')) dt.cell.styles.textColor = [190, 30, 30];
                    else if (v.includes('warn')) dt.cell.styles.textColor = [170, 110, 0];
                    else dt.cell.styles.textColor = [0, 130, 100];
                }
            }
        });
    }

    // ── AI analizė ──
    const aiTxt = document.getElementById('aiContent').textContent;
    if (aiTxt && aiTxt.length > 20 && !aiTxt.includes('Klaida') && !aiTxt.includes('Error') && !aiTxt.includes('analizuoja') && !aiTxt.includes('analyzing')) {
        doc.addPage();
        doc.setTextColor(60, 100, 200);
        doc.setFontSize(15);
        doc.setFont(tableFont, 'bold');
        doc.text('AI analizė (Claude)', 14, 14);
        doc.setTextColor(30, 32, 40);
        doc.setFontSize(9.5);
        doc.setFont(tableFont, 'normal');
        const lines = doc.splitTextToSize(aiTxt, 281);
        doc.text(lines, 8, 22);
    }

    const pdfName = deriveAnalysisName(correctedOk);
    doc.save((pdfName || 'otdr_analize') + '.pdf');
    toast(t('toast_pdf_download'));
}

// ── Aplanko suvestinės PDF - viena kompaktiška lentelė su trumpa kiekvienos
// linijos apžvalga, vietoj išsamios kiekvieno failo ataskaitos. Naudojama,
// kai "Aplankas" pasirinkimu įkelta daug skirtingų linijų (pvz. visas
// kabelio skaidulų rinkinys) ir reikia greitos, palyginamos visų apžvalgos,
// ne kiekvieno failo detalės atskirai. ──

// Žinomi skaidulos žymėjimai varde ("sk.4", "sk_4", "sk-4", "_sk4", "skaidula 4",
// "fiber 4", "core 4") - lookbehind saugo, kad "sk" nebūtų dalis kito žodžio
// (pvz. "Task", "Disk").
function extractExplicitFiberNumber(name) {
    const s = name || '';
    const m = s.match(/(?<![a-z0-9])sk[_\-.\s]*(\d+)/i)
        || s.match(/(?<![a-z0-9])skaidul\w*[_\-.\s]*(\d+)/i)
        || s.match(/(?<![a-z0-9])fiber[_\-.\s]*(\d+)/i)
        || s.match(/(?<![a-z0-9])core[_\-.\s]*(\d+)/i);
    return m ? parseInt(m[1], 10) : null;
}

function stripExplicitFiberPattern(name) {
    return (name || '')
        .replace(/(?<![a-z0-9])sk[_\-.\s]*\d+/i, '')
        .replace(/(?<![a-z0-9])skaidul\w*[_\-.\s]*\d+/i, '')
        .replace(/(?<![a-z0-9])fiber[_\-.\s]*\d+/i, '')
        .replace(/(?<![a-z0-9])core[_\-.\s]*\d+/i, '');
}

// Kai keliuose failų varduose nėra jokio žodinio skaidulos žymėjimo (sk./fiber/
// core), bet varduose yra TIK VIENAS kintantis skaičius, esantis toje pačioje
// vietoje (pvz. "RAIN...3G_120" ir "RAIN...3G_121", arba "Kabelis_045_Vilnius"
// / "Kabelis_046_Vilnius" - skaičius vardo viduryje), tas kintantis skaičius
// laikomas skaidulos numeriu, nesvarbu, kurioje vardo vietoje jis yra.
// Vardai grupuojami pagal "šabloną" (visi skaičiai pakeisti į '#'), o tada
// tikrinama, ar tik viena skaičiaus pozicija skiriasi tarp tos grupės vardų.
function detectVaryingFiberInfo(names) {
    const bySkeletonMap = new Map();
    const parsed = (names || []).map(name => {
        const s = name || '';
        const matches = [...s.matchAll(/\d+/g)];
        return { name, skeleton: s.replace(/\d+/g, '#'), matches };
    });
    for (const p of parsed) {
        const key = p.skeleton + '|' + p.matches.length;
        if (!bySkeletonMap.has(key)) bySkeletonMap.set(key, []);
        bySkeletonMap.get(key).push(p);
    }
    const result = new Map();
    for (const entries of bySkeletonMap.values()) {
        if (entries.length < 2) continue;
        const numCount = entries[0].matches.length;
        if (!numCount) continue;
        let varyIdx = -1, varyCount = 0;
        for (let i = 0; i < numCount; i++) {
            const vals = new Set(entries.map(e => parseInt(e.matches[i][0], 10)));
            if (vals.size > 1) { varyIdx = i; varyCount++; }
        }
        if (varyCount === 1) {
            for (const e of entries) {
                const m = e.matches[varyIdx];
                const base = (e.name.slice(0, m.index) + e.name.slice(m.index + m[0].length))
                    .replace(/^[\s_\-]+/, '').replace(/[\s_\-]+$/, '').trim();
                result.set(e.name, { number: parseInt(m[0], 10), base: base || e.name });
            }
        }
    }
    return result;
}

// Kai grupių daug (>2), bet jų pavadinimai turi bendrą "šabloną" su vienu
// besikeičiančiu skaičiumi (pvz. "... sk.1", "... sk.2", "... sk.3" - tas
// pats varyingInfo mechanizmas, naudojamas eilučių rikiavimui aukščiau),
// vardą vis tiek galima sudaryti iš failų vardų (bendra dalis kartą + visų
// skaičių sąrašas), o ne kristi tiesiai į Aplanko/numatytąjį vardą. Grąžina
// '', jei pavadinimai nesidalija bendru šablonu (tikrai skirtingos linijos).
function deriveCompactGroupName(names) {
    if (names.length < 2) return '';
    const varyingInfo = detectVaryingFiberInfo(names);
    if (varyingInfo.size !== names.length) return '';
    const base = varyingInfo.get(names[0]).base;
    if (!names.every(n => varyingInfo.get(n).base === base)) return '';
    const nums = names.map(n => varyingInfo.get(n).number).sort((a, b) => a - b);
    return sanitizeFilename(base + nums.join('_'));
}

// Skaidulos numerio ištraukimas iš linijos pavadinimo (rūšiavimui): pirmiausia
// žinomi žymėjimai, tada kintantis skaičius rinkinyje (žr. detectVaryingFiberInfo),
// o jei nieko nerasta - paskutinis arba pirmasis pavadinime esantis skaičius.
function extractFiberNumber(name, varyingInfo) {
    const explicit = extractExplicitFiberNumber(name);
    if (explicit !== null) return explicit;
    if (varyingInfo && varyingInfo.has(name)) return varyingInfo.get(name).number;
    const s = name || '';
    let m = s.match(/(\d+)\s*$/);
    if (m) return parseInt(m[1], 10);
    m = s.match(/^(\d+)/);
    if (m) return parseInt(m[1], 10);
    return null;
}

// Pavadinimo "šaknis" be skaidulos numerio - naudojama pirminiam rūšiavimui
// pagal pavadinimą (kad "ODF-72 sk.2" ir "ODF-72 sk.10" grupuotųsi kartu).
function extractBaseName(name, varyingInfo) {
    if (extractExplicitFiberNumber(name) === null && varyingInfo && varyingInfo.has(name)) {
        return varyingInfo.get(name).base;
    }
    const base = stripExplicitFiberPattern(name)
        .replace(/^\d+[\s_\-]*/, '')
        .replace(/\d+\s*$/, '')
        .replace(/[\s_\-]+$/, '')
        .trim();
    return base || name || '';
}

// Rūšiavimas: 1) pavadinimo šaknis, 2) skaidulos numeris, 3) jei nei
// pavadinimas, nei numeris nesiskiria (arba numerio nėra) - skaidulos ilgis.
function compareLinesForSummary(a, b, varyingInfo) {
    const nameCmp = extractBaseName(a.group, varyingInfo).localeCompare(extractBaseName(b.group, varyingInfo), 'lt');
    if (nameCmp !== 0) return nameCmp;
    const numA = extractFiberNumber(a.group, varyingInfo), numB = extractFiberNumber(b.group, varyingInfo);
    if (numA !== null && numB !== null && numA !== numB) return numA - numB;
    if ((numA === null) !== (numB === null)) return numA === null ? 1 : -1;
    return (a.lengthKm || 0) - (b.lengthKm || 0);
}

// jsPDF su NotoSans įterptu šriftu nerodo spalvotų emoji (jie tiesiog
// dingsta), paliekant klaidinančius pliką skaičius vietoj piktogramų (pvz.
// "🔴3 🟡2" virsdavo "3 2" - neaišku, ką reiškia). Todėl PDF tekste emoji
// nenaudojami - vietoj jų aiškūs žodiniai žymėjimai.
const PDF_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}️]/gu;
function stripEmojiForPdf(str) {
    return (str || '').replace(PDF_EMOJI_RE, '').replace(/\s+/g, ' ').trim();
}

// Impulso/vidurkinimo trūkumai (measurement-quality.js pulseCheck/averagingCheck)
// kiekvienai grupės bangai - naudojama Aplanko PDF "Matavimo kokybė" stulpeliui.
function measurementQualityNote(g) {
    const sors = Object.values(g.sors || {});
    if (!sors.length) return '—';
    const issues = new Set();
    let minScore = 100;
    sors.forEach(sor => {
        const q = assessMeasurementQuality(sor, state.has1kmLine);
        minScore = Math.min(minScore, q.score);
        q.checks.forEach(c => {
            if (!c.pass && (c.id === 'pulse' || c.id === 'averaging')) issues.add(c.title);
        });
    });
    const issueText = issues.size ? Array.from(issues).join('; ') : 'Pulse ir vidurkinimas tinkami';
    return Math.round(minScore) + '% — ' + issueText;
}

export async function exportFolderSummaryPdf() {
    const groups = state.diagnostics || [];
    if (!groups.length) {
        toast(t('folder_pdf_toast_empty'), 'err');
        return;
    }
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const tableFont = loadEmbeddedFont(doc);
    const lang = getLang();
    const locale = lang === 'en' ? 'en-US' : 'lt-LT';

    doc.setTextColor(0, 130, 100);
    doc.setFontSize(18);
    doc.setFont(tableFont, 'bold');
    doc.text(t('folder_pdf_title'), 14, 15);
    doc.setTextColor(90, 90, 100);
    doc.setFontSize(10);
    doc.setFont(tableFont, 'normal');
    doc.text(t('label_generated') + ': ' + new Date().toLocaleString(locale) + ' | ' + groups.length + ' ' + t('folder_pdf_lines_count'), 14, 22);

    const failBelow = RULES.quality_score.fail_below;
    const failCount = groups.filter(g => g.score < failBelow).length;
    if (failCount) {
        const banner = t('quality_fail_banner').toLocaleUpperCase(locale) + (groups.length > 1 ? ' (' + failCount + '/' + groups.length + ')' : '');
        doc.setTextColor(190, 30, 30);
        doc.setFontSize(13);
        doc.setFont(tableFont, 'bold');
        doc.text(banner, 289, 15, { align: 'right' });
    }

    const varyingInfo = detectVaryingFiberInfo(groups.map(g => g.group));
    const sorted = groups.slice().sort((a, b) => compareLinesForSummary(a, b, varyingInfo));

    const fmtNorm = n => lang === 'en' ? n.toFixed(2) : n.toFixed(2).replace('.', ',');
    const attNorm1550 = RULES.attenuation[1550].max;
    const attNorm1310 = RULES.attenuation[1310].max;
    const attHeader = t('folder_pdf_col_att') + '\n' + t('folder_pdf_col_att_norm', { a: fmtNorm(attNorm1550), b: fmtNorm(attNorm1310) });
    const orlHeader = t('folder_pdf_col_orl') + '\n' + t('folder_pdf_col_orl_norm', { n: RULES.orl.warn });

    const qualityNotes = sorted.map(measurementQualityNote);
    const mergedQuality = new Set(qualityNotes).size <= 1;

    // Slopinimas ir ORL vertinami NEPRIKLAUSOMAI (atskiruose stulpeliuose) - kad
    // gera bangos ilgio reikšmė nebūtų klaidingai paraudoninama vien todėl, kad
    // TO PATIES matavimo kito rodiklio (pvz. ORL) reikšmė bloga.
    const isAttBad = s => s.fibre_attenuation > (RULES.attenuation[s.wavelength] || RULES.attenuation.default).max + RULES.attenuation_tolerance;
    const isOrlBad = s => !state.ignoreOrl && s.orl > 0 && s.orl < RULES.orl.warn;
    const badStyle = { textColor: [190, 30, 30], fontStyle: 'bold' };

    // Trumpas, konkretus vienos problemos apibūdinimas suvestinės lentelei:
    // ištraukiame pirmą "X dB"/"X dB/km" reikšmę iš pilno pranešimo (msg) ir
    // sujungiame su jau esančia, trumpa category eilute (ji dažniausiai jau
    // turi atstumą/vietą, žr. "@ X km" formatą) - konkrečiau nei vien
    // "Kritinės: N, įspėjimai: M" skaičius, bet nereikia rašyti atskiro
    // formatuotojo kiekvienam diagnostikos tipui atskirai.
    const MAX_ISSUE_LINES = 4;
    // Pagrindinės problemos pateikiamos pagal tai, kiek balų jos ATIMA (didžiausios pirmos), o ta pati
    // problema skirtingose bangose sujungiama į vieną eilutę su bangų sąrašu - kad iš lentelės būtų
    // aišku, KODĖL balas toks ("-40 ... (1310, 1550 nm)") ir kiek iš viso atimta.
    const deductionOf = d => (RULES.quality_score.deductions[d.sev] || 0) * (typeof d.weight === 'number' ? d.weight : 1);
    function collectIssues(g) {
        const items = [];
        (g.cross_wl || []).forEach(d => items.push({ d, wl: null }));
        Object.entries(g.per_file || {}).forEach(([wl, list]) => (list || []).forEach(d => items.push({ d, wl: Number(wl) })));
        const merged = new Map();
        items.filter(x => x.d.sev === 'critical' || x.d.sev === 'warning').forEach(({ d, wl }) => {
            const label = stripEmojiForPdf(d.category).replace(/\s*\(?\b\d{3,4}\s*nm\)?/gi, '').trim();
            const key = issueKey(d.category);
            if (!merged.has(key)) merged.set(key, { sev: d.sev, label, points: 0, wls: [], vals: [], unit: '', perWl: new Map() });
            const m = merged.get(key);
            // Ta pati problema keliose bangose baudžiama vieną kartą (didžiausia bauda), ne sumuojama
            const wlKey = wl === null ? 'x' : wl;
            m.perWl.set(wlKey, (m.perWl.get(wlKey) || 0) + deductionOf(d));
            m.points = Math.max(...m.perWl.values());
            if (wl !== null) m.wls.push(wl);
            const v = (d.msg || '').match(/(-?[\d.]+)\s*(dB(?:\/km)?)/);
            if (v) { m.vals.push(v[1]); m.unit = m.unit || v[2]; }
        });
        return [...merged.values()].sort((a, b) => b.points - a.points);
    }
    function issueLine(m) {
        const pts = Math.round(m.points);
        const wlText = m.wls.length ? ' (' + [...new Set(m.wls)].map(w => formatWavelength(w)).join(', ') + ' nm)' : '';
        const val = m.vals.length ? [...new Set(m.vals)].join(' / ') + ' ' + m.unit + ' — ' : '';
        return val + m.label + wlText + (pts ? ' [-' + pts + ' ' + t('folder_pdf_pts') + ']' : '');
    }

    const body = [];
    sorted.forEach((g, i) => {
        const wlStats = Object.values(g.stats || {}).sort((a, b) => a.wavelength - b.wavelength);
        const n = Math.max(1, wlStats.length);
        const allD = [...(g.cross_wl || []), ...Object.values(g.per_file || {}).flat()];
        const critWarn = allD.filter(d => d.sev === 'critical' || d.sev === 'warning');
        const critCount = critWarn.filter(d => d.sev === 'critical').length;
        const warnCount = critWarn.length - critCount;
        const issues = collectIssues(g);
        const shown = issues.slice(0, MAX_ISSUE_LINES).map(issueLine);
        const moreCount = issues.length - shown.length;
        const totalDeducted = Math.round(issues.reduce((s, m) => s + m.points, 0));
        const issuesText = critWarn.length
            ? (t('folder_pdf_issues_text', { crit: critCount, warn: warnCount }) + (totalDeducted > 0 ? ' (' + t('folder_pdf_points_deducted', { n: totalDeducted }) + ')' : '') +
               '\n' + shown.join('\n') +
               (moreCount > 0 ? '\n' + t('folder_pdf_issues_more', { n: moreCount }) : ''))
            : t('folder_pdf_no_issues');

        const wlRows = wlStats.length ? wlStats.map(s => ([
            { content: formatWavelength(s.wavelength) + ' nm' },
            { content: s.fibre_attenuation.toFixed(3), styles: isAttBad(s) ? badStyle : {} },
            { content: s.orl ? s.orl.toFixed(1) : '—', styles: isOrlBad(s) ? badStyle : {} },
        ])) : [[{ content: '—' }, { content: '—' }, { content: '—' }]];

        const gradeLabel = g.grade ? (lang === 'en' ? (g.grade.label_en || g.grade.label_lt) : g.grade.label_lt) : '';

        wlRows.forEach((wlCells, wi) => {
            const row = [];
            if (wi === 0) {
                row.push({ content: i + 1, rowSpan: n });
                row.push({ content: g.group, rowSpan: n });
                row.push({ content: g.lengthKm ? g.lengthKm.toFixed(3) : '—', rowSpan: n });
            }
            row.push(...wlCells);
            if (wi === 0) {
                row.push({ content: (g.score < failBelow ? 'X ' : '') + g.score + '% ' + gradeLabel, rowSpan: n });
                if (!mergedQuality) row.push({ content: qualityNotes[i], rowSpan: n });
                row.push({ content: issuesText, rowSpan: n });
            }
            body.push(row);
        });
    });

    const head = [t('folder_pdf_col_nr'), t('folder_pdf_col_line'), t('folder_pdf_col_length'), t('folder_pdf_col_wl'), attHeader, orlHeader, t('folder_pdf_col_score')];
    if (!mergedQuality) head.push(t('folder_pdf_col_quality'));
    head.push(t('folder_pdf_col_issues'));

    const columnStyles = {
        0: { cellWidth: 10 },
        1: { cellWidth: 'auto' },
        2: { cellWidth: 18 },
        3: { cellWidth: 16 },
        4: { cellWidth: 24 },
        5: { cellWidth: 20 },
        6: { cellWidth: 26 },
    };
    if (!mergedQuality) {
        columnStyles[7] = { cellWidth: 40 };
        columnStyles[8] = { cellWidth: 'auto' };
    } else {
        columnStyles[7] = { cellWidth: 'auto' };
    }

    let startY = 27;
    if (mergedQuality) {
        doc.setFontSize(9);
        doc.setTextColor(90, 90, 100);
        doc.text(t('folder_pdf_quality_merged', { note: qualityNotes[0] || '—' }), 14, 28);
        startY = 33;
    }

    doc.autoTable({
        startY,
        margin: { left: 8, right: 8 },
        head: [head],
        body,
        styles: {
            fillColor: [255, 255, 255], textColor: [30, 32, 40], lineColor: [210, 213, 220],
            lineWidth: 0.1, fontSize: 8.5, cellPadding: 2, font: tableFont, overflow: 'linebreak', valign: 'top'
        },
        headStyles: { fillColor: [0, 150, 120], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, font: tableFont },
        alternateRowStyles: { fillColor: [242, 246, 245] },
        columnStyles,
        didParseCell: (dt) => {
            if (dt.column.index === 6 && dt.row.section === 'body') {
                const scoreNum = parseInt(((dt.cell.text || [])[0] || '').replace(/^X\s+/, ''), 10);
                if (!isNaN(scoreNum)) {
                    if (scoreNum < failBelow) { dt.cell.styles.textColor = [190, 30, 30]; dt.cell.styles.fontStyle = 'bold'; }
                    else if (scoreNum < 70) dt.cell.styles.textColor = [170, 110, 0];
                    else dt.cell.styles.textColor = [0, 130, 100];
                }
            }
        },
        tableWidth: 'auto'
    });

    // Vardas generuojamas taip pat kaip detaliam PDF (deriveAnalysisName) - bet
    // tik kai analizuota nedaug skirtingų linijų (kaip ir detaliam PDF atveju,
    // dažniausiai 1 linija keliomis bangomis). Jei per "Aplankas" įkelta daug
    // skirtingai pavadintų linijų vienu metu (neįprastas Esminio PDF naudojimo
    // būdas - normaliai tai atskiri matavimai, ne viena suvestinė), vardų
    // vardinimas eilute taptų beprasmis, todėl grįžtama prie Aplanko pavadinimo.
    const allSors = groups.flatMap(g => Object.values(g.sors || {}));
    const distinctNames = [...new Set(allSors.map(s => stripWavelengthSuffix(s.file)))];
    const folderName = deriveFolderName();
    let baseName;
    if (distinctNames.length > 2) {
        const compact = deriveCompactGroupName(distinctNames);
        if (compact) {
            baseName = t('folder_pdf_filename_analysis', { name: compact });
        } else {
            baseName = folderName ? t('folder_pdf_filename', { name: folderName }) : t('folder_pdf_filename_default');
        }
    } else {
        const analysisName = deriveAnalysisName(allSors);
        // Aplanko vardas prisegamas prie failų vardų, kad "sk.3"/"sk.4" tipo,
        // savaime nelabai informatyvūs, splice'ų numeriai liktų susieti su
        // projekto/kabelio vardu - nebent aplanko vardas jau ir taip įeina į
        // failų vardą (pvz. failas jau vadinasi "2_KS3L_Paobelys"), tada nekartojame.
        const combined = (folderName && !analysisName.includes(folderName)) ? (analysisName + '_' + folderName) : analysisName;
        baseName = t('folder_pdf_filename_analysis', { name: combined });
    }
    doc.save(baseName + '.pdf');
    toast(t('folder_pdf_toast_done'));
}

// ── Failo/aplanko pavadinimo išvedimas eksportuojamiems PDF/Excel failams ──
function sanitizeFilename(str) {
    return (str || '').replace(/[\\/:*?"<>|]+/g, '_').trim();
}

// Aplanko pavadinimas eksportuojamam failui: pirmenybė showDirectoryPicker()
// suteiktam tikram aplanko vardui (state.sorDirHandle), o jei jo nėra (senesnė
// naršyklė be File System Access API arba naudotas kitas failų pasirinkimo
// būdas), bandome jį atkurti iš pasirinktų failų reliatyvaus kelio
// (webkitRelativePath formos "Aplankas/failas.sor" - žr. parser.js sor.path).
function deriveFolderName() {
    if (state.sorDirHandle && state.sorDirHandle.name) {
        return sanitizeFilename(state.sorDirHandle.name);
    }
    const withFolder = state.parsed.find(p => {
        const rel = (p.path || '').replace(/^__picked__\//, '');
        return rel.includes('/');
    });
    if (withFolder) {
        const rel = withFolder.path.replace(/^__picked__\//, '');
        return sanitizeFilename(rel.split('/')[0]);
    }
    return '';
}

// Analizuotos linijos/failų pavadinimas eksportuojamam PDF/Excel failui -
// bangos ilgio žyma nuimama (stripWavelengthSuffix), kad "sk.3_1310.sor" ir
// "sk.3_1550.sor" duotų tą patį, bendrą "sk.3" pavadinimą. Jei analizuotos
// kelios SKIRTINGOS linijos vienu metu (be Aplanko suvestinės), vardai
// sujungiami (iki 2), likusios suskaičiuojamos.
function deriveAnalysisName(sors) {
    const names = [...new Set(sors.map(s => stripWavelengthSuffix(s.file)))];
    if (!names.length) return '';
    if (names.length <= 2) return sanitizeFilename(names.join('_ir_'));
    return sanitizeFilename(names[0]) + '_ir_dar_' + (names.length - 1);
}

function loadScript(src) {
    if (document.querySelector('script[src="' + src + '"]')) return Promise.resolve();
    return new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = res;
        s.onerror = rej;
        document.head.appendChild(s);
    });
}
