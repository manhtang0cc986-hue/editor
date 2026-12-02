import { afterEach, expect, test } from 'bun:test'
import 'fake-indexeddb/auto'
import { listAgentChats, listAgentRuns, saveAgentChat, saveAgentRun } from './house-agent-history'
import { createRunRecord } from './house-agent-run-history'

const DATABASE_NAME = 'pascal-house-agent-chats'
const checkpoint = {
  plan: {
    title: 'House',
    summary: 'A small test house.',
    scaleAndUnits: {
      drawingUnit: 'm',
      dimensionBasis: 'external_overall' as const,
      calibrationBasis: 'Test dimensions.',
      storeyHeightMeters: 3,
      exteriorWallThicknessMeters: 0.2,
      interiorWallThicknessMeters: 0.1,
    },
    dimensions: [],
    rooms: [
      {
        name: 'Room',
        level: 'Ground',
        polygonMeters: [
          [0, 0],
          [3, 0],
          [3, 3],
        ],
        areaSqM: 4.5,
      },
    ],
    constructionSteps: ['Build the shell.'],
    openQuestions: [],
  },
  progress: { completed: 1, total: 2, checks: ['layout'] },
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('History database deletion was blocked.'))
  })
}

afterEach(async () => {
  await deleteDatabase()
})

test('upgrades existing chat history when creating and querying run records', async () => {
  const oldDatabase = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('chats', { keyPath: 'id' }).createIndex('sceneId', 'sceneId')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await new Promise<void>((resolve, reject) => {
    const transaction = oldDatabase.transaction('chats', 'readwrite')
    transaction.objectStore('chats').put({
      id: 'chat-1',
      sceneId: 'scene-1',
      title: 'Old conversation',
      updatedAt: 1,
      messages: [{ role: 'user', content: 'Build a house.' }],
      plan: null,
    })
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
  oldDatabase.close()

  const record = createRunRecord({
    id: 'run-1',
    sceneId: 'scene-1',
    chatId: 'chat-1',
    mode: 'build',
  })
  await saveAgentRun(record)
  await saveAgentRun({ ...record, status: 'completed', completedAt: 20, updatedAt: 20 })
  await saveAgentChat({
    id: 'chat-2',
    sceneId: 'scene-1',
    title: 'New conversation',
    updatedAt: 21,
    messages: [{ role: 'assistant', content: 'Done.', reasoning_content: null }],
    plan: null,
  })

  expect(await listAgentChats('scene-1')).toMatchObject([
    { id: 'chat-2', title: 'New conversation' },
    { id: 'chat-1', title: 'Old conversation' },
  ])
  expect(await listAgentRuns('scene-1', 'chat-1')).toMatchObject([
    { id: 'run-1', status: 'completed', completedAt: 20 },
  ])
  expect(await listAgentRuns('another-scene')).toEqual([])
})

test('keeps the newest thirty completed runs and every active run', async () => {
  for (let index = 0; index < 32; index += 1) {
    const record = createRunRecord({
      id: `run-${index}`,
      sceneId: 'scene-1',
      chatId: 'chat-1',
      mode: 'build',
      startedAt: index + 1,
    })
    await saveAgentRun({ ...record, status: 'completed', updatedAt: index + 1 })
  }
  const active = createRunRecord({
    id: 'active',
    sceneId: 'scene-1',
    chatId: 'chat-1',
    mode: 'build',
    startedAt: 100,
  })
  await saveAgentRun(active)

  const runs = await listAgentRuns('scene-1')
  expect(runs).toHaveLength(31)
  expect(runs.some((run) => run.id === 'active' && run.status === 'running')).toBe(true)
  expect(runs.some((run) => run.id === 'run-0')).toBe(false)
  expect(runs.some((run) => run.id === 'run-31')).toBe(true)
})

test('saves a checkpoint and updates tool steps on the existing run', async () => {
  const record = createRunRecord({
    id: 'run-update',
    sceneId: 'scene-2',
    chatId: 'chat-2',
    mode: 'build',
  })
  await saveAgentRun({
    ...record,
    checkpoint,
    steps: [
      {
        id: 'call-1',
        runId: record.id,
        stage: 'structure',
        toolName: 'add_wall',
        status: 'running',
        startedAt: 5,
        updatedAt: 5,
      },
    ],
  })
  await saveAgentRun({
    ...record,
    updatedAt: 10,
    checkpoint,
    steps: [
      {
        id: 'call-1',
        runId: record.id,
        stage: 'structure',
        toolName: 'add_wall',
        status: 'completed',
        startedAt: 5,
        updatedAt: 10,
        completedAt: 10,
        resultSummary: { achieved: { created: { wall: 2 } } },
      },
    ],
  })

  expect(await listAgentRuns('scene-2', 'chat-2')).toMatchObject([
    {
      id: 'run-update',
      checkpoint: { progress: { completed: 1 } },
      steps: [
        {
          id: 'call-1',
          status: 'completed',
          resultSummary: { achieved: { created: { wall: 2 } } },
        },
      ],
    },
  ])
})
