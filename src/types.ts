export type CrossOriginMode = "" | "anonymous" | "use-credentials" | null;

export interface AutoRippleOptions {
  /** Delay between starting ambient drag paths, in milliseconds. */
  interval: number;
  /** Approximate distance between ripple impulses along an ambient path, in CSS pixels. */
  stepDistance: number;
  /** Delay between impulses along an ambient path, in milliseconds. */
  stepDelay: number;
  /** Radius used for ambient impulses, in CSS pixels. */
  radius: number;
  /** Strength used for ambient impulses. */
  strength: number;
  /** Reproduce the original simulated mousedown with one stronger impulse at the center. */
  initialDrop: boolean;
}

export interface WaterRipplesOptions {
  /** Resolution of the square fluid simulation texture. The original iwak effect used 512. */
  resolution?: number;
  /** Default impulse radius in CSS pixels. */
  dropRadius?: number;
  /** Background refraction strength. */
  perturbance?: number;
  /** Enable pointer movement and pointer press interaction. */
  interactive?: boolean;
  /** Explicit background image URL. When omitted, a url() is read from computed background-image. */
  imageUrl?: string | undefined;
  /** Image CORS mode. Use null to leave the crossOrigin attribute unset. */
  crossOrigin?: CrossOriginMode;
  /** Maximum device-pixel ratio used for the visible canvas. */
  maxPixelRatio?: number;
  /** Reproduce the old autonomous simulated-drag ripples. Disabled by default. */
  autoRipples?: boolean | Partial<AutoRippleOptions>;
}

export interface WaterRipplesRuntimeOptions {
  dropRadius?: number;
  perturbance?: number;
  interactive?: boolean;
  autoRipples?: boolean | Partial<AutoRippleOptions>;
}

export interface ResolvedWaterRipplesOptions {
  resolution: number;
  dropRadius: number;
  perturbance: number;
  interactive: boolean;
  imageUrl: string | undefined;
  crossOrigin: CrossOriginMode;
  maxPixelRatio: number;
  autoRipples: false | AutoRippleOptions;
}
