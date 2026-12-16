import { api, ApiError, authHeaders } from '@/lib/api';
import { apiUrl } from '@/lib/api-base';
import type { Build } from '@/features/builder/api/builds';
import type { ProposalDiff, ProposalSummary } from '@/features/builder/api/proposals';
import { readSSE } from '../lib/sse';

/** One event of a chat turn, as the server streams it. */
export type ChatEvent =
  | { type: 'turn_start'; thread_id: string; message_id: string; provider: string; model: string }
  | { type: 'text_delta'; text: string }
  /** The model has begun a tool call and is still writing it; `bytes` grows. */
  | { type: 'tool_pending'; step: number; index: number; name: string; title: string; bytes: number }
  /** The call is complete and about to run. `detail` says what it is about. */
  | {
      type: 'tool_call';
      id: string;
      name: string;
      title: string;
      detail?: string;
      step?: number;
      index?: number;
    }
  /** `summary` is the outcome in a few words; `focus` names the devices it concerned. */
  | {
      type: 'tool_result';
      id: string;
      name: string;
      ok: boolean;
      error?: string;
      summary?: string;
      duration_ms?: number;
      focus?: string[];
    }
  /**
   * With `auto_apply` the owner turned on auto-apply for the build and the
   * server found the proposal eligible; `auto_apply_reason` says why it was not.
   */
  | { type: 'proposal'; proposal: ProposalSummary; auto_apply?: boolean; auto_apply_reason?: string }
  /**
   * The proposal the model is still writing, as far as it got: the build with
   * the first `operations` applied. With `error` the last operation did not
   * fit, and the draft before it stays the latest good one.
   */
  | DraftEvent
  /** A message sent while the turn was running was taken into it; a new reply starts. */
  | { type: 'steer'; message_id: string; text: string }
  /** The assistant asks the user to choose; the turn ends after it. */
  | { type: 'question'; id: string; question: string; options: QuestionOption[]; multiple?: boolean }
  /** What one model call cost; `turn_tokens` counts input and output of the whole turn. */
  | {
      type: 'usage';
      step: number;
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      turn_tokens: number;
      limit: number;
    }
  | { type: 'notice'; text: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'done'; full?: boolean };

export type DraftEvent = {
  type: 'draft';
  step: number;
  index: number;
  operations: number;
  diff?: ProposalDiff;
  build?: Build;
  error?: string;
};

export type QuestionOption = { label: string; description?: string };

const EVENT_TYPES = new Set([
  'turn_start',
  'text_delta',
  'tool_pending',
  'tool_call',
  'tool_result',
  'proposal',
  'draft',
  'steer',
  'question',
  'usage',
  'notice',
  'error',
  'done',
]);

export type ThreadPart = {
  type: 'text' | 'notice' | 'tool_call' | 'tool_result' | 'proposal' | 'question';
  /** question: the question itself. */
  text?: string;
  id?: string;
  name?: string;
  title?: string;
  /** tool_call: what the call was about. */
  detail?: string;
  ok?: boolean;
  error?: string;
  /** tool_result: what came of it, and how long it took. */
  summary?: string;
  duration_ms?: number;
  proposal?: ProposalSummary;
  /** question: the choices, whether several may be picked, and whether a later message answered it. */
  options?: QuestionOption[];
  multiple?: boolean;
  answered?: boolean;
};

export type ThreadMessage = {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  parts: ThreadPart[];
  interrupted?: boolean;
  /** user: sent while the assistant was working, and taken into that turn. */
  steered?: boolean;
  /** assistant: what the model call that wrote this row cost. */
  usage?: { input: number; output: number; cache_read: number };
  created_at: string;
};

/** The stored conversation about one build. */
export type ThreadView = {
  thread_id: string | null;
  messages: ThreadMessage[];
  /** True when the conversation reached its length limit and must be cleared. */
  full: boolean;
  /** True while a turn on this build is still being worked on by the server. */
  running?: boolean;
};

/** A built-in guide the assistant follows for one kind of job. */
export type AssistantSkill = { name: string; title: string; description: string };

/** What the owner set for the assistant on one build. */
export type BuildAssistantSettings = {
  build_id: string;
  /** Standing rules for this build, added to the assistant's instructions. */
  rules: string;
  /** Apply an eligible chat proposal as soon as it arrives. */
  auto_apply: boolean;
  updated_at?: string;
};

export type BuildAssistantSettingsUpdate = { rules?: string; auto_apply?: boolean };

/** One thing an assistant, an MCP client or the owner did that concerns AI access. */
export type ActivityEntry = {
  id: string;
  type: string;
  created_at: string;
  payload: {
    tool?: string;
    ok?: boolean;
    duration_ms?: number;
    build_id?: string;
    token_id?: string;
    proposal_id?: string;
    error?: string;
    [key: string]: unknown;
  };
};

export const chatApi = {
  thread: (buildId: string) => api.get<ThreadView>(`/api/assistant/threads/${buildId}`),
  clear: (buildId: string) => api.del<unknown>(`/api/assistant/threads/${buildId}`),
  /** Adds a message to the turn that is running. 409 `not_running` when none is. */
  steer: (buildId: string, message: string) =>
    api.post<unknown>('/api/assistant/steer', { build_id: buildId, message }),
  skills: () => api.get<AssistantSkill[]>('/api/assistant/skills'),
  buildSettings: (buildId: string) =>
    api.get<BuildAssistantSettings>(`/api/assistant/builds/${buildId}/settings`),
  updateBuildSettings: (buildId: string, changes: BuildAssistantSettingsUpdate) =>
    api.put<BuildAssistantSettings>(`/api/assistant/builds/${buildId}/settings`, changes),
  activity: () => api.get<{ entries: ActivityEntry[] }>('/api/assistant/activity'),
};

type StreamChatInput = {
  buildId: string;
  message: string;
  /** Devices selected on the canvas. The server checks them against the build. */
  selection?: string[];
  /** A built-in skill whose guide the assistant follows for this message. */
  skill?: string;
  signal?: AbortSignal;
};

/**
 * Sends one chat message and yields the turn's events as they arrive.
 *
 * A request the server refuses before streaming (assistant off, not set up,
 * busy, ...) throws an ApiError carrying the server's code. Problems after that
 * arrive as "error" events.
 */
export async function* streamChat({
  buildId,
  message,
  selection,
  skill,
  signal,
}: StreamChatInput): AsyncGenerator<ChatEvent> {
  const response = await fetch(apiUrl('/api/assistant/chat'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...authHeaders(),
    },
    body: JSON.stringify({
      build_id: buildId,
      message,
      ...(selection && selection.length > 0 ? { selection } : {}),
      ...(skill ? { skill } : {}),
    }),
    signal,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      data.code || 'UNKNOWN',
      data.error || 'The assistant request failed.',
      data,
    );
  }
  if (!response.body) {
    throw new ApiError(response.status, 'UNKNOWN', 'The assistant sent an empty response.');
  }

  for await (const frame of readSSE(response.body)) {
    if (!EVENT_TYPES.has(frame.event)) continue;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(frame.data) as Record<string, unknown>;
    } catch {
      continue;
    }
    yield { ...payload, type: frame.event } as ChatEvent;
  }
}
