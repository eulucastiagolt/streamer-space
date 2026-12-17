import { renderToStaticMarkup, type TReaderDocument } from '@usewaypoint/email-builder';
import { z } from 'zod';

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const alignment = z.enum(['left', 'center', 'right']);
const url = z.string().max(2048).refine(value => {
  const parsed = URL.parse(value);
  return parsed?.protocol === 'https:' && !parsed.username && !parsed.password;
}, 'Use um endereço HTTPS válido.');
const text = z.string().trim().min(1).max(3000);

export const emailBlockLimit = 40;
export const emailFonts = {
  MODERN_SANS: { label: 'Sans moderna', css: '"Helvetica Neue", "Arial Nova", "Nimbus Sans", Arial, sans-serif' },
  MODERN_SERIF: { label: 'Serif moderna', css: 'Charter, "Bitstream Charter", "Sitka Text", Cambria, serif' },
  MONOSPACE: { label: 'Monoespaçada', css: '"Nimbus Mono PS", "Courier New", Cutive Mono, monospace' },
} as const;
export const emailDesignSchema = z.object({
  background: color,
  canvas: color,
  foreground: color,
  accent: color,
  border: color.nullable().optional(),
  radius: z.number().int().min(0).max(40).optional(),
  font: z.enum(['MODERN_SANS', 'MODERN_SERIF', 'MONOSPACE']).optional(),
  blocks: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('Heading'), text: text.max(120), align: alignment }),
    z.object({ type: z.literal('Text'), text, align: alignment }),
    z.object({ type: z.literal('Image'), text: text.max(180), url }),
    z.object({ type: z.literal('Button'), text: text.max(60), url, align: alignment }),
    z.object({ type: z.literal('Action'), text: text.max(60), align: alignment }),
    z.object({ type: z.literal('Divider') }),
    z.object({ type: z.literal('Spacer'), height: z.number().int().min(4).max(80) }),
  ])).min(1).max(emailBlockLimit).refine(blocks => blocks.filter(block => block.type === 'Action').length === 1),
});

export type EmailDesign = z.infer<typeof emailDesignSchema>;
export type EmailBlock = EmailDesign['blocks'][number];

type LegacyBody = { title: string; message: string; button: string; note: string };

export function designFromLegacy({ title, message, button, note }: LegacyBody): EmailDesign {
  return {
    background: '#101013', canvas: '#18181d', foreground: '#f8f7fa', accent: '#ff843c',
    blocks: [
      { type: 'Heading', text: title, align: 'left' },
      { type: 'Text', text: message, align: 'left' },
      { type: 'Action', text: button, align: 'left' },
      ...(note ? [{ type: 'Text', text: note, align: 'left' } as const] : []),
    ],
  };
}

type EmailOptions = { agencyEmail?: string; unsubscribe?: string };
const inviteNote = 'O convite expira em 48 horas e só pode ser usado uma vez.';
const brand = 'Streamer Space';
const signature = 'Equipe Streamer Space';
const unsubscribeLabel = 'Cancelar recebimento';

function escapeText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function buildEmailDocument(design: EmailDesign, preview: string, actionUrl: string, options: EmailOptions) {
  const document: TReaderDocument = {};
  const childrenIds: string[] = [];
  const plain: string[] = [];

  function add(block: TReaderDocument[string]) {
    const id = 'block-' + childrenIds.length;
    childrenIds.push(id);
    document[id] = block;
  }

  function addText(value: string, align: 'left' | 'center' | 'right' = 'left', fontSize = 16, bold = false) {
    const padding = { top: 8, bottom: 8, left: 24, right: 24 };
    value.split('\n').forEach((line, index, lines) => add({
      type: 'Text',
      data: {
        style: { fontSize, fontWeight: bold ? 'bold' : 'normal', textAlign: align,
          padding: { ...padding, top: index === 0 ? 8 : 0, bottom: index === lines.length - 1 ? 8 : 0 } },
        props: { text: line || '\u00a0' },
      },
    }));
    plain.push(value);
  }

  function addButton(label: string, href: string, align: 'left' | 'center' | 'right') {
    const rgb = [1, 3, 5].map(index => parseInt(design.accent.slice(index, index + 2), 16) / 255);
    const [r, g, b] = rgb.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    const darkText = r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179;
    add({ type: 'Button', data: {
      style: { textAlign: align, padding: { top: 12, bottom: 12, left: 24, right: 24 } },
      props: { text: label, url: href, buttonStyle: 'pill', buttonBackgroundColor: design.accent,
        buttonTextColor: darkText ? '#000000' : '#ffffff' },
    } });
    plain.push(label + '\n' + href);
  }

  add({ type: 'Html', data: { props: { contents:
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">' + escapeText(preview) + '</div>',
  } } });
  addText(brand, 'left', 16, true);
  for (const block of design.blocks) {
    switch (block.type) {
      case 'Heading':
        add({ type: 'Heading', data: {
          style: { fontWeight: 'bold', textAlign: block.align, padding: { top: 12, bottom: 8, left: 24, right: 24 } },
          props: { text: block.text, level: 'h1' },
        } });
        plain.push(block.text);
        break;
      case 'Text':
        addText(block.text, block.align);
        break;
      case 'Image':
        if (block.url && url.safeParse(block.url).success) {
          add({ type: 'Image', data: {
            style: { textAlign: 'center', padding: { top: 8, bottom: 8, left: 24, right: 24 } },
            props: { url: block.url, alt: block.text, width: 512 },
          } });
        }
        plain.push(block.text);
        break;
      case 'Button':
        addButton(block.text, url.safeParse(block.url).success ? block.url : '#', block.align);
        break;
      case 'Action':
        if (options.agencyEmail) addText('Conta Google do convite\n' + options.agencyEmail);
        addButton(block.text, actionUrl, block.align);
        if (options.agencyEmail) addText(inviteNote, 'left', 14);
        break;
      case 'Divider':
        add({ type: 'Divider', data: {
          style: { padding: { top: 10, bottom: 10, left: 24, right: 24 } },
          props: { lineColor: design.foreground, lineHeight: 1 },
        } });
        break;
      case 'Spacer':
        add({ type: 'Spacer', data: { props: { height: block.height } } });
        break;
    }
  }
  addText(signature, 'center', 14);
  if (options.unsubscribe) addButton(unsubscribeLabel, options.unsubscribe, 'center');

  document.root = { type: 'EmailLayout', data: {
    backdropColor: design.background, canvasColor: design.canvas, textColor: design.foreground,
    fontFamily: design.font ?? 'MODERN_SANS', borderColor: design.border, borderRadius: design.radius, childrenIds,
  } };
  return { document, text: plain.filter(Boolean).join('\n\n') };
}

export function renderEmailDesign(design: EmailDesign, preview: string, actionUrl: string, options: EmailOptions) {
  const { document, text } = buildEmailDocument(design, preview, actionUrl, options);
  return {
    html: renderToStaticMarkup(document, { rootBlockId: 'root' }).replace(/<html>(<head>)?/, (_, head) =>
      '<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      (head ? '' : '</head>')),
    text,
  };
}
