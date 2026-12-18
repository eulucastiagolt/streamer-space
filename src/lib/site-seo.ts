import './local-env.ts';
import { deviceDb } from './device-sessions.ts';
import { siteOrigin } from './desktop-origin.ts';

export const robotsDefault = ['User-agent: *','Allow: /','Disallow: /admin/','Disallow: /conta/',
  'Disallow: /api/','Disallow: /agencia/','Disallow: /convite/','Disallow: /i/', '', 'Sitemap: '+siteOrigin+'/sitemap.xml'].join('\n');

export const defaults = { title:'', description:'', google:'', bing:'', ga:'', gtm:'', mode:'off', robots:robotsDefault, ads:'' };
export function parseSettings(form: URLSearchParams) {
  const data = {...defaults};
  for (const key of Object.keys(data) as (keyof typeof data)[]) {
    const value = form.get(key);
    if (value === null) return 'Formulário incompleto. Recarregue a página.';
    data[key] = value.replaceAll('\r\n','\n').trim();
  }
  data.ga = data.ga.toUpperCase();
  data.gtm = data.gtm.toUpperCase();
  if (data.title.length>120 || data.description.length>320) return 'Revise o título e a descrição.';
  if ([data.google,data.bing].some(v=>v && !/^[\w-]{4,200}$/.test(v))) return 'Cole apenas o conteúdo do código de verificação.';
  if (data.ga && !/^G-[A-Z0-9]{4,20}$/.test(data.ga)) return 'Informe um ID de medição iniciado por G-.';
  if (data.gtm && !/^GTM-[A-Z0-9]{4,20}$/.test(data.gtm)) return 'Informe um contêiner iniciado por GTM-.';
  if (!['off','ga','gtm'].includes(data.mode) || data.mode==='ga' && !data.ga || data.mode==='gtm' && !data.gtm)
    return 'Preencha o ID da integração selecionada.';
  data.robots ||= robotsDefault;
  if ([data.robots,data.ads].some(v=>v.length>16000 || /[<>\x00-\x08\x0b-\x1f]/.test(v))) return 'Revise os arquivos de texto. HTML e scripts não são permitidos.';
  if (!/^user-agent:\s*\S+/im.test(data.robots)) return 'Inclua uma regra User-agent em robots.txt.';
  for (const line of data.ads.split('\n')) {
    const entry = line.split('#')[0].trim();
    if (entry && !/^(?:[\w-]+\s*=\s*.+|[\w.-]+\.[\w-]+\s*,\s*[^,]+,\s*(?:DIRECT|RESELLER)(?:\s*,\s*[^,]+)?)$/i.test(entry))
      return 'Confira os registros de ads.txt. Use uma linha por vendedor.';
  }
  return data;
}

export async function readSeo() {
  const [row] = await deviceDb()`SELECT settings, revision, updated_at FROM ss_site_seo WHERE singleton`;
  if (!row) throw Error('SEO indisponível');
  return { settings: {...defaults,...row.settings} as typeof defaults, revision: Number(row.revision), updatedAt: row.updated_at };
}

export function publicFile(field: 'robots'|'ads') {
  return async () => {
    const headers = {'Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=60'};
    try {
      const value = (await readSeo()).settings[field];
      return new Response(value ? value+'\n' : null, {status:value ? 200 : 404,headers});
    } catch {
      return new Response(null,{status:503,headers:{...headers,'Cache-Control':'no-store'}});
    }
  };
}
