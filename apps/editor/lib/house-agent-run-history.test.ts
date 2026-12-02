import { expect, test } from 'bun:test'
import {
  type AgentRunRecord,
  applyPhaseProgress,
  applyToolEvent,
  canResumeRun,
  createRunRecord,
  hasFinalRunReply,
  interruptRunningRun,
  retainRecentRuns,
  runStatusFromResult,
} from './house-agent-run-history'

function run(overrides: Partial<AgentRunRecord> = {}): AgentRunRecord {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    sceneId: 'scene-1',
    chatId: 'chat-1',
    mode: 'build',
    status: 'completed',
    startedAt: 1,
    updatedAt: 1,
    failedCount: 0,
    stoppedCount: 0,
    steps: [],
    stages: [],
    ...overrides,
  }
}

test('maps runner outcomes to resumable run statuses', () => {
  expect(runStatusFromResult('completed')).toBe('completed')
  expect(runStatusFromResult('error')).toBe('failed')
  expect(runStatusFromResult('stopped')).toBe('stopped')
  expect(runStatusFromResult('limit')).toBe('interrupted')
})

test('creates a build run with an immutable resume checkpoint', () => {
  const record = createRunRecord({
    id: 'run-1',
    sceneId: 'scene-1',
    chatId: 'chat-1',
    mode: 'build',
    startedAt: 10,
    checkpoint: { plan: { shell: {} }, progress: { completed: 2, total: 4, checks: ['ok'] } },
  })
  expect(record).toMatchObject({
    id: 'run-1',
    status: 'running',
    checkpoint: { progress: { completed: 2 } },
  })
  expect(record.steps).toEqual([])
  expect(record.stages).toEqual([])
})

test('only retains the newest thirty runs and preserves an active run', () => {
  const active = run({ id: 'active', status: 'running', updatedAt: 0 })
  const records = [
    active,
    ...Array.from({ length: 35 }, (_, index) => run({ id: `run-${index}`, updatedAt: index + 1 })),
  ]
  const retained = retainRecentRuns(records, 30)
  expect(retained).toHaveLength(31)
  expect(retained.some((item) => item.id === 'active')).toBe(true)
  expect(retained.some((item) => item.id === 'run-34')).toBe(true)
  expect(retained.some((item) => item.id === 'run-0')).toBe(false)
})

test('only build runs with checkpoints can resume', () => {
  expect(
    canResumeRun(
      run({
        status: 'interrupted',
        checkpoint: { plan: {}, progress: { completed: 1, total: 2, checks: [] } },
      }),
    ),
  ).toBe(true)
  expect(
    canResumeRun(
      run({
        mode: 'plan',
        status: 'interrupted',
        checkpoint: { plan: {}, progress: { completed: 1, total: 2, checks: [] } },
      }),
    ),
  ).toBe(false)
  expect(
    canResumeRun(
      run({
        status: 'failed',
        checkpoint: { plan: {}, progress: { completed: 1, total: 2, checks: [] } },
      }),
    ),
  ).toBe(true)
  expect(canResumeRun(run({ status: 'failed' }))).toBe(false)
  expect(
    canResumeRun(
      run({
        status: 'stopped',
        checkpoint: { plan: {}, progress: { completed: 1, total: 2, checks: [] } },
      }),
    ),
  ).toBe(true)
})

test('marks a run left active after reload as interrupted and preserves its checkpoint', () => {
  const active = run({
    id: 'active',
    status: 'running',
    steps: [
      {
        id: 'call-pending',
        runId: 'active',
        stage: 'structure',
        toolName: 'add_wall',
        status: 'running',
        startedAt: 2,
        updatedAt: 2,
      },
    ],
    checkpoint: {
      plan: { title: 'House' },
      progress: { completed: 1, total: 3, checks: ['done'] },
    },
  })
  const recovered = interruptRunningRun(active, 50)
  expect(recovered).toMatchObject({
    status: 'interrupted',
    updatedAt: 50,
    completedAt: 50,
    stoppedCount: 1,
    steps: [{ status: 'skipped', completedAt: 50 }],
  })
  expect(recovered.checkpoint).toEqual(active.checkpoint)
  expect(interruptRunningRun(run({ status: 'completed' }), 60).status).toBe('completed')
})

test('only considers a final assistant reply as the run activity anchor', () => {
  const toolCallMessage = {
    role: 'assistant' as const,
    content: null,
    runId: 'run-1',
    tool_calls: [
      {
        id: 'call-1',
        type: 'function' as const,
        function: { name: 'add_wall', arguments: '{}' },
      },
    ],
  }
  expect(hasFinalRunReply([toolCallMessage], 'run-1')).toBe(false)
  expect(
    hasFinalRunReply(
      [toolCallMessage, { role: 'assistant', content: 'Stopped.', runId: 'run-1' }],
      'run-1',
    ),
  ).toBe(true)
})

test('limits persisted previews to one MiB each and four MiB per run', () => {
  const image = (bytes: number) => `data:image/png;base64,${'A'.repeat(Math.ceil((bytes * 4) / 3))}`
  const first = applyToolEvent(
    run({ id: 'run-preview' }),
    {
      id: 'call-1',
      name: 'view_scene',
      status: 'completed',
      previews: [{ label: 'ok', image: image(1_000_000) }],
    },
    20,
  )
  expect(first.steps[0]?.previews).toHaveLength(1)

  const oversized = applyToolEvent(
    run({ id: 'run-preview' }),
    {
      id: 'call-1',
      name: 'view_scene',
      status: 'completed',
      previews: [{ label: 'large', image: image(1_048_577) }],
    },
    20,
  )
  expect(oversized.steps[0]?.previews).toBeUndefined()

  let accumulated = run({ id: 'run-total' })
  for (let index = 0; index < 5; index += 1) {
    accumulated = applyToolEvent(
      accumulated,
      {
        id: `call-${index}`,
        name: 'view_scene',
        status: 'completed',
        previews: [{ label: 'preview', image: image(900_000) }],
      },
      20 + index,
    )
  }
  expect(accumulated.steps.flatMap((step) => step.previews ?? [])).toHaveLength(4)
})

test('persists one tool step with a bounded result summary', () => {
  const next = applyToolEvent(
    run({ id: 'run-steps' }),
    {
      id: 'call-1',
      name: 'add_wall',
      status: 'completed',
      result: {
        status: 'created',
        achieved: { created: { wall: 2 } },
        previews: ['discarded'],
        huge: 'discarded',
      },
    },
    20,
  )
  expect(next.steps).toHaveLength(1)
  expect(next.steps[0]).toMatchObject({
    id: 'call-1',
    stage: 'structure',
    resultSummary: { status: 'created', achieved: { created: { wall: 2 } } },
  })
  expect(next.steps[0]?.resultSummary?.huge).toBeUndefined()
  expect(next.failedCount).toBe(0)
})

test('tracks failed and skipped tool counts as the step status changes', () => {
  const started = applyToolEvent(
    run({ id: 'run-counts' }),
    {
      id: 'call-1',
      name: 'add_wall',
      status: 'running',
    },
    10,
  )
  const failed = applyToolEvent(
    started,
    {
      id: 'call-1',
      name: 'add_wall',
      status: 'error',
      result: { error: 'Could not add the wall.' },
    },
    20,
  )
  const skipped = applyToolEvent(
    failed,
    {
      id: 'call-2',
      name: 'add_wall',
      status: 'skipped',
    },
    30,
  )
  expect(failed.failedCount).toBe(1)
  expect(skipped).toMatchObject({ failedCount: 1, stoppedCount: 1 })
})

test('records phase progress as a resumable stage update', () => {
  const next = applyPhaseProgress(
    run({ id: 'run-phases' }),
    { completed: 1, total: 3, checks: ['layout ok'] },
    30,
  )
  expect(next.stages).toEqual([
    { stage: 'phase-1', completed: 1, total: 3, status: 'completed', updatedAt: 30 },
    { stage: 'phase-2', completed: 0, total: 3, status: 'running', updatedAt: 30 },
    { stage: 'phase-3', completed: 0, total: 3, status: 'pending', updatedAt: 30 },
  ])
})
