/**
 * MCP tool: get_exercise_details
 * Returns a compact, human-readable exercise object.
 * Picks the English translation (language=2), strips HTML from description.
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { wgerClient } from '../client/wger-client';
import { cache } from '../client/cache';
import { config } from '../config';
import { GetExerciseDetailsSchema, GetExerciseDetailsInput } from '../schemas/tools';
import { ValidationError, NotFoundError } from '../utils/errors';
import { logger } from '../utils/logger';

export const getExerciseDetailsTool: Tool = {
  name: 'get_exercise_details',
  description:
    'Get details for a specific exercise by ID. Returns name, description, muscles, equipment, category, and variations. Use search_exercises to find exercise IDs first.',
  inputSchema: {
    type: 'object',
    properties: {
      exerciseId: {
        type: 'number',
        description: 'The unique ID of the exercise to fetch details for',
      },
    },
    required: ['exerciseId'],
  },
};

interface ExerciseTranslation {
  language: number;
  name: string;
  description: string;
  notes?: Array<{ comment: string }>;
}

interface RawExercise {
  id: number;
  translations?: ExerciseTranslation[];
  category?: { name: string };
  muscles?: Array<{ name_en?: string; name: string }>;
  muscles_secondary?: Array<{ name_en?: string; name: string }>;
  equipment?: Array<{ name: string }>;
  variations?: unknown;
}

export async function getExerciseDetailsHandler(args: Record<string, unknown>) {
  logger.info('Fetching exercise details', { args });

  let validatedInput: GetExerciseDetailsInput;
  try {
    validatedInput = GetExerciseDetailsSchema.parse(args);
  } catch (error) {
    throw new ValidationError('Invalid exercise ID. Must be a positive integer.', error);
  }

  const { exerciseId } = validatedInput;
  const cacheKey = `exercise:${exerciseId}`;

  const cached = cache.get(cacheKey);
  if (cached) {
    logger.debug(`Returning cached exercise details for ID ${exerciseId}`);
    return cached;
  }

  let response: RawExercise;
  try {
    response = await wgerClient.get<RawExercise>(`/exerciseinfo/${exerciseId}/`);
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw new NotFoundError(`Exercise with ID ${exerciseId} not found.`);
    }
    throw error;
  }

  // Pick English translation (language=2), fall back to first available
  const englishTranslation = response.translations?.find((t) => t.language === 2);
  const translation = englishTranslation || response.translations?.[0];

  // Strip HTML tags from description
  const description = translation?.description
    ? translation.description.replace(/<[^>]*>/g, '').trim()
    : '';

  const compact = {
    id: response.id,
    name: translation?.name || `Exercise ${exerciseId}`,
    description,
    category: response.category?.name || null,
    muscles: response.muscles?.map((m) => m.name_en || m.name) || [],
    muscles_secondary: response.muscles_secondary?.map((m) => m.name_en || m.name) || [],
    equipment: response.equipment?.map((e) => e.name) || [],
    variations: response.variations || [],
    notes: translation?.notes?.map((n) => n.comment) || [],
  };

  cache.set(cacheKey, compact, config.cacheTtlExercise);
  logger.info(`Fetched details for exercise ${exerciseId}: ${compact.name}`);
  return compact;
}
