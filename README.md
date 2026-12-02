# Water Ripples — TypeScript

A small, framework-agnostic WebGL water-surface effect, rebuilt from the simulation used in the original 2015 [iwak](https://github.com/txufiknr/iwak) project.

The library keeps the original height-field simulation and refraction shader, while replacing the jQuery plugin and jQuery Simulate event synthesis with a typed DOM API. It has **zero runtime dependencies** and can be used from Vue, Svelte, React, or plain TypeScript.

## Development demo

Requirements: Node.js 22.12+.

\`\`\`bash
npm install
npm run dev
\`\`\`

Open the local URL printed by Vite. The demo includes pointer interaction, a manual splash button, and the old-style ambient drag path.

## Install from this branch

\`\`\`bash
npm install github:txufiknr/iwak#feat/standalone-typescript-ripples
\`\`\`

The Git dependency runs its \`prepare\` build and exposes the package as \`@txufiknr/water-ripples\`. Once published, the same package can be installed by its npm name.

## Quick start

The effect reads a single raster \`url(...)\` from the target element's computed \`background-image\`. It temporarily hides that CSS background and renders the image through WebGL on an overlay canvas.

\`\`\`ts
import { WaterRipples } from "@txufiknr/water-ripples";

const element = document.querySelector<HTMLElement>(".hero")!;

const ripples = new WaterRipples(element, {
  resolution: 512,
  dropRadius: 20,
  perturbance: 0.04,
  interactive: true,
  autoRipples: false,
});

await ripples.ready;

// Optional manual impulse, measured in element-local CSS pixels.
ripples.drop(160, 120, 28, 0.16);

// In your component cleanup:
ripples.destroy();
\`\`\`

Example CSS:

\`\`\`css
.hero {
  min-height: 420px;
  background: url("/images/water.jpg") center / cover no-repeat;
}
\`\`\`

You can also pass \`imageUrl\` explicitly when the target does not already have a background image.

## API

| API | Description |
| --- | --- |
| \`new WaterRipples(element, options)\` | Creates an instance and begins loading the background image. |
| \`instance.ready\` | Promise that resolves when the image and WebGL resources are ready. |
| \`instance.drop(x, y, radius?, strength?)\` | Injects a ripple at element-local CSS pixel coordinates. |
| \`instance.pause()\` / \`instance.play()\` | Pauses or resumes simulation and ambient movement. |
| \`instance.hide()\` / \`instance.show()\` | Temporarily hides or restores the canvas effect. |
| \`instance.updateSize()\` | Manually refreshes the canvas dimensions. ResizeObserver handles normal resizing automatically. |
| \`instance.setOptions(options)\` | Updates runtime-safe settings without recreating the instance. |
| \`instance.destroy()\` | Removes listeners, timers, WebGL resources, canvas, and temporary styles. |

## Options

| Option | Default | Description |
| --- | ---: | --- |
| \`resolution\` | \`512\` | Square simulation texture resolution. Higher values increase detail and GPU cost. |
| \`dropRadius\` | \`20\` | Pointer ripple radius in CSS pixels. |
| \`perturbance\` | \`0.04\` | Strength of background refraction. |
| \`interactive\` | \`true\` | Enable Pointer Events for movement and press. |
| \`imageUrl\` | — | Explicit image URL; otherwise extracted from CSS \`background-image\`. |
| \`crossOrigin\` | \`""\` | Image CORS mode. Use \`null\` to leave the attribute unset. |
| \`maxPixelRatio\` | \`2\` | Caps the visible canvas device-pixel ratio. |
| \`autoRipples\` | \`false\` | Enables autonomous, randomized drag paths. |

### Ambient / randomized movement

The original iwak page used jQuery Simulate to begin a drag at the pool center and move along randomized paths. The TypeScript version preserves that visual idea by scheduling direct simulation drops; it does not dispatch synthetic mouse events.

\`\`\`ts
const ripples = new WaterRipples(element, {
  autoRipples: {
    interval: 900,
    stepDistance: 300,
    stepDelay: 1000,
    radius: 20,
    strength: 0.01,
    initialDrop: true,
  },
});
\`\`\`

Set \`autoRipples: false\` to disable ambient movement. It is disabled by default so the library does not autonomously animate a surface unless requested.

## Framework integration

The library only needs an \`HTMLElement\`. Keep the instance in a component-local variable/ref and destroy it when the element unmounts.

### React

\`\`\`tsx
import { useEffect, useRef } from "react";
import { WaterRipples } from "@txufiknr/water-ripples";

export function WaterHero() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const ripples = new WaterRipples(host.current, { autoRipples: true });
    void ripples.ready.catch(console.error);
    return () => ripples.destroy();
  }, []);

  return <div ref={host} className="water-hero" />;
}
\`\`\`

### Vue

\`\`\`vue
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import { WaterRipples } from "@txufiknr/water-ripples";

const host = ref<HTMLElement | null>(null);
let ripples: WaterRipples | undefined;

onMounted(() => {
  if (!host.value) return;
  ripples = new WaterRipples(host.value, { autoRipples: true });
  void ripples.ready.catch(console.error);
});

onBeforeUnmount(() => ripples?.destroy());
</script>

<template>
  <div ref="host" class="water-hero" />
</template>
\`\`\`

### Svelte

\`\`\`svelte
<script lang="ts">
  import { onMount } from "svelte";
  import { WaterRipples } from "@txufiknr/water-ripples";

  let host: HTMLDivElement;

  onMount(() => {
    const ripples = new WaterRipples(host, { autoRipples: true });
    void ripples.ready.catch(console.error);
    return () => ripples.destroy();
  });
</script>

<div bind:this={host} class="water-hero"></div>
\`\`\`

## Browser and image requirements

- Requires WebGL 1.0, \`OES_texture_float\`, and \`OES_texture_float_linear\`. The implementation fails with a descriptive error if the required GPU capabilities are unavailable.
- Use a single image layer in \`background-image\`. CSS \`background-size: cover\`, \`contain\`, pixel dimensions, and percentage positions are supported.
- Cross-origin images must return appropriate CORS headers. The default image mode is anonymous.
- Use an element with a measurable width and height. The canvas resizes automatically via ResizeObserver.
- In SSR applications, construct the instance inside a client-only lifecycle hook. Importing the module itself does not access browser globals.

## Implementation notes

- The original ping-pong floating-point height textures and two-pass wave/normal updates are retained.
- The old mousemove and mousedown strengths remain \`0.01\` and \`0.14\`; pointer presses use a 1.5× radius.
- The old page's \`512\` resolution, \`20px\` drop radius, and \`0.04\` perturbance are the defaults.
- No jQuery, simulated DOM events, framework adapters, or runtime packages are required.
- The legacy root \`index.html\` and its original assets are left untouched on this branch.

## License and attribution

The water simulation and shader approach are adapted from [sirxemic/jquery.ripples](https://github.com/sirxemic/jquery.ripples), which is MIT-licensed. The TypeScript API and lifecycle implementation are a new framework-independent port.
