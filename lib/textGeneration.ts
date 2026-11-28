/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
/* tslint:disable */

import {
  FinishReason,
  GenerateContentConfig,
  GenerateContentParameters,
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  Part,
  SafetySetting,
} from '@google/genai';

const GEMINI_4_MODEL_RE = /^gemini-4(?:-|$)/i;

export const DEFAULT_GEMINI_TEXT_MODEL =
  (import.meta as any).env?.VITE_GEMINI_TEXT_MODEL || 'gemini-4-hydrogen';

export type Gemini4ThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH';

interface GenerateTextOptions {
  modelName?: string;
  prompt: string;
  videoUrl?: string;
  temperature?: number;
  thinkingLevel?: Gemini4ThinkingLevel;
  maxOutputTokens?: number;
  safetySettings?: SafetySetting[];
}

function buildGenerateContentConfig(
  model: string,
  options: Pick<
    GenerateTextOptions,
    'temperature' | 'thinkingLevel' | 'maxOutputTokens' | 'safetySettings'
  >,
): GenerateContentConfig {
  const {
    temperature,
    thinkingLevel = 'MEDIUM',
    maxOutputTokens = 16384,
    safetySettings,
  } = options;

  const config: Record<string, any> = {
    maxOutputTokens: Math.max(maxOutputTokens, 8192),
    ...(safetySettings ? {safetySettings} : {}),
  };

  if (GEMINI_4_MODEL_RE.test(model)) {
    delete config.temperature;
    delete config.topP;
    delete config.top_p;
    delete config.topK;
    delete config.top_k;
    const normalizedLevel = String(thinkingLevel).toUpperCase();
    config.thinkingConfig = {
      thinkingLevel: normalizedLevel === 'MINIMAL' ? 'LOW' : normalizedLevel,
    };
  } else {
    if (temperature !== undefined) {
      config.temperature = temperature;
    }
    config.topP = 0.95;
    config.topK = 40;
  }

  return config as GenerateContentConfig;
}

/**
 * Generate text content using the Gemini API, optionally including video data.
 *
 * @param options - Configuration options for the generation request.
 * @returns The response from the Gemini API.
 */
export async function generateText(
  options: GenerateTextOptions,
): Promise<string> {
  const {
    modelName = DEFAULT_GEMINI_TEXT_MODEL,
    prompt,
    videoUrl,
    temperature,
    thinkingLevel,
    maxOutputTokens,
    safetySettings,
  } = options;

  // Fix: Initialize GoogleGenAI with API_KEY from import.meta.env for Vite
  // Vite uses import.meta.env instead of process.env
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY || '';
  
  if (!apiKey) {
    throw new Error('VITE_GEMINI_API_KEY is not set. Please add it to your .env.local file.');
  }
  
  const ai = new GoogleGenAI({apiKey});

  const parts: Part[] = [{text: prompt}];

  if (videoUrl) {
    try {
      parts.push({
        fileData: {
          mimeType: 'video/mp4',
          fileUri: videoUrl,
        },
      });
    } catch (error) {
      console.error('Error processing video input:', error);
      throw new Error(`Failed to process video input from URL: ${videoUrl}`);
    }
  }

  try {
    // Fix: Refactored to pass parameters directly to generateContent
    // and use the recommended `contents` structure for single-turn requests.
    const response = await ai.models.generateContent({
      model: modelName,
      contents: {parts},
      config: buildGenerateContentConfig(modelName, {
        temperature,
        thinkingLevel,
        maxOutputTokens,
        safetySettings,
      }),
    });

    // Check for prompt blockage
    if (response.promptFeedback?.blockReason) {
      throw new Error(
        `Content generation failed: Prompt blocked (reason: ${response.promptFeedback.blockReason})`,
      );
    }

    // Check for response blockage
    if (!response.candidates || response.candidates.length === 0) {
      throw new Error('Content generation failed: No candidates returned.');
    }

    const firstCandidate = response.candidates[0];

    // Check for finish reasons other than STOP
    if (
      firstCandidate.finishReason &&
      firstCandidate.finishReason !== FinishReason.STOP
    ) {
      if (firstCandidate.finishReason === FinishReason.SAFETY) {
        throw new Error(
          'İçerik güvenlik nedeniyle engellendi. Lütfen farklı bir video deneyin.',
        );
      } else if (firstCandidate.finishReason === FinishReason.MAX_TOKENS) {
        // MAX_TOKENS hatası - kısmi yanıtı döndür
        console.warn('Token limiti aşıldı, kısmi yanıt döndürülüyor...');
        return response.text || ''; // Kısmi yanıt yine de dönebilir
      } else {
        throw new Error(
          `İçerik üretimi durdu: ${firstCandidate.finishReason}. Lütfen daha kısa bir video seçin.`,
        );
      }
    }

    return response.text || '';
  } catch (error) {
    console.error(
      'An error occurred during Gemini API call or response processing:',
      error,
    );
    throw error;
  }
}
