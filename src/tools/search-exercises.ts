/**
 * MCP tool: search_exercises
 * Uses /exercise/search/ endpoint for keyword queries (properly ranked results).
 * Falls back to /exerciseinfo/ with filter params when no keyword is provided.
 * Returns compact results to avoid bloating LLM context.
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { wgerClient } from '../client/wger-client';
import { SearchExercisesSchema, SearchExercisesInput } from '../schemas/tools';
import { ValidationError } from '../utils/errors';
import { logger } from '../utils/logger';

export const searchExercisesTool: Tool = {
  name: 'search_exercises',
  description:
    'Search for exercises. Use "query" for keyword search (e.g. "bench press", "squat"). Use muscle/equipment/category IDs for filter-based search. Returns compact list with exercise IDs, names, category, muscles, and equipment. Use get_exercise_details for full info on a specific exercise.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Keyword to search exercise names (e.g. "bench press", "squat")',
      },
      muscle: {
        type: 'number',
        description: 'Muscle group ID to filter by target muscle',
      },
      equipment: {
        type: 'number',
        description: 'Equipment ID to filter by required equipment',
      },
      category: {
        type: 'number',
        description: 'Category ID to filter by exercise type',
      },
      limit: {
        type: 'number',
        description: 'Number of results to return (default: 10, max: 20)',
        default: 10,
      },
      offset: {
        type: 'number',
        description: 'Number of results to skip for pagination (default: 0)',
        default: 0,
      },
    },
    required: [],
  },
};

interface SearchSuggestion {
  data: {
    base_id: number;
    name: string;
    category?: string;
  };
}

interface ExerciseInfoResult {
  id: number;
  translations?: Array<{ language: number; name: string }>;
  category?: { name: string };
  muscles?: Array<{ name_en?: string; name: string }>;
  muscles_secondary?: Array<{ name_en?: string; name: string }>;
  equipment?: Array<{ name: string }>;
}

export async function searchExercisesHandler(args: Record<string, unknown>) {
  logger.info('Searching exercises', { args });

  let validatedInput: SearchExercisesInput;
  try {
    validatedInput = SearchExercisesSchema.parse(args);
  } catch (error) {
    throw new ValidationError('Invalid search parameters.', error);
  }

  const limit = Math.min(validatedInput.limit || 10, 20);
  const offset = validatedInput.offset || 0;

  // Keyword query — use the dedicated search endpoint (properly ranked)
  if (validatedInput.query) {
    const response = await wgerClient.get<{ suggestions: SearchSuggestion[] }>(
      '/exercise/search/',
      {
        params: {
          term: validatedInput.query,
          language: 'english',
          format: 'json',
        },
      }
    );

    const suggestions = response.suggestions || [];

    // Deduplicate by base_id
    const seen = new Set<number>();
    const unique = suggestions.filter((s) => {
      if (seen.has(s.data.base_id)) return false;
      seen.add(s.data.base_id);
      return true;
    });

    const paginated = unique.slice(offset, offset + limit);

    const results = paginated.map((s) => ({
      id: s.data.base_id,
      name: s.data.name,
      category: s.data.category || null,
      muscles: [] as string[],
      muscles_secondary: [] as string[],
      equipment: [] as string[],
    }));

    logger.info(`Search found ${unique.length} unique results, returning ${results.length}`);
    return {
      count: unique.length,
      returned: results.length,
      has_more: offset + limit < unique.length,
      results,
    };
  }

  // No keyword — use exerciseinfo with filter params
  const params: Record<string, string | number> = {
    limit,
    offset,
    format: 'json',
  };
  if (validatedInput.muscle !== undefined) params['muscles'] = validatedInput.muscle;
  if (validatedInput.equipment !== undefined) params['equipment'] = validatedInput.equipment;
  if (validatedInput.category !== undefined) params['category'] = validatedInput.category;

  const response = await wgerClient.get<{
    count: number;
    next: string | null;
    results: ExerciseInfoResult[];
  }>('/exerciseinfo/', { params });

  const compact = (response.results || []).map((ex) => {
    const englishTranslation = ex.translations?.find((t) => t.language === 2);
    const translation = englishTranslation || ex.translations?.[0];
    return {
      id: ex.id,
      name: translation?.name || 'Unknown',
      category: ex.category?.name || null,
      muscles: ex.muscles?.map((m) => m.name_en || m.name) || [],
      muscles_secondary: ex.muscles_secondary?.map((m) => m.name_en || m.name) || [],
      equipment: ex.equipment?.map((e) => e.name) || [],
    };
  });

  logger.info(`Filter search found ${response.count} results, returning ${compact.length}`);
  return {
    count: response.count,
    returned: compact.length,
    has_more: !!response.next,
    results: compact,
  };
}
