import { z } from 'zod'

const shellTemplates = {
  'single-storey': { useFor: 'Compact single-storey dwelling', width: 9, depth: 7, storeys: 1 },
  'front-porch': {
    useFor:
      'Single-storey dwelling with a street-facing porch, including a Craftsman-inspired brief',
    width: 10,
    depth: 8,
    storeys: 1,
  },
  'two-storey': {
    useFor: 'Two occupied storeys with aligned exterior walls',
    width: 9,
    depth: 8,
    storeys: 2,
  },
} as const

export const shellTemplateInput = z.object({
  template: z
    .enum(['single-storey', 'front-porch', 'two-storey'])
    .optional()
    .describe('Omit to list templates. Choose by storey count, massing and entry.'),
  widthMeters: z
    .number()
    .positive()
    .optional()
    .describe('Width between the exterior wall centre lines.'),
  depthMeters: z
    .number()
    .positive()
    .optional()
    .describe('Enclosed depth between exterior wall centre lines. Porch depth is additional.'),
  storeyHeightMeters: z
    .number()
    .positive()
    .optional()
    .describe('Floor-to-floor height of each occupied storey.'),
  porchDepthMeters: z
    .number()
    .positive()
    .optional()
    .describe('Depth of the front-porch template projection.'),
})

export function readShellTemplate(input: z.infer<typeof shellTemplateInput>) {
  if (!input.template) {
    return {
      templates: Object.entries(shellTemplates).map(([template, { useFor }]) => ({
        template,
        useFor,
      })),
    }
  }
  const preset = shellTemplates[input.template]
  const width = input.widthMeters ?? preset.width
  const depth = input.depthMeters ?? preset.depth
  const height = input.storeyHeightMeters ?? 3
  const porch = input.template === 'front-porch'
  if (!porch && input.porchDepthMeters !== undefined) {
    return { error: 'porchDepthMeters applies to the front-porch template.' }
  }
  const porchDepth = porch ? (input.porchDepthMeters ?? 2) : 0
  const footprint = [
    [0, 0],
    [width, 0],
    [width, depth],
    [0, depth],
  ]
  return {
    template: input.template,
    useFor: preset.useFor,
    coordinateBasis:
      'Proposed local [x,z] metres, wall centre lines, NW corner of enclosed ground floor at [0,0]. Street on south (+z). Position and rotate all floors and the entry together for the actual site.',
    enclosedWidthMeters: width,
    enclosedDepthMeters: depth,
    overallDepthIncludingPorchMeters: depth + porchDepth,
    levels: Array.from({ length: preset.storeys }, (_, index) => ({
      level: index === 0 ? 'Ground floor' : 'Upper floor',
      heightMeters: height,
      footprintMeters: footprint,
    })),
    entry: { level: 'Ground floor', wallIndex: 2, t: 0.5 },
    ...(porch
      ? {
          porch: {
            polygonMeters: [
              [0, depth],
              [width, depth],
              [width, depth + porchDepth],
              [0, depth + porchDepth],
            ],
            design:
              'Keep this open to the street. When requested, model with create_room outdoor:true, then detail posts, steps and porch covering to match the brief.',
          },
        }
      : {}),
    designDecisions: [
      'Locate the footprint inside the buildable site. Record measured dimensions separately from proposed defaults.',
      'Place the entry on the actual approach. Allocate requested rooms and trace the entrance route to each before placing partitions.',
      ...(preset.storeys === 2
        ? [
            'Reserve a continuous stair bay and both landings before placing rooms. Fit and measure the stair between these occupied levels.',
          ]
        : []),
      'Choose the main roof form and eaves from the reference or brief. Locate facade windows after the interior wall layout is known.',
    ],
    construction:
      'For each new storey, use add_level as needed. On an empty level, use run_batch with one add_wall per footprint edge including the closing edge, the actual levelId and planned exterior thickness. Read get_walls and get_zones before adding rooms so perimeter walls are reused. Build only what the brief requests.',
  }
}
