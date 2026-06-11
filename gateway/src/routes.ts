// route table loader — the poor man's service registry (docs/ARCHITECTURE.md §9 Phase 5).
// services.json maps a path prefix to an upstream base URL. Swapping this file for a real
// registry (Consul, etcd, DNS-SD) later only changes loadRoutes, not the proxy.
import { readFileSync } from 'node:fs'
import path from 'node:path'

export type RouteTable = ReadonlyArray<{ prefix: string; target: URL }>

export function loadRoutes(file?: string): RouteTable {
  const routesFile = file ?? process.env.ROUTES_FILE ?? path.join(__dirname, '..', 'services.json')
  const raw = JSON.parse(readFileSync(routesFile, 'utf-8')) as Record<string, string>

  // longest prefix first so "/menu-items" wins over a hypothetical "/menu"
  return Object.entries(raw)
    .map(([prefix, target]) => ({ prefix, target: new URL(target) }))
    .sort((a, b) => b.prefix.length - a.prefix.length)
}

export function matchRoute(table: RouteTable, urlPath: string) {
  return table.find(
    (r) => urlPath === r.prefix || urlPath.startsWith(r.prefix + '/') || urlPath.startsWith(r.prefix + '?'),
  )
}
