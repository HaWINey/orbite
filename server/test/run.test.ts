import { describe, expect, it } from 'vitest'
import { makeRun } from '../src/run.ts'

const run = makeRun()

describe('run : execFile, jamais de shell', () => {
  it('renvoie stdout, stderr et le code', async () => {
    const r = await run(process.execPath, ['-e', 'process.stdout.write("a");process.stderr.write("b");process.exit(3)'])
    expect(r).toEqual({ stdout: 'a', stderr: 'b', code: 3 })
  })
  it("passe les arguments tels quels : aucun métacaractère n'est interprété", async () => {
    const r = await run(process.execPath, ['-e', 'console.log(process.argv[1])', 'x; rm -rf / $(whoami) `id`'])
    expect(r.stdout.trim()).toBe('x; rm -rf / $(whoami) `id`')
    expect(r.code).toBe(0)
  })
  it('refuse des arguments qui ne sont pas un tableau', async () => {
    await expect(run('echo', 'bonjour' as any)).rejects.toThrow(/tableau/)
  })
  it('rejette si le programme est introuvable', async () => {
    await expect(run('orbite-programme-inexistant', [])).rejects.toThrow()
  })
  it('une sortie trop grosse rejette avec son propre message (pas « délai dépassé ») et garde le code', async () => {
    const err = await run(process.execPath, ['-e', 'process.stdout.write("x".repeat(5000))'], { maxBuffer: 100 }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).not.toMatch(/délai/)
    expect(err.message).toMatch(/sortie trop grosse/)
    expect(err.code).toBe('ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
  })
  it('un délai dépassé rejette avec « délai dépassé »', async () => {
    await expect(run(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeout: 100 })).rejects.toThrow(/délai dépassé/)
  })
  it('killGroup : au délai, tout le groupe de processus est tué (enfants compris)', async () => {
    if (process.platform === 'win32') return
    // Le parent lance un petit-enfant qui écrit son pid, puis attend : au délai, les deux doivent mourir.
    const script = `const { spawn } = require('node:child_process');
      const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' });
      process.stdout.write(String(c.pid) + '\\n'); setTimeout(() => {}, 20000)`
    const t0 = Date.now()
    const err = await run(process.execPath, ['-e', script], { timeout: 300, killGroup: true }).catch((e) => e)
    expect(err.message).toMatch(/délai dépassé/)
    expect(Date.now() - t0).toBeLessThan(5000)
    const pid = Number(String(err.stdout ?? '').trim())
    expect(pid).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 200))
    const alive = (() => { try { process.kill(pid, 0); return true } catch { return false } })()
    expect(alive).toBe(false)
  })
})
