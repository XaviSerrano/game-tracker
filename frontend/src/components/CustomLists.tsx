import { apiFetch, userErrorMessage } from '../api.ts';
import React, { useState, useEffect } from 'react';
import { CustomList, Game, User } from '../types.ts';
import { ListPlus, Trash2, Library, CheckSquare, Plus, FileSpreadsheet, Pencil, Save, X, Search, Check, LoaderCircle, RefreshCw } from 'lucide-react';
import { useLanguage } from '../i18n.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { GameCard } from './GameCard.tsx';
import { useIsMobileLayout } from '../hooks/useIsMobileLayout.ts';
import { useActionNotice } from './ActionNotice.tsx';

interface CustomListsProps {
  currentUser: User;
  onSelectGame: (gameId: number) => void;
  onSelectUser: (userId: string) => void;
  token: string;
}

export const CustomLists: React.FC<CustomListsProps> = ({ currentUser, onSelectGame, onSelectUser, token }) => {
  const { t } = useLanguage();
  const notice = useActionNotice();
  const useMobileCardLayout = useIsMobileLayout();
  const [lists, setLists] = useState<(CustomList & { author: User, games: Game[] })[]>([]);
  const [selectedList, setSelectedList] = useState<(CustomList & { author: User, games: Game[] }) | null>(null);
  const [isEditingList, setIsEditingList] = useState(false);
  const [editListName, setEditListName] = useState('');
  const [editListDescription, setEditListDescription] = useState('');
  const [savingList, setSavingList] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [creatingList, setCreatingList] = useState(false);
  const [confirmation, setConfirmation] = useState<
    { type: 'list'; id: string } | { type: 'game'; id: number } | null
  >(null);

  // Mode forms
  const [isCreating, setIsCreating] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListDesc, setNewListDesc] = useState('');
  const [gameSearch, setGameSearch] = useState('');
  const [gameSearchResults, setGameSearchResults] = useState<Game[]>([]);
  const [selectedGames, setSelectedGames] = useState<Game[]>([]);
  const [searchingGames, setSearchingGames] = useState(false);
  const [gameSearchError, setGameSearchError] = useState('');
  const [selectedGameIds, setSelectedGameIds] = useState<number[]>([]);
  const [updatingGameId, setUpdatingGameId] = useState<number | null>(null);

  const fetchLists = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await apiFetch(`/api/lists?userId=${encodeURIComponent(currentUser.id)}`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (!res.ok) throw new Error('Could not load lists');
      const data = await res.json();
      setLists(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
      // Keep whatever was already on screen and show the error instead of a misleading empty state.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLists();
  }, []);

  useEffect(() => {
    const query = gameSearch.trim();
    const canSearchCurrentList = Boolean(selectedList && selectedList.userId === currentUser.id);
    if ((!isCreating && !canSearchCurrentList) || query.length < 2) {
      setGameSearchResults([]);
      setSearchingGames(false);
      setGameSearchError('');
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setSearchingGames(true);
      setGameSearchError('');
      try {
        const params = new URLSearchParams({ q: query, limit: '24', sort: 'popularity' });
        const response = await apiFetch(`/api/games/search?${params}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || 'No se pudo buscar en el catálogo.');
        setGameSearchResults(Array.isArray(data?.items) ? data.items : []);
      } catch (error) {
        if (controller.signal.aborted) return;
        setGameSearchResults([]);
        setGameSearchError(userErrorMessage(error, 'Error al buscar juegos.'));
      } finally {
        if (!controller.signal.aborted) setSearchingGames(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [gameSearch, isCreating, selectedList?.id, selectedList?.userId, currentUser.id]);

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    // Ignore repeated taps while the first request is still running: it would create duplicates.
    if (!newListName.trim() || creatingList) return;

    setCreatingList(true);
    try {
      const res = await apiFetch('/api/lists', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: newListName,
          description: newListDesc,
          gameIds: selectedGameIds
        })
      });

      const created = await res.json();
      if (!res.ok) throw new Error(created?.error || 'No se pudo crear la lista.');
      setNewListName('');
      setNewListDesc('');
      setSelectedGameIds([]);
      setSelectedGames([]);
      setGameSearch('');
      setIsCreating(false);
      void fetchLists();
      notice.success(t('Lista personalizada creada.'));
    } catch (err) {
      console.error(err);
      notice.error(t(userErrorMessage(err, 'No se pudo crear la lista.')));
    } finally {
      setCreatingList(false);
    }
  };

  const handleDeleteList = async (listId: string) => {
    try {
      const res = await apiFetch(`/api/lists/${listId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (!res.ok) throw new Error('No se pudo eliminar la lista.');
      setIsEditingList(false);
      setSelectedList(null);
      void fetchLists();
      notice.success(t('Lista personalizada eliminada.'));
    } catch (err) {
      console.error(err);
      notice.error(t(userErrorMessage(err, 'No se pudo eliminar la lista.')));
    }
  };

  const handleUpdateListDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedList || !editListName.trim() || savingList) return;

    setSavingList(true);
    try {
      const name = editListName.trim();
      const description = editListDescription.trim();
      const res = await apiFetch(`/api/lists/${selectedList.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ name, description })
      });
      if (!res.ok) throw new Error('No se pudieron guardar los cambios de la lista.');

      const updatedList = { ...selectedList, name, description };
      setSelectedList(updatedList);
      setLists(previous => previous.map(list => list.id === updatedList.id ? { ...list, ...updatedList } : list));
      setIsEditingList(false);
      notice.success(t('Lista actualizada.'));
    } catch (err) {
      console.error(err);
      notice.error(t(userErrorMessage(err, 'No se pudieron guardar los cambios de la lista.')));
    } finally {
      setSavingList(false);
    }
  };

  const handleRemoveGameFromList = async (gameId: number) => {
    if (!selectedList) return;

    try {
      // Single atomic request: it only touches this game, never rewrites the rest of the list.
      const res = await apiFetch(`/api/lists/${encodeURIComponent(selectedList.id)}/games/${gameId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'No se pudo eliminar el juego de la lista.');
      }

      // Actualizamos la lista seleccionada inmediatamente
      setSelectedList(prev => {
        if (!prev) return prev;

        return {
          ...prev,
          games: prev.games.filter(game => game.igdbId !== gameId)
        };
      });

      // También actualizamos la lista del listado general
      setLists(prevLists =>
        prevLists.map(list =>
          list.id === selectedList.id
            ? {
                ...list,
                games: list.games.filter(game => game.igdbId !== gameId)
              }
            : list
        )
      );
      notice.success(t('Juego eliminado de la lista.'));

    } catch (err) {
      console.error(err);
      notice.error(t(userErrorMessage(err, 'No se pudo eliminar el juego de la lista.')));
    }
  };

  const handleAddGameToList = async (game: Game) => {
    if (!selectedList || selectedList.userId !== currentUser.id || updatingGameId !== null) return;
    if (selectedList.games.some(existing => existing.igdbId === game.igdbId)) return;

    setUpdatingGameId(game.igdbId);
    try {
      const response = await apiFetch(`/api/lists/${encodeURIComponent(selectedList.id)}/games`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ gameId: game.igdbId })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'No se pudo añadir el juego.');

      const updatedList = { ...selectedList, games: [...selectedList.games, game] };
      setSelectedList(updatedList);
      setLists(previous => previous.map(list => list.id === updatedList.id ? updatedList : list));
      notice.success(t('Juego añadido a la lista personalizada.'));
    } catch (error) {
      console.error(error);
      notice.error(t(userErrorMessage(error, 'No se pudo añadir el juego.')));
    } finally {
      setUpdatingGameId(null);
    }
  };

  const toggleSelectGame = (game: Game) => {
    if (selectedGameIds.includes(game.igdbId)) {
      setSelectedGameIds(previous => previous.filter(id => id !== game.igdbId));
      setSelectedGames(previous => previous.filter(selected => selected.igdbId !== game.igdbId));
    } else {
      setSelectedGameIds(previous => [...previous, game.igdbId]);
      setSelectedGames(previous => [...previous, game]);
    }
  };

  return (
    <div className="space-y-6 pb-20 selection:bg-accent/30 selection:text-white">
      {confirmation && (
        <ConfirmDialog
          title={t(confirmation.type === 'list' ? 'Eliminar lista' : 'Eliminar de la lista')}
          message={t(confirmation.type === 'list'
            ? '¿Seguro de que deseas eliminar esta lista personalizada? Esta acción es irreversible.'
            : '¿Seguro que quieres eliminar este juego de la lista?')}
          confirmLabel={t(confirmation.type === 'list' ? 'Eliminar lista' : 'Eliminar de la lista')}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            setConfirmation(null);
            if (confirmation.type === 'list') void handleDeleteList(confirmation.id);
            else void handleRemoveGameFromList(confirmation.id);
          }}
        />
      )}
      {/* List creation modal form */}
      {isCreating ? (
        <div className="bg-[#0f121d] border border-slate-800 p-6 rounded-2xl space-y-5 animate-fade-in">
          <div>
            <h3 className="text-xl font-bold font-display text-white">{t('Crear Nueva Lista Personalizada')}</h3>
            <p className="text-slate-400 text-xs">{t('Agrupa y comparte tus aventuras, RPGs o sagas preferidas')}</p>
          </div>

          <form onSubmit={handleCreateList} className="space-y-4">
            <div>
              <label htmlFor="list-name" className="block text-xs font-semibold text-slate-400 mb-1.5">{t('Nombre de la lista')}</label>
              <input
                id="list-name"
                type="text"
                required
                placeholder={t('ej. Mejores RPGs por Turnos, Joyas Ocultas, Indispensables de Switch...')}
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                className="w-full bg-[#07090e] border border-slate-800 focus:border-accent rounded-xl p-2.5 px-4 text-xs text-white placeholder-slate-600 transition outline-none"
              />
            </div>

            <div>
              <label htmlFor="list-description" className="block text-xs font-semibold text-slate-400 mb-1.5">{t('Descripción pública o temática')}</label>
              <textarea
                id="list-description"
                placeholder={t('Describe el contexto, objetivos o por qué estos juegos son los indicados para esta lista corporativa...')}
                value={newListDesc}
                rows={3}
                onChange={(e) => setNewListDesc(e.target.value)}
                className="w-full bg-[#07090e] border border-slate-800 focus:border-accent rounded-xl p-3 text-xs text-white placeholder-slate-500 transition outline-none resize-none"
              ></textarea>
            </div>

            <div>
              <p id="list-game-selection" className="block text-xs font-semibold text-slate-400 mb-2">{t('Selecciona juegos')} ({selectedGameIds.length})</p>
              <label htmlFor="list-game-search" className="sr-only">{t('Buscar juegos')}</label>
              <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 size-4 text-slate-400" />
                <input
                  id="list-game-search"
                  name="list-game-search"
                  type="search"
                  autoComplete="off"
                  value={gameSearch}
                  onChange={event => setGameSearch(event.target.value)}
                  placeholder={t('Busca un juego...')}
                  className="min-h-11 w-full rounded-xl border border-slate-700 bg-[#07090e] pl-10 pr-4 text-sm max-sm:text-base text-white placeholder:text-slate-500 focus:border-accent focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-accent"
                />
              </div>

              {selectedGames.length > 0 && (
                <div className="mt-3">
                  <p className="mb-2 text-[11px] font-semibold text-slate-300">{t('Juegos seleccionados')}</p>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {selectedGames.map(game => (
                      <div key={game.igdbId} className="flex w-48 shrink-0 items-center gap-2 rounded-lg border border-accent/25 bg-accent/[0.06] p-1.5">
                        <img src={game.cover} alt="" referrerPolicy="no-referrer" className="h-12 w-9 shrink-0 rounded object-cover" />
                        <span className="min-w-0 flex-1 text-[11px] font-medium leading-snug text-slate-200 line-clamp-2">{game.name}</span>
                        <button
                          type="button"
                          onClick={() => toggleSelectGame(game)}
                          aria-label={`${t('Quitar')} ${game.name}`}
                          className="shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <X aria-hidden="true" className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div role="group" aria-labelledby="list-game-selection" aria-live="polite" className="mt-3">
                {searchingGames ? (
                  <p className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-slate-400">{t('Buscando juegos...')}</p>
                ) : gameSearchError ? (
                  <p role="alert" className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-red-300">{t(gameSearchError)}</p>
                ) : gameSearch.trim().length < 2 ? (
                  <p className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-slate-500">{t('Escribe al menos 2 caracteres')}</p>
                ) : gameSearchResults.length === 0 ? (
                  <p className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-slate-400">{t('No se encontraron juegos.')}</p>
                ) : (
                  <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    {gameSearchResults.map(game => {
                      const active = selectedGameIds.includes(game.igdbId);
                      return (
                        <button
                          type="button"
                          key={game.igdbId}
                          aria-pressed={active}
                          onClick={() => toggleSelectGame(game)}
                          className={`flex min-w-0 items-center gap-2.5 rounded-lg border p-2 text-left ${active ? 'border-accent/40 bg-accent/[0.08] text-white' : 'border-slate-800 bg-[#0f121d] text-slate-300 hover:border-slate-600'} focus-visible:outline-2 focus-visible:outline-accent`}
                        >
                          <img src={game.cover} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-14 w-10 shrink-0 rounded object-cover" />
                          <span className="min-w-0 flex-1 text-xs font-semibold leading-snug line-clamp-2">{game.name}</span>
                          <span className={`grid size-5 shrink-0 place-items-center rounded-full ${active ? 'bg-accent text-on-accent' : 'border border-slate-600 text-slate-500'}`}>
                            {active ? <Check aria-hidden="true" className="size-3.5" /> : <Plus aria-hidden="true" className="size-3" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                className="px-4 py-2 hover:bg-slate-850 text-slate-400 font-semibold rounded-xl text-xs transition cursor-pointer"
              >
                {t('Cancelar')}
              </button>
              <button
                type="submit"
                disabled={creatingList || !newListName.trim()}
                className="inline-flex items-center gap-2 px-5 py-2 bg-accent hover:bg-accent-hover text-on-accent font-semibold rounded-xl text-xs transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
              >
                {creatingList ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : null}
                {t(creatingList ? 'Creando...' : 'Crear Lista')}
              </button>
            </div>
          </form>
        </div>
      ) : selectedList ? (
        /* Detailed list representation */
        <div className="space-y-6 animate-fade-in">
          <button
            onClick={() => { setIsEditingList(false); setSelectedList(null); }}
            className="text-xs text-slate-400 hover:text-white transition cursor-pointer flex items-center gap-1.5"
          >
            {t('← Volver a todas las listas')}
          </button>

          <div className="bg-[#0f121d] border border-slate-800 p-6 rounded-2xl relative overflow-hidden">
            <div className="relative z-10 flex flex-col md:flex-row gap-5 items-start justify-between">
              <div className="min-w-0 flex-1 space-y-2">
                <button
                  onClick={() => onSelectUser(selectedList.userId)}
                  className="inline-flex items-center gap-1.5 p-1 px-2.5 bg-[#07090e] text-slate-400 hover:text-white rounded-full border border-slate-800 text-[10px]"
                >
                  {t('creada por')} <span className="font-bold text-white hover:text-accent">@{selectedList.author?.username}</span>
                </button>
                {isEditingList ? (
                  <form onSubmit={handleUpdateListDetails} className="max-w-2xl space-y-3 pt-1">
                    <div>
                      <label htmlFor="edit-list-name" className="mb-1.5 block text-xs font-semibold text-slate-400">{t('Nombre de la lista')}</label>
                      <input
                        id="edit-list-name"
                        required
                        value={editListName}
                        onChange={event => setEditListName(event.target.value)}
                        className="w-full rounded-xl border border-slate-700 bg-[#07090e] px-3.5 py-2.5 text-sm text-white outline-none transition focus:border-accent"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-list-description" className="mb-1.5 block text-xs font-semibold text-slate-400">{t('Descripción pública o temática')}</label>
                      <textarea
                        id="edit-list-description"
                        rows={3}
                        value={editListDescription}
                        onChange={event => setEditListDescription(event.target.value)}
                        className="w-full resize-y rounded-xl border border-slate-700 bg-[#07090e] px-3.5 py-2.5 text-sm leading-relaxed text-white outline-none transition focus:border-accent"
                      />
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button type="button" onClick={() => setIsEditingList(false)} disabled={savingList} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-700 px-3.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 disabled:opacity-50">
                        <X aria-hidden="true" className="size-4" />{t('Cancelar')}
                      </button>
                      <button type="submit" disabled={savingList || !editListName.trim()} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-3.5 text-xs font-semibold text-on-accent transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50">
                        <Save aria-hidden="true" className="size-4" />{savingList ? t('Guardando...') : t('Guardar cambios')}
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <h1 className="text-2xl md:text-3xl font-bold font-display text-white tracking-tight">{selectedList.name}</h1>
                    <p className="text-slate-400 text-sm leading-relaxed max-w-2xl">{selectedList.description || t('Sin descripción publicada.')}</p>
                  </>
                )}
              </div>

              {selectedList.userId === currentUser.id && (
                <div className="flex shrink-0 items-center gap-2">
                  {!isEditingList && <button
                    type="button"
                    onClick={() => {
                      setEditListName(selectedList.name);
                      setEditListDescription(selectedList.description || '');
                      setIsEditingList(true);
                    }}
                    className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-700 bg-[#07090e] px-3.5 text-xs font-semibold text-slate-200 transition hover:border-accent/50 hover:text-white"
                  >
                    <Pencil aria-hidden="true" className="size-4" />{t('Editar lista')}
                  </button>}
                  {!isEditingList && <button
                    type="button"
                    onClick={() => setConfirmation({ type: 'list', id: selectedList.id })}
                    aria-label={t('Eliminar lista')}
                    className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-slate-800 bg-[#07090e] text-red-400 transition hover:border-red-500/30 hover:bg-red-500/10"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </button>}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="font-semibold text-slate-300 font-display flex items-center gap-1.5">
              <Library className="w-4 h-4 text-accent" />
              {t('Catálogo de esta lista')} ({selectedList.games.length} {t('juegos')})
            </h3>

            {selectedList.userId === currentUser.id && (
              <div className="space-y-3">
                <label htmlFor="list-detail-game-search" className="sr-only">{t('Buscar juegos')}</label>
                <div className="relative">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 size-4 text-slate-400" />
                  <input
                    id="list-detail-game-search"
                    name="list-detail-game-search"
                    type="search"
                    autoComplete="off"
                    value={gameSearch}
                    onChange={event => setGameSearch(event.target.value)}
                    placeholder={t('Busca un juego...')}
                    className="min-h-11 w-full rounded-xl border border-slate-700 bg-[#07090e] pl-10 pr-4 text-sm max-sm:text-base text-white placeholder:text-slate-500 focus:border-accent focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-accent"
                  />
                </div>

                {searchingGames ? (
                  <p role="status" className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-slate-400">{t('Buscando juegos...')}</p>
                ) : gameSearchError ? (
                  <p role="alert" className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-red-300">{t(gameSearchError)}</p>
                ) : gameSearch.trim().length < 2 ? (
                  <p className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-slate-500">{t('Escribe al menos 2 caracteres')}</p>
                ) : gameSearchResults.length === 0 ? (
                  <p className="rounded-lg bg-[#07090e] px-3 py-5 text-center text-xs text-slate-400">{t('No se encontraron juegos.')}</p>
                ) : (
                  <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2" aria-live="polite">
                    {gameSearchResults.map(game => {
                      const alreadyInList = selectedList.games.some(existing => existing.igdbId === game.igdbId);
                      const isAdding = updatingGameId === game.igdbId;
                      return (
                        <button
                          key={game.igdbId}
                          type="button"
                          disabled={alreadyInList || updatingGameId !== null}
                          onClick={() => void handleAddGameToList(game)}
                          className={`flex min-w-0 items-center gap-2.5 rounded-lg border p-2 text-left disabled:cursor-default disabled:opacity-60 ${alreadyInList ? 'border-accent/40 bg-accent/[0.08] text-white' : 'border-slate-800 bg-[#0f121d] text-slate-300 hover:border-slate-600'} focus-visible:outline-2 focus-visible:outline-accent`}
                        >
                          <img src={game.cover} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-14 w-10 shrink-0 rounded object-cover" />
                          <span className="min-w-0 flex-1 text-xs font-semibold leading-snug line-clamp-2">{game.name}</span>
                          <span className={`grid size-5 shrink-0 place-items-center rounded-full ${alreadyInList ? 'bg-accent text-on-accent' : 'border border-slate-600 text-slate-500'}`}>
                            {alreadyInList ? <Check aria-hidden="true" className="size-3.5" /> : isAdding ? <span className="size-2 animate-pulse rounded-full bg-accent" /> : <Plus aria-hidden="true" className="size-3" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {selectedList.games.length === 0 ? (
              <div className="p-8 bg-slate-900/30 border border-slate-800 rounded-xl text-center text-slate-500">
                <p className="text-xs">{t('Esta lista todavía no contiene juegos.')}</p>
              </div>
            ) : (
              <div className={`mx-auto grid w-full grid-cols-1 ${useMobileCardLayout ? 'gap-y-3' : 'max-w-[16rem] gap-5 sm:max-w-none sm:grid-cols-2 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'}`}>
              {selectedList.games.map(game => useMobileCardLayout ? (
                <GameCard
                  key={game.igdbId}
                  game={game}
                  variant="mobile"
                  onSelectGame={onSelectGame}
                  onRemoveFromList={selectedList.userId === currentUser.id
                    ? () => setConfirmation({ type: 'game', id: game.igdbId })
                    : undefined}
                />
              ) : (
                <div
                  key={game.igdbId}
                  className="group bg-[#0f121d] border border-slate-850 p-2.5 rounded-xl transition relative"
                >
                  <button
                    onClick={() => onSelectGame(game.igdbId)}
                    className="w-full text-left cursor-pointer"
                  >
                    <img
                      src={game.cover}
                      alt={game.name}
                      referrerPolicy="no-referrer"
                      className="w-full aspect-[3/4] object-cover rounded-md border border-slate-900 group-hover:scale-[1.03] transition"
                    />

                    <h4 className="text-xs font-bold text-white group-hover:text-accent mt-3 truncate">
                      {game.name}
                    </h4>

                    <p className="text-[10px] text-slate-500 mt-0.5 truncate">
                      {game.genres.slice(0, 1).join(', ') || t('Videojuego')}
                    </p>
                  </button>

                  {selectedList.userId === currentUser.id && (
                    <button
                      type="button"
                      onClick={() => setConfirmation({ type: 'game', id: game.igdbId })}
                      aria-label={`${t('Eliminar de la lista')}: ${game.name}`}
                      className="absolute top-4 right-4 min-h-10 min-w-10 flex items-center justify-center rounded-lg bg-black/85 border border-red-500/30 text-red-300 hover:bg-red-500/20 transition cursor-pointer [@media(min-width:1024px)_and_(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      title={t('Eliminar de la lista')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Standard Listing overview */
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold font-display text-white tracking-tight">{t('Listas Personalizadas')}</h2>
              <p className="text-slate-400 text-xs">{t('Explora listados seleccionados o crea colecciones temáticas propias')}</p>
            </div>
            <button
              onClick={() => setIsCreating(true)}
              className="px-4 py-2.5 bg-accent hover:bg-accent-hover text-on-accent rounded-xl text-xs font-bold cursor-pointer transition flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> {t('Crear Lista')}
            </button>
          </div>

          {loadError && !loading ? (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-red-500/20 bg-[#0f121d] p-8 text-center">
              <p className="text-sm font-semibold text-red-300">{t('No se pudieron cargar tus listas.')}</p>
              <button type="button" onClick={() => void fetchLists()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-800 px-4 text-xs font-semibold text-white transition hover:bg-slate-700">
                <RefreshCw aria-hidden="true" className="size-3.5" /> {t('Reintentar')}
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-3 animate-pulse">
              {[1, 2].map(i => (
                <div key={i} className="h-28 bg-slate-850 rounded-2xl w-full"></div>
              ))}
            </div>
          ) : lists.length === 0 ? (
            <div className="p-12 bg-[#0f121d] border border-slate-800 text-center rounded-2xl space-y-2">
              <FileSpreadsheet className="w-8 h-8 text-slate-700 mx-auto" />
              <p className="text-slate-400 text-sm font-semibold">{t('No hay listas creadas todavía')}</p>
              <p className="text-slate-500 text-xs">{t('¡Sé el primero e inicia tu rincón personalizado temático!')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {lists.map(list => (
                <div
                  key={list.id}
                  className="bg-[#0f121d] border border-slate-850 hover:border-slate-800 p-5 rounded-2xl flex flex-col justify-between gap-4 transition block"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <button
                        onClick={() => onSelectUser(list.userId)}
                        className="text-[10px] font-bold text-slate-500 hover:text-accent leading-none cursor-pointer"
                      >
                        @{list.author?.username || t('usuario')}
                      </button>
                      <span className="text-[10px] text-slate-600 uppercase font-mono font-bold bg-[#07090e] border border-slate-800 px-2 py-0.5 rounded-full">
                        {list.games.length} {t('juegos')}
                      </span>
                    </div>
                    <button
                      onClick={() => { setIsEditingList(false); setGameSearch(''); setSelectedList(list); }}
                      className="text-left group cursor-pointer block"
                    >
                      <h3 className="font-bold text-white group-hover:text-accent transition tracking-tight">
                        {list.name}
                      </h3>
                      <p className="text-slate-400 text-xs mt-1.5 leading-relaxed line-clamp-2">{list.description || t('Sin descripción.')}</p>
                    </button>
                  </div>

                  {/* Horizontal visual cover strip */}
                  <div className="flex gap-1.5 overflow-hidden rounded-lg h-14 bg-[#07090e]/50 p-1 border border-slate-850">
                    {list.games.slice(0, 5).map(g => (
                      <img
                        key={g.igdbId}
                        src={g.cover}
                        alt={g.name}
                        referrerPolicy="no-referrer"
                        className="w-8.5 h-full object-cover rounded-sm border border-slate-900"
                      />
                    ))}
                    {list.games.length === 0 && (
                      <span className="text-[10px] text-slate-600 italic py-2 px-2">{t('Lista vacía.')}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
