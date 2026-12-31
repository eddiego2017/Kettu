// Checks in the image that the packaged plugin host loads quickjs.wasm and runs a script, as
// .github/workflows/docker.yml does for the official image. check-image.sh pipes it to Node.js.

const { fork } = require('node:child_process')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const dir = mkdtempSync(path.join(os.tmpdir(), 'kettu-plugin-check-'))
const sock = path.join(dir, 'plugin-host.sock')
const script = path.join(dir, 'main.js')
writeFileSync(script, 'exports.ping = (n) => n + 1;\n')
let passed = false
const child = fork('/opt/kettu/daemon/plugin-host.cjs', [], { execArgv: [] })
const encode = (m) => {
  const b = Buffer.from(JSON.stringify(m))
  const h = Buffer.alloc(4)
  h.writeUInt32BE(b.length, 0)
  return Buffer.concat([h, b])
}
const timer = setTimeout(() => {
  console.error('plugin-host check timed out')
  process.exit(1)
}, 15000)
child.on('exit', (code) => {
  clearTimeout(timer)
  rmSync(dir, { recursive: true, force: true })
  if (!passed || code !== 0) process.exit(code || 1)
})
child.on('message', (msg) => {
  if (msg?.type !== 'plugin-host:ready') return
  const conn = net.connect(sock)
  conn.on('error', (err) => {
    console.error(err)
    process.exit(1)
  })
  let buf = Buffer.alloc(0)
  conn.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    while (buf.length >= 4) {
      const len = buf.readUInt32BE(0)
      if (buf.length < 4 + len) break
      const m = JSON.parse(buf.subarray(4, 4 + len).toString('utf8'))
      buf = buf.subarray(4 + len)
      if (m.type === 'answer' && m.requestId === 1) {
        if (m.error) {
          console.error(m.error)
          process.exit(1)
        }
        conn.write(
          encode({
            type: 'call',
            requestId: 2,
            pluginId: 'p0123456789ab',
            name: 'ping',
            args: [41],
          }),
        )
      } else if (m.type === 'answer' && m.requestId === 2) {
        if (m.result !== 42) {
          console.error('Unexpected plugin result:', m)
          process.exit(1)
        }
        passed = true
        conn.end()
        child.send({ type: 'plugin-host:shutdown' })
      }
    }
  })
  conn.write(
    encode({
      type: 'activate',
      requestId: 1,
      plugin: { id: 'p0123456789ab', scriptPath: script, activation: ['event:test'] },
      trigger: 'event:test',
    }),
  )
})
child.send({
  type: 'plugin-host:init',
  wasmPath: '/opt/kettu/daemon/quickjs.wasm',
  socketPath: sock,
})
