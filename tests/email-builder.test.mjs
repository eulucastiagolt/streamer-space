import test from 'node:test';
import assert from 'node:assert/strict';
import { agencyEmailContent, readEmailContent, recoveryEmailContent, renderEmail } from '../src/lib/email-content.ts';
import { designFromLegacy } from '../src/lib/email-design.ts';

function fields(content, design = designFromLegacy(content)) {
  const data = new FormData();
  data.set('subject', content.subject);
  data.set('preview', content.preview);
  data.set('design', JSON.stringify(design));
  return data;
}

test('saved visual templates keep the dynamic invitation and escape editor text', () => {
  const design = designFromLegacy(agencyEmailContent);
  design.border = '#aabbcc';
  design.radius = 20;
  design.font = 'MODERN_SERIF';
  design.blocks.unshift({ type: 'Text', text: '<script>alert(1)</script>\nSegunda linha', align: 'left' });
  const data = fields(agencyEmailContent, design);
  data.set('preview', '<img src=x onerror=alert(1)>');
  const saved = JSON.parse(JSON.stringify(readEmailContent(data, 'transactional')));
  const link = 'https://streamerspace.com.br/agencia/ativar/?token=a&next=b';
  const { html, text } = renderEmail(saved, link, { agencyEmail: 'agencia@example.org' });
  assert.match(html, /border-radius:20px;border:1px solid #aabbcc/);
  assert.match(html, /font-family:Charter/);
  assert.match(html, /token=a&amp;next=b/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script|<img src=x/);
  assert.match(text, /agencia@example\.org/);
  assert.match(text, /48 horas/);
  assert.ok(text.includes(link));
});

test('visual templates preserve both unsubscribe formats and legacy templates still render', () => {
  const data = fields(recoveryEmailContent);
  data.set('campaignPath', '/planos/comparar/');
  const saved = readEmailContent(data, 'marketing');
  assert.equal(saved.campaignPath, '/planos/comparar/');
  const action = 'https://streamerspace.com.br/conta/faturamento/';
  for (const content of [saved, recoveryEmailContent]) {
    for (const unsubscribe of ['{{{RESEND_UNSUBSCRIBE_URL}}}', 'https://streamerspace.com.br/emails/cancelar/?k=test']) {
      const output = renderEmail(content, action, { unsubscribe });
      assert.ok(output.html.includes('href="' + unsubscribe + '"'));
      assert.ok(output.text.includes(unsubscribe));
      assert.ok(output.html.includes('href="' + action + '"'));
    }
  }
});

test('the form rejects unsafe links, injected HTML blocks and missing system actions', () => {
  const invalid = [
    [{ type: 'Action', text: 'Abrir', align: 'left' }, { type: 'Image', text: 'Imagem', url: 'data:text/html,malicious' }],
    [{ type: 'Action', text: 'Abrir', align: 'left' }, { type: 'Html', contents: '<script></script>' }],
    [{ type: 'Text', text: 'Sem ação', align: 'left' }],
    [{ type: 'Action', text: 'Abrir', align: 'left' }, { type: 'Action', text: 'Abrir novamente', align: 'right' }],
  ];
  for (const blocks of invalid) {
    assert.throws(() => readEmailContent(fields(agencyEmailContent, { ...designFromLegacy(agencyEmailContent), blocks }), 'transactional'));
  }
});

test('Waypoint preserves nested layouts and resolves only the system button for delivery', async () => {
  const { editorDocument, emailPresets } = await import('../src/lib/email-content.ts');
  for (const preset of Object.values(emailPresets)) {
    const document = editorDocument(preset);
    document.root.data.childrenIds.push('columns');
    document.columns = { type: 'ColumnsContainer', data: { props: { columnsCount: 2, columns: [
      { childrenIds: ['container'] }, { childrenIds: ['avatar'] }, { childrenIds: [] },
    ] } } };
    document.container = { type: 'Container', data: { props: { childrenIds: ['html'] } } };
    document.html = { type: 'Html', data: { props: { contents: '<strong>Olá</strong><script>bad()</script>' } } };
    document.avatar = { type: 'Avatar', data: { props: { imageUrl: 'https://example.org/avatar.png' } } };
    const form = new FormData();
    form.set('subject', preset.subject);
    form.set('preview', preset.preview);
    form.set('document', JSON.stringify(document));
    const saved = readEmailContent(form, 'marketing');
    const result = renderEmail(saved, 'https://example.org/activate', { unsubscribe: '{{{RESEND_UNSUBSCRIBE_URL}}}' });
    assert.match(result.html, /<strong>Olá<\/strong>/);
    assert.doesNotMatch(result.html, /bad\(\)|#acao/);
    assert.match(result.text, /https:\/\/example.org\/activate/);
    assert.ok(result.text.includes('{{{RESEND_UNSUBSCRIBE_URL}}}'));
    assert.ok(JSON.stringify(saved.document).includes('#acao'));
    document.container.data.props.childrenIds = ['columns'];
    form.set('document', JSON.stringify(document));
    assert.throws(() => readEmailContent(form, 'marketing'));
  }
});
