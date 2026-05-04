/**
 * MCP tool for adding exercises to workout routines
 * Fix: queries existing slots before creating a new one to get the correct order,
 * preventing all slots from being created with order=1.
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { wgerClient } from '../client/wger-client';
import { authManager } from '../client/auth';
import { AddExerciseToRoutineSchema, AddExerciseToRoutineInput } from '../schemas/tools';
import { SlotEntry, Day } from '../types/wger';
import { AuthenticationError, ValidationError } from '../utils/errors';
import { logger } from '../utils/logger';
import {
  SlotEntrySchema,
  DaySchema,
  SlotSchema,
  SetsConfigSchema,
  RepetitionsConfigSchema,
  WeightConfigSchema,
} from '../schemas/api';

export const addExerciseToRoutineTool: Tool = {
  name: 'add_exercise_to_routine',
  description:
    'Add an exercise to an existing workout routine with specified sets, reps, weight, and order. Automatically creates a day and slot if needed. Returns the created slot entry details.',
  inputSchema: {
    type: 'object',
    properties: {
      routineId: {
        type: 'number',
        description: 'ID of the routine to add the exercise to',
      },
      exerciseId: {
        type: 'number',
        description: 'ID of the exercise to add',
      },
      sets: {
        type: 'number',
        description: 'Number of sets to perform (1-10)',
        minimum: 1,
        maximum: 10,
      },
      reps: {
        type: 'number',
        description: 'Number of repetitions per set (1-100)',
        minimum: 1,
        maximum: 100,
      },
      weight: {
        type: 'number',
        description: 'Optional weight in kilograms (must be non-negative)',
        minimum: 0,
      },
      dayName: {
        type: 'string',
        description:
          'Optional name for the day (e.g., "Day 1", "Chest Day"). Creates new day if not found.',
      },
      comment: {
        type: 'string',
        description: 'Optional notes or comments for this exercise (max 100 characters)',
        maxLength: 100,
      },
    },
    required: ['routineId', 'exerciseId', 'sets', 'reps'],
  },
};

export async function addExerciseToRoutineHandler(
  args: Record<string, unknown>
): Promise<SlotEntry & { setsConfigId?: number; repsConfigId?: number; weightConfigId?: number }> {
  logger.info('Executing add_exercise_to_routine tool');

  if (!authManager.hasCredentials()) {
    throw new AuthenticationError('Authentication required to add exercises.');
  }

  let validatedInput: AddExerciseToRoutineInput;
  try {
    validatedInput = AddExerciseToRoutineSchema.parse(args);
  } catch (error) {
    throw new ValidationError('Invalid input for add_exercise_to_routine', error);
  }

  const { routineId, exerciseId, sets, reps, weight, dayName, comment } = validatedInput;

  try {
    await authManager.getToken();

    // Step 1: Find or create a day
    const dayNameToUse = dayName || 'Workout Day';
    let day: Day;

    const daysResponse = await wgerClient.get<{ results: unknown[] }>('/day/', {
      params: { routine: routineId },
    });
    const existingDays = daysResponse.results
      .map((d) => DaySchema.parse(d))
      .filter((d) => d.routine === routineId);
    const existingDay = existingDays.find((d) => d.name === dayNameToUse);

    if (existingDay) {
      day = existingDay;
      logger.debug(`Using existing day: ${day.id}`);
    } else {
      const dayResponse = await wgerClient.post<unknown>('/day/', {
        routine: routineId,
        type: 'custom',
        name: dayNameToUse,
        is_rest: false,
        order: existingDays.length + 1,
      });
      day = DaySchema.parse(dayResponse);
      logger.debug(`Created new day: ${day.id}`);
    }

    // Step 2: Query existing slots to determine correct order
    // Fix: always append, never hardcode order=1
    const slotsResponse = await wgerClient.get<{ results: unknown[] }>('/slot/', {
      params: { day: day.id },
    });
    const existingSlots = slotsResponse.results || [];
    const slotOrder = existingSlots.length + 1;

    // Step 3: Create a slot at the correct order
    const slotResponse = await wgerClient.post<unknown>('/slot/', {
      day: day.id,
      order: slotOrder,
    });
    const slot = SlotSchema.parse(slotResponse);
    logger.debug(`Created slot: ${slot.id} at order ${slotOrder}`);

    // Step 4: Create slot entry
    const slotEntryResponse = await wgerClient.post<unknown>('/slot-entry/', {
      slot: slot.id,
      exercise: exerciseId,
      order: 1,
      comment: comment || '',
    });
    const slotEntry = SlotEntrySchema.parse(slotEntryResponse);
    logger.debug(`Created slot entry: ${slotEntry.id}`);

    // Step 5: Create sets config
    const setsConfigResponse = await wgerClient.post<unknown>('/sets-config/', {
      slot_entry: slotEntry.id,
      iteration: 1,
      value: sets,
    });
    const setsConfig = SetsConfigSchema.parse(setsConfigResponse);

    // Step 6: Create reps config
    const repsConfigResponse = await wgerClient.post<unknown>('/repetitions-config/', {
      slot_entry: slotEntry.id,
      iteration: 1,
      value: reps,
    });
    const repsConfig = RepetitionsConfigSchema.parse(repsConfigResponse);

    // Step 7: Create weight config (if provided)
    let weightConfig: ReturnType<typeof WeightConfigSchema.parse> | undefined;
    if (weight !== undefined) {
      const weightConfigResponse = await wgerClient.post<unknown>('/weight-config/', {
        slot_entry: slotEntry.id,
        iteration: 1,
        value: weight.toString(),
      });
      weightConfig = WeightConfigSchema.parse(weightConfigResponse);
    }

    logger.info('Successfully added exercise to routine', {
      slotEntryId: slotEntry.id,
      exerciseId,
      sets,
      reps,
      weight,
    });

    return {
      ...slotEntry,
      setsConfigId: setsConfig.id,
      repsConfigId: repsConfig.id,
      weightConfigId: weightConfig?.id,
    };
  } catch (error) {
    logger.error('Failed to add exercise to routine', error instanceof Error ? error : undefined);
    throw error;
  }
}
