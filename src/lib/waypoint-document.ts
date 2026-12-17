import { ReaderDocumentSchema, renderToStaticMarkup, type TReaderDocument } from '@usewaypoint/email-builder';

export function parseWaypoint(value: string, requireAction = true) {
  if (value.length > 250_000) throw Error('O documento excede o tamanho permitido.');
  const input = JSON.parse(value);
  if (!input || Object.keys(input).length > 500) throw Error('Documento inválido.');
  const parsed = ReaderDocumentSchema.safeParse(input);
  if (!parsed.success || parsed.data.root?.type !== 'EmailLayout') throw Error('Confira o formato do documento.');
  const source = parsed.data;
  const document: TReaderDocument = {};
  let actions = 0;
  function visit(id: string, depth: number, visible = true) {
    const block = source[id];
    if (depth > 16 || !/^[\w-]{1,100}$/.test(id) || id in document || !block ||
        (depth > 0 && block.type === 'EmailLayout')) throw Error('Estrutura de blocos inválida.');
    document[id] = block;
    if (block.type === 'ColumnsContainer') {
      const props = block.data.props;
      props?.columns.forEach((column, index) => {
        column.childrenIds.forEach(child => visit(child, depth + 1, visible && index < (props.columnsCount ?? 2)));
      });
    } else if (block.type === 'Container' || block.type === 'EmailLayout') {
      const children = block.type === 'Container' ? block.data.props?.childrenIds : block.data.childrenIds;
      children?.forEach(child => visit(child, depth + 1, visible));
    } else if (block.type === 'Button' && block.data.props?.url === '#acao') {
      if (visible && block.data.props.text?.trim()) actions++;
    } else if (block.type === 'Button' || block.type === 'Image' || block.type === 'Avatar') {
      const links = block.type === 'Avatar' ? [block.data.props?.imageUrl] :
        block.type === 'Image' ? [block.data.props?.url, block.data.props?.linkHref] : [block.data.props?.url];
      for (const link of links) {
        if (!link) continue;
        const url = URL.parse(link);
        if (url?.protocol !== 'https:' || url.username || url.password) throw Error('Use links HTTPS em botões e imagens.');
      }
    }
  }
  visit('root', 0);
  if (requireAction && actions !== 1) throw Error('Selecione um botão com texto e marque “Usar link do evento ou campanha” em um único bloco.');
  return document;
}

export function waypointHtml(source: TReaderDocument, preview: string, action: string,
  options: { agencyEmail?: string; unsubscribe?: string }) {
  const document = structuredClone(source);
  const root = document.root;
  if (root.type !== 'EmailLayout') throw Error('Documento inválido');
  const children = root.data.childrenIds ??= [];
  function append(block: TReaderDocument[string]) {
    let id = 'system-' + children.length;
    while (id in document) id += '-';
    document[id] = block;
    children.push(id);
  }
  for (const block of Object.values(document)) {
    if (block.type === 'Button' && block.data.props?.url === '#acao') block.data.props.url = action;
  }
  const style = { textAlign: 'center', padding: { top: 12, bottom: 16, left: 24, right: 24 } } as const;
  if (options.agencyEmail) append({ type: 'Text', data: { style, props: {
    text: 'Conta Google do convite — ' + options.agencyEmail + '. O convite expira em 48 horas e só pode ser usado uma vez.',
  } } });
  if (options.unsubscribe) append({ type: 'Button', data: { style, props: {
    text: 'Cancelar recebimento', url: options.unsubscribe, buttonBackgroundColor: '#ff843c', buttonTextColor: '#101013',
  } } });
  const escaped = preview.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const preheader = '<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">' + escaped + '</div>';
  return renderToStaticMarkup(document, { rootBlockId: 'root' })
    .replace(/<html>(<head>)?/, (_, head) => '<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' + (head ? '' : '</head>'))
    .replace('<body>', () => '<body>' + preheader);
}
