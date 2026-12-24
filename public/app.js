
const $ = id => document.getElementById(id);

let rawDraws = [];
let busy = false;

const DAYS = 365;
const TURN_NAMES = ['PREVIA', 'PRIMERA', 'MATUTINA', 'VESPERTINA', 'NOCTURNA'];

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

async function loadHistory() {
  if (busy) return;

  busy = true;
  $('history').disabled = true;
  $('generate').disabled = true;

  rawDraws = [];
  $('progressBar').style.width = '0%';

  setStatus('Iniciando consulta del histórico oficial de LOTBA…');

  const today = new Date();
  const dates = [];

  for (let i = 0; i < DAYS; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);

    // Los domingos no tienen sorteos.
    if (d.getDay() !== 0) {
      dates.push(dateISO(d));
    }
  }

  let done = 0;
  let errors = 0;
  let invalid = 0;

  const concurrency = 3;

  try {
    for (let i = 0; i < dates.length; i += concurrency) {
      const batch = dates.slice(i, i + concurrency);

      // Un día fallido ya no interrumpe los otros.
      const results = await Promise.allSettled(
        batch.map(date => fetchDay(date))
      );

      for (const result of results) {
        if (result.status === 'rejected') {
          errors++;
          continue;
        }

        const data = result.value;

        if (!Array.isArray(data.draws)) {
          invalid++;
          continue;
        }

        for (const draw of data.draws) {
          if (validDraw(draw)) {
            rawDraws.push({
              ...draw,
              values: draw.values.map(v => String(v).padStart(4, '0'))
            });
          } else {
            invalid++;
          }
        }
      }

      done += batch.length;

      $('progressBar').style.width =
        `${Math.round(done / dates.length * 100)}%`;

      setStatus(
        `Consultando histórico LOTBA: ${done} de ${dates.length} fechas · ${rawDraws.length} sorteos recuperados.`
      );
    }

    // Eliminar duplicados.
    const unique = new Map();

    for (const d of rawDraws) {
      const key = `${d.date}|${d.id}|${d.turn}`;
      unique.set(key, d);
    }

    rawDraws = [...unique.values()];

    rawDraws.sort((a, b) =>
      String(b.date).localeCompare(String(a.date)) ||
      Number(b.id || 0) - Number(a.id || 0)
    );

    $('nDraws').textContent =
      rawDraws.length.toLocaleString('es-AR');

    $('nValues').textContent =
      (rawDraws.length * 20).toLocaleString('es-AR');

    $('updated').textContent =
      new Date().toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit'
      });

    $('coverage').textContent =
      [...new Set(rawDraws.map(x => x.turn))].length + '/5';

    $('integrity').textContent =
      `Fuente: extractos diarios oficiales LOTBA. ` +
      `Fechas consultadas: ${done}. ` +
      `Sorteos válidos: ${rawDraws.length}. ` +
      `Fechas con error: ${errors}. ` +
      `Registros inválidos: ${invalid}. ` +
      `Solo se incorporan sorteos con 20 números de cuatro cifras.`;

    setStatus(
      `Consulta terminada: ${rawDraws.length} sorteos oficiales recuperados.`
    );

    render();

  } catch (e) {
    setStatus(`Error durante la consulta: ${e.message}`);
    render();

  } finally {
    busy = false;
    $('history').disabled = false;
    $('generate').disabled = false;
  }
}

function getSelected() {
  const turn = $('turn').value;
  const window = $('window').value;

  let d = rawDraws.filter(x =>
    turn === 'ALL' || x.turn === turn
  );

  d.sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) ||
    Number(b.id || 0) - Number(a.id || 0)
  );

  return window === 'all'
    ? d
    : d.slice(0, Number(window));
}

function entropy(c) {
  const n = c.reduce((a, b) => a + b, 0);

  return n
    ? -c.reduce((s, v) =>
        v ? s + (v / n) * Math.log2(v / n) : s, 0)
    : 0;
}

// === MOTOR HÍBRIDO ===
// Combina:
//   A) Transiciones de server.zip (qué dígito suele seguir al de referencia)
//   B) Score frecuencia + recencia del Quantum Lab anterior
//   C) Beam search del motor anterior para rankear y elegir 6 cuaternos

function getSuggestedDigits(digitsArray, count) {
  if (!digitsArray || digitsArray.length === 0) return [];
  const frequencyMap = new Map();
  digitsArray.forEach(digit => {
    frequencyMap.set(digit, (frequencyMap.get(digit) || 0) + 1);
  });
  return Array.from(frequencyMap.entries())
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0] - b[0]))
    .map(e => e[0])
    .slice(0, count);
}

// Devuelve { digits: number[], usedTransition: boolean, transitionCount: number }
function getTransitionInfo(baseNumbers, segmentIndex) {
  let following = null;
  let transitionCount = 0;

  if (baseNumbers.length >= 2) {
    const refDigit = parseInt(baseNumbers[0][segmentIndex], 10);
    if (!isNaN(refDigit)) {
      following = [];
      for (let i = 1; i < baseNumbers.length; i++) {
        const hist = parseInt(baseNumbers[i][segmentIndex], 10);
        const foll = parseInt(baseNumbers[i - 1][segmentIndex], 10);
        if (!isNaN(hist) && !isNaN(foll) && hist === refDigit) {
          following.push(foll);
        }
      }
      transitionCount = following.length;
      if (transitionCount < 5) following = null; // umbral de fiabilidad del original
    }
  }
  return { following, transitionCount, usedTransition: !!following };
}

function analyze(draws) {
  // Flatten: draws ya ordenados más reciente primero.
  const baseNumbers = draws.flatMap(d =>
    d.values.map(v => String(v).padStart(4, '0'))
  );

  const digits = [0, 1, 2, 3].map(p =>
    baseNumbers.map(v => Number(v[p]))
  );

  const counts = digits.map(a =>
    Array.from({ length: 10 }, (_, i) => a.filter(x => x === i).length)
  );

  // --- Score base del motor anterior (frecuencia + recencia) ---
  const baseScores = counts.map((c, p) => {
    const recent = digits[p].slice(0, Math.max(1, Math.floor(digits[p].length * 0.25)));
    const rc = Array(10).fill(0);
    recent.forEach(x => rc[x]++);
    const max = Math.max(...c, 1);
    const rmax = Math.max(...rc, 1);
    return c.map((v, i) =>
      0.62 * ((v + 1) / (max + 1)) +
      0.28 * ((rc[i] + 1) / (rmax + 1)) +
      0.1 / 10
    );
  });

  // --- Refuerzo por transiciones (server) ---
  // Si la transición es fiable, los dígitos que más siguieron al de referencia
  // reciben un bonus proporcional a su frecuencia dentro de esas transiciones.
  const transitionMeta = [];
  const hybridScores = baseScores.map((scores, p) => {
    const info = getTransitionInfo(baseNumbers, p);
    transitionMeta.push(info);

    if (!info.usedTransition) return [...scores];

    const freq = new Map();
    info.following.forEach(d => freq.set(d, (freq.get(d) || 0) + 1));
    const maxF = Math.max(...freq.values(), 1);

    return scores.map((s, digit) => {
      const t = freq.get(digit) || 0;
      // Bonus: hasta +0.35 si es el más frecuente en las transiciones.
      const bonus = 0.35 * (t / maxF);
      return s + bonus;
    });
  });

  // --- Beam search (igual que el motor anterior) sobre scores híbridos ---
  let beam = [{ s: '', score: 0 }];

  for (let p = 0; p < 4; p++) {
    const ranked = hybridScores[p]
      .map((v, i) => ({ d: String(i), v }))
      .sort((a, b) => b.v - a.v);

    beam = beam
      .flatMap(b =>
        ranked.slice(0, 6).map(x => ({
          s: b.s + x.d,
          score: b.score + x.v
        }))
      )
      .sort((a, b) => b.score - a.score)
      .slice(0, 60);
  }

  const unique = [];
  for (const x of beam) {
    if (!unique.includes(x.s)) unique.push(x.s);
    if (unique.length === 6) break;
  }

  // Dígitos top por posición (para diagnóstico)
  const topDigits = hybridScores.map(scores =>
    scores
      .map((v, i) => ({ d: i, v }))
      .sort((a, b) => b.v - a.v)
      .slice(0, 3)
      .map(x => x.d)
  );

  return {
    numbers: unique,
    counts,
    entropy: counts.reduce((s, c) => s + entropy(c), 0) / 4,
    draws: draws.length,
    values: baseNumbers.length,
    predictedDigits: {
      millares: topDigits[0],
      centenas: topDigits[1],
      decenas: topDigits[2],
      unidades: topDigits[3]
    },
    transitionUsed: transitionMeta.map(t => t.usedTransition),
    transitionCounts: transitionMeta.map(t => t.transitionCount),
    totalCombinations: beam.length
  };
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

  $('ternos').textContent =
    a.numbers.map(n => n.slice(-3)).join(' · ');

  $('ambos').textContent =
    a.numbers.map(n => n.slice(-2)).join(' · ');

  const names = ['MILLAR', 'CENTENA', 'DECENA', 'UNIDAD'];

  $('positions').innerHTML = a.counts.map((c, i) => {
    const max = Math.max(...c, 1);

    const rank = c
      .map((v, d) => ({ v, d }))
      .sort((x, y) => y.v - x.v)
      .slice(0, 3)
      .map(x => x.d)
      .join(' · ');

    return `
      <div class="position-row">
        <b>${names[i]}</b>
        <div>
          <div class="bar">
            <i style="width:${Math.max(...c) / max * 100}%"></i>
          </div>
          <small class="muted">Más frecuentes: ${rank}</small>
        </div>
        <b>${max}</b>
      </div>
    `;
  }).join('');

  const pd = a.predictedDigits || {};
  const tu = a.transitionUsed || [false, false, false, false];
  const tc = a.transitionCounts || [0, 0, 0, 0];
  const posNames = ['Millar', 'Centena', 'Decena', 'Unidad'];
  const transLine = posNames
    .map((n, i) => `${n}: ${tu[i] ? `transición (${tc[i]})` : `frec+recencia`} → [${(pd[['millares','centenas','decenas','unidades'][i]]||[]).join(',')}]`)
    .join(' · ');

  $('diagnostics').innerHTML = `
    <p><b>${a.draws}</b> sorteos incluidos.</p>
    <p><b>${a.values.toLocaleString('es-AR')}</b> números de cuatro cifras procesados.</p>
    <p>Entropía posicional media:
      <b>${a.entropy.toFixed(3)} bits</b>
      (máximo teórico: 3,322).
    </p>
    <p>Motor híbrido: frecuencia + recencia (Quantum Lab) reforzado con transiciones (server) cuando hay ≥5 casos. Beam search → 6 cuaternos rankeados.</p>
    <p>${transLine}</p>
    <p>Resultados exploratorios. No hay evidencia de capacidad predictiva frente al azar hasta completar backtesting.</p>
  `;
}

$('history').addEventListener('click', loadHistory);

$('generate').addEventListener('click', () => {
  if (!rawDraws.length) {
    loadHistory();
  } else {
    render();
  }
});

$('turn').addEventListener('change', render);
$('window').addEventListener('change', render);
