export function bilingual<const Rows extends readonly (readonly [string, string, string])[]>(
  rows: Rows,
): { zh: Record<Rows[number][0], string>; en: Record<Rows[number][0], string> } {
  const zh = {} as Record<string, string>; const en = {} as Record<string, string>; for (let i = 0; i < rows.length; i += 1) { const [key, z, e] = rows[i]!; zh[key] = z; en[key] = e }
  return { zh: zh as Record<Rows[number][0], string>, en: en as Record<Rows[number][0], string> }
}
