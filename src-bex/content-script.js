import { createBridge } from '#q-app/bex/content'

const bridge = createBridge({ debug: false })

bridge.on('jot.selection', message => {
  // Content script could surface UI; for now just log
  console.log('[FourThoughtJot] selection', message.payload)
})

bridge.connectToBackground()
  .then(() => console.log('FourThoughtJot content connected'))
  .catch(err => console.error('FourThoughtJot content connect failed', err))
