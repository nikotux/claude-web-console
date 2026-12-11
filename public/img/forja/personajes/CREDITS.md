# Créditos · Héroes de la Forja

Las 24 ilustraciones de esta carpeta son personajes originales de fantasía creados para la selección de héroes de La Forja. No reproducen diseños cinematográficos, personajes canónicos ni semejanzas de actores.

## Dirección de arte

Ilustración de personaje de cuerpo entero, pintada a mano con acabado de juego de cartas coleccionables prémium; proporciones semirrealistas de unas seis cabezas; pose frontal o tres cuartos frontal y mirada al espectador; luz de contorno cálida de forja; fondo realmente transparente; sin texto, logotipos ni marcas de agua.

Los niveles usan esta progresión visual:

- `novato` (NV1–2): ropa sencilla de viajero o trabajador y arma o herramienta básica.
- `veterano` (NV3–4): cuero, hierro funcional y arma mejorada.
- `leyenda` (NV5–7): equipo completo, ornamentado y distintivo del arquetipo.

## Fuentes reutilizadas

Se copiaron y reprocesaron diez ilustraciones aprobadas:

- `enano-leyenda.webp` ← `p-comunidad/jgarcia.webp`
- `elfo-novato.webp` ← `p-comunidad/rarboleda-novato.webp`
- `elfo-veterano.webp` ← `p-comunidad/rarboleda-veterano.webp`
- `elfo-leyenda.webp` ← `p-comunidad/rarboleda-leyenda.webp`
- `hobbit-veterano.webp` ← `p-comunidad/nikotux.webp`
- `mago-leyenda.webp` ← `p-comunidad/wizard.webp`
- `orco-minero-leyenda.webp` ← `p-heroes/orco-minero.webp`
- `uruk-leyenda.webp` ← `p-heroes/uruk-berserker.webp`
- `jinete-huargo-leyenda.webp` ← `p-heroes/jinete-huargo.webp`
- `chaman-leyenda.webp` ← `p-heroes/chaman-orco.webp`

## Variantes generadas por edición

Las otras catorce ilustraciones se produjeron con la herramienta integrada `imagegen` de OpenAI como ediciones de identidad preservada de su personaje correspondiente. Se mantuvieron rostro, cabello, cuerpo, pose, paleta y dirección de mirada, cambiando únicamente el nivel del equipo:

- `enano-novato.webp`, `enano-veterano.webp`
- `hobbit-novato.webp`, `hobbit-leyenda.webp`
- `mago-novato.webp`, `mago-veterano.webp`
- `orco-minero-novato.webp`, `orco-minero-veterano.webp`
- `uruk-novato.webp`, `uruk-veterano.webp`
- `jinete-huargo-novato.webp`, `jinete-huargo-veterano.webp`
- `chaman-novato.webp`, `chaman-veterano.webp`

Todas las variantes se revisaron visualmente para comprobar orientación, cuerpo y equipo completos, transparencia, continuidad de identidad y lectura clara del nivel.

## Procesamiento

Las 24 imágenes se procesaron de forma uniforme con Sharp cargado mediante `createRequire` desde `/home/nmosquera/claude-web-console/node_modules/sharp`:

- recorte por canal alfa;
- escalado proporcional y centrado en lienzo transparente de 768 × 768 px;
- margen aproximado del 4 % y base común de 31 px para apoyar los pies o patas sobre el mismo podio;
- WebP con alfa, `quality: 76`, `alphaQuality: 90` y `effort: 6`;
- peso individual máximo inferior a 140 KiB.

Para PEND-1235, los 24 artes se redimensionaron a 384 × 384 px (`quality: 82`, `alphaQuality: 90`, `effort: 6`) y se generaron auras WebP de 192 × 192 px desde los originales de 768 px, con un núcleo de contorno y un halo difuso pre-horneados en el color elemental de cada personaje.
