# Manual del programador — Pizarra de estudio con IA

> Nombre provisional: **Nottecode**
> Versión del manual: 1 · diciembre 2026

---

## 1. Qué es

Una **pizarra digital para estudiar** desde el iPad con el Apple Pencil. Mientras resuelves ejercicios
(mate, física…) puedes **llamar a una IA por voz en tiempo real**, como una videollamada. La IA:

- **ve** la pizarra mientras escribes,
- **te escucha** y **te responde hablando**,
- y **dibuja en tu pizarra con un lápiz libre**: encierra, subraya, tacha, mancha, escribe
  y hace diagramas, adaptados a cada explicación, como un tutor humano.

**Fuera del alcance (por ahora):** cuadernos, apuntes de clase, PDFs, carpetas. Para eso sigues usando Freenotes.

---

## 2. Idea clave: la IA dibuja directo, no aprieta botones

La IA **no** controla la interfaz con capturas y clics, porque eso es lento (segundos por acción).
La app le da **funciones** (*function calling*) que la IA llama mientras habla:

```
dibujar_trazo(puntos=[(x,y), ...], color, grosor, opacidad, herramienta)
```

La app recibe esos puntos y los **dibuja animados a velocidad de mano**, con un pequeño
temblor y variación de presión, para que parezcan hechos a mano y no círculos perfectos de computadora.

---

## 3. Qué necesitas

| Cosa | Para qué | Costo |
|---|---|---|
| PC con **Node.js** (LTS) | Programar y probar | Gratis |
| **VS Code** (o similar) | Editor | Gratis |
| Cuenta de **GitHub** + **Git** | Guardar el código y publicar la app | Gratis |
| **GitHub Pages** | Hospedar la app (HTTPS) | Gratis |
| **Clave de API de Gemini** (Google AI Studio) | La IA en tiempo real | Nivel gratuito con límites; después, pago por uso |
| iPad con **Safari** + Apple Pencil | Usar la app | — |

### ¿Basta con GitHub Pages?
**Sí, para uso personal.** GitHub Pages solo sirve archivos estáticos (no tiene servidor), así que:

- **v1 (solo tú):** pegas tu clave de Gemini **una vez** en la configuración de la app y se guarda
  **solo en tu iPad** (almacenamiento local). No se sube a GitHub. Es suficiente si nadie más usa tu iPad.
- **Más adelante (si la compartes con otros):** un mini-servidor gratuito (p. ej. Cloudflare Workers)
  que entrega **tokens temporales** de Gemini, para que la clave real nunca esté en el navegador.

⚠️ **Nunca** pongas la clave dentro del código ni la subas al repositorio.

---

## 4. Tecnologías

| Pieza | Elección | Por qué |
|---|---|---|
| Lenguaje | **TypeScript** | Detecta errores antes de ejecutar |
| Herramienta de construcción | **Vite** | Rápida, simple, buen soporte PWA |
| Interfaz | TypeScript sin framework (o React si crece) | La pizarra es un `<canvas>`; no hace falta más |
| Dibujo | **Canvas 2D** + **Pointer Events** | Presión, inclinación y distinguir lápiz de dedo |
| Trazos bonitos | **perfect-freehand** | Convierte puntos y presión en trazos suaves con grosor variable |
| Fórmulas | **KaTeX** | Escribir LaTeX bonito cuando haga falta |
| Letra "a mano" de la IA | Fuente manuscrita (p. ej. *Caveat*), revelada con animación | Que parezca escrita a mano |
| Guardado | **IndexedDB** (en el iPad) | Guardar pizarras sin servidor |
| Instalable | **PWA** (`vite-plugin-pwa`) | Ícono en la pantalla de inicio, pantalla completa |
| IA en tiempo real | **Gemini Live API** (SDK `@google/genai`) | Voz bidireccional + imágenes + llamadas a funciones |
| Audio | **Web Audio API** | Micrófono → PCM 16 kHz; respuesta de la IA → altavoz |

> Los nombres de los modelos Live de Gemini cambian seguido. Usa el modelo Live más reciente
> que aparezca en la documentación oficial y guárdalo en **un solo lugar** de la configuración.

---

## 5. Funciones de la pizarra (v1)

**Imprescindibles**
- Lápiz con presión, varios colores y grosores
- Resaltador (semitransparente)
- Borrador (por trazo completo)
- Deshacer / rehacer
- **El lápiz dibuja y los dedos mueven**: arrastrar con un dedo, zoom con dos (evita marcas de la palma)
- Lienzo grande o infinito, con fondo liso, cuadriculado o de rayas
- Varias pizarras guardadas, con nombre y fecha
- Exportar a imagen (PNG)

**Después**
- Lazo para seleccionar, mover o cambiar de tamaño
- Formas rectas asistidas (mantener el trazo → línea recta)
- Insertar imagen o captura de un ejercicio

**Botón IA**
- 📞 Llamar / colgar
- Indicador de "escuchando / hablando"
- Silenciar micrófono
- 🧹 "Borrar trazos de la IA" (los trazos de la IA quedan marcados aparte de los tuyos)

---

## 6. Cómo funciona la llamada con la IA

```
 Tú (voz) ──────────► ┌──────────────┐
 Pizarra (imagen) ──► │ Gemini Live  │ ──► Voz de respuesta ──► altavoz
 Mapa de trazos ────► │              │ ──► Llamadas a funciones ──► la app dibuja
                      └──────────────┘
```

1. Pulsas **Llamar** → la app abre una sesión Live con Gemini.
2. La app envía en continuo tu **voz** y, cuando la pizarra cambia (máx. ~1 vez por segundo),
   una **imagen** de la parte visible de la pizarra.
3. Junto con la imagen, un **mapa de texto** con tus bloques de escritura:
   ```
   bloque 1: x 80–520, y 100–160   (escrito hace 40 s)
   bloque 2: x 80–610, y 180–240   (escrito hace 12 s)
   ```
   La app agrupa los trazos cercanos en el espacio y en el tiempo para formar "renglones" o "pasos".
   Así la IA **sabe dónde está cada cosa** y no tiene que adivinar coordenadas mirando la foto.
4. La IA responde hablando y, cuando quiere marcar o dibujar algo, **llama a funciones**.
5. La app ejecuta esas funciones con animación mientras la IA sigue hablando.

### Instrucciones de sistema para la IA (resumen)
- Eres un tutor paciente. **No resuelvas el ejercicio por el estudiante.** Guíalo, haz preguntas
  y señala el error en vez de darlo arreglado.
- Usa la pizarra como un tutor humano: marca, tacha y dibuja cuando ayude a entender.
- Usa colores distintos a los del estudiante (p. ej. rojo para errores, verde para aciertos).
- No tapes lo que escribió el estudiante; escribe en espacios libres.

---

## 7. Funciones que la IA puede llamar

**Mapa de bloques** (`src/ai/blocks.ts`): la app agrupa la escritura en bloques (términos, números,
fracciones, con sus exponentes) y los numera en orden de lectura con etiquetas moradas que **solo ve la
IA** en su imagen. Para señalar escritura, la IA usa esos números: la marca queda exacta.

Coordenadas (para dibujos libres): las de la imagen más reciente, de 0 a 1000, en orden `[y, x]`
(la convención nativa de Gemini). Declaradas en `src/ai/tools.ts`; las dibuja `src/ai/painter.ts`.
Son *NON_BLOCKING*: la IA sigue hablando mientras se dibujan, y la respuesta va con `SILENT`.
Todas aceptan `puntero: true` (trazo láser temporal, para recalcar algo ya marcado).

| Función | Qué hace | Estado |
|---|---|---|
| `marcar(estilo, bloques \| caja, color)` | Encierra, subraya, tacha, equis, recuadro o resalta. Con caja, la app **la ajusta a la tinta** | Hecha |
| `flecha(hacia_bloque \| hasta, desde, color)` | Flecha a mano, cuerpo un poco curvo y punta en "V" | Hecha |
| `dibujar(trazos, color, grosor)` | **El lápiz libre**: diagramas, ejes, curvas, vectores | Hecha |
| `borrar_mis_marcas()` | Borra los trazos de la IA (también hay un botón "Marcas IA") | Hecha (Fase 5) |
| `escribir(texto, cerca_de_bloque, lado \| posicion, tamano, color)` | Texto con letra manuscrita (Caveat + opentype.js), revelado de izquierda a derecha | Hecha |
| `escribir_formula(latex, …mismos)` | Fórmula con MathJax (se carga aparte, 570 KB) convertida a contornos | Hecha |

Sin posición, la app busca **espacio libre** (debajo de lo escrito) sin tapar nada. Los textos se guardan como
trazos con `glyphs` (contornos SVG), así se borran, deshacen y exportan como cualquier trazo.

**Figuras perfectas** (`src/board/shapes.ts`): si dejas el lápiz quieto ~0,5 s al final de un trazo grande,
se reconoce línea, círculo, elipse, triángulo, rectángulo o polígono y se reemplaza por la figura limpia.

**Humanización** (lo hace la app, no la IA): suavizar los puntos, añadir temblor leve, variar la presión
y animar a ~velocidad de mano.

---

## 8. Estructura del código

```
Nottecode/
├─ index.html
├─ vite.config.ts            # PWA, base para GitHub Pages
├─ src/
│  ├─ main.ts                # Arranque
│  ├─ board/
│  │  ├─ model.ts            # Trazos, capas (estudiante / IA), deshacer/rehacer
│  │  ├─ input.ts            # Pointer Events: lápiz vs. dedo, presión
│  │  ├─ render.ts           # Dibujo en canvas (perfect-freehand)
│  │  ├─ viewport.ts         # Zoom y desplazamiento
│  │  └─ grouping.ts         # Agrupa trazos en "bloques"
│  ├─ ui/
│  │  ├─ toolbar.ts          # Herramientas, colores, grosores
│  │  └─ callButton.ts       # Botón de llamada y estado
│  ├─ storage/
│  │  └─ db.ts               # IndexedDB: guardar y abrir pizarras
│  └─ ai/
│     ├─ session.ts          # Conexión Gemini Live
│     ├─ audio.ts            # Micrófono y reproducción
│     ├─ context.ts          # Imagen de la pizarra + mapa de bloques
│     ├─ tools.ts            # Declaración de las funciones (sección 7)
│     ├─ painter.ts          # Ejecuta las funciones con humanización y animación
│     └─ prompt.ts           # Instrucciones de sistema del tutor
└─ MANUAL.md
```

---

## 9. Plan por fases

Cada fase termina en algo que **puedes probar en el iPad**.

| Fase | Qué se hace | Lista cuando… |
|---|---|---|
| **0. Preparación** | Instalar Node, Git, VS Code; crear el repositorio; proyecto Vite; publicar en GitHub Pages | Abres una página "Hola" desde el iPad |
| **1. Pizarra básica** | Lápiz con presión, colores, borrador, deshacer, zoom con dedos | Puedes resolver un ejercicio cómodo con el Pencil |
| **2. Guardar e instalar** | IndexedDB, lista de pizarras, PWA, exportar PNG | Cierras la app, la abres y tu pizarra sigue ahí |
| **3. Llamada de voz** | Gemini Live solo con voz (sin ver ni dibujar) | Conversas con la IA desde la app |
| **4. La IA ve** | Enviar imagen + mapa de bloques | La IA te dice "en el segundo paso te equivocaste en el signo" |
| **5. La IA dibuja** | Funciones de la sección 7 + humanización | La IA encierra tu error mientras te lo explica |
| **6. Pulido** | Ajustar instrucciones del tutor, colores, velocidad, latencia, costos | Lo usas para estudiar de verdad |

---

## 10. Probar en el iPad

- El micrófono **solo funciona con HTTPS**. GitHub Pages ya lo tiene.
- Para probar mientras programas: servidor de Vite con HTTPS en la red local
  (`@vitejs/plugin-basic-ssl`) y abrir `https://<IP-de-tu-PC>:5173` en el iPad, con los dos en la misma Wi-Fi.
- Instalar: Safari → Compartir → **Agregar a pantalla de inicio**.

---

## 11. Riesgos conocidos

| Riesgo | Plan |
|---|---|
| La IA apunta mal | Mapa de bloques + función `marcar_bloque` + `espacio_libre` |
| Dibujos complejos deformes | Empezar con marcas y diagramas simples; mejorar con ejemplos en las instrucciones |
| Latencia | Enviar imágenes solo cuando la pizarra cambie, en baja resolución (p. ej. 768 px) |
| Costo | Medir minutos de uso; colgar automáticamente tras un rato de silencio |
| Cambios en la API de Gemini | Toda la conexión aislada en `src/ai/session.ts` |
| Clave expuesta | Clave solo local en v1; tokens temporales si la compartes |

---

## 12. Glosario rápido

- **PWA:** página web que se instala como app.
- **Function calling:** la IA pide ejecutar una función de tu app con ciertos datos.
- **Gemini Live API:** conexión permanente con Gemini para voz e imágenes en tiempo real.
- **Canvas:** el "papel" de la página donde se dibuja.
- **Pointer Events:** eventos del navegador que dicen si tocó el lápiz o el dedo, y con cuánta presión.
- **IndexedDB:** base de datos dentro del navegador.
