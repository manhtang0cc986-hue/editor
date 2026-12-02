import type { AgentMessage, HousePlan, HousePlanProgress } from './house-agent-protocol'
import type { HouseAgentToolEvent } from './house-agent-runner'
import { toolPhase } from './house-agent-workflow'

export const HOUSE_AGENT_RUN_LIMIT = 30
const MAX_RUN_PREVIEW_COUNT = 6
const MAX_RUN_PREVIEW_BYTES = 1024 * 1024
const MAX_RUN_PREVIEW_TOTAL_BYTES = 4 * 1024 * 1024

export type AgentRunStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'interrupted'
export type AgentRunStepStatus = 'running' | 'completed' | 'error' | 'skipped'
export type AgentRunMode = 'plan' | 'build'

export type AgentRunCheckpoint = {
  plan: HousePlan
  progress: HousePlanProgress
  wroteScene?: boolean
}

export type AgentRunStep = {
  id: string
  runId: string
  stage: string
  toolName: string
  status: AgentRunStepStatus
  startedAt: number
  updatedAt: number
  completedAt?: number
  resultSummary?: Record<string, unknown>
  error?: string
  previews?: Array<{ label: string; image: string }>
}

type AgentRunPreview = NonNullable<AgentRunStep['previews']>[number]

export type AgentRunStage = {
  stage: string
  completed: number
  total: number
  status: 'pending' | 'running' | 'completed' | 'error'
  updatedAt: number
}

export type AgentRunRecord = {
  id: string
  sceneId: string
  chatId: string
  parentRunId?: string
  mode: AgentRunMode
  model?: string
  status: AgentRunStatus
  startedAt: number
  updatedAt: number
  completedAt?: number
  failedCount: number
  stoppedCount: number
  error?: string
  verifyResult?: { ok: boolean; issues: string[] }
  checkpoint?: AgentRunCheckpoint
  steps: AgentRunStep[]
  stages: AgentRunStage[]
}

export function createRunRecord(input: {
  id: string
  sceneId: string
  chatId: string
  mode: AgentRunMode
  startedAt?: number
  model?: string
  parentRunId?: string
  checkpoint?: AgentRunCheckpoint
}): AgentRunRecord {
  const startedAt = input.startedAt ?? Date.now()
  return {
    id: input.id,
    sceneId: input.sceneId,
    chatId: input.chatId,
    ...(input.parentRunId ? { parentRunId: input.parentRunId } : {}),
    mode: input.mode,
    ...(input.model ? { model: input.model } : {}),
    status: 'running',
    startedAt,
    updatedAt: startedAt,
    failedCount: 0,
    stoppedCount: 0,
    ...(input.checkpoint ? { checkpoint: input.checkpoint } : {}),
    steps: [],
    stages: [],
  }
}

export function runStatusFromResult(
  status: 'completed' | 'limit' | 'stopped' | 'error',
): AgentRunStatus {
  if (status === 'completed') return 'completed'
  if (status === 'limit') return 'interrupted'
  if (status === 'stopped') return 'stopped'
  return 'failed'
}

export function canResumeRun(record: AgentRunRecord): boolean {
  return (
    record.mode === 'build' &&
    (record.status === 'failed' ||
      record.status === 'interrupted' ||
      record.status === 'stopped') &&
    record.checkpoint !== undefined
  )
}

export function hasFinalRunReply(messages: AgentMessage[], runId: string): boolean {
  return messages.some(
    (message) =>
      message.role === 'assistant' && message.runId === runId && !message.tool_calls?.length,
  )
}

export function interruptRunningRun(record: AgentRunRecord, now = Date.now()): AgentRunRecord {
  if (record.status !== 'running') return record
  const steps = record.steps.map((step) =>
    step.status === 'running'
      ? {
          ...step,
          status: 'skipped' as const,
          updatedAt: now,
          completedAt: now,
          error: 'Run interrupted before this tool returned. Inspect the scene before continuing.',
        }
      : step,
  )
  return {
    ...record,
    status: 'interrupted',
    updatedAt: now,
    completedAt: now,
    stoppedCount: steps.filter((step) => step.status === 'skipped').length,
    steps,
  }
}

export function retainRecentRuns(
  records: AgentRunRecord[],
  limit = HOUSE_AGENT_RUN_LIMIT,
): AgentRunRecord[] {
  const active = records.filter((record) => record.status === 'running')
  const finished = records
    .filter((record) => record.status !== 'running')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
  return [...active, ...finished].sort((a, b) => b.updatedAt - a.updatedAt)
}

const SUMMARY_KEYS = [
  'status',
  'error',
  'valid',
  'issues',
  'achieved',
  'created',
  'updated',
  'skipped',
  'completed',
  'remaining',
  'phaseNumber',
] as const

function summarizeResult(
  result: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!result) return undefined
  const summary: Record<string, unknown> = {}
  for (const key of SUMMARY_KEYS) {
    const value = result[key]
    if (value !== undefined) summary[key] = value
  }
  return Object.keys(summary).length ? summary : undefined
}

function previewBytes(image: string): number | null {
  const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image)
  if (!match) return null
  const encoded = match[1] ?? ''
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0
  return Math.floor((encoded.length * 3) / 4) - padding
}

function boundedPreviews(
  record: AgentRunRecord,
  currentStepId: string,
  previews: AgentRunPreview[] | undefined,
): AgentRunPreview[] | undefined {
  if (!previews?.length) return undefined
  const otherPreviews = record.steps
    .filter((step) => step.id !== currentStepId)
    .flatMap((step) => step.previews ?? [])
  let totalBytes = otherPreviews.reduce(
    (total, preview) => total + (previewBytes(preview.image) ?? 0),
    0,
  )
  let previewCount = otherPreviews.length
  const accepted: AgentRunPreview[] = []
  for (const preview of previews) {
    const bytes = previewBytes(preview.image)
    if (
      bytes === null ||
      bytes > MAX_RUN_PREVIEW_BYTES ||
      previewCount >= MAX_RUN_PREVIEW_COUNT ||
      totalBytes + bytes > MAX_RUN_PREVIEW_TOTAL_BYTES
    ) {
      continue
    }
    accepted.push(preview)
    previewCount += 1
    totalBytes += bytes
  }
  return accepted.length ? accepted : undefined
}

export function applyToolEvent(
  record: AgentRunRecord,
  event: HouseAgentToolEvent,
  now = Date.now(),
): AgentRunRecord {
  const stage = toolPhase(event.name)
  const previous = record.steps.find((step) => step.id === event.id)
  const previews = boundedPreviews(record, event.id, event.previews)
  const nextStep: AgentRunStep = {
    id: event.id,
    runId: record.id,
    stage,
    toolName: event.name,
    status: event.status,
    startedAt: previous?.startedAt ?? now,
    updatedAt: now,
    ...(event.status !== 'running' ? { completedAt: now } : {}),
    ...(summarizeResult(event.result) ? { resultSummary: summarizeResult(event.result) } : {}),
    ...(event.status === 'error' && typeof event.result?.error === 'string'
      ? { error: event.result.error }
      : {}),
    ...(previews ? { previews } : {}),
  }
  const steps = previous
    ? record.steps.map((step) => (step.id === event.id ? nextStep : step))
    : [...record.steps, nextStep]
  return {
    ...record,
    updatedAt: now,
    failedCount: steps.filter((step) => step.status === 'error').length,
    stoppedCount: steps.filter((step) => step.status === 'skipped').length,
    steps,
  }
}

export function applyPhaseProgress(
  record: AgentRunRecord,
  progress: HousePlanProgress,
  now = Date.now(),
): AgentRunRecord {
  const stages: AgentRunStage[] = Array.from({ length: progress.total }, (_, index) => ({
    stage: `phase-${index + 1}`,
    completed: index < progress.completed ? 1 : 0,
    total: progress.total,
    status:
      index < progress.completed
        ? 'completed'
        : index === progress.completed && progress.completed < progress.total
          ? 'running'
          : 'pending',
    updatedAt: now,
  }))
  return {
    ...record,
    updatedAt: now,
    stages,
  }
}
