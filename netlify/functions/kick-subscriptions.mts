import { retryKickChannels } from '../../src/lib/kick-sources';

export default async () => {
  await retryKickChannels();
};

export const config = { schedule: '*/5 * * * *' };
