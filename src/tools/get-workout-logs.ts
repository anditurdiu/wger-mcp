/**
 * MCP tool for fetching workout logs
 * Returns sessions (workout visits) and individual sets logged, including
 * reps/weight performed vs target. Used to review training history and
 * check progress.
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { wgerClient } from '../client/wger-client';
import { authManager } from '../client/auth';
import { AuthenticationError } from '../utils/errors';
import { logger } from '../utils/logger';

export const getWorkoutLogsTool: Tool = {
  name: 'get_workout_logs',
  description:
    "Fetch the user's workout logs showing actual sets performed. Returns sessions (workout visits) and the individual sets logged including exercise, reps performed vs target, and weight performed vs target. Use this to review training history, check progress, and inform programming decisions.",
  inputSchema: {
    type: 'object',
    properties: {
      date_from: {
        type: 'string',
        description: 'Show logs from this date inclusive, format YYYY-MM-DD. Omit for all-time.',
      },
      date_to: {
        type: 'string',
        description: 'Show logs up to this date inclusive, format YYYY-MM-DD. Omit for all-time.',
      },
      routine: {
        type: 'number',
        description: 'Filter by routine ID (optional)',
      },
      exercise: {
        type: 'number',
        description: 'Filter by exercise ID (optional)',
      },
    },
    required: [],
  },
};

interface SessionEntry {
  id: number;
  date: string;
  routine: number | null;
  impression: string | null;
  notes: string | null;
}

interface LogSet {
  exercise: number;
  reps_performed: number;
  reps_target: number | null;
  weight_performed: number;
  weight_target: number | null;
  exceeded_target: boolean;
}

interface GroupedSession {
  session: SessionEntry | { id: number };
  sets: LogSet[];
}

export async function getWorkoutLogsHandler(args: Record<string, unknown>): Promise<unknown> {
  logger.info('Fetching workout logs', { args });

  if (!authManager.hasCredentials()) {
    throw new AuthenticationError('Authentication required to view workout logs.');
  }
  await authManager.getToken();

  // Fetch sessions
  const sessionParams: Record<string, unknown> = { limit: 20, format: 'json' };
  if (args['routine']) sessionParams['routine'] = args['routine'];
  const sessionsResponse = await wgerClient.get<{ results: SessionEntry[] }>('/workoutsession/', {
    params: sessionParams,
  });

  // Fetch logs
  const logParams: Record<string, unknown> = { limit: 100, format: 'json', ordering: '-date' };
  if (args['routine']) logParams['routine'] = args['routine'];
  if (args['exercise']) logParams['exercise'] = args['exercise'];
  if (args['date_from']) logParams['date__gte'] = String(args['date_from']) + 'T00:00:00';
  if (args['date_to']) logParams['date__lte'] = String(args['date_to']) + 'T23:59:59';
  const logsResponse = await wgerClient.get<{
    count: number;
    results: {
      session: number;
      exercise: number;
      weight: string;
      weight_target: string | null;
      repetitions: string;
      repetitions_target: string | null;
    }[];
  }>('/workoutlog/', { params: logParams });

  // Build session lookup
  const sessionMap: Record<number, SessionEntry> = {};
  for (const s of sessionsResponse.results) {
    sessionMap[s.id] = {
      id: s.id,
      date: s.date,
      routine: s.routine,
      impression: s.impression,
      notes: s.notes || null,
    };
  }

  // Group logs by session
  const grouped: Record<number, GroupedSession> = {};
  for (const log of logsResponse.results) {
    const sessionId = log.session;
    if (!grouped[sessionId]) {
      grouped[sessionId] = {
        session: sessionMap[sessionId] || { id: sessionId },
        sets: [],
      };
    }
    const wPerformed = parseFloat(log.weight);
    const wTarget = log.weight_target != null ? parseFloat(log.weight_target) : null;
    const rPerformed = parseFloat(log.repetitions);
    const rTarget = log.repetitions_target != null ? parseFloat(log.repetitions_target) : null;
    grouped[sessionId].sets.push({
      exercise: log.exercise,
      reps_performed: rPerformed,
      reps_target: rTarget,
      weight_performed: wPerformed,
      weight_target: wTarget,
      exceeded_target:
        (wTarget != null && wPerformed > wTarget) || (rTarget != null && rPerformed > rTarget),
    });
  }

  const sessions = Object.values(grouped).sort((a, b) => {
    const aDate = 'date' in a.session ? (a.session as SessionEntry).date : '';
    const bDate = 'date' in b.session ? (b.session as SessionEntry).date : '';
    return bDate.localeCompare(aDate);
  });

  logger.info(`Returning ${sessions.length} sessions with ${logsResponse.results.length} log entries`);
  return {
    total_logs: logsResponse.count,
    returned: logsResponse.results.length,
    sessions,
  };
}
