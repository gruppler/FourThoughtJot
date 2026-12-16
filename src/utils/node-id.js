import { useRhizome } from 'src/services/rhizome/index.js'

const manifests = new Map()

/** This node's manifest, read once per node URL; a failed read is retried next time. */
export function nodeManifest (nodeUrl) {
  if (!manifests.has(nodeUrl)) {
    manifests.set(nodeUrl, useRhizome().manifest().catch((err) => {
      manifests.delete(nodeUrl)
      throw err
    }))
  }
  return manifests.get(nodeUrl)
}

/** Forgets every manifest read, for tests. */
export function forgetManifests () {
  manifests.clear()
}

/** This node's id from its manifest. */
export function ownNodeId (nodeUrl) {
  return nodeManifest(nodeUrl).then((m) => m.node_id ?? null)
}
