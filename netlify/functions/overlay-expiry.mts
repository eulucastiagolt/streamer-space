import { deviceDb } from '../../src/lib/device-sessions'

export default async () => {
  if (process.env.OVERLAY_HTTPS !== 'true') return
  await deviceDb()`UPDATE ss_overlays SET room='[]', expires_at=NULL, revision=revision+1 WHERE expires_at<now()`
}
export const config = { schedule: '0 * * * *' }
