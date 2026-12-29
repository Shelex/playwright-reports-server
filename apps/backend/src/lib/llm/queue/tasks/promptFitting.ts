import { createProvider, llmService } from '../../index.js';
import type { FailureDetailsForPrompt } from '../../prompts/index.js';
import { fitPromptToBudget } from '../../prompts/index.js';
import type {
  LLMProviderConfig,
  PromptImage,
  PromptSegment,
  SegmentedPrompt,
} from '../../types/index.js';
import { readImageAttachment } from './reportEnrichment.js';

/** Provider connection used to measure a prompt against the model that will run it. */
export type PromptFitModel = Pick<
  LLMProviderConfig,
  'provider' | 'baseUrl' | 'apiKey' | 'model' | 'maxTokens' | 'contextWindow' | 'multimodalMode'
>;

export const OUTPUT_RESERVE_TOKENS_BY_TASK = {
  testAnalysis: 4000,
  reportSummary: 6000,
  projectSummary: 8000,
} as const;

const DEFAULT_OUTPUT_RESERVE_TOKENS = OUTPUT_RESERVE_TOKENS_BY_TASK.projectSummary;
export const SAFETY_MARGIN_TOKENS = 1000;

export const TASK_TEMPERATURE_DEFAULTS = {
  testAnalysis: 0.2,
  reportSummary: 0.3,
  projectSummary: 0.3,
} as const;

const NO_CONTEXT_CHAR_FALLBACK = 30_000;

export async function collectScreenshotImages(
  details: FailureDetailsForPrompt,
  reportId: string
): Promise<PromptImage[]> {
  const imageAtt = details.attachments?.find((a) => a.contentType?.startsWith('image/'));
  if (!imageAtt) return [];
  const img = await readImageAttachment(reportId, imageAtt);
  return img ? [img] : [];
}

function numberedList(items: string[]): string {
  return items.map((item, i) => `${i + 1}. ${item}`).join('\n');
}

export function attachScreenshotImages(
  builtPrompt: SegmentedPrompt,
  images: PromptImage[],
  logPrefix?: string
): void {
  if (images.length === 0) return;
  const failureIdx = builtPrompt.segments.findIndex((s) => s.id === 'current_failure');
  if (failureIdx < 0) return;
  const seg = builtPrompt.segments[failureIdx];
  const caption =
    images.length > 1
      ? `## Screenshots\nAttached image(s), in order:\n${numberedList(images.map((im) => im.source ?? 'screenshot'))}\n\n`
      : '';
  builtPrompt.segments[failureIdx] = {
    ...seg,
    content: `${caption}${seg.content}`,
    images,
  };
  if (logPrefix) {
    console.log(`${logPrefix}: attached ${images.length} screenshot(s) inline`);
  }
}

export function injectScreenshotDescription(
  builtPrompt: SegmentedPrompt,
  text: string,
  labels: string[] = []
): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const manifest =
    labels.length > 1 ? `Frames described below, in order:\n${numberedList(labels)}\n\n` : '';
  const segment: PromptSegment = {
    id: 'screenshot_description',
    role: 'user',
    stable: false,
    content: `## Screenshot Description\nText transcription of the failure screenshot(s) by a vision model (no raw image is included).\n\n${manifest}${trimmed}`,
  };
  const afterFailure = builtPrompt.segments.findIndex((s) => s.id === 'current_failure');
  if (afterFailure >= 0) {
    builtPrompt.segments.splice(afterFailure + 1, 0, segment);
    return;
  }
  const afterSnapshot = builtPrompt.segments.findIndex((s) => s.id === 'page_snapshot');
  if (afterSnapshot >= 0) builtPrompt.segments.splice(afterSnapshot + 1, 0, segment);
  else builtPrompt.segments.push(segment);
}

async function measurePrompt(
  prompt: SegmentedPrompt,
  model?: PromptFitModel
): Promise<{ window: number | null; tokens: number | null }> {
  if (!model) {
    return {
      window: await llmService.getContextWindow().catch(() => null),
      tokens: await llmService.countTokens(prompt).catch(() => null),
    };
  }
  const provider = createProvider({
    provider: model.provider,
    baseUrl: model.baseUrl,
    apiKey: model.apiKey,
    model: model.model,
    maxTokens: model.maxTokens,
    contextWindow: model.contextWindow,
    multimodalMode: model.multimodalMode,
    requestTimeoutMs: 5_000,
    maxRetries: 0,
    retryDelayMs: 0,
  });
  return {
    window: await provider.getContextWindow().catch(() => null),
    tokens: await provider.countTokens(prompt).catch(() => null),
  };
}

export async function fitToContextWindow(
  prompt: SegmentedPrompt,
  outputReserveTokens: number = DEFAULT_OUTPUT_RESERVE_TOKENS,
  model?: PromptFitModel
): Promise<{ prompt: SegmentedPrompt; log: string | null }> {
  const { window, tokens } = await measurePrompt(prompt, model);
  const totalChars = prompt.segments.reduce((sum, s) => sum + s.content.length, 0);

  if (!window) {
    const fit = fitPromptToBudget(prompt, NO_CONTEXT_CHAR_FALLBACK);
    if (fit.changes.length === 0) return { prompt: fit.prompt, log: null };
    return {
      prompt: fit.prompt,
      log: `[no context window detected; cap=${NO_CONTEXT_CHAR_FALLBACK} chars] ${fit.changes.join(', ')}`,
    };
  }

  const inputBudgetTokens = window - outputReserveTokens - SAFETY_MARGIN_TOKENS;
  if (inputBudgetTokens <= 0 || tokens === null || tokens <= inputBudgetTokens) {
    return { prompt, log: null };
  }

  const charsPerToken = totalChars / tokens;
  const charsBudget = Math.floor(inputBudgetTokens * charsPerToken);
  const fit = fitPromptToBudget(prompt, charsBudget);

  if (fit.changes.length === 0) return { prompt: fit.prompt, log: null };
  return {
    prompt: fit.prompt,
    log: `[over budget: ${tokens}>${inputBudgetTokens} tokens] ${fit.changes.join(', ')}`,
  };
}
