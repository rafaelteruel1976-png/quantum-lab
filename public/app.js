const $ = id => document.getElementById(id);

let rawDraws = [];
let busy = false;

const DAYS = 365;
const TURN_ORDER = { PREVIA: 1, PRIMERA: 2, MATUTINA: 3, VESPERTINA: 4, NOCTURNA: 5 };

function setStatus(s) {
  $('status').textContent = s;
}

// Fecha local argentina, sin conversión UTC.
function dateISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function fetchDay(date) {
  let lastError;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(
        `/.netlify/functions/daily?date=${date}`,
        { cache: 'no-store' }
      );

      if (!r.ok) {
        throw new Error(`HTTP ${r.status}`);
      }

      const data = await r.json();

      if (!data || data.ok === false) {
        throw new Error(data?.error || 'Respuesta inválida');
      }

      return data;
    } catch (e) {
      lastError = e;
      if (attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  }

  throw new Error(`${date}: ${lastError.message}`);
}

function validDraw(d) {
  if (!d || !Array.isArray(d.values) || d.values.length !== 20) {
    return false;
  }

  return d.values.every(v => /^\d{4}$/.test(String(v).padStart(4, '0')));
}

function sortDrawsDesc(list) {
  return [...list].sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) ||
    (TURN_ORDER[b.turn] || 0) - (TURN_ORDER[a.turn] || 0) ||
    Number(b.id || 0) - Number(a.id || 0)
  );
}


function checksumDraws(draws) {
  const sorted = sortDrawsDesc(draws);
  const str = JSON.stringify(sorted.map(d => [d.date, d.turn, d.values]));
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededRandomSix(rng) {
  const s = new Set();
  while (s.size < 6) {
    s.add(String(Math.floor(rng() * 10000)).padStart(4, '0'));
  }
  return [...s];
}

function applyLoadedDraws(draws, meta = {}) {
  const unique = new Map();
  for (const d of draws) {
    if (!validDraw(d)) continue;
    const norm = {
      ...d,
      values: d.values.map(v => String(v).padStart(4, '0'))
    };
    const key = `${norm.date}|${norm.turn}`;
    unique.set(key, norm);
  }
  rawDraws = sortDrawsDesc([...unique.values()]);
  const hash = meta.checksum || checksumDraws(rawDraws);

  $('nDraws').textContent = rawDraws.length.toLocaleString('es-AR');
  $('nValues').textContent = (rawDraws.length * 20).toLocaleString('es-AR');
  $('updated').textContent = meta.asOf || new Date().toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit'
  });
  $('coverage').textContent =
    [...new Set(rawDraws.map(x => x.turn))].length + '/5';

  $('integrity').textContent =
    `Snapshot canónico · Corte: ${meta.asOf || 'local'} · Checksum: ${hash} · ` +
    `Sorteos válidos: ${rawDraws.length}. ` +
    `Mismo checksum = mismos resultados en cualquier dispositivo.`;
}

async function loadHistory() {
  if (busy) return;

  busy = true;
  $('history').disabled = true;
  $('generate').disabled = true;
  $('backtest').disabled = true;

  rawDraws = [];
  $('progressBar').style.width = '20%';
  setStatus('Descargando snapshot canónico del servidor…');

  try {
    const r = await fetch(`/.netlify/functions/snapshot?days=${DAYS}`, { cache: 'no-store' });
    if (!r.ok) {
      throw new Error(`Snapshot HTTP ${r.status}`);
    }
    const data = await r.json();
    if (!data || data.ok === false || !Array.isArray(data.draws)) {
      throw new Error(data?.error || 'Snapshot inválido');
    }

    $('progressBar').style.width = '100%';
    applyLoadedDraws(data.draws, { asOf: data.asOf, checksum: data.checksum });
    setStatus(
      `Snapshot cargado (${data.asOf}): ${rawDraws.length} sorteos · Hash ${data.checksum}.`
    );
    render();
  } catch (e) {
    setStatus(`Error al cargar snapshot canónico: ${e.message}`);
    render();
  } finally {
    busy = false;
    $('history').disabled = false;
    $('generate').disabled = false;
    $('backtest').disabled = false;
  }
}

function getSelected() {
  const turn = $('turn').value;
  const windowVal = $('window').value;

  const d = sortDrawsDesc(
    rawDraws.filter(x => turn === 'ALL' || x.turn === turn)
  );

  return windowVal === 'all' ? d : d.slice(0, Number(windowVal));
}

function entropy(c) {
  const n = c.reduce((a, b) => a + b, 0);
  return n
    ? -c.reduce((s, v) => (v ? s + (v / n) * Math.log2(v / n) : s), 0)
    : 0;
}

// === MOTOR v2: EXCLUSIÓN POR FECHA REAL + Z-SCORE MULTI-VENTANA + DIVERSIDAD ===
// 1. Toma las cabezas del ÚLTIMO DÍA REAL (por campo `date`) en lugar de un slice fijo.
// 2. Cuenta cuántas veces repitió cada dígito ese día y aplica penalización gradual
//    (modo "soft") o exclusión estricta (modo "hard").
// 3. Normaliza las frecuencias de 20, 50, 100 y el período completo como Z-score
//    frente al 10% teórico (p = 0.1), suavizando la varianza de ventanas cortas.
// 4. Selecciona los 6 cuaternos maximizando la diversidad de ambos y ternos.
function buildExclusionEngineV2(draws, options = {}) {
  const {
    mode = 'soft',
    weights = { w20: 0.25, w50: 0.30, w100: 0.25, wAll: 0.20 },
    topPerPos = 4,
    targetCount = 6
  } = options;

  const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
  const cabezas = draws.map(d => ({
    date: d.date,
    num: String(d.values[0]).padStart(4, '0')
  }));

  const latestDate = cabezas.length ? cabezas[0].date : null;
  const lastDayHeads = latestDate
    ? cabezas.filter(c => c.date === latestDate)
    : [];

  const zScoreIn = (n, pos) => {
    const slice = n === 'all' ? cabezas : cabezas.slice(0, Math.min(n, cabezas.length));
    const total = slice.length;
    if (total === 0) return Object.fromEntries(digits.map(k => [k, 0]));
    const counts = Object.fromEntries(digits.map(k => [k, 0]));
    for (const item of slice) {
      const ch = item.num[pos];
      if (counts[ch] !== undefined) counts[ch]++;
    }
    const expected = total * 0.1;
    const std = Math.sqrt(total * 0.1 * 0.9) || 1;
    return Object.fromEntries(
      digits.map(k => [k, (counts[k] - expected) / std])
    );
  };

  const positions = [0, 1, 2, 3].map(pos => {
    const dayCount = Object.fromEntries(digits.map(k => [k, 0]));
    for (const item of lastDayHeads) {
      dayCount[item.num[pos]]++;
    }

    const z20 = zScoreIn(20, pos);
    const z50 = zScoreIn(50, pos);
    const z100 = zScoreIn(100, pos);
    const zAll = zScoreIn('all', pos);

    const ranked = digits
      .map(digit => {
        const hitsToday = dayCount[digit];
        const excluded = hitsToday > 0;
        const zCombined =
          z20[digit] * weights.w20 +
          z50[digit] * weights.w50 +
          z100[digit] * weights.w100 +
          zAll[digit] * weights.wAll;

        const penalty = mode === 'hard'
          ? (excluded ? 100 + hitsToday * 10 : 0)
          : hitsToday * 1.65;

        // Menor score = más frío y con menor repetición reciente
        const score = zCombined + penalty;
        return { digit, excluded, hitsToday, zCombined, score };
      })
      .sort((a, b) => a.score - b.score || Number(a.digit) - Number(b.digit));

    const freeCandidates = ranked.filter(x => !x.excluded).map(x => x.digit);
    const fallbackUsed = mode === 'hard' && freeCandidates.length === 0;
    const candidates = mode === 'hard' && !fallbackUsed
      ? freeCandidates
      : ranked.map(x => x.digit);

    return {
      excluded: ranked.filter(x => x.excluded).map(x => x.digit).sort(),
      candidates,
      ranked,
      fallbackUsed,
      scoreMap: Object.fromEntries(ranked.map(x => [x.digit, x.score]))
    };
  });

  // Generar pool de combinaciones ordenadas por score total (suma de las 4 posiciones)
  const pools = positions.map(p => p.candidates.slice(0, topPerPos));
  const rawCombos = [];

  for (const m of (pools[0].length ? pools[0] : ['0'])) {
    for (const c of (pools[1].length ? pools[1] : ['0'])) {
      for (const d of (pools[2].length ? pools[2] : ['0'])) {
        for (const u of (pools[3].length ? pools[3] : ['0'])) {
          const num = `${m}${c}${d}${u}`;
          const totalScore =
            positions[0].scoreMap[m] +
            positions[1].scoreMap[c] +
            positions[2].scoreMap[d] +
            positions[3].scoreMap[u];
          rawCombos.push({ num, totalScore });
        }
      }
    }
  }

  rawCombos.sort((a, b) => a.totalScore - b.totalScore || Number(a.num) - Number(b.num));

  // Selección voraz con diversidad de ambos y ternos
  const selected = [];
  const usedAmbos = new Set();
  const usedTernos = new Set();
  const usedNums = new Set();

  // Pasada 1: priorizar terno y ambo inéditos
  for (const item of rawCombos) {
    if (selected.length >= targetCount) break;
    const ambo = item.num.slice(-2);
    const terno = item.num.slice(-3);
    if (!usedNums.has(item.num) && !usedAmbos.has(ambo) && !usedTernos.has(terno)) {
      selected.push(item.num);
      usedNums.add(item.num);
      usedAmbos.add(ambo);
      usedTernos.add(terno);
    }
  }

  // Pasada 2: si faltan, aceptar ambo inédito
  for (const item of rawCombos) {
    if (selected.length >= targetCount) break;
    const ambo = item.num.slice(-2);
    if (!usedNums.has(item.num) && !usedAmbos.has(ambo)) {
      selected.push(item.num);
      usedNums.add(item.num);
      usedAmbos.add(ambo);
    }
  }

  // Pasada 3: completar por score
  for (const item of rawCombos) {
    if (selected.length >= targetCount) break;
    if (!usedNums.has(item.num)) {
      selected.push(item.num);
      usedNums.add(item.num);
    }
  }

  return {
    positions,
    numbers: selected,
    totalCombinations: rawCombos.length,
    latestDate,
    lastDayCount: lastDayHeads.length,
    mode,
    weights
  };
}

function analyze(draws) {
  const baseNumbers = draws.flatMap(d => d.values.map(v => String(v).padStart(4, '0')));
  const digits = [0, 1, 2, 3].map(p => baseNumbers.map(v => Number(v[p])));
  const counts = digits.map(a =>
    Array.from({ length: 10 }, (_, i) => a.filter(x => x === i).length)
  );

  const mode = $('exclMode') ? $('exclMode').value : 'soft';
  const engine = buildExclusionEngineV2(draws, {
    mode,
    weights: { w20: 0.25, w50: 0.30, w100: 0.25, wAll: 0.20 },
    topPerPos: 4,
    targetCount: 6
  });

  return {
    numbers: engine.numbers,
    counts,
    entropy: counts.reduce((s, c) => s + entropy(c), 0) / 4,
    draws: draws.length,
    values: baseNumbers.length,
    positions: engine.positions,
    latestDate: engine.latestDate,
    lastDayCount: engine.lastDayCount,
    totalCombinations: engine.totalCombinations,
    mode: engine.mode
  };
}

function countHits(predictedList, actualValues) {
  let h4 = 0, h3 = 0, h2 = 0;
  const actual4 = new Set(actualValues);
  const actual3 = new Set(actualValues.map(v => v.slice(-3)));
  const actual2 = new Set(actualValues.map(v => v.slice(-2)));

  for (const p of predictedList) {
    if (actual4.has(p)) h4++;
    if (actual3.has(p.slice(-3))) h3++;
    if (actual2.has(p.slice(-2))) h2++;
  }
  return { h4, h3, h2 };
}

function randomSix(seed = 20261225) {
  return seededRandomSix(mulberry32(seed));
}

function runBacktest() {
  const draws = getSelected();
  const box = $('backtestBox');
  if (draws.length < 30) {
    box.innerHTML = '<p class="muted">Necesitás al menos 30 sorteos en la selección actual para correr el backtest walk-forward.</p>';
    return;
  }

  const mode = $('exclMode') ? $('exclMode').value : 'soft';
  const testCount = Math.min(60, draws.length - 20);
  const modelHits = { h4: 0, h3: 0, h2: 0 };
  const randHits = { h4: 0, h3: 0, h2: 0 };

  // draws[0] es el más reciente; evaluamos draws[0..testCount-1] usando solo draws[i+1..]
  for (let i = 0; i < testCount; i++) {
    const target = draws[i];
    const history = draws.slice(i + 1);
    const pred = buildExclusionEngineV2(history, { mode, topPerPos: 4, targetCount: 6 }).numbers;
    const rnd = seededRandomSix(mulberry32(Number(String(target.date).replace(/-/g, '')) * 100 + i));

    const m = countHits(pred, target.values);
    const r = countHits(rnd, target.values);
    modelHits.h4 += m.h4; modelHits.h3 += m.h3; modelHits.h2 += m.h2;
    randHits.h4 += r.h4; randHits.h3 += r.h3; randHits.h2 += r.h2;
  }

  box.innerHTML = `
    <p>Evaluados <b>${testCount}</b> sorteos fuera de muestra (walk-forward estricto, modo <b>${mode === 'hard' ? 'estricto' : 'gradual'}</b>).</p>
    <p><b>Motor v2 (6 cuaternos):</b> 4 cifras: <b>${modelHits.h4}</b> · 3 cifras (terno): <b>${modelHits.h3}</b> · 2 cifras (ambo): <b>${modelHits.h2}</b></p>
    <p><b>Azar uniforme (6 cuaternos):</b> 4 cifras: <b>${randHits.h4}</b> · 3 cifras (terno): <b>${randHits.h3}</b> · 2 cifras (ambo): <b>${randHits.h2}</b></p>
    <p class="muted">Cada sorteo se comparó contra las 20 posiciones reales del extracto usando solo información previa a ese sorteo.</p>
  `;
}

function render() {
  const draws = getSelected();

  if (!draws.length) {
    $('numbers').innerHTML =
      '<div class="empty">Todavía no hay datos para esta selección.</div>';
    $('ternos').textContent = '—';
    $('ambos').textContent = '—';
    $('positions').innerHTML = '';
    $('diagnostics').innerHTML = '';
    return;
  }

  const a = analyze(draws);

  $('numbers').innerHTML = a.numbers.map((n, i) =>
    `<div class="num">
      <strong>${n}</strong>
      <small>MODELO ${String(i + 1).padStart(2, '0')}</small>
    </div>`
  ).join('');

  $('ternos').textContent = [...new Set(a.numbers.map(n => n.slice(-3)))].join(' · ');
  $('ambos').textContent = [...new Set(a.numbers.map(n => n.slice(-2)))].join(' · ');

  const names = ['MILLAR', 'CENTENA', 'DECENA', 'UNIDAD'];

  $('positions').innerHTML = a.counts.map((c, i) => {
    const max = Math.max(...c, 1);
    const posInfo = a.positions[i];
    const free = posInfo ? posInfo.candidates.slice(0, 3).join(' · ') : '—';
    const excl = posInfo && posInfo.excluded.length ? posInfo.excluded.join(', ') : 'ninguno';
    const bestZ = posInfo ? posInfo.ranked[0].zCombined.toFixed(2) : '0.00';

    return `
      <div class="position-row">
        <b>${names[i]}</b>
        <div>
          <div class="bar">
            <i style="width:${Math.max(...c) / max * 100}%"></i>
          </div>
          <small class="muted">Top fríos: ${free} (Z=${bestZ}) · Salidos último día: ${excl}</small>
        </div>
        <b>${max}</b>
      </div>
    `;
  }).join('');

  const fallbackAny = a.positions.some(p => p.fallbackUsed);
  $('diagnostics').innerHTML = `
    <p><b>${a.draws}</b> sorteos incluidos · Última fecha detectada: <b>${a.latestDate || '—'}</b> (${a.lastDayCount} cabezas).</p>
    <p><b>${a.values.toLocaleString('es-AR')}</b> números de cuatro cifras procesados.</p>
    <p>Entropía posicional media: <b>${a.entropy.toFixed(3)} bits</b> (máximo teórico: 3,322).</p>
    <p>Motor v2: <b>${a.mode === 'hard' ? 'Exclusión estricta' : 'Penalización gradual'} por fecha real + Z-score multi-ventana + diversidad</b>.</p>
    <p>Salidos el último día:
       M:[${a.positions[0].excluded.join(',')}] ·
       C:[${a.positions[1].excluded.join(',')}] ·
       D:[${a.positions[2].excluded.join(',')}] ·
       U:[${a.positions[3].excluded.join(',')}].</p>
    <p>Priorizados:
       M:[${a.positions[0].candidates.slice(0, 3).join(',')}] ·
       C:[${a.positions[1].candidates.slice(0, 3).join(',')}] ·
       D:[${a.positions[2].candidates.slice(0, 3).join(',')}] ·
       U:[${a.positions[3].candidates.slice(0, 3).join(',')}].
       ${fallbackAny ? ' <em>(Se activó fallback en al menos una posición.)</em>' : ''}</p>
    <p>Combinaciones evaluadas: <b>${a.totalCombinations}</b> → 6 seleccionadas priorizando ambos/ternos distintos.</p>
  `;
}

$('history').addEventListener('click', loadHistory);
$('backtest').addEventListener('click', runBacktest);

$('generate').addEventListener('click', () => {
  if (!rawDraws.length) {
    loadHistory();
  } else {
    render();
  }
});

$('turn').addEventListener('change', render);
$('window').addEventListener('change', render);
$('exclMode').addEventListener('change', render);

// === APRENDIZAJE ADAPTATIVO + PERSISTENCIA GITHUB (v2.1) ===

let currentLearnParams = null;
let lastGenerated = null;

async function fetchLearnParams() {
  try {
    const r = await fetch('/.netlify/functions/data?type=params', { cache: 'no-store' });
    const j = await r.json();
    if (j.ok && j.data) {
      currentLearnParams = j.data;
      const ver = currentLearnParams.version || '2.1';
      if ($('learnVersion')) $('learnVersion').textContent = 'v' + ver;
      const perf = currentLearnParams.performance || {};
      const w = currentLearnParams.currentWeights || {};
      if ($('learnStatus')) {
        $('learnStatus').innerHTML = `
          <p><b>Pesos actuales:</b> w20=${w.w20} · w50=${w.w50} · w100=${w.w100} · wAll=${w.wAll}</p>
          <p><b>Evaluaciones:</b> ${perf.totalEvaluated || 0} · Hits 4cif: ${perf.hits4 || 0} · 3cif: ${perf.hits3 || 0} · 2cif: ${perf.hits2 || 0}</p>
          <p class="muted">Última actualización: ${currentLearnParams.updatedAt || '—'}</p>
        `;
      }
      return currentLearnParams;
    }
  } catch (e) {
    if ($('learnStatus')) $('learnStatus').innerHTML = `<p class="muted">No se pudo cargar params desde GitHub: ${e.message}</p>`;
  }
  return null;
}

async function saveCurrentPrediction() {
  if (!lastGenerated || !lastGenerated.numbers || lastGenerated.numbers.length !== 6) {
    setStatus('Generá primero los 6 cuaternos antes de guardar la predicción.');
    return;
  }
  const turn = $('turn').value === 'ALL' ? 'NOCTURNA' : $('turn').value;
  // Fecha de hoy en Argentina (aprox)
  const now = new Date();
  const date = dateISO(now);

  const body = {
    action: 'save_prediction',
    payload: {
      date,
      turn,
      numbers: lastGenerated.numbers,
      params: {
        mode: lastGenerated.mode || 'soft',
        weights: (currentLearnParams && currentLearnParams.currentWeights) || { w20: 0.25, w50: 0.30, w100: 0.25, wAll: 0.20 },
        window: $('window').value,
        version: 'v2.1-adaptive'
      }
    }
  };

  try {
    setStatus('Guardando predicción en GitHub…');
    const r = await fetch('/.netlify/functions/persist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Error desconocido');
    setStatus(`Predicción guardada: ${j.id}`);
    if ($('learnStatus')) {
      $('learnStatus').innerHTML += `<p>Predicción <b>${j.id}</b> registrada con timestamp previo.</p>`;
    }
  } catch (e) {
    setStatus(`Error al guardar predicción: ${e.message}`);
  }
}

async function saveManualResult() {
  const date = $('manualDate').value;
  const turn = $('manualTurn').value;
  const raw = ($('manualValues').value || '').trim();
  const statusEl = $('manualStatus');

  if (!date || !turn || !raw) {
    statusEl.textContent = 'Completá fecha, turno y los 20 números.';
    return;
  }

  const parts = raw.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
  if (parts.length !== 20) {
    statusEl.textContent = `Se esperaban 20 números, se encontraron ${parts.length}.`;
    return;
  }
  const values = parts.map(p => String(p).padStart(4, '0'));
  if (!values.every(v => /^\d{4}$/.test(v))) {
    statusEl.textContent = 'Todos los valores deben ser de exactamente 4 dígitos.';
    return;
  }

  const adminKey = $('adminKey') ? $('adminKey').value : '';
  const body = {
    action: 'save_result',
    adminKey,
    payload: { date, turn, values, source: 'manual' }
  };

  try {
    statusEl.textContent = 'Enviando a GitHub…';
    const r = await fetch('/.netlify/functions/persist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Error');
    statusEl.textContent = j.overwritten
      ? `Resultado actualizado (${date} ${turn}).`
      : `Resultado guardado (${date} ${turn}).`;
  } catch (e) {
    statusEl.textContent = `Error: ${e.message}`;
  }
}

async function adminAction(action) {
  const key = $('adminKey').value;
  const statusEl = $('adminStatus');
  if (!key) {
    statusEl.textContent = 'Ingresá la clave de administrador.';
    return;
  }

  const confirmMsg = action === 'reset_learning'
    ? '¿Reiniciar aprendizaje (predicciones, evaluaciones y params)? Se conservan los resultados históricos.'
    : '¿BORRADO TOTAL de aprendizaje + resultados almacenados? Esta acción es irreversible desde la app.';

  if (!confirm(confirmMsg)) {
    statusEl.textContent = 'Cancelado.';
    return;
  }

  try {
    statusEl.textContent = 'Procesando…';
    const r = await fetch('/.netlify/functions/persist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, adminKey: key })
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Error');
    statusEl.textContent = j.message || 'OK';
    fetchLearnParams();
  } catch (e) {
    statusEl.textContent = `Error: ${e.message}`;
  }
}

// Hook: al renderizar, guardar la última generación para poder persistirla
const _origRender = render;
render = function() {
  _origRender();
  const draws = getSelected();
  if (draws.length) {
    const a = analyze(draws);
    lastGenerated = a;
  }
};

// Listeners nuevos
if ($('savePred')) $('savePred').addEventListener('click', saveCurrentPrediction);
if ($('loadLearn')) $('loadLearn').addEventListener('click', fetchLearnParams);
if ($('saveManual')) $('saveManual').addEventListener('click', saveManualResult);
if ($('resetLearn')) $('resetLearn').addEventListener('click', () => adminAction('reset_learning'));
if ($('resetAll')) $('resetAll').addEventListener('click', () => adminAction('reset_all'));

// Carga inicial de estado de aprendizaje (no bloqueante)
fetchLearnParams().catch(() => {});
