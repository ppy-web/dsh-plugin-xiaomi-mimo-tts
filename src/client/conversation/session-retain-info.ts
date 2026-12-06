export interface SessionRetainCounts { readonly retainedBy: Readonly<Partial<Record<string, number>>> }
export type SessionRetainInfoSelector = <T>(selector: (info: SessionRetainCounts | undefined) => T) => T
export function useIsMainSessionView(useSessionRetainInfo?: SessionRetainInfoSelector): boolean {
  return useSessionRetainInfo ? useSessionRetainInfo(info => info === undefined || (info.retainedBy.mainView ?? 0) > 0) : true
}
