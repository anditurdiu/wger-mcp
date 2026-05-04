/**
 * MCP tool for updating exercise configuration in a routine
 * Fix: uses .find() by slot_entry ID instead of [0] to avoid returning
 * the wrong config when the API returns results for multiple slot entries.
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { wgerClient } from '../client/wger-client';
import { authManager } from '../client/auth';
import { z } from 'zod';
import { SetsConfig, RepetitionsConfig, WeightConfig } from '../types/wger';
import { AuthenticationError } from '../utils/errors';
import { logger } from '../utils/logger';

const UpdateExerciseSchema = z.object({
  slotEntryId: z.number().describe('ID of the slot entry (from get_routine_details entry.id)'),
  sets: z.number().optional().describe('New number of sets'),
  reps: z.number().optional().describe('New number of repetitions'),
  weight: z.number().optional().describe('New weight value'),
});

export const updateExerciseInRoutineTool: Tool = {
  name: 'update_exercise_in_routine',
  description:
    'Update the configuration (sets, reps, weight) for an exercise already in a routine.',
  inputSchema: {
    type: 'object',
    properties: {
      slotEntryId: {
        type: 'number',
        description: 'ID of the slot entry (from get_routine_details entry.id)',
      },
      sets: { type: 'number', description: 'Number of sets' },
      reps: { type: 'number', description: 'Number of reps' },
      weight: { type: 'number', description: 'Weight in kg' },
    },
    required: ['slotEntryId'],
  },
};

export async function updateExerciseInRoutineHandler(args: Record<string, unknown>): Promise<{
  success: boolean;
  updates: string[];
}> {
  if (!authManager.hasCredentials()) throw new AuthenticationError('Authentication required.');
  const input = UpdateExerciseSchema.parse(args);
  await authManager.getToken();

  const updates: string[] = [];

  // Fix: use .find() by slot_entry ID, not [0], to avoid wrong config when API
  // returns results that include configs from other slot entries.

  if (input.sets !== undefined) {
    // slot_entry filter is ignored by wger API — fetch all with high limit and filter client-side
    const res = await wgerClient.get<{ results: SetsConfig[] }>('/sets-config/', {
      params: { limit: 200 },
    });
    const existing = res.results.find((r) => r.slot_entry === input.slotEntryId);
    if (existing) {
      await wgerClient.patch(`/sets-config/${existing.id}/`, { value: input.sets });
      updates.push('sets (updated)');
    } else {
      await wgerClient.post('/sets-config/', {
        slot_entry: input.slotEntryId,
        iteration: 1,
        value: input.sets,
      });
      updates.push('sets (created)');
    }
  }

  if (input.reps !== undefined) {
    // slot_entry filter is ignored by wger API — fetch all with high limit and filter client-side
    const res = await wgerClient.get<{ results: RepetitionsConfig[] }>('/repetitions-config/', {
      params: { limit: 200 },
    });
    const existing = res.results.find((r) => r.slot_entry === input.slotEntryId);
    if (existing) {
      await wgerClient.patch(`/repetitions-config/${existing.id}/`, { value: input.reps });
      updates.push('reps (updated)');
    } else {
      await wgerClient.post('/repetitions-config/', {
        slot_entry: input.slotEntryId,
        iteration: 1,
        value: input.reps,
      });
      updates.push('reps (created)');
    }
  }

  if (input.weight !== undefined) {
    // slot_entry filter is ignored by wger API — fetch all with high limit and filter client-side
    const res = await wgerClient.get<{ results: WeightConfig[] }>('/weight-config/', {
      params: { limit: 200 },
    });
    const existing = res.results.find((r) => r.slot_entry === input.slotEntryId);
    if (existing) {
      await wgerClient.patch(`/weight-config/${existing.id}/`, {
        value: input.weight.toString(),
      });
      updates.push('weight (updated)');
    } else {
      await wgerClient.post('/weight-config/', {
        slot_entry: input.slotEntryId,
        iteration: 1,
        value: input.weight.toString(),
      });
      updates.push('weight (created)');
    }
  }

  logger.info(`Updated exercise ${input.slotEntryId}: ${updates.join(', ')}`);
  return { success: true, updates };
}
