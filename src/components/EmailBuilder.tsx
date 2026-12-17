import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { SaveOutlined, SendOutlined } from '@mui/icons-material';
import Snackbar from '@mui/material/Snackbar';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import type { TReaderDocument } from '@usewaypoint/email-builder';
import { currentConfirmationPath, formAccountHeaders, formSessionMessage } from '../lib/form-confirmation';
import { parseWaypoint, waypointHtml } from '../lib/waypoint-document';
import App from './waypoint/App';
import type { LibraryProps } from './waypoint/App/SamplesDrawer';
import { openEmailSettings, resetDocument, useDocument, useSelectedMainTab } from './waypoint/documents/editor/EditorContext';
import './email-builder.css';

const theme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: '#ff843c', contrastText: '#101013' },
    secondary: { main: '#b698ff' },
    background: { default: '#101013', paper: '#18181d' },
    text: { primary: '#f8f7fa', secondary: '#bab8c2' },
    divider: '#2e2e37',
  },
  typography: { fontFamily: 'Inter, system-ui, sans-serif', fontSize: 14, button: { textTransform: 'none' } },
  shape: { borderRadius: 9 },
  components: {
    MuiTab: { styleOverrides: { root: { textTransform: 'none', minWidth: 44, paddingInline: 10 } } },
    MuiDrawer: { styleOverrides: { paper: { backgroundImage: 'none' } } },
    MuiDialog: { defaultProps: { fullWidth: true } },
    MuiInputLabel: { defaultProps: { shrink: true } },
  },
});

type Props = Omit<LibraryProps, 'onRename'> & {
  saved?: boolean;
  initialName: string;
  initialDocument: TReaderDocument;
  defaultTestRecipient: string;
  preview: string;
  subject: string;
  campaignPath?: string;
};

export default function EmailBuilder(props: Props) {
  const { endpoint, initialDocument, initialName, defaultTestRecipient, kind, id } = props;
  const document = useDocument();
  const view = useSelectedMainTab();
  const [preview, setPreview] = useState(props.preview);
  const [savedNotice, setSavedNotice] = useState(!!props.saved);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [testStatus, setTestStatus] = useState('');
  const [login, setLogin] = useState(false);

  useLayoutEffect(() => {
    let initial = initialDocument;
    if (location.hash.startsWith('#code/')) {
      try {
        initial = parseWaypoint(decodeURIComponent(atob(location.hash.slice(6))), false);
      } catch {
        setStatus('O modelo compartilhado é inválido. Abrimos o modelo original.');
      }
    }
    resetDocument(initial);
  }, [initialDocument]);

  const html = useMemo(() => {
    if (!document.root || (view !== 'html' && view !== 'preview')) return '';
    return waypointHtml(document, preview, '#', kind === 'marketing' ? { unsubscribe: '#' } : props.event === 'agency.invited' ? { agencyEmail: 'agencia@example.org' } : {});
  }, [document, preview, view, kind, props.event]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !form.current) return;
    const test = event.currentTarget !== form.current;
    const report = test ? setTestStatus : setStatus;
    const data = new FormData(form.current);
    const recipient = test ? String(new FormData(event.currentTarget).get('testRecipient')).trim() : '';
    if (test) data.set('testRecipient', recipient);
    data.set('action', test ? 'test' : 'save');
    report('');
    setLogin(false);
    try {
      const json = JSON.stringify(document);
      parseWaypoint(json);
      data.set('document', json);
    } catch (error) {
      report(error instanceof Error ? error.message : 'Confira o modelo.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: 'POST', body: data, headers: { Accept: 'application/json', ...formAccountHeaders(props.accountId) }, redirect: 'error' });
      const auth = formSessionMessage(response.status);
      if (auth) {
        setLogin(true);
        report(auth);
        return;
      }
      if (!response.ok) throw Error();
      const { result, location: saved } = await response.json();
      if (result === 'saved' && saved) {
        window.location.assign(saved);
        return;
      }
      const messages: Record<string, string> = {
        sent: 'O Resend aceitou o envio de teste para ' + recipient + '.',
        invalid: 'Confira o assunto, a prévia e os campos do modelo.',
        'invalid-recipient': 'Informe um e-mail válido para receber o teste.',
        'not-configured': 'O remetente do Resend precisa ser configurado.',
      };
      if (!messages[result]) throw Error();
      report(messages[result]);
    } catch {
      report(test ? 'Falha no teste. Confira o Resend antes de repetir.' : 'Falha ao salvar o rascunho.');
    } finally {
      setBusy(false);
    }
  }

  const confirmLogin = login && <a href={currentConfirmationPath()} target="_blank" rel="noopener">Confirmar acesso</a>;
  const settings = (
    <form id="email-settings" className="email-settings" ref={form} onSubmit={submit} onInput={() => setStatus('')} onInvalid={event => {
      event.preventDefault();
      const field = event.target as HTMLInputElement;
      if (field !== form.current?.querySelector(':invalid')) return;
      openEmailSettings();
      setStatus(field.validationMessage);
      requestAnimationFrame(() => field.focus());
    }}>
      <input type="hidden" name="id" value={id ?? ''} />
      <input type="hidden" name="event" value={props.event} />
      <input type="hidden" name="kind" value={kind} />
      <label>Nome interno<input name="name" required maxLength={100} defaultValue={initialName} /></label>
      <label>Assunto<input name="subject" required maxLength={160} defaultValue={props.subject} /></label>
      <label>Prévia na caixa de entrada<input name="preview" required maxLength={180} value={preview} onChange={e => setPreview(e.target.value)} /></label>
      {kind === 'marketing' && <label>Página da campanha<input name="campaignPath" maxLength={300} defaultValue={props.campaignPath} placeholder="/planos/comparar/" /></label>}
    </form>
  );
  const actions = (
    <div className="email-editor-actions">
      <button type="submit" form="email-settings" disabled={busy} className="primary-button" aria-label="Salvar rascunho" title="Salvar rascunho"><SaveOutlined fontSize="small" /><span>Salvar rascunho</span></button>
      <button type="button" className="email-secondary" aria-label="Testar envio" title="Testar envio" disabled={busy} onClick={() => {
        setTestStatus('');
        setLogin(false);
        dialog.current?.showModal();
      }}><SendOutlined fontSize="small" /><span>Testar envio</span></button>
    </div>
  );
  return <ThemeProvider theme={theme}>
    <div className="waypoint-app">
      {document.root && <App library={{ ...props, onRename: name => {
        const input = form.current?.elements.namedItem('name');
        if (input instanceof HTMLInputElement) input.value = name;
      } }} html={html} settings={settings} actions={actions} />}
    </div>
    <Snackbar open={!!status} onClose={() => setStatus('')} message={<>{status} {confirmLogin}</>} />
    <Snackbar open={savedNotice} message="Rascunho salvo." autoHideDuration={3500} onClose={() => setSavedNotice(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />
    <dialog className="email-test" ref={dialog} aria-labelledby="email-test-title" onCancel={event => { if (busy) event.preventDefault(); }}>
      <form onSubmit={submit}>
        <h2 id="email-test-title">Enviar e-mail de teste</h2>
        <label>Destinatário<input type="email" required name="testRecipient" maxLength={254} defaultValue={defaultTestRecipient} disabled={busy} /></label>
        <button className="primary-button" disabled={busy}>{busy ? 'Enviando…' : 'Enviar teste'}</button>
        <button type="button" className="email-secondary" disabled={busy} onClick={() => dialog.current?.close()}>Fechar</button>
        {testStatus && <p role="status">{testStatus} {confirmLogin}</p>}
      </form>
    </dialog>
  </ThemeProvider>;
}
