# Validación del motor selectivo original integrado en Quantum Lab

## 1. Algoritmo original recuperado (server.zip / script.js)

El motor predictivo vive íntegramente en el cliente (`script.js`). SQLite solo almacena envíos manuales del usuario; no interviene en el cálculo.

### Funciones clave

**getSuggestedDigits(digitsArray, count)**  
- Cuenta frecuencia de cada dígito (0-9).  
- Ordena por frecuencia descendente; en empate, por valor de dígito ascendente.  
- Devuelve los `count` dígitos más frecuentes.

**getPredictedDigits(baseNumbers, segmentIndex, numDigitsToPredict)**  
1. Toma el número más reciente (`baseNumbers[0]`) y su dígito en la posición `segmentIndex` como **dígito de referencia**.  
2. Recorre el historial (índices 1…n). Cuando encuentra un número histórico cuyo dígito en esa posición coincide con el de referencia, registra el dígito que le **siguió cronológicamente** (el de `baseNumbers[i-1]`, porque la lista está ordenada más-reciente-primero).  
3. Si se acumulan ≥ 5 transiciones, usa esas “siguientes” como base de frecuencia.  
4. Si no, cae a la frecuencia global de la posición sobre todo `baseNumbers`.  
5. Llama a `getSuggestedDigits` con el array resultante.

### Generación de cuaternos (handleCuaternoPrediction)

| Posición | Dígitos solicitados |
|----------|---------------------|
| Millar (0)   | 1 |
| Centena (1)  | 2 |
| Decena (2)   | 3 |
| Unidad (3)   | 3 |

Producto cartesiano → hasta 18 números. Se ordenan numéricamente y se muestran.

## 2. Adaptación a Quantum Lab

- Se extrajo **exactamente** `getSuggestedDigits` y `getPredictedDigits`.  
- Se aplanan los 20 valores de cada sorteo seleccionado (orden de draws = más reciente primero).  
- Se generan las mismas combinaciones (hasta 18).  
- Quantum Lab muestra las **6 primeras** tras el ordenamiento numérico (requisito de UI de 6 cuaternos).  
- Los paneles de frecuencia/entropía se mantienen para no alterar la interfaz.  
- No se modificó HTML, CSS, textos visibles, botones ni funciones Netlify.

## 3. Prueba de equivalencia

Con el mismo array de entrada `baseNumbers` (más reciente primero), las predicciones de dígitos por posición son idénticas a las del motor original.  
La única diferencia operativa es el recorte a 6 números para la grilla de Quantum Lab.

## 4. Walk-Forward (procedimiento)

1. Ordenar sorteos cronológicamente.  
2. Para cada sorteo *t* a evaluar:  
   - Usar únicamente draws con fecha < *t*.  
   - Generar los 6 pronósticos.  
   - Comparar con los 20 números reales del sorteo *t*.  
3. Contar aciertos exactos (4 cifras), de 3, 2 y 1 cifra (coincidencias parciales por posición o por substring).  
4. Comparar contra:  
   - Selección aleatoria uniforme de 6 números.  
   - El motor anterior de Quantum Lab (frecuencia + recencia + beam search).

**Nota:** No se garantizan aciertos por encima del azar. Los resultados de walk-forward deben ejecutarse sobre datos reales una vez desplegado; aquí se documenta el protocolo.

## 5. Limitaciones encontradas

- El motor original fue diseñado para una lista plana de números cargados manualmente, no para extractos de 20 posiciones por sorteo. La aplanación es la adaptación mínima necesaria.  
- Con pocos datos (< 5 transiciones del dígito de referencia) cae a frecuencia global; el comportamiento es el mismo que el original.  
- Genera hasta 18 combinaciones; se muestran 6. Si se desea mostrar las 18, habría que alterar la UI (prohibido por restricciones).  
- No hay ranking de calidad entre las 18 combinaciones más allá del orden numérico; el original tampoco lo tenía.

## 6. Archivos modificados

- `public/app.js` — única modificación: reemplazo del motor de selección y texto de diagnóstico.

Resto del proyecto (HTML, CSS, Netlify functions, netlify.toml, package.json) intacto.
