import ToggleSamplesPanelButton from './ToggleSamplesPanelButton';
import { useState, type FormEvent } from 'react';
import { MoreVert } from '@mui/icons-material';
import { currentConfirmationPath, formAccountHeaders, formSessionMessage } from '../../../../lib/form-confirmation';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, ListItem, Menu, MenuItem, TextField, Drawer, List, ListItemButton, ListItemText, Typography } from '@mui/material';
import { useSamplesDrawerOpen } from '../../documents/editor/EditorContext';

export const SAMPLES_DRAWER_WIDTH = 228;
type Template = { id: string; name: string; kind: string; version: string; linked: boolean };
const labels = { rename: 'Renomear', duplicate: 'Duplicar', delete: 'Excluir' };
type Action = keyof typeof labels;

export type LibraryProps = {
  templates: Template[];
  endpoint: string;
  accountId: string;
  onRename: (name: string) => void;
  templatePath: string;
  event: string;
  presets: { key: string; label: string }[];
  id?: string;
  kind: string;
};

export default function SamplesDrawer({ templates, templatePath, id, event, presets, endpoint, accountId, onRename }: LibraryProps) {
  const [items, setItems] = useState(templates);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [target, setTarget] = useState<Template>();
  const [action, setAction] = useState<Action>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [login, setLogin] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!target || !action || busy) return;
    const data = new FormData(e.currentTarget);
    if (action !== 'delete' && !String(data.get('name') ?? '').trim()) {
      setError('Informe um nome para o modelo.');
      return;
    }
    data.set('action', action);
    data.set('id', target.id);
    data.set('version', target.version);
    if (action === 'delete') data.set('confirm', 'yes');
    setBusy(true);
    setError('');
    setLogin(false);
    try {
      const response = await fetch(endpoint, { method: 'POST', body: data, headers: { ...formAccountHeaders(accountId), Accept: 'application/json' }, redirect: 'error' });
      const message = formSessionMessage(response.status);
      if (message) {
        setLogin(true);
        setError(message);
        return;
      }
      if (response.status === 409) {
        setError('O modelo mudou, foi excluído ou está vinculado a um evento. Atualize a página para conferir.');
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json();
      if (action === 'delete' && target.id === id) {
        window.location.assign(templatePath);
        return;
      }
      if (action === 'rename' && target.id === id) onRename(result.name);
      setItems(current => {
        const remaining = current.filter(item => item.id !== result.id);
        if (action === 'delete') return remaining;
        return [{ ...result, linked: action === 'rename' && target.linked }, ...remaining];
      });
      setAction(undefined);
    } catch {
      setError('Não foi possível concluir a operação. Confira a biblioteca antes de tentar novamente.');
    } finally {
      setBusy(false);
    }
  }


  return <Drawer variant="persistent" anchor="left" open={useSamplesDrawerOpen()}
    PaperProps={{ sx: { position: 'absolute', width: SAMPLES_DRAWER_WIDTH, p: 1 } }}>
    <Typography sx={{ p: 1.5, fontWeight: 700 }}>Biblioteca <ToggleSamplesPanelButton /></Typography>
    <List dense>
      <Typography sx={{ p: 1.5 }} variant="overline">Novo modelo</Typography>
      {presets.map(item => <ListItemButton key={item.key} component="a" href={templatePath + '?evento=' + item.key} selected={!id && event === item.key}>
        <ListItemText primary={item.label} secondary={item.key === 'checkout.abandoned' ? 'Marketing' : undefined} />
      </ListItemButton>)}
      {items.length > 0 && <Typography sx={{ p: 1.5 }} variant="overline">Modelos salvos</Typography>}
      {items.map(item => <ListItem key={item.id} disablePadding secondaryAction={
        <IconButton aria-label={'Opções de ' + item.name} aria-haspopup="menu" edge="end" onClick={e => {
          setTarget(item);
          setAnchor(e.currentTarget);
        }}><MoreVert fontSize="small" /></IconButton>
      }>
        <ListItemButton component="a" href={templatePath + '?id=' + item.id} selected={id === item.id}>
          <ListItemText primary={item.name} secondary={item.kind === 'marketing' ? 'Marketing' : 'Transacional'} />
        </ListItemButton>
      </ListItem>)}
    </List>
    <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
      {(Object.keys(labels) as Action[]).map(key => <MenuItem key={key}
        disabled={key === 'delete' && target?.linked}
        onClick={() => {
          setAnchor(null);
          setError('');
          setLogin(false);
          setAction(key);
        }}>{labels[key]}</MenuItem>)}
      {target?.linked && <Typography sx={{ px: 2, maxWidth: 240 }} variant="body2" color="text.secondary">
        Desvincule o modelo em Eventos antes de excluir.
      </Typography>}
    </Menu>
    {action && target && <Dialog open onClose={() => !busy && setAction(undefined)} maxWidth="xs" aria-labelledby="template-action">
      <form onSubmit={submit}>
        <DialogTitle id="template-action">{labels[action]} modelo</DialogTitle>
        <DialogContent>
          {action === 'delete' ? <DialogContentText sx={{ overflowWrap: 'anywhere' }}>
            Excluir “{target.name}” permanentemente? {target.id === id && 'As alterações não salvas deste modelo também serão perdidas.'}
          </DialogContentText> : <>
            {action === 'duplicate' && <DialogContentText>A cópia usa a última versão salva e fica sem vínculos com eventos.</DialogContentText>}
            <TextField autoFocus fullWidth required margin="normal" name="name" label="Nome do modelo" inputProps={{ maxLength: 100 }}
              defaultValue={action === 'rename' ? target.name : ('Cópia de ' + target.name).slice(0, 100)} />
          </>}
          {error && <Typography color="error" role="alert">{error} {login && <a href={currentConfirmationPath()} target="_blank" rel="noopener">Confirmar acesso</a>}</Typography>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setAction(undefined)}>Cancelar</Button>
          <Button disabled={busy} type="submit" variant="contained" color={action === 'delete' ? 'error' : 'primary'}>{labels[action]}</Button>
        </DialogActions>
      </form>
    </Dialog>}
  </Drawer>;
}
