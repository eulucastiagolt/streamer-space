import { readSeo } from '../../lib/site-seo';
export const prerender = false;
export async function GET() {
  try {
    const {mode,ga,gtm} = (await readSeo()).settings;
    return Response.json({mode,id:mode==='ga'?ga:mode==='gtm'?gtm:''},{headers:{'Cache-Control':'public, max-age=60, s-maxage=60'}});
  } catch { return new Response(null,{status:503}); }
}
