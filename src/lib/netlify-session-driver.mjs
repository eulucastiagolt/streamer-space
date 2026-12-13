import { getStore } from '@netlify/blobs';

export default function netlifySessionDriver() {
  const store = () => getStore('astro-sessions', { consistency: 'strong' });

  return {
    getItem: key => store().get(key),
    async setItem(key, value) {
      await store().set(key, value);
    },
    async removeItem(key) {
      await store().delete(key);
    },
  };
}
