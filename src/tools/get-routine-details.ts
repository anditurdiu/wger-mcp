/**
 * MCP tool for retrieving detailed routine information
 * Fix: uses .find(r => r.slot_entry === entry.id) instead of [0] when reading
 * sets/reps/weight configs, preventing wrong values when the API returns
 * configs belonging to other slot entries in the same response page.
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { wgerClient } from '../client/wger-client';
import { authManager } from '../client/auth';
import { z } from 'zod';
import {
  Routine,
  Day,
  Slot,
  SlotEntry,
  SetsConfig,
  RepetitionsConfig,
  WeightConfig,
} from '../types/wger';
import { AuthenticationError } from '../utils/errors';
import { logger } from '../utils/logger';

const GetRoutineDetailsSchema = z.object({
  routineId: z.number().describe('ID of the routine to fetch details for'),
});

export const getRoutineDetailsTool: Tool = {
  name: 'get_routine_details',
  description:
    'Fetch detailed information about a routine, including its days, slots, and exercises (slot entries). Useful for understanding the full schedule of a routine.',
  inputSchema: {
    type: 'object',
    properties: {
      routineId: {
        type: 'number',
        description: 'ID of the routine to fetch details for',
      },
    },
    required: ['routineId'],
  },
};

interface DetailedRoutine extends Routine {
  days: Array<
    Day & {
      slots: Array<
        Slot & {
          entries: Array<
            SlotEntry & {
              sets?: number;
              reps?: string;
              weight?: string;
            }
          >;
        }
      >;
    }
  >;
}

export async function getRoutineDetailsHandler(
  args: Record<string, unknown>
): Promise<DetailedRoutine> {
  logger.info('Executing get_routine_details tool');

  if (!authManager.hasCredentials()) {
    throw new AuthenticationError('Authentication required to view routine details.');
  }

  const { routineId } = GetRoutineDetailsSchema.parse(args);

  try {
    await authManager.getToken();

    // 1. Fetch Routine
    const routine = await wgerClient.get<Routine>(`/routine/${routineId}/`);

    // 2. Fetch Days
    const daysResponse = await wgerClient.get<{ results: Day[] }>('/day/', {
      params: { routine: routineId, limit: 100 },
    });
    const days = daysResponse.results
      .filter((d) => d.routine === routineId)
      .sort((a, b) => a.order - b.order);

    const populatedDays = await Promise.all(
      days.map(async (day) => {
        const slotsResponse = await wgerClient.get<{ results: Slot[] }>('/slot/', {
          params: { day: day.id, limit: 100 },
        });
        const slots = slotsResponse.results.sort((a, b) => a.order - b.order);

        const populatedSlots = await Promise.all(
          slots.map(async (slot) => {
            const entriesResponse = await wgerClient.get<{ results: SlotEntry[] }>('/slot-entry/', {
              params: { slot: slot.id, limit: 100 },
            });
            const entries = entriesResponse.results.sort((a, b) => a.order - b.order);

            const populatedEntries = await Promise.all(
              entries.map(async (entry) => {
                const [setsRes, repsRes, weightRes] = await Promise.all([
                  wgerClient.get<{ results: SetsConfig[] }>('/sets-config/', {
                    params: { slot_entry: entry.id },
                  }),
                  wgerClient.get<{ results: RepetitionsConfig[] }>('/repetitions-config/', {
                    params: { slot_entry: entry.id },
                  }),
                  wgerClient.get<{ results: WeightConfig[] }>('/weight-config/', {
                    params: { slot_entry: entry.id },
                  }),
                ]);

                // Fix: use .find() to match by slot_entry ID, not [0]
                return {
                  ...entry,
                  sets: setsRes.results.find((r) => r.slot_entry === entry.id)?.value,
                  reps: repsRes.results.find((r) => r.slot_entry === entry.id)?.value,
                  weight: weightRes.results.find((r) => r.slot_entry === entry.id)?.value,
                };
              })
            );

            return { ...slot, entries: populatedEntries };
          })
        );

        return { ...day, slots: populatedSlots };
      })
    );

    return { ...routine, days: populatedDays };
  } catch (error) {
    logger.error('Failed to get routine details', error instanceof Error ? error : undefined);
    throw error;
  }
}
