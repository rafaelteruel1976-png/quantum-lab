# QUANTUM LAB

Aplicación experimental para consultar y analizar resultados de la Quiniela de la Ciudad (LOTBA).

## Publicación en Netlify
- Build command: vacío
- Publish directory: `public`
- Functions directory: `netlify/functions` (configurado en netlify.toml)
- Node 20 o superior recomendado.

## Importante
- La función intenta leer el listado público de LOTBA y luego cada sorteo por su identificador.
- Solo acepta filas identificadas como CIUDAD con 20 valores de cuatro cifras.
- La estructura HTML oficial puede cambiar; si eso ocurre, la app informa que no pudo recuperar los datos.
- La versión inicial recupera hasta 40 sorteos recientes por consulta. No equivale todavía al histórico mensual completo.
- El motor actual es una línea base exploratoria de frecuencia suavizada y recencia. No es un predictor validado ni demuestra ventaja sobre el azar.
- No guarda historial propio ni pronósticos.
- La Scheduled Function verifica la disponibilidad de la fuente; no persiste datos.


## Corrección de lectura LOTBA (v3)

El lector ya no depende de que LOTBA presente los resultados en una tabla HTML.
Aísla el bloque `CIUDAD DE BS AS`, exige las posiciones 01 a 20 en orden,
conserva ceros iniciales y comprueba que el ID, la fecha y el turno pertenezcan
al encabezado del extracto solicitado. Se agregó una prueba local con un
extracto de ejemplo y un bloque de Provincia para comprobar que no se mezclen.

**Límite importante:** esta prueba verifica el parser con una muestra que
reproduce la estructura textual visible del extracto oficial; no sustituye una
prueba de despliegue contra la respuesta HTTP real de LOTBA. El proyecto sigue
siendo un prototipo: consulta una ventana limitada de sorteos recientes y el
motor estadístico todavía no implementa toda la batería de análisis acordada.
No publicar como versión final hasta probar la función en Netlify y ampliar
la recuperación histórica.
