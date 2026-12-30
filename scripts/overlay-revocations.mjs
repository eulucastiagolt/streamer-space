import { sweep } from '../src/lib/overlay-worker.ts'

if (!process.env.OVERLAY_STAGING_ISSUER || process.env.CONTEXT === 'production')
  process.exit(1)
try {
  await sweep(process.argv.includes('--all'))
} catch {
  console.error('Falha ao revogar salas de homologação')
  process.exitCode = 1
}
