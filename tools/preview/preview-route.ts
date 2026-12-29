// Match hostRoute() at the site root and in project subdirectories on GitHub Pages.
export function createPreviewRoute(baseURI: string): (url: URL) => string | undefined {
  const base = new URL('.', baseURI)
  const socket = new URL(base)
  socket.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  return url => {
    if (url.origin !== base.origin && url.origin !== socket.origin) return
    if (!url.pathname.startsWith(base.pathname)) return
    return '/' + url.pathname.slice(base.pathname.length)
  }
}
