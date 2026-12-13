import { create } from 'zustand';

/** Keep in sync with the backend's fixed developer comparison allowlist (DEV_IMAGE_MODEL_IDS). */
export const DEV_IMAGE_MODELS = [
  { id: 'gemini-3.1-flash-image', label: 'Nano Banana 2' },
  { id: 'gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite' },
  { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1' },
  { id: 'gemini-nano-banana-3', label: 'Nano Banana 3' },
  { id: 'gemini-3-pro-image', label: 'Nano Banana Pro' },
  { id: 'gpt-image-2.6-flare', label: 'GPT-Image 2.6 Flare' },
  { id: 'gpt-image-2.5-sunburst', label: 'OpenAI Sunburst' },
] as const;
export type DevImageModel = (typeof DEV_IMAGE_MODELS)[number]['id'];
export type DevImagePurpose = 'anchor' | 'vision';

/** Anchor comparisons offer the full allowlist. Vision keeps its original set plus Nano Banana 3. */
const VISION_DEV_IMAGE_MODEL_IDS: readonly DevImageModel[] = [
  'gemini-3.1-flash-image',
  'gemini-nano-banana-2.1',
  'gemini-3-pro-image',
  'gpt-image-2.6-flare',
  'gpt-image-2.5-sunburst',
  'gemini-nano-banana-3',
];
export const DEV_IMAGE_MODELS_BY_PURPOSE: Record<DevImagePurpose, ReadonlyArray<(typeof DEV_IMAGE_MODELS)[number]>> = {
  anchor: DEV_IMAGE_MODELS,
  vision: DEV_IMAGE_MODELS.filter(model => VISION_DEV_IMAGE_MODEL_IDS.includes(model.id)),
};

/** Session-only: comparisons never become a saved production preference. */
export const useDevImageModelStore = create<{
  anchor: DevImageModel | null;
  vision: DevImageModel | null;
  select: (purpose: DevImagePurpose, model: DevImageModel | null) => void;
}>((set) => ({ anchor: null, vision: null, select: (purpose, model) => set({ [purpose]: model }) }));

export function selectedDevImageModel(purpose: DevImagePurpose): DevImageModel | undefined {
  return __DEV__ ? useDevImageModelStore.getState()[purpose] ?? undefined : undefined;
}
