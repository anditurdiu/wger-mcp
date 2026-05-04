/**
 * MCP tool for creating workout routines
 * Uses direct axios to wger-nginx-1 (internal Docker network) with duration_weeks param
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import axios from 'axios';

/**
 * MCP tool definition for create_workout
 */
export const createWorkoutTool: Tool = {
  name: 'create_workout',
  description: 'Create a workout routine',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      duration_weeks: {
        type: 'number',
        description: 'Duration in weeks (min: 2, max: 16, default: 8)',
      },
    },
  },
};

export const createWorkoutHandler = async (args: Record<string, unknown>) => {
  const url = 'http://wger-nginx-1:80/api/v2/routine/';
  const now = new Date();
  const startDate = now.toISOString().split('T')[0];
  const weeks = Math.min(16, Math.max(2, (args.duration_weeks as number) || 8));
  const endDateObj = new Date(now.setDate(now.getDate() + weeks * 7));
  const endDate = endDateObj.toISOString().split('T')[0];

  try {
    const response = await axios.post(
      url,
      {
        name: args.name,
        description: 'Created via MCP',
        start: startDate,
        end: endDate,
      },
      {
        headers: {
          Authorization: 'Token ' + process.env.WGER_API_KEY,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
      }
    );
    return { content: [{ type: 'text', text: JSON.stringify(response.data) }] };
  } catch (e: unknown) {
    const err = e as { response?: { data: unknown }; message: string };
    const errorData = err.response ? JSON.stringify(err.response.data) : err.message;
    return { content: [{ type: 'text', text: 'ERROR: ' + errorData }] };
  }
};
