import { getPublishedPosts } from '../lib/blog';
import { siteOrigin } from '../lib/desktop-origin';
export const prerender = true;
export async function GET() {
  const posts = await getPublishedPosts();
  const paths = ['', 'download','faq','feedback','guia','documentacao/api-de-eventos','planos/comparar',
    'blog','changelog','privacidade','termos', ...posts.map(post=>'blog/'+post.id)];
  const urls = paths.map(path=>'<url><loc>'+siteOrigin+'/'+(path ? path.split('/').map(encodeURIComponent).join('/')+'/' : '')+'</loc></url>');
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+urls.join('\n')+'\n</urlset>',{
    headers:{'Content-Type':'application/xml; charset=utf-8'}
  });
}
