<p align="center"><img src="assets/logo.png" alt="Space Bunny Free" width="256"></p>

# SpaceBunny 🐰🚀

Mascota de escritorio: un conejo astronauta que vive encima de tus ventanas.
MVP hecho con **Tauri 2 + TypeScript + PixiJS** (enfoque inspirado en
[WindowPet](https://github.com/SeakMengs/WindowPet), MIT).

## Qué hace (MVP)

- Se queda quieto (respira / saluda de vez en cuando).
- Camina de un lado a otro de la pantalla y se da la vuelta en los bordes.
- Se puede **arrastrar** con el ratón; al soltarlo **cae** con gravedad y, si
  cae de alto, se queda tirado un momento.
- **Clic** sobre él: celebra.
- La ventana es transparente, siempre encima y deja pasar los clics a lo que hay
  debajo, salvo cuando el cursor está sobre el conejo.
- **Actividades**: saltar, disparar el láser, subir una escalera (que aparece y
  desaparece), volar con el jetpack, agacharse, caminar agachado, celebrar y
  esconderse en su madriguera (sale solo al rato, o con un clic).
  Las hace al azar según la frecuencia elegida (Nunca / Baja / Media / Alta).
- **Clic derecho** sobre el conejo: menú para elegir una actividad al instante,
  cambiar la frecuencia de actividades al azar o salir.
- Para cerrarlo: clic derecho → **Salir**, o el icono de la bandeja del sistema.

## Requisitos (Windows)

- [Node.js](https://nodejs.org/) LTS
- [Rust](https://rustup.rs/) (toolchain `stable-x86_64-pc-windows-msvc`)
- Visual Studio Build Tools con "Desarrollo para el escritorio con C++"
- WebView2 (ya viene con Windows 11)

## Uso

```powershell
npm install
npm run tauri dev      # modo desarrollo con recarga
npm run tauri build    # ejecutable + instalador en src-tauri/target/release
```

## Sprites

`assets/spritesheet.webp` es la hoja original. `npm run sprites` la recorta en
frames con fondo transparente en `public/sprites/` (más `manifest.json`).
El icono de la app sale del logo: `npx tauri icon assets/logo.png`.
El orden de las animaciones está en `LAYOUT` dentro de `tools/slice-sprites.mjs`.
`assets/burrow.png` (madriguera) se recorta con `tools/slice-burrow.mjs`, que
alinea los frames para que el cráter quede quieto.

## Estructura

- `src/pet.ts`: máquina de estados del conejo (idle, walk, drag, fall, land, react).
- `src/main.ts`: arranca PixiJS y gestiona el click-through.
- `src-tauri/src/lib.rs`: ventana a pantalla completa del área de trabajo, bandeja
  del sistema y el comando `cursor_position`.
