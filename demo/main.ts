import { WaterRipples } from "../src";

const surface = document.querySelector<HTMLElement>(".water");
const status = document.querySelector<HTMLElement>("#status");
const toggleAmbient = document.querySelector<HTMLButtonElement>("#toggle-ambient");
const makeDrop = document.querySelector<HTMLButtonElement>("#make-drop");

if (!surface || !status || !toggleAmbient || !makeDrop) {
  throw new Error("The water demo could not find its required elements.");
}

const ripples = new WaterRipples(surface, {
  resolution: 512,
  dropRadius: 20,
  perturbance: 0.04,
  interactive: true,
  autoRipples: {
    interval: 1_400,
    stepDistance: 260,
    stepDelay: 900,
    radius: 18,
    strength: 0.012,
  },
});

void ripples.ready.then(() => {
  status.textContent = "WebGL simulation ready · move or touch the water";
  toggleAmbient.disabled = false;
  makeDrop.disabled = false;
}).catch((error: unknown) => {
  status.textContent = error instanceof Error ? error.message : "Unable to start the water simulation.";
  status.classList.add("status--error");
});

let ambientEnabled = true;

toggleAmbient.addEventListener("click", () => {
  ambientEnabled = !ambientEnabled;
  ripples.setOptions({ autoRipples: ambientEnabled });
  toggleAmbient.textContent = ambientEnabled ? "Pause ambient ripples" : "Resume ambient ripples";
});

makeDrop.addEventListener("click", () => {
  ripples.drop(surface.clientWidth / 2, surface.clientHeight / 2, 34, 0.2);
});

window.addEventListener("pagehide", () => ripples.destroy(), { once: true });
