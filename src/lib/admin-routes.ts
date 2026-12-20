export const adminSections = {
  resumo: 'Resumo',
  contas: 'Contas',
  assinaturas: 'Assinaturas',
  pagamentos: 'Pagamentos',
  atrasos: 'Atrasos',
  renovacoes: 'Renovações',
  parceiros: 'Parceiros',
  beneficios: 'Benefícios',
  cupons: 'Cupons',
  convites: 'Convites',
  beneficiarios: 'Beneficiários',
  auditoria: 'Auditoria',
} as const;

export type AdminSection = keyof typeof adminSections;

export const createLabels: Partial<Record<AdminSection,string>> = {
  parceiros:'Cadastrar parceiro', beneficios:'Cadastrar benefício', cupons:'Cadastrar cupom',
  convites:'Criar convite', beneficiarios:'Conceder Pro',
};

export function adminPath(section: AdminSection, options: Record<string, string | undefined> = {}) {
  const path = section === 'resumo' ? '/admin/' : '/admin/' + section + '/';
  const create = (section==='cupons' && (options.benefit || options.partner)) ||
    ((section==='convites' || section==='beneficiarios') && options.partner);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) if (value) params.set(key, value);
  return path + (create ? 'cadastro/' : '') + (params.size ? '?' + params : '');
}

export function adminSectionForTitle(title: string): AdminSection {
  return (Object.keys(adminSections) as AdminSection[]).find(key => adminSections[key] === title) ?? 'resumo';
}

export const adminEmailSections = {
  templates: 'Templates',
  eventos: 'Eventos',
  campanhas: 'Campanhas',
  leads: 'Leads de checkout',
} as const;

export type AdminEmailSection = keyof typeof adminEmailSections;

export function isAdminEmailSection(section?: string | null): section is AdminEmailSection {
  return !!section && Object.hasOwn(adminEmailSections, section);
}

export function adminEmailPath(section: AdminEmailSection) {
  return '/admin/emails/' + section + '/';
}
