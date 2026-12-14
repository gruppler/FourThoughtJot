import { useRhizome } from 'src/services/rhizome/index.js'

const nodeIds = new Map()

/** This node's id from its manifest, read once per node URL; a failed read is retried next time. */
export function ownNodeId (nodeUrl) {
  if (!nodeIds.has(nodeUrl)) {
    nodeIds.set(nodeUrl, useRhizome().manifest().then((m) => m.node_id ?? null).catch((err) => {
      nodeIds.delete(nodeUrl)
      throw err
    }))
  }
  return nodeIds.get(nodeUrl)
}
