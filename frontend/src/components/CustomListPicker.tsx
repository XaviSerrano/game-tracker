import { useEffect, useState, type FormEvent } from 'react';
import { ListPlus, LoaderCircle, Plus, RefreshCw, X } from 'lucide-react';
import { apiFetch, userErrorMessage } from '../api.ts';
import type { CustomList, Game } from '../types.ts';
import { useLanguage } from '../i18n.tsx';
import { Dialog } from './Dialog.tsx';
import { useActionNotice } from './ActionNotice.tsx';

interface CustomListPickerProps {
  game: Game | null;
  userId: string;
  token: string;
  onClose: () => void;
  onMembershipChange?: (gameId: number, isInAnyList: boolean) => void;
}

function listContains(list: { games?: Game[]; gameIds?: number[] }, igdbId: number): boolean {
  if (Array.isArray(list.gameIds)) return list.gameIds.includes(igdbId);
  return Array.isArray(list.games) && list.games.some(entry => entry.igdbId === igdbId);
}

export function CustomListPicker({ game, userId, token, onClose, onMembershipChange }: CustomListPickerProps) {
  const { t } = useLanguage();
  const notice = useActionNotice();
  const [lists, setLists] = useState<CustomList[]>([]);
  const [membership, setMembership] = useState<Record<string, boolean>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadedRequestKey, setLoadedRequestKey] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [creatingList, setCreatingList] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const loadingLists = Boolean(game && loadedRequestKey !== `${userId}:${game.igdbId}:${reloadToken}`);

  useEffect(() => {
    if (!game) return;
    const controller = new AbortController();
    const requestKey = `${userId}:${game.igdbId}:${reloadToken}`;
    setLoadError(false);
    const load = async () => {
      try {
        const response = await apiFetch(`/api/lists?userId=${encodeURIComponent(userId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal
        });
        if (!response.ok) throw new Error('Could not load lists');
        const data: (CustomList & { games?: Game[]; gameIds?: number[] })[] = await response.json();
        if (controller.signal.aborted) return;
        setLists(data);
        setMembership(Object.fromEntries(data.map(list => [list.id, listContains(list, game.igdbId)])));
        setLoadError(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('Could not load custom lists for the picker:', error);
        setLoadError(true);
      } finally {
        if (!controller.signal.aborted) setLoadedRequestKey(requestKey);
      }
    };
    void load();
    return () => controller.abort();
  }, [game, userId, token, reloadToken]);

  const toggleList = async (list: CustomList) => {
    if (!game || updatingId) return;
    setUpdatingId(list.id);
    const contains = membership[list.id] === true;
    try {
      // Add and remove are single atomic, idempotent requests: no read-modify-write of the whole
      // list, so a slow or repeated request can never drop other games from it.
      const update = contains
        ? await apiFetch(`/api/lists/${encodeURIComponent(list.id)}/games/${game.igdbId}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` }
          })
        : await apiFetch(`/api/lists/${encodeURIComponent(list.id)}/games`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ gameId: game.igdbId })
          });
      const data: { gameIds?: number[]; error?: string } = await update.json();
      if (!update.ok) throw new Error(data.error || 'No se pudo actualizar la lista personalizada.');
      const isInList = Array.isArray(data.gameIds) ? data.gameIds.includes(game.igdbId) : !contains;
      const nextMembership = { ...membership, [list.id]: isInList };
      setMembership(nextMembership);
      onMembershipChange?.(game.igdbId, Object.values(nextMembership).some(Boolean));
      notice.success(isInList ? t('Juego añadido a la lista personalizada.') : t('Juego eliminado de la lista personalizada.'));
    } catch (error) {
      console.error('Could not update a custom list from the game picker:', error);
      notice.error(t(userErrorMessage(error, 'No se pudo actualizar la lista personalizada.')));
    } finally {
      setUpdatingId(null);
    }
  };

  const createListWithGame = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newListName.trim();
    if (!game || !name || creatingList) return;

    setCreatingList(true);
    try {
      const response = await apiFetch('/api/lists', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ name, description: '', gameIds: [game.igdbId] })
      });
      const createdList: CustomList & { error?: string } = await response.json();
      if (!response.ok) throw new Error(createdList.error || 'No se pudo crear la lista.');

      setLists(previous => [createdList, ...previous.filter(list => list.id !== createdList.id)]);
      setMembership(previous => ({ ...previous, [createdList.id]: true }));
      setNewListName('');
      setShowCreateForm(false);
      onMembershipChange?.(game.igdbId, true);
      notice.success(t('Lista creada y juego añadido a ella.'));
    } catch (error) {
      console.error('Could not create a custom list from the game picker:', error);
      notice.error(t(userErrorMessage(error, 'No se pudo crear la lista.')));
    } finally {
      setCreatingList(false);
    }
  };

  if (!game) return null;
  return (
    <Dialog label={t('Añadir a lista personalizada')} onClose={onClose} closeOnBackdrop>
      <section className="w-full max-w-sm space-y-3 rounded-2xl border border-slate-850 bg-[#0f121d] p-5 shadow-2xl" aria-labelledby="custom-list-picker-title">
        <header className="flex items-center justify-between">
          <h2 id="custom-list-picker-title" className="flex items-center gap-2 text-sm font-bold text-slate-200"><ListPlus className="size-4 text-accent" aria-hidden="true" />{t('Añadir a lista personalizada')}</h2>
          <button type="button" onClick={onClose} aria-label={t('Cerrar')} className="rounded p-1 text-slate-400 hover:text-white focus-visible:outline-2 focus-visible:outline-accent"><X className="size-4" aria-hidden="true" /></button>
        </header>
        <p className="text-xs text-slate-300">{game.name}</p>
        {loadingLists ? (
          <div role="status" className="flex items-center justify-center gap-2 py-6 text-xs text-slate-400">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-accent" />
            {t('Cargando tus listas...')}
          </div>
        ) : loadError ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-4 text-center">
            <p className="text-xs text-red-300">{t('No se pudieron cargar tus listas.')}</p>
            <button
              type="button"
              onClick={() => setReloadToken(value => value + 1)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-800 px-4 text-xs font-semibold text-white transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              {t('Reintentar')}
            </button>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            {lists.length === 0 ? (
              <p className="text-center text-xs text-slate-400">{t('Todavía no tienes listas personalizadas creadas.')}</p>
            ) : (
              <div className="max-h-64 space-y-1.5 overflow-y-auto">
                {lists.map(list => {
                  const added = membership[list.id] === true;
                  const updating = updatingId === list.id;
                  return <button key={list.id} type="button" onClick={() => void toggleList(list)} disabled={updatingId !== null || creatingList} aria-pressed={added} className={`flex min-h-11 w-full items-center justify-between rounded-xl border p-2.5 text-left text-xs transition focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 ${added ? 'border-accent/30 bg-accent/10 text-accent' : 'border-slate-800 bg-[#07090e] text-slate-200 hover:border-accent/30 hover:text-accent'}`}>
                    <span>{list.name}</span><span>{updating ? t('Actualizando...') : added ? `✓ ${t('Añadido')}` : `${t('Añadir')} +`}</span>
                  </button>;
                })}
              </div>
            )}
            {showCreateForm ? (
              <form onSubmit={createListWithGame} className="space-y-3 rounded-xl border border-slate-800 bg-[#090c12] p-3">
                <div className="space-y-1.5">
                  <label htmlFor="picker-new-list-name" className="text-xs font-semibold text-slate-300">{t('Nombre de la lista')}</label>
                  <input
                    id="picker-new-list-name"
                    type="text"
                    required
                    maxLength={80}
                    autoFocus
                    value={newListName}
                    onChange={event => setNewListName(event.target.value)}
                    placeholder={t('Nombre de la lista')}
                    className="min-h-11 w-full rounded-lg border border-slate-700 bg-[#0f121d] px-3 text-sm text-white placeholder:text-slate-500 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={creatingList}
                    onClick={() => { setShowCreateForm(false); setNewListName(''); }}
                    className="inline-flex min-h-10 flex-1 items-center justify-center rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
                  >
                    {t('Cancelar')}
                  </button>
                  <button
                    type="submit"
                    disabled={creatingList || !newListName.trim()}
                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-3 text-xs font-bold text-on-accent transition hover:bg-accent-hover disabled:opacity-50"
                  >
                    {creatingList ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : <Plus aria-hidden="true" className="size-3.5" />}
                    {t(creatingList ? 'Creando...' : 'Crear lista y añadir juego')}
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                disabled={updatingId !== null}
                onClick={() => setShowCreateForm(true)}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-xs font-bold text-on-accent transition hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
              >
                <ListPlus aria-hidden="true" className="size-4" />
                {t('Crear una lista nueva')}
              </button>
            )}
          </div>
        )}
      </section>
    </Dialog>
  );
}
