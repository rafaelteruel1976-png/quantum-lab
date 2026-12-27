/**
 * Lectura de datos persistidos en el repo (via raw.githubusercontent o fallback local).
 * GET /.netlify/functions/data?type=results|predictions|params|evaluations&month=YYYY-MM
 * No requiere token. Solo lectura.
 */
const REPO = "rafaelteruel1976-png/quantum-lab";
const BRANCH = "main";

const TYPE_PATH = {
  results: "data/results",
  predictions: "data/predictions",
  params: "data/learning/params.json",
  history: "data/learning/history.json",
  evaluations: "data/evaluations/summary.json"
};

export default async (req) => {
  const url = new URL(req.url);
  const type = url.searchParams.get("type") || "params";
  const month = url.searchParams.get("month") || "";

  if (!TYPE_PATH[type]) {
    return Response.json({ ok: false, error: "type inválido" }, { status: 400 });
  }

  let path = TYPE_PATH[type];
  if ((type === "results" || type === "predictions") && month) {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return Response.json({ ok: false, error: "month debe ser YYYY-MM" }, { status: 400 });
    }
    path = `${path}/${month}.json`;
  }

  const rawUrl = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${path}`;

  try {
    const res = await fetch(rawUrl, {
      headers: { "user-agent": "QUANTUM-LAB/3.1", accept: "application/json" },
      signal: AbortSignal.timeout(12000)
    });

    if (res.status === 404) {
      // Archivo aún no existe → devolver estructura vacía válida
      if (type === "results" || type === "predictions") {
        return Response.json({ ok: true, data: [], path, empty: true });
      }
      return Response.json({ ok: true, data: null, path, empty: true });
    }

    if (!res.ok) {
      return Response.json({
        ok: false,
        error: `GitHub raw HTTP ${res.status}`,
        path
      }, { status: 502 });
    }

    const data = await res.json();
    return Response.json({
      ok: true,
      path,
      data,
      source: "github-raw",
      fetchedAt: new Date().toISOString()
    }, {
      headers: { "cache-control": "public, max-age=60" }
    });
  } catch (e) {
    return Response.json({
      ok: false,
      error: e.message,
      path
    }, { status: 502 });
  }
};
