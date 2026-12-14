import { useMemo } from 'react'
import type { StudioLine, StudioRole } from '../../shared.js'
import type { SplitSegment } from './split-bar.js'

export function useScriptLines(lines: readonly StudioLine[], roleMap: ReadonlyMap<string, StudioRole>, lineQuery: string, narratorName: string) {
  const indexedLines = useMemo(() => {
    const query = lineQuery.normalize('NFKC').trim().toLowerCase(); const number = query.match(/^#?\s*(\d+)$/u)?.[1]
    return lines.flatMap((line, index) => {
      const matches = !query || (number !== undefined
        ? index + 1 === Number(number)
        : (roleMap.get(line.roleId)?.name.toLowerCase().includes(query) || line.text.toLowerCase().includes(query)))
      return matches ? [{ line, index }] : []
    })
  }, [lineQuery, lines, roleMap])
  const castShareSegments = useMemo<SplitSegment[]>(() => {
    const totals = new Map<string, number>()
    for (const line of lines) { const chars = Array.from(line.text.trim()).length; if (chars <= 0) continue; totals.set(line.roleId, (totals.get(line.roleId) ?? 0) + chars) }
    return [...totals.entries()].map(([roleId, value]) => {
      const role = roleMap.get(roleId); return { id: roleId, label: role?.name ?? narratorName, value, ...(role?.color ? { color: role.color } : {}) }
    })
  }, [lines, roleMap, narratorName])
  return { indexedLines, castShareSegments }
}
