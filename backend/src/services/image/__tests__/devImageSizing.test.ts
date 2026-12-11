import { GoogleGenAI } from '@google/genai';
import { GeminiImageProviderAdapter } from '../adapters/GeminiImageProviderAdapter';
import { ImageGenerationService } from '../ImageGenerationService';
import { DEV_IMAGE_FORCED_SIZE, DEV_IMAGE_MODEL_IDS, type DevImageModel } from '../devImageModels';
import type { ImageProviderAdapter } from '../types';

jest.mock('@google/genai');
jest.mock('../../../utils/logger');

const png = Buffer.from('image').toString('base64');

function mockGemini() {
  const generateContent = jest.fn().mockResolvedValue({
    candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }],
  });
  (GoogleGenAI as jest.Mock).mockImplementation(() => ({ models: { generateContent } }));
  return generateContent;
}

describe('developer image model sizing', () => {
  const originalEnv = process.env;
  beforeEach(() => {
    process.env = { ...originalEnv, GOOGLE_API_KEY: 'test-key' };
  });
  afterEach(() => {
    process.env = originalEnv;
  });

  it('forces Nano Banana 2 Lite to 1K for both Anchor and Vision', async () => {
    const generateContent = mockGemini();
    for (const type of ['anchor', 'vision'] as const) {
      await new GeminiImageProviderAdapter().generate(
        { type, prompt: 'p', devImageModel: 'gemini-3.1-flash-lite-image' },
        1
      );
      expect(generateContent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          model: 'gemini-3.1-flash-lite-image',
          config: expect.objectContaining({ imageConfig: expect.objectContaining({ imageSize: '1K' }) }),
        })
      );
    }
  });

  it('leaves Nano Banana 3 without a forced size so its 1K–4K default is preserved', async () => {
    const generateContent = mockGemini();
    await new GeminiImageProviderAdapter().generate(
      { type: 'anchor', prompt: 'p', devImageModel: 'gemini-nano-banana-3', aspectRatio: '1:1' },
      1
    );
    const config = generateContent.mock.calls[0][0].config;
    expect(config.imageConfig).toEqual({ aspectRatio: '1:1' });
    expect(config.imageConfig).not.toHaveProperty('imageSize');
  });

  it('only forces sizes for allowlisted models that are declared in the forced-size map', () => {
    expect(Object.keys(DEV_IMAGE_FORCED_SIZE)).toEqual(['gemini-3.1-flash-lite-image']);
    for (const model of Object.keys(DEV_IMAGE_FORCED_SIZE) as DevImageModel[]) {
      expect(DEV_IMAGE_MODEL_IDS).toContain(model);
    }
  });

  it('reports the resolved model and latency on every successful generation', async () => {
    const generate = jest.fn().mockResolvedValue({ images: [], model: 'gpt-image-2.6-flare', estimatedCost: 0 });
    const service = new ImageGenerationService({
      geminiAdapter: { name: 'gemini', isAvailable: () => true, generate: jest.fn() } as ImageProviderAdapter,
      openAiAdapter: { name: 'openai', isAvailable: () => true, generate } as ImageProviderAdapter,
    });
    const result = await service.generate({ type: 'anchor', prompt: 'sigil', devImageModel: 'gpt-image-2.6-flare' });
    expect(result.model).toBe('gpt-image-2.6-flare');
    expect(typeof result.latencyMs).toBe('number');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });
});
