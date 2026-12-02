import type { stairLandingAreas } from './circulation-graph'

export type StairLandings = ReturnType<typeof stairLandingAreas>

/** Test both rectangles' axes so a rotated flight leaves its adjacent corners usable. */
export function blockedStairLanding(
  landings: StairLandings,
  x: number,
  z: number,
  rotation: number,
  width: number,
  depth: number,
) {
  const sin = Math.sin(rotation)
  const cos = Math.cos(rotation)
  return landings.find((landing) => {
    const dx = x - landing.x
    const dz = z - landing.z
    const ls = Math.sin(landing.angle)
    const lc = Math.cos(landing.angle)
    return (
      [
        [cos, -sin],
        [sin, cos],
        [lc, -ls],
        [ls, lc],
      ] as const
    ).every(([ax, az]) => {
      const furnitureRadius =
        (Math.abs(width * (ax * cos - az * sin)) + Math.abs(depth * (ax * sin + az * cos))) / 2
      const landingRadius =
        (landing.width * Math.abs(ax * lc - az * ls) +
          landing.depth * Math.abs(ax * ls + az * lc)) /
        2
      return Math.abs(ax * dx + az * dz) < furnitureRadius + landingRadius - 1e-6
    })
  })
}
