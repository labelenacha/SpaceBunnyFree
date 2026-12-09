import { Application } from "pixi.js";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Pet } from "./pet";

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
