# QUANTUM LAB v3.1 — Aprendizaje adaptativo con persistencia en GitHub

Aplicación experimental para consultar, analizar y registrar predicciones de la Quiniela de la Ciudad (LOTBA).  
**Sin bases de datos externas.** Todo el historial y el aprendizaje viven como archivos JSON versionados en este repositorio.

## Qué se preservó
- Motor predictivo v2 (`buildExclusionEngineV2`): Z-score multi-ventana + exclusión por fecha real + diversidad de ambos/ternos.
- Diseño visual completo (colores, tipografía, paneles, botones).
- Funciones Netlify existentes de consulta (`snapshot`, `daily`, `results`).

## Qué se agregó
- Carpeta `data/` con resultados, predicciones, parámetros de aprendizaje y evaluaciones.
- GitHub Actions (`.github/workflows/daily-update.yml`) que consulta la fuente y hace commit de nuevos sorteos.
- Funciones Netlify:
  - `data.mjs` → lectura pública desde raw.githubusercontent
  - `persist.mjs` → escritura controlada vía GitHub API (token solo en servidor)
- UI: panel de aprendizaje, carga manual de resultados, panel de administración protegido.

## Configuración mínima (Netlify)

1. Publicá el repo en Netlify (publish: `public`, functions: `netlify/functions`).
2. En **Site settings → Environment variables** agregá:
   - `QUANTUM_GITHUB_TOKEN` → Personal Access Token de GitHub con permiso `repo` (o `contents:write`).
   - `ADMIN_KEY` → clave secreta que vos elijas para el panel de administración.
3. En GitHub → Settings → Actions → General: asegurate de que los workflows puedan hacer push (permissions: contents write ya está en el YAML).

## Estructura de datos (GitHub)

```
data/
  results/YYYY-MM.json      # sorteos oficiales (20 posiciones)
  predictions/YYYY-MM.json  # predicciones con timestamp previo
  learning/
    params.json             # pesos actuales + métricas
    history.json            # historial de ajustes
  evaluations/
    summary.json
```

## Uso diario
1. «ANÁLISIS DE HISTORIAL» → carga snapshot (sigue usando la fuente actual).
2. Generá los 6 cuaternos.
3. «GUARDAR PREDICCIÓN ACTUAL» → registra la predicción **antes** del sorteo.
4. Cuando salga el resultado, podés cargarlo manualmente (o esperar al Action diario).
5. El panel de aprendizaje muestra pesos y contadores de evaluación.

## Admin
- **Reiniciar aprendizaje**: borra predicciones/evaluaciones/params. Conserva `data/results/`.
- **Borrado total**: resetea aprendizaje. Los archivos de resultados se dejan por seguridad (borrarlos a mano desde GitHub si hace falta).

## Limitaciones declaradas
- No se afirmó ventaja predictiva sobre el azar.
- La escritura a GitHub depende del token configurado; sin él las acciones de guardado fallan con mensaje claro.
- El parser de la fuente oficial puede romperse si LOTBA cambia de estructura; en ese caso se informa el error y queda la carga manual.
- No se ejecutó deploy real ni prueba end-to-end contra Netlify/GitHub en este entorno.

## Scripts
- `scripts/update-results.mjs` → usado por el workflow de Actions.
