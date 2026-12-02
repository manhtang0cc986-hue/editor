'use client'
import { usePascalI18n } from '@pascal-app/core'
import { CheckCircle2, Circle, LoaderCircle, Play, TriangleAlert } from 'lucide-react'
import { type AgentRunRecord, canResumeRun } from '@/lib/house-agent-run-history'
import type { HouseAgentToolEvent } from '@/lib/house-agent-runner'
import { HOUSE_AGENT_TOOLS } from '@/lib/house-agent-tools'
import { activityGroups } from '@/lib/house-agent-workflow'

export function HouseAgentActivity({
  events = [],
  run,
  onResume,
}: {
  events?: HouseAgentToolEvent[]
  run?: AgentRunRecord
  onResume?: () => void
}) {
  const i18n = usePascalI18n()
  const activityEvents: HouseAgentToolEvent[] = run
    ? run.steps.map((step) => ({
        id: step.id,
        name: step.toolName,
        status: step.status,
        ...(step.resultSummary || step.error
          ? { result: { ...step.resultSummary, ...(step.error ? { error: step.error } : {}) } }
          : {}),
        ...(step.previews ? { previews: step.previews } : {}),
      }))
    : events
  const labels = {
    inspect: i18n._({ id: 'app.houseAgent.phase.inspect', message: 'Read & plan' }),
    structure: i18n._({ id: 'app.houseAgent.phase.structure', message: 'Build structure' }),
    furnish: i18n._({ id: 'app.houseAgent.phase.furnish', message: 'Furnish rooms' }),
    finish: i18n._({ id: 'app.houseAgent.phase.finish', message: 'Apply finishes' }),
    check: i18n._({ id: 'app.houseAgent.phase.check', message: 'Check result' }),
  }
  const failedCount = run?.failedCount ?? 0
  const stoppedCount = run?.stoppedCount ?? 0
  const elapsedSeconds = run
    ? Math.max(0, Math.floor(((run.completedAt ?? Date.now()) - run.startedAt) / 1000))
    : 0
  const completedPhases = run?.stages.filter((stage) => stage.status === 'completed').length ?? 0
  const totalPhases = run?.stages[0]?.total ?? run?.checkpoint?.progress.total ?? 0
  const stepDurations = new Map(
    run?.steps.map((step) => [step.id, (step.completedAt ?? step.updatedAt) - step.startedAt]) ??
      [],
  )
  return (
    <div className="space-y-1 rounded-xl border border-white/10 bg-white/[0.025] p-2">
      {run && (
        <div className="flex items-center gap-2 border-white/10 border-b px-2 pb-2 text-[10px] text-zinc-400">
          <span className="font-medium text-zinc-200">
            {i18n._({ id: 'app.houseAgent.activity.title', message: 'Activity' })}
          </span>
          <span>{run.status}</span>
          <span>
            {run.steps.length} {i18n._({ id: 'app.houseAgent.activity.steps', message: 'steps' })}
          </span>
          <span>
            {failedCount} {i18n._({ id: 'app.houseAgent.activity.failed', message: 'failed' })}
          </span>
          <span>
            {stoppedCount} {i18n._({ id: 'app.houseAgent.activity.stopped', message: 'stopped' })}
          </span>
          <span>{elapsedSeconds}s</span>
          {canResumeRun(run) && onResume && (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-sky-200 hover:bg-sky-500/25"
            >
              <Play size={10} />
              {i18n._({ id: 'app.houseAgent.activity.continue', message: 'Continue' })}
            </button>
          )}
        </div>
      )}
      {run && totalPhases > 0 && (
        <p className="px-2 pt-1 text-[10px] text-zinc-400">
          {completedPhases}/{totalPhases}
        </p>
      )}
      {run?.error && <p className="px-2 pt-1 text-[11px] text-amber-200">{run.error}</p>}
      {run?.verifyResult && (
        <div className="px-2 pt-1 text-[11px] text-zinc-300">
          <p>
            {run.verifyResult.ok
              ? i18n._({
                  id: 'app.houseAgent.activity.verificationPassed',
                  message: 'Verification passed',
                })
              : i18n._({
                  id: 'app.houseAgent.activity.verificationIssues',
                  message: 'Verification found issues',
                })}
          </p>
          {run.verifyResult.issues.map((issue, index) => (
            <p key={`${index}-${issue}`} className="mt-1 text-amber-200">
              {issue}
            </p>
          ))}
        </div>
      )}
      {run ? (
        <details className="group rounded-lg p-2 open:bg-white/5">
          <summary className="cursor-pointer list-none text-xs text-zinc-300">
            {i18n._({ id: 'app.houseAgent.activity.viewDetails', message: 'View details' })}
          </summary>
          {renderActivityGroups(activityEvents, labels, i18n, stepDurations)}
        </details>
      ) : (
        renderActivityGroups(activityEvents, labels, i18n, stepDurations)
      )}
    </div>
  )
}

function renderActivityGroups(
  activityEvents: HouseAgentToolEvent[],
  labels: Record<'inspect' | 'structure' | 'furnish' | 'finish' | 'check', string>,
  i18n: ReturnType<typeof usePascalI18n>,
  stepDurations: Map<string, number>,
) {
  return activityGroups(activityEvents).map((group) => {
    const running = group.events.some((event) => event.status === 'running')
    const failed = group.events.some((event) => event.status === 'error')
    const complete = group.events.every((event) => event.status === 'completed')
    const Icon = running ? LoaderCircle : failed ? TriangleAlert : complete ? CheckCircle2 : Circle
    return (
      <details key={group.events[0]?.id} className="group rounded-lg p-2 open:bg-white/5">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-xs">
          <Icon
            size={14}
            className={
              running ? 'animate-spin text-sky-300' : failed ? 'text-amber-300' : 'text-zinc-400'
            }
          />
          <span className="flex-1">{labels[group.phase]}</span>
          <span className="text-zinc-500">
            {group.events.filter((e) => e.status === 'completed').length}/{group.events.length}
          </span>
        </summary>
        {Object.keys(group.created).length > 0 && (
          <p className="mt-1 pl-6 text-[11px] text-zinc-400">
            {Object.entries(group.created)
              .map(([kind, count]) => `${count} ${kind}`)
              .join(' · ')}
          </p>
        )}
        {Object.keys(group.updated).length > 0 && (
          <p className="mt-1 pl-6 text-[11px] text-zinc-400">
            {Object.entries(group.updated)
              .map(([kind, count]) =>
                i18n._({
                  id: 'app.houseAgent.activity.updatedObjects',
                  message: '{count} {kind} updated',
                  values: { count, kind },
                }),
              )
              .join(' · ')}
          </p>
        )}
        {group.events.map((event) => (
          <div key={event.id} className="mt-2 border-white/5 border-t pt-2 text-xs">
            <p>
              {HOUSE_AGENT_TOOLS.find((entry) => entry.contract.name === event.name)?.contract
                .title ?? event.name}{' '}
              · {event.status}
              {stepDurations.has(event.id) &&
                ` · ${i18n._({
                  id: 'app.houseAgent.activity.duration',
                  message: '{duration} ms',
                  values: { duration: stepDurations.get(event.id) },
                })}`}
            </p>
            {typeof event.result?.error === 'string' && (
              <p className="mt-1 text-[11px] text-amber-200">{event.result.error}</p>
            )}
            {event.previews?.map((preview) => (
              <img
                key={preview.image.slice(-80)}
                src={preview.image}
                alt={preview.label}
                className="mt-2 max-h-40 rounded-lg object-contain"
              />
            ))}
            {event.result && (
              <details className="mt-1 text-zinc-500">
                <summary className="cursor-pointer">
                  {i18n._({ id: 'app.houseAgent.activity.details', message: 'Tool details' })}
                </summary>
                <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all text-[10px]">
                  {JSON.stringify(
                    event.result,
                    (key, value) => (key === 'previews' ? undefined : value),
                    2,
                  )}
                </pre>
              </details>
            )}
          </div>
        ))}
      </details>
    )
  })
}
