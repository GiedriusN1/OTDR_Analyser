// ── Nepriklausomas trasos skenavimas event'ams aptikti ──
// Skirtingai nuo classifyEvent()/diagnoseSingle(), kurie remiasi VIEN OTDR
// prietaiso paties aptiktų event'ų sąrašu (SOR failo "Key Events" lentele),
// ši funkcija tiesiogiai analizuoja PAČIĄ trasos kreivę ir ieško laiptelių
// (splice signatūra: staigus y kritimas tarp dviejų regresijos tiesių, po
// kurio nuolydis tęsiasi panašus). Naudinga, kai prietaiso automatinė
// analizė kai kuriuos suvirinimus praleidžia - dažniausiai nutinka, kai
// konkrečiam bangos ilgiui nuostolis yra mažas/ribinis prietaiso paties
// aptikimo slenksčiui.
//
// SVARBU: žingsnis vertinamas kaip Z-balas (kiek standartinių nuokrypių
// virš VIETINIO trasos triukšmo lygio šioje zonoje), o NE vien fiksuotas
// dB skaičius - be šito, žalia (nevidurkinta ar silpnai vidurkinta) trasa
// su dideliu tašku-į-tašką siūbavimu (realu - patikrinta su ODF-72 sk.3,
// kur atskiri taškai šokinėja ±0.1-0.3 dB net "tiesiuose" ruožuose) sukelia
// šimtus klaidingų "event'ų" vien iš triukšmo. Reikalaujame IR minimalaus
// absoliutaus dB dydžio, IR statistinio reikšmingumo virš vietinio triukšmo.
//
// SĄMONINGAI neaptinkame atspindėtų (reflektyvių) event'ų šiuo metodu -
// tikslaus dB atspindžio dydžio apskaičiavimas iš vien trasos kreivės
// reikalauja impulso pločio/etalono kalibracijos, kurios čia neturime;
// parodyti "atspindžio" skaičių, kuris nėra tikras kalibruotas dB, būtų
// klaidinantis. Todėl aptinkame TIK nereflektyvius laiptelius (suvirinimus).
//
// Anchor'ai (launch @ km0, deklaruotas galas 'E' arba paskutinis event'as)
// paliekami TOKIE, kokius pateikė prietaisas - jais galima labiau
// pasitikėti (žymi fizinius matavimo/linijos taškus). Skenuojame TIK tarpą
// tarp jų, ieškodami VIDURIO event'ų, kurių prietaisas nepastebėjo.
export function detectTraceEvents(sor, opts = {}) {
    const trace = sor.trace;
    const origEvents = sor.events || [];
    if (!trace || trace.length < 50 || !origEvents.length) return origEvents;

    const launchEvent = origEvents.find(e => e.distance < 0.001) || origEvents[0];
    const declaredEnd = origEvents.find(e => e.typeStr && e.typeStr.length > 1 && e.typeStr[1] === 'E');
    const lastEvent = origEvents[origEvents.length - 1];
    const endEvent = declaredEnd || lastEvent;

    const dzEndKm = (sor.launch_artifact_m || 0) / 1000;
    const scanStartKm = dzEndKm + (opts.startBufferKm ?? 0.01);
    const scanEndKm = Math.max(scanStartKm, endEvent.distance - 0.01);

    const n = trace.length;
    const dx = (trace[n - 1].x - trace[0].x) / n;
    const windowKm = opts.windowKm ?? 0.05; // 50 m regresijos langas kiekvienoje pusėje
    const windowPts = Math.max(6, Math.round(windowKm / dx));
    const minStepDb = opts.minStepDb ?? 0.05;
    const zThreshold = opts.zThreshold ?? 7;
    const minSpacingKm = opts.minSpacingKm ?? Math.max(0.03, windowKm);

    const startIdx = trace.findIndex(p => p.x >= scanStartKm);
    const endIdxRaw = trace.findIndex(p => p.x >= scanEndKm);
    const endIdx = endIdxRaw < 0 ? n : endIdxRaw;
    if (startIdx < 0 || endIdx - startIdx < windowPts * 3) {
        return origEvents; // per trumpa/netinkama zona skenavimui
    }

    function fitLine(pts) {
        const m = pts.length;
        if (m < 2) return null;
        const mx = pts.reduce((s, p) => s + p.x, 0) / m;
        const my = pts.reduce((s, p) => s + p.y, 0) / m;
        const sxx = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0);
        if (sxx < 1e-12) return null;
        const sxy = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
        const slope = sxy / sxx;
        return { slope, intercept: my - slope * mx };
    }

    function residualStd(pts, fit) {
        const s = pts.reduce((acc, p) => acc + (p.y - (fit.slope * p.x + fit.intercept)) ** 2, 0);
        return Math.sqrt(s / pts.length);
    }

    // Pirmas praėjimas: apskaičiuojame žingsnį ir Z-balą KIEKVIENAME galimame
    // taške, kad po to galėtume rinktis stipriausią kandidatą kiekvienoje
    // minSpacingKm zonoje (ne tik pirmą, kuris viršija slenkstį).
    const candidates = [];
    for (let i = startIdx + windowPts; i < endIdx - windowPts; i++) {
        const leftPts = trace.slice(i - windowPts, i);
        const rightPts = trace.slice(i, i + windowPts);
        const leftFit = fitLine(leftPts);
        const rightFit = fitLine(rightPts);
        if (!leftFit || !rightFit) continue;
        const x = trace[i].x;
        const leftPredict = leftFit.slope * x + leftFit.intercept;
        const rightPredict = rightFit.slope * x + rightFit.intercept;
        const step = leftPredict - rightPredict; // teigiamas = nuostolis (y krenta žemyn)
        if (step <= minStepDb) continue;

        const pooledSigma = (residualStd(leftPts, leftFit) + residualStd(rightPts, rightFit)) / 2;
        const stdErr = Math.max(pooledSigma, 0.001) * Math.sqrt(2 / windowPts);
        const z = step / stdErr;
        if (z < zThreshold) continue;

        candidates.push({ x, step, z });
    }
    if (!candidates.length) return origEvents;

    // Antras praėjimas: kiekvienoje minSpacingKm zonoje paliekame TIK
    // stipriausią (didžiausio Z-balo) kandidatą - kitaip vienas realus
    // laiptelis, kurio pereiga trunka kelis taškus, būtų užregistruotas
    // kelis kartus iš eilės.
    candidates.sort((a, b) => b.z - a.z);
    const chosen = [];
    for (const c of candidates) {
        if (chosen.some(k => Math.abs(k.x - c.x) < minSpacingKm)) continue;
        chosen.push(c);
    }
    chosen.sort((a, b) => a.x - b.x);

    // Kaupiamasis nuostolis - ta pati logika kaip parser.js (interpoliuota
    // trasos y reikšmė, atėmus launch artefakto pabaigos y reikšmę).
    function yAtDistance(distKm) {
        if (distKm <= trace[0].x) return trace[0].y;
        if (distKm >= trace[n - 1].x) return trace[n - 1].y;
        let lo = 0, hi = n - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (trace[mid].x < distKm) lo = mid; else hi = mid;
        }
        const p1 = trace[lo], p2 = trace[hi];
        if (p2.x === p1.x) return p1.y;
        const frac = (distKm - p1.x) / (p2.x - p1.x);
        return p1.y + frac * (p2.y - p1.y);
    }
    const launchY = yAtDistance(dzEndKm);

    const scanned = chosen.map((c, i) => ({
        index: 9000 + i,
        originalDistance: c.x,
        distance: c.x,
        slope: 0,
        loss: parseFloat(c.step.toFixed(4)),
        refl: 0,
        typeStr: '',
        comments: '',
        cumulative_loss: parseFloat((launchY - yAtDistance(c.x)).toFixed(4)),
        _traceScanned: true,
    }));

    const merged = [launchEvent, ...scanned];
    if (endEvent !== launchEvent) merged.push(endEvent);
    return merged;
}
