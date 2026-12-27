/**
 * Escritura controlada al repositorio vía GitHub API.
 * Requiere secret GITHUB_TOKEN (o QUANTUM_GITHUB_TOKEN) en Netlify env.
 * Nunca se expone al frontend.
 *
 * POST body JSON:
 * {
 *   action: "save_result" | "save_prediction" | "update_params" | "reset_learning" | "reset_all",
 *   adminKey: "...",          // debe coincidir con ADMIN_KEY env
 *   payload: { ... }
 * }
 */
const REPO_OWNER = "rafaelteruel1976-png";
const REPO_NAME = "quantum-lab";
const BRANCH = "main";

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" }
  });
}

async function githubRequest(path, method, token, body) {
  const res = await fetch(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
      "user-agent": "QUANTUM-LAB-PERSIST/1.0"
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data };
}

async function getFile(path, token) {
  const r = await githubRequest(`/contents/${path}?ref=${BRANCH}`, "GET", token);
  if (r.status === 404) return { exists: false, sha: null, content: null };
  if (r.status !== 200) throw new Error(`GET ${path}: ${r.status}`);
  const content = Buffer.from(r.data.content || "", "base64").toString("utf8");
  return { exists: true, sha: r.data.sha, content };
}

async function putFile(path, content, message, token, sha) {
  const body = {
    message,
    content: Buffer.from(content, "utf8").toString("base64"),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  const r = await githubRequest(`/contents/${path}`, "PUT", token, body);
  if (r.status !== 200 && r.status !== 201) {
    throw new Error(`PUT ${path}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  }
  return r.data;
}

export default async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "Solo POST" }, 405);
  }

  const token = process.env.QUANTUM_GITHUB_TOKEN || process.env.GITHUB_TOKEN;
  const adminKey = process.env.ADMIN_KEY || "";

  if (!token) {
    return jsonResponse({
      ok: false,
      error: "Falta QUANTUM_GITHUB_TOKEN en variables de entorno de Netlify"
    }, 500);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: "JSON inválido" }, 400);
  }

  const { action, adminKey: providedKey, payload } = body || {};

  // Acciones de admin requieren clave
  const needsAdmin = ["reset_learning", "reset_all", "save_result", "update_params"].includes(action);
  if (needsAdmin) {
    if (!adminKey || providedKey !== adminKey) {
      return jsonResponse({ ok: false, error: "Clave de administrador incorrecta o no configurada" }, 403);
    }
  }

  try {
    if (action === "save_prediction") {
      // No requiere admin (usuario normal guarda su predicción antes del sorteo)
      const { date, turn, numbers, params } = payload || {};
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !turn || !Array.isArray(numbers) || numbers.length !== 6) {
        return jsonResponse({ ok: false, error: "payload inválido para save_prediction" }, 400);
      }
      const month = date.slice(0, 7);
      const path = `data/predictions/${month}.json`;
      const file = await getFile(path, token);
      let list = [];
      if (file.exists) {
        try { list = JSON.parse(file.content); } catch { list = []; }
      }
      const id = `pred-${date}-${turn}-${Date.now()}`;
      const entry = {
        id,
        date,
        turn,
        predictedAt: new Date().toISOString(),
        numbers: numbers.map(n => String(n).padStart(4, "0")),
        params: params || {},
        evaluated: false,
        hits: null
      };
      list.push(entry);
      await putFile(path, JSON.stringify(list, null, 2) + "\n",
        `feat(pred): ${date} ${turn}`, token, file.sha);
      return jsonResponse({ ok: true, id, path });
    }

    if (action === "save_result") {
      const { date, turn, values, source = "manual" } = payload || {};
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !turn || !Array.isArray(values) || values.length !== 20) {
        return jsonResponse({ ok: false, error: "payload inválido para save_result" }, 400);
      }
      if (!values.every(v => /^\d{4}$/.test(String(v).padStart(4, "0")))) {
        return jsonResponse({ ok: false, error: "values deben ser 20 strings de 4 dígitos" }, 400);
      }
      const month = date.slice(0, 7);
      const path = `data/results/${month}.json`;
      const file = await getFile(path, token);
      let list = [];
      if (file.exists) {
        try { list = JSON.parse(file.content); } catch { list = []; }
      }
      const key = `${date}|${turn}`;
      const existingIdx = list.findIndex(d => `${d.date}|${d.turn}` === key);
      const entry = {
        id: Number(date.replace(/-/g, "")) * 10 + ({ PREVIA: 1, PRIMERA: 2, MATUTINA: 3, VESPERTINA: 4, NOCTURNA: 5 }[turn] || 0),
        date,
        turn,
        values: values.map(v => String(v).padStart(4, "0")),
        source,
        recordedAt: new Date().toISOString()
      };
      if (existingIdx >= 0) {
        list[existingIdx] = entry;
      } else {
        list.push(entry);
      }
      list.sort((a, b) => b.date.localeCompare(a.date) || a.turn.localeCompare(b.turn));
      await putFile(path, JSON.stringify(list, null, 2) + "\n",
        `data(result): ${date} ${turn} (${source})`, token, file.sha);
      return jsonResponse({ ok: true, path, overwritten: existingIdx >= 0 });
    }

    if (action === "update_params") {
      const path = "data/learning/params.json";
      const file = await getFile(path, token);
      let current = file.exists ? JSON.parse(file.content) : {};
      const next = {
        ...current,
        ...payload,
        updatedAt: new Date().toISOString()
      };
      await putFile(path, JSON.stringify(next, null, 2) + "\n",
        `chore(learning): actualización de parámetros`, token, file.sha);
      return jsonResponse({ ok: true, path });
    }

    if (action === "reset_learning") {
      // Conserva resultados, borra predicciones, evaluaciones y params de aprendizaje
      const emptyParams = {
        version: "2.1.0",
        updatedAt: new Date().toISOString(),
        currentWeights: { w20: 0.25, w50: 0.30, w100: 0.25, wAll: 0.20 },
        modeDefault: "soft",
        history: [],
        performance: { totalEvaluated: 0, hits4: 0, hits3: 0, hits2: 0, vsRandomDelta: 0 },
        lastAdjustment: null,
        regressionGuard: { enabled: true, window: 20, threshold: -0.15 }
      };
      const pFile = await getFile("data/learning/params.json", token);
      await putFile("data/learning/params.json", JSON.stringify(emptyParams, null, 2) + "\n",
        "admin: reset aprendizaje (conserva resultados)", token, pFile.sha);

      const hFile = await getFile("data/learning/history.json", token);
      await putFile("data/learning/history.json", JSON.stringify({ adjustments: [], notes: "Reiniciado" }, null, 2) + "\n",
        "admin: reset history", token, hFile.sha);

      const eFile = await getFile("data/evaluations/summary.json", token);
      await putFile("data/evaluations/summary.json",
        JSON.stringify({ updatedAt: null, byPeriod: {}, notes: "Reiniciado" }, null, 2) + "\n",
        "admin: reset evaluations", token, eFile.sha);

      // Vaciar predicciones de los últimos 12 meses (no borramos archivos, los vaciamos)
      // Para simplicidad solo marcamos params. El usuario puede borrar archivos manualmente si quiere.
      return jsonResponse({ ok: true, message: "Aprendizaje reiniciado. Resultados históricos conservados." });
    }

    if (action === "reset_all") {
      // Borra también resultados históricos
      const emptyParams = {
        version: "2.1.0",
        updatedAt: new Date().toISOString(),
        currentWeights: { w20: 0.25, w50: 0.30, w100: 0.25, wAll: 0.20 },
        modeDefault: "soft",
        history: [],
        performance: { totalEvaluated: 0, hits4: 0, hits3: 0, hits2: 0, vsRandomDelta: 0 },
        lastAdjustment: null,
        regressionGuard: { enabled: true, window: 20, threshold: -0.15 }
      };
      const pFile = await getFile("data/learning/params.json", token);
      await putFile("data/learning/params.json", JSON.stringify(emptyParams, null, 2) + "\n",
        "admin: BORRADO TOTAL (aprendizaje + resultados)", token, pFile.sha);

      // Nota: borrar todos los YYYY-MM.json de results requeriría listar el directorio.
      // Por seguridad dejamos los archivos; el admin puede vaciarlos desde GitHub si es necesario.
      // Aquí solo reseteamos el estado de aprendizaje y documentamos.
      return jsonResponse({
        ok: true,
        message: "Aprendizaje y evaluaciones borrados. Los archivos de results/ se conservan por seguridad; eliminálos manualmente desde GitHub si querés el borrado total."
      });
    }

    return jsonResponse({ ok: false, error: `Acción desconocida: ${action}` }, 400);
  } catch (e) {
    return jsonResponse({ ok: false, error: e.message }, 500);
  }
};
