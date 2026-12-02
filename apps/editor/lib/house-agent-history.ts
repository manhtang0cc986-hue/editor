import { z } from 'zod'
import {
  type AgentMessage,
  AgentMessageSchema,
  HousePlanProgressSchema,
  HousePlanSchema,
} from './house-agent-protocol'
import {
  type AgentRunRecord,
  HOUSE_AGENT_RUN_LIMIT,
  retainRecentRuns,
} from './house-agent-run-history'

const MAX_CHAT_MESSAGES = 240
const HISTORY_DATABASE = 'pascal-house-agent-chats'
const HISTORY_DATABASE_VERSION = 2

export function recentAgentMessages(messages: AgentMessage[]): AgentMessage[] {
  if (messages.length <= MAX_CHAT_MESSAGES) return messages
  let start = messages.length - MAX_CHAT_MESSAGES
  while (messages[start]?.role === 'tool') start += 1
  return messages.slice(start)
}

export const ChatRecordSchema = z.object({
  id: z.string(),
  sceneId: z.string(),
  title: z.string().max(100),
  updatedAt: z.number(),
  messages: z.array(AgentMessageSchema).max(MAX_CHAT_MESSAGES),
  plan: HousePlanSchema.nullable(),
  planProgress: HousePlanProgressSchema.optional(),
  planPending: z.boolean().optional(),
  resumeWroteScene: z.boolean().optional(),
})
export type ChatRecord = z.infer<typeof ChatRecordSchema>

const AgentRunRecordSchema = z.object({
  id: z.string().min(1).max(200),
  sceneId: z.string().min(1).max(200),
  chatId: z.string().min(1).max(200),
  parentRunId: z.string().min(1).max(200).optional(),
  mode: z.enum(['plan', 'build']),
  model: z.string().max(200).optional(),
  status: z.enum(['running', 'completed', 'failed', 'stopped', 'interrupted']),
  startedAt: z.number(),
  updatedAt: z.number(),
  completedAt: z.number().optional(),
  failedCount: z.number().int().nonnegative(),
  stoppedCount: z.number().int().nonnegative(),
  error: z.string().max(10_000).optional(),
  verifyResult: z
    .object({ ok: z.boolean(), issues: z.array(z.string().max(2_000)).max(500) })
    .optional(),
  checkpoint: z
    .object({
      plan: HousePlanSchema,
      progress: HousePlanProgressSchema,
      wroteScene: z.boolean().optional(),
    })
    .optional(),
  steps: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        runId: z.string().min(1).max(200),
        stage: z.string().max(100),
        toolName: z.string().min(1).max(100),
        status: z.enum(['running', 'completed', 'error', 'skipped']),
        startedAt: z.number(),
        updatedAt: z.number(),
        completedAt: z.number().optional(),
        resultSummary: z.record(z.string(), z.unknown()).optional(),
        error: z.string().max(10_000).optional(),
        previews: z
          .array(z.object({ label: z.string().max(500), image: z.string().max(1_500_000) }))
          .max(6)
          .optional(),
      }),
    )
    .max(500),
  stages: z
    .array(
      z.object({
        stage: z.string().max(100),
        completed: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
        status: z.enum(['pending', 'running', 'completed', 'error']),
        updatedAt: z.number(),
      }),
    )
    .max(100),
})

function openHistory(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(HISTORY_DATABASE, HISTORY_DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      const transaction = request.transaction
      if (!transaction) return

      const chats = db.objectStoreNames.contains('chats')
        ? transaction.objectStore('chats')
        : db.createObjectStore('chats', { keyPath: 'id' })
      if (!chats.indexNames.contains('sceneId')) chats.createIndex('sceneId', 'sceneId')

      const runs = db.objectStoreNames.contains('runs')
        ? transaction.objectStore('runs')
        : db.createObjectStore('runs', { keyPath: 'id' })
      if (!runs.indexNames.contains('sceneId')) runs.createIndex('sceneId', 'sceneId')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function saveAgentChat(record: ChatRecord): Promise<void> {
  const parsed = ChatRecordSchema.parse(record)
  if (JSON.stringify(parsed).length > 32 * 1024 * 1024)
    throw new Error('Conversation exceeds the local history size limit.')
  const db = await openHistory()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('chats', 'readwrite')
      tx.objectStore('chats').put(parsed)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
export async function listAgentChats(sceneId: string): Promise<ChatRecord[]> {
  const db = await openHistory()
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('chats').objectStore('chats').index('sceneId').getAll(sceneId)
      request.onsuccess = () =>
        resolve(
          request.result
            .flatMap((value) => {
              const parsed = ChatRecordSchema.safeParse(value)
              return parsed.success ? [parsed.data] : []
            })
            .sort((a, b) => b.updatedAt - a.updatedAt),
        )
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

export async function saveAgentRun(record: AgentRunRecord): Promise<void> {
  const parsed = AgentRunRecordSchema.parse(record)
  const db = await openHistory()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('runs', 'readwrite')
      const store = transaction.objectStore('runs')
      const request = store.index('sceneId').getAll(parsed.sceneId)

      request.onsuccess = () => {
        const existing = request.result as AgentRunRecord[]
        const retained = retainRecentRuns(
          [...existing.filter((run) => run.id !== parsed.id), parsed],
          HOUSE_AGENT_RUN_LIMIT,
        )
        const retainedIds = new Set(retained.map((run) => run.id))
        for (const run of existing) {
          if (!retainedIds.has(run.id)) store.delete(run.id)
        }
        store.put(parsed)
      }
      request.onerror = () => transaction.abort()
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error ?? request.error)
    })
  } finally {
    db.close()
  }
}

export async function listAgentRuns(sceneId: string, chatId?: string): Promise<AgentRunRecord[]> {
  const db = await openHistory()
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('runs').objectStore('runs').index('sceneId').getAll(sceneId)
      request.onsuccess = () =>
        resolve(
          request.result
            .flatMap((value) => {
              const parsed = AgentRunRecordSchema.safeParse(value)
              return parsed.success && (!chatId || parsed.data.chatId === chatId)
                ? [parsed.data]
                : []
            })
            .sort((a, b) => b.updatedAt - a.updatedAt),
        )
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}
