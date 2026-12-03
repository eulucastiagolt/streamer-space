import type { APIRoute } from 'astro';
import { getLatestRelease, getReleaseAsset, versionFromTag } from '../../../lib/releases';

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    const release = await getLatestRelease('beta');
    if (release) {
      const name = `Streamer-Space_${versionFromTag(release.tag_name)}_amd64.AppImage`;
      const image = getReleaseAsset(release, asset => asset === name);
      const zsync = getReleaseAsset(release, asset => asset === `${name}.zsync`);
      if (image && zsync) {
        return new Response(null, {
          status: 302,
          headers: { Location: zsync, 'Cache-Control': 'public, max-age=60' },
        });
      }
    }
    return new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 503 });
  }
};
