export function partitionSettledImageResults<T>(results: PromiseSettledResult<T>[]): {
  values: T[]
  errors: unknown[]
} {
  const values: T[] = []
  const errors: unknown[] = []
  for (const result of results) {
    if (result.status === 'fulfilled') values.push(result.value)
    else errors.push(result.reason)
  }
  return { values, errors }
}
