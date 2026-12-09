import { Application } from "pixi.js";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CheckMenuItem, Menu, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu";
import { ACTIVITIES, FREQUENCIES, Pet, type Frequency } from "./pet";

const app = new Application();
await app.init({
  backgroundAlpha: 0,
  resizeTo: window,
  antialias: true,
  // Nitidez: dibuja a la densidad real de la pantalla y en píxeles enteros.
  resolution: window.devicePixelRatio || 1,
  autoDensity: true,
  roundPixels: true,
});
document.body.appendChild(app.canvas);

const pet = new Pet(() => ({ width: app.screen.width, height: app.screen.height }));
await pet.load();
app.stage.addChild(pet.view);
app.ticker.add((t) => pet.update(Math.min(t.deltaMS / 1000, 0.05)));
if (import.meta.env.DEV) (window as unknown as { pet: Pet }).pet = pet; // para probar desde la consola

// Click-through: la ventana cubre toda la pantalla, así que por defecto ignora
// el ratón (los clics pasan a lo que hay debajo). Cada 40 ms preguntamos a Rust
// dónde está el cursor y, si está sobre el conejo, la ventana vuelve a recibir
// eventos para poder hacer clic y arrastrarlo.
if (isTauri()) {
  const win = getCurrentWindow();
  let ignoring = true;
  await win.setIgnoreCursorEvents(true);

  setInterval(async () => {
    try {
      const [cx, cy] = await invoke<[number, number]>("cursor_position");
      const pos = await win.outerPosition();
      const sf = await win.scaleFactor();
      const over = pet.hitTest((cx - pos.x) / sf, (cy - pos.y) / sf);
      if (over === ignoring) {
        ignoring = !over;
        await win.setIgnoreCursorEvents(ignoring);
      }
    } catch (e) {
      console.error(e);
    }
  }, 40);
}

// Frecuencia de actividades al azar, guardada entre sesiones.
const FREQ_KEY = "spacebunny.frequency";
let frequency = (localStorage.getItem(FREQ_KEY) as Frequency) || "medium";
pet.setFrequency(frequency);

// Clic derecho sobre el conejo: menú para elegir una actividad al instante.
window.addEventListener("contextmenu", async (e) => {
  e.preventDefault(); // nunca el menú del navegador
  if (!isTauri() || !pet.hitTest(e.clientX, e.clientY)) return;
  const freqMenu = await Submenu.new({
    text: "Actividades al azar",
    items: await Promise.all(
      FREQUENCIES.map((f) =>
        CheckMenuItem.new({
          text: f.label,
          checked: f.id === frequency,
          action: () => {
            frequency = f.id;
            localStorage.setItem(FREQ_KEY, f.id);
            pet.setFrequency(f.id);
          },
        }),
      ),
    ),
  });
  const menu = await Menu.new({
    items: [
      ...ACTIVITIES.map((a) => ({
        text: a.id === "burrow" && pet.isHidden() ? "Salir de la madriguera" : a.label,
        action: () => pet.doActivity(a.id),
      })),
      await PredefinedMenuItem.new({ item: "Separator" }),
      freqMenu,
      await PredefinedMenuItem.new({ item: "Separator" }),
      { text: "Salir", action: () => invoke("quit") },
    ],
  });
  await menu.popup();
});
