import { area, intersection } from '@pascal-app/core/polygon-boolean'
import type { HousePlan } from './house-agent-protocol'

/** Check proposed room footprints and hosted openings before accepting a new plan. */
export function housePlanGeometryError(plan: HousePlan): string | undefined {
  for (const [index, room] of plan.rooms.entries()) {
    const polygon = room.polygonMeters
    for (const other of plan.rooms.slice(0, index)) {
      if (room.level !== other.level) continue
      const overlap = area(intersection(polygon, other.polygonMeters))
      if (overlap > 1e-6) {
        return `On ${room.level}, "${room.name}" and "${other.name}" overlap by ${overlap.toPrecision(3)} m². Align their shared boundary and resubmit the plan.`
      }
    }
    for (const opening of room.openings ?? []) {
      const edge = opening.wallIndex
      const start = polygon[edge]
      const end = polygon[(edge + 1) % polygon.length]!
      const label = `${room.level}, "${room.name}", ${opening.kind} on edge ${edge}`
      if (!start) return `${label}: use a wallIndex from 0 to ${polygon.length - 1}.`
      const length = Math.hypot(end[0] - start[0], end[1] - start[1])
      const halfSpan = opening.widthMeters / 2
      const centre = opening.t * length
      if (centre - halfSpan < -1e-6 || centre + halfSpan > length + 1e-6) {
        return `${label}: a ${opening.widthMeters} m opening at t=${opening.t} extends past the end of the ${length.toFixed(3)} m edge. Adjust its position, width or host edge.`
      }
    }
  }
}
