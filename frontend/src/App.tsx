import { apiFetch } from './api.ts';
import { useState, useEffect, lazy, Suspense } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  Compass,
  Library as LibIcon,
  List,
  BarChart2,
  User as UserIcon,
  LogOut,
  Search,
  Map,
  Bell
} from 'lucide-react';

import { User } from './types.ts';
import { NotFoundPage } from './components/NotFoundPage.tsx';
import { LandingPage } from './components/LandingPage.tsx';

import { useLanguage } from './i18n.tsx';
import { LanguageSelector } from './components/LanguageSelector.tsx';
import { Dialog } from './components/Dialog.tsx';
import { useActionNotice } from './components/ActionNotice.tsx';
import { HeroCarousel } from './components/HeroCarousel.tsx';
import { LegalPage, type LegalPageKind } from './components/LegalPage.tsx';
import { Roadmap } from './components/Roadmap.tsx';
import { clearPushLocalState, disablePushForUser, enablePushForUser, getPushPromptChoice, isPushEnabled, setPushEnabled, setPushPromptChoice } from './lib/pushNotifications.ts';

const Onboarding = lazy(() => import('./components/Onboarding.tsx').then(m => ({ default: m.Onboarding })));
const HomeFeed = lazy(() => import('./components/HomeFeed.tsx').then(m => ({ default: m.HomeFeed })));
const Discover = lazy(() => import('./components/Discover.tsx').then(m => ({ default: m.Discover })));
const GameDetails = lazy(() => import('./components/GameDetails.tsx').then(m => ({ default: m.GameDetails })));
const Library = lazy(() => import('./components/Library.tsx').then(m => ({ default: m.Library })));
const CustomLists = lazy(() => import('./components/CustomLists.tsx').then(m => ({ default: m.CustomLists })));
const UserProfile = lazy(() => import('./components/UserProfile.tsx').then(m => ({ default: m.UserProfile })));
const StatsDashboard = lazy(() => import('./components/StatsDashboard.tsx').then(m => ({ default: m.StatsDashboard })));

type MainTab = 'feed' | 'discover' | 'library' | 'lists' | 'stats' | 'profile' | 'roadmap';
const SECTION_PATHS: Record<MainTab, string> = {
  feed: '/',
  discover: '/discover',
  library: '/library',
  lists: '/lists',
  stats: '/stats',
  profile: '/profile',
  roadmap: '/roadmap'
};

export default function App() {
  const { t, language } = useLanguage();
  const notice = useActionNotice();
  const reducedMotion = useReducedMotion();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<MainTab>('feed');
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingPushFollowerId, setPendingPushFollowerId] = useState<string | null>(null);
  const [pushPromptOpen, setPushPromptOpen] = useState(false);
  const [pushPromptBusy, setPushPromptBusy] = useState(false);
  const [pathname, setPathname] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  // Sub-navigation targets
  const [selectedGameId, setSelectedGameId] = useState<number | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [gameMetadata, setGameMetadata] = useState<{ gameId: number; name: string; summary: string } | null>(null);
  const [gameReturnPath, setGameReturnPath] = useState('/');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  const resetTokenInUrl = new URLSearchParams(window.location.search).get('resetToken');

  // The session is kept in an httpOnly cookie and verified server-side.
  const verifySession = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/me', { credentials: 'include' });
      if (res.ok) {
        const userData = await res.json();
        setCurrentUser(userData);
        setToken('cookie-session');
        setAllUsers(prev => prev.some(user => user.id === userData.id) ? prev : [...prev, userData]);
      }
    } catch (err) {
      console.error("Session verification failed:", err);
    } finally {
      setLoading(false);
    }

    // Non-blocking: seeded profiles must not delay first render.
    try {
      const usersRes = await apiFetch('/api/social/feed?scope=all');
      if (usersRes.ok) {
        const mockGamers: User[] = [
          { id: "user_alex", username: "alex_gamer", email: "alex@gametracker.com", avatar: "/default-avatar.svg", bio: "RPG & Soulsborne fanatic. Playing games since 1998, always chasing the 100% completion.", createdAt: "" },
          { id: "user_sam", username: "vance_retro", email: "sam@gametracker.com", avatar: "/default-avatar.svg", bio: "Retro gaming collector. Chrono Trigger is the undisputed GOAT. CRTs are mandatory.", createdAt: "" },
          { id: "user_lucia", username: "lucia_indie", email: "lucia@gametracker.com", avatar: "/default-avatar.svg", bio: "Indie games advocate. Pixel art, cozy farm simulators, and rogue-lites make my day.", createdAt: "" },
          { id: "user_marcos", username: "marcos_rpg", email: "marcos@gametracker.com", avatar: "/default-avatar.svg", bio: "JRPG player & completionist. Elden Ring was brilliant, but Chrono Trigger is art.", createdAt: "" }
        ];
        setAllUsers(mockGamers);
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    verifySession();
    const handlePopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!currentUser || !Capacitor.isNativePlatform() || !isPushEnabled(currentUser.id)) return;
    let active = true;
    void enablePushForUser(currentUser.id, language, false)
      .then(enabled => {
        if (active && !enabled) setPushEnabled(currentUser.id, false);
      })
      .catch(error => console.error('Unable to refresh push registration:', error));
    return () => { active = false; };
  }, [currentUser?.id, language]);

  useEffect(() => {
    if (!currentUser || !Capacitor.isNativePlatform()) {
      setPushPromptOpen(false);
      return;
    }
    if (isPushEnabled(currentUser.id) || getPushPromptChoice(currentUser.id)) {
      setPushPromptOpen(false);
      return;
    }
    setPushPromptOpen(true);
  }, [currentUser?.id]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let removeListener: (() => void) | null = null;
    void PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
      const followerId = notification.data?.followerId;
      if (!active || typeof followerId !== 'string') return;
      setPendingPushFollowerId(followerId);
    }).then(handle => {
      if (active) removeListener = () => { void handle.remove(); };
      else void handle.remove();
    }).catch(error => console.error('Unable to listen for push notification actions:', error));
    return () => {
      active = false;
      removeListener?.();
    };
  }, []);

  useEffect(() => {
    if (!currentUser || !pendingPushFollowerId) return;
    setSelectedGameId(null);
    setSelectedUserId(pendingPushFollowerId);
    setPendingPushFollowerId(null);
  }, [currentUser?.id, pendingPushFollowerId]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listener = NativeApp.addListener('backButton', ({ canGoBack }) => {
      const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (dialog) {
        dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      } else if (selectedUserId !== null) {
        setSelectedUserId(null);
      } else if (canGoBack) {
        window.history.back();
      } else {
        void NativeApp.minimizeApp().catch(error => console.error('Unable to minimize app:', error));
      }
    });
    void listener.catch(error => console.error('Unable to register Android back button:', error));
    return () => {
      void listener.then(handle => handle.remove()).catch(error => console.error('Unable to remove Android back button listener:', error));
    };
  }, [selectedUserId]);

  const navigateTo = (nextPath: string) => {
    window.history.pushState({}, '', nextPath);
    setPathname(window.location.pathname);
  };

  const gamePathMatch = pathname.match(/^\/game\/([^/]+)\/?$/);
  const legalPages: Record<string, LegalPageKind> = {
    '/privacy': 'privacy', '/terms': 'terms', '/cookies': 'cookies'
  };
  const legalPageKind = legalPages[pathname] ?? null;
  const gamePathId = gamePathMatch ? Number(decodeURIComponent(gamePathMatch[1])) : null;
  const isGamePath = gamePathMatch !== null;
  const isKnownGamePath = isGamePath && Number.isInteger(gamePathId) && gamePathId > 0;
  const routeTab = (Object.entries(SECTION_PATHS).find(([, path]) => path === pathname)?.[0] || null) as MainTab | null;
  const isNotFoundPath = pathname !== '/' && !isGamePath && !routeTab && !legalPageKind;
  const showGameNotFound = isGamePath && !isKnownGamePath;
  const currentGameMetadata = gameMetadata?.gameId === gamePathId ? gameMetadata : null;

  useEffect(() => {
    const titles: Record<MainTab, string> = {
      feed: t('Tu actividad de videojuegos | GameTracker'),
      discover: t('Descubre videojuegos y encuentra tu próximo juego | GameTracker'),
      library: t('Biblioteca de videojuegos | GameTracker'),
      lists: t('Listas de videojuegos | GameTracker'),
      stats: t('Estadísticas de videojuegos | GameTracker'),
      profile: t('Perfil de jugador | GameTracker'),
      roadmap: t('Roadmap y sugerencias | GameTracker')
    };
    const legalTitle = legalPageKind ? ({ privacy: 'Política de privacidad', terms: 'Condiciones de uso', cookies: 'Política de cookies' } as const)[legalPageKind] : null;
    const pageTitle = legalTitle
      ? `${t(legalTitle)} | GameTracker`
      : pathname === '/'
      ? t(currentUser ? 'Tu actividad de videojuegos | GameTracker' : 'Organiza tu colección de videojuegos | GameTracker')
      : pathname === '/discover'
        ? titles.discover
        : isKnownGamePath
          ? currentGameMetadata
            ? `${currentGameMetadata.name}: ${language === 'es' ? 'ficha, plataformas y valoraciones' : 'details, platforms, and ratings'} | GameTracker`
            : t('Ficha de videojuego | GameTracker')
          : isNotFoundPath || showGameNotFound
            ? t('Página no encontrada | GameTracker')
            : routeTab
              ? titles[routeTab]
              : t('Página no encontrada | GameTracker');
    const fullDescription = pathname === '/roadmap'
      ? t('Vota sugerencias, comparte ideas y descubre qué está considerando el equipo de GameTracker.')
      : pathname === '/discover'
      ? t('Explora videojuegos por género, plataforma, año y valoración. Descubre próximos lanzamientos y encuentra tu siguiente aventura en el catálogo de GameTracker.')
      : isNotFoundPath || showGameNotFound
        ? t('No encontramos la página que buscas. Explora el catálogo de videojuegos de GameTracker.')
        : isKnownGamePath
          ? currentGameMetadata?.summary || t('Descubre información, plataformas, valoraciones y reseñas de videojuegos en GameTracker.')
          : t('Organiza tu colección de videojuegos, registra tus partidas y horas, crea listas y descubre qué jugar después con GameTracker.');
    const description = fullDescription.length > 160
      ? `${fullDescription.slice(0, 157).trimEnd()}...`
      : fullDescription;
    const isPublicRoute = pathname === '/' || pathname === '/discover' || pathname === '/roadmap' || isKnownGamePath;
    const isIndexable = isPublicRoute && !currentUser && !resetTokenInUrl;
    const canonicalPath = pathname === '/' || pathname === '/discover' || pathname === '/roadmap'
      ? pathname
      : isKnownGamePath ? `/game/${gamePathId}` : null;
    const canonicalUrl = canonicalPath && !resetTokenInUrl
      ? `https://gametracker.space${canonicalPath}`
      : null;

    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    let ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (canonicalUrl) {
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.rel = 'canonical';
        document.head.appendChild(canonical);
      }
      if (!ogUrl) {
        ogUrl = document.createElement('meta');
        ogUrl.setAttribute('property', 'og:url');
        document.head.appendChild(ogUrl);
      }
      canonical.href = canonicalUrl;
      ogUrl.content = canonicalUrl;
    } else {
      canonical?.remove();
      ogUrl?.remove();
    }

    document.title = pageTitle;
    document.querySelector('meta[name="description"]')?.setAttribute('content', description);
    document.querySelector('meta[name="robots"]')?.setAttribute('content', isIndexable ? 'index,follow' : 'noindex,follow');
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', pageTitle);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', description);
    document.querySelector('meta[property="og:locale"]')?.setAttribute('content', language === 'es' ? 'es_ES' : 'en_US');
    document.querySelector('meta[name="twitter:title"]')?.setAttribute('content', pageTitle);
    document.querySelector('meta[name="twitter:description"]')?.setAttribute('content', description);
  }, [currentGameMetadata, currentUser, gamePathId, isKnownGamePath, isNotFoundPath, language, legalPageKind, pathname, resetTokenInUrl, routeTab, showGameNotFound, t]);

  if (isNotFoundPath || showGameNotFound) {
    return (
      <NotFoundPage
        isGameNotFound={showGameNotFound}
        onGoHome={() => {
          navigateTo('/');
          setActiveTab('feed');
          setSelectedGameId(null);
          setSelectedUserId(null);
        }}
        onSearchGames={() => {
          navigateTo('/discover');
          setActiveTab('discover');
          setSelectedGameId(null);
          setSelectedUserId(null);
        }}
      />
    );
  }

  const handleLoginSuccess = (user: User) => {
    setCurrentUser(user);
    setToken('cookie-session');
    setAuthModalOpen(false);
    setAuthNotice('');
    setAllUsers(prev => prev.some(existingUser => existingUser.id === user.id) ? prev : [...prev, user]);
    setActiveTab('feed');
    setSelectedGameId(null);
    setSelectedUserId(null);
  };

  const clearLocalSession = () => {
    if (currentUser) clearPushLocalState(currentUser.id);
    setCurrentUser(null);
    setToken(null);
    setSelectedGameId(null);
    setSelectedUserId(null);
    navigateTo('/');
  };

  const handleLogout = async () => {
    if (currentUser && Capacitor.isNativePlatform()) {
      await disablePushForUser(currentUser.id).catch(err => {
        console.error('Push device cleanup failed:', err);
      });
    }
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include'
      });
    } catch (err) {
      console.error('Logout request failed:', err);
    }
    clearLocalSession();
  };

  const handlePushPromptChoice = async (choice: 'allowed' | 'denied') => {
    if (!currentUser || pushPromptBusy) return;
    setPushPromptChoice(currentUser.id, choice);
    if (choice === 'denied') {
      setPushPromptOpen(false);
      return;
    }

    setPushPromptBusy(true);
    try {
      const enabled = await enablePushForUser(currentUser.id, language, true);
      if (enabled) notice.success(t('Notificaciones activadas en este dispositivo.'));
      else notice.error(t('No se concedió permiso para mostrar notificaciones.'));
    } catch (error) {
      console.error('Unable to enable push notifications from the first-run prompt:', error);
      notice.error(t('No se pudo actualizar la configuración de notificaciones.'));
    } finally {
      setPushPromptBusy(false);
      setPushPromptOpen(false);
    }
  };

  const handleNavigation = (tab: MainTab) => {
    setActiveTab(tab);
    setSelectedGameId(null);
    setSelectedUserId(null);
    navigateTo(SECTION_PATHS[tab]);
  };

  const handleGoHome = () => {
    setActiveTab('feed');
    setSelectedGameId(null);
    setSelectedUserId(null);
    window.scrollTo(0, 0);
    navigateTo('/');
  };

  const handleGoDiscover = () => {
    setActiveTab('discover');
    setSelectedGameId(null);
    setSelectedUserId(null);
    navigateTo('/discover');
  };

  const handleGoRoadmap = () => {
    setActiveTab('roadmap');
    setSelectedGameId(null);
    setSelectedUserId(null);
    window.scrollTo(0, 0);
    navigateTo('/roadmap');
  };

  const handleOpenAuth = (mode: 'login' | 'register' = 'login') => {
    setAuthInitialMode(mode);
    setAuthNotice('');
    setAuthModalOpen(true);
  };

  const getGameParentLabel = (path: string) => {
    switch (path.split(/[?#]/, 1)[0]) {
      case '/':
        return t('Inicio');
      case '/discover':
        return t('Descubrir');
      case '/library':
        return t('Biblioteca');
      case '/lists':
        return t('Listas');
      case '/stats':
        return t('Estadísticas');
      case '/roadmap':
        return t('Roadmap');
      case '/profile':
        return t('Mi Perfil');
      default:
        return t('Descubrir');
    }
  };

  // Subnavigation shortcuts
  const handleSelectGame = (gameId: number) => {
    // Guardamos desde qué sección se abrió el juego
    setGameReturnPath(`${window.location.pathname}${window.location.search}${window.location.hash}`);

    navigateTo(`/game/${gameId}`);
    setSelectedGameId(null);
    setSelectedUserId(null);
  };

  const handleBackFromGame = () => {
    setSelectedGameId(null);
    setSelectedUserId(null);

    const previousPath = gameReturnPath.split(/[?#]/, 1)[0] || '/';
    const previousTab = (
      Object.entries(SECTION_PATHS).find(
        ([, path]) => path === previousPath
      )?.[0] || 'feed'
    ) as MainTab;

    setActiveTab(previousTab);
    navigateTo(gameReturnPath);
  };

  const handleSelectUser = (uId: string) => {
    setSelectedUserId(uId);
    setSelectedGameId(null);
  };

  // Footer compartido. `reserveBottomNavSpace` añade espacio en móvil para que
  // la barra de navegación inferior fija (solo con sesión iniciada) no lo tape.
  const renderFooter = (reserveBottomNavSpace: boolean) => (
    <footer className={`border-t border-white/[0.07] ${reserveBottomNavSpace ? 'pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0' : ''}`}>
      <div className="mx-auto w-full max-w-[86rem] px-5 py-8 sm:px-8 lg:px-12">
        <div className="flex flex-col gap-7 border-b border-white/[0.07] pb-7 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-sm">
            <a
              href="/"
              onClick={(event) => {
                event.preventDefault();
                handleGoHome();
              }}
              aria-label={t('Volver al inicio')}
              className="flex shrink-0 items-center gap-2.5 rounded-lg text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              <img src="/logo/emerald/new_logo_emerald-256.png" alt="" aria-hidden="true" className="size-9 object-contain sm:size-10" />
            </a>
            <p className="mt-3 text-sm leading-6 text-slate-400">{t('Tu biblioteca gamer, a tu manera.')}</p>
          </div>

          <nav aria-label={t('Enlaces del pie de página')} className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-slate-400">
            <a
              href="/discover"
              onClick={(event) => {
                event.preventDefault();
                handleGoDiscover();
              }}
              className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {t('Descubrir juegos')}
            </a>
            <a href="/roadmap" onClick={event => { event.preventDefault(); handleGoRoadmap(); }} className="inline-flex items-center gap-1.5 rounded-full border border-indigo-300/20 bg-indigo-400/[0.08] px-3 py-1.5 text-xs font-bold text-indigo-200 transition hover:border-indigo-300/40 hover:bg-indigo-400/[0.14] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300">
              <Map className="size-3.5" aria-hidden="true" />{t('Roadmap')}
            </a>
            <a
              href="#"
              onClick={(event) => {
                event.preventDefault();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {t('Volver arriba')}
            </a>
            <a href="/privacy" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{t('Privacidad')}</a>
            <a href="/terms" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{t('Condiciones de uso')}</a>
            <a href="/cookies" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{t('Cookies')}</a>
          </nav>
        </div>

        <div className="flex flex-col gap-2 pt-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 GameTracker. {t('Todos los derechos reservados.')}</p>
          <p>{t('Hecho para quienes siempre tienen una partida pendiente.')}</p>
        </div>
      </div>
    </footer>
  );

  if (legalPageKind) {
    return <>
      <LegalPage kind={legalPageKind} onHome={handleGoHome} />
      {renderFooter(false)}
    </>;
  }

  if (resetTokenInUrl) {
    return (
      <Suspense fallback={null}>
      <div className="min-h-screen text-slate-200 font-sans">
        <Onboarding
          onLogin={handleLoginSuccess}
          onGoHome={() => {
            const url = new URL(window.location.href);
            url.searchParams.delete('resetToken');
            window.history.replaceState({}, '', url.toString());
            handleGoHome();
          }}
          initialMode="login"
          preseededUsers={allUsers}
        />
      </div>
      </Suspense>
    );
  }

  // Resolve the cookie session before showing either the signed-in app or the
  // signed-out landing, so returning users do not briefly appear logged out.
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center space-y-3">
          <img src="/logo/emerald/new_logo_emerald-256.png" alt="" aria-hidden="true" className="mx-auto size-14 animate-bounce object-contain sm:size-16" />
          <p className="text-xs text-slate-500 font-mono tracking-widest animate-pulse">{t('CARGANDO GAMETRACKER...')}</p>
        </div>
      </div>
    );
  }

  if (!currentUser || !token) {
    return (
      <Suspense fallback={null}>
      <div className="min-h-screen text-slate-200 font-sans">
        {pathname === '/' ? (
          <LandingPage
            onDiscover={handleGoDiscover}
            onGoRoadmap={handleGoRoadmap}
            onOpenAuth={handleOpenAuth}
            onGoHome={handleGoHome}
          />
        ) : (
          <>
            <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-850 bg-[#0f121d]/95 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur md:px-8">
              <a
                href="/"
                onClick={(event) => {
                  event.preventDefault();
                  handleGoHome();
                }}
                aria-label={t('Volver al inicio')}
                className="flex items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
              >
                <img src="/logo/emerald/new_logo_emerald-256.png" alt="" aria-hidden="true" className="size-8 object-contain" />
              </a>
              <div className="flex max-w-full items-center gap-3">
                <a href="/roadmap" onClick={event => { event.preventDefault(); handleGoRoadmap(); }} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-indigo-300/20 bg-indigo-400/[0.08] px-3 text-xs font-bold text-indigo-200 transition hover:bg-indigo-400/[0.14] hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-300">
                  <Map className="size-3.5" aria-hidden="true" />{t('Roadmap')}
                </a>
                <LanguageSelector compact />
                <button type="button" onClick={() => handleOpenAuth('login')} className="rounded-xl bg-accent px-4 py-2 text-xs font-bold text-on-accent transition hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                  {t('Iniciar sesión / Registrarse')}
                </button>
              </div>
            </header>
            <main className={isKnownGamePath ? 'w-full pb-5 md:pb-7' : pathname.startsWith('/discover') ? 'mx-auto max-w-[96rem] px-3 pb-5 md:px-6 md:pb-7' : 'mx-auto max-w-6xl px-3 pb-5 md:px-5 md:pb-7'}>
              {isKnownGamePath ? (
                <GameDetails
                  key={gamePathId}
                  gameId={gamePathId}
                  onMetadataChange={setGameMetadata}
                  currentUser={null}
                  token={null}
                  onBack={handleBackFromGame}
                  onSelectUser={() => handleOpenAuth('login')}
                  onAuthRequired={() => {
                    setAuthNotice(t('Inicia sesión o regístrate para realizar esta acción.'));
                    setAuthModalOpen(true);
                  }}
                  onGoHome={handleGoHome}
                  breadcrumbParentLabel={getGameParentLabel(gameReturnPath)}
                  onGoBackToParent={handleBackFromGame}
                />
              ) : pathname === '/roadmap' ? (
                <Roadmap currentUser={null} token={null} onRequireAuth={() => handleOpenAuth('login')} />
              ) : (
                <Discover
                  onSelectGame={handleSelectGame}
                  onSelectUser={() => handleOpenAuth('login')}
                  onAuthRequired={() => handleOpenAuth('login')}
                />
              )}
            </main>
            {renderFooter(false)}
          </>
        )}
        {authModalOpen && (
          <Dialog label={t('Iniciar sesión / Registrarse')} onClose={() => { setAuthModalOpen(false); setAuthNotice(''); }}>
            <div className="w-full">
              <button type="button" onClick={() => { setAuthModalOpen(false); setAuthNotice(''); }} className="fixed left-4 top-4 z-[60] inline-flex min-h-12 items-center rounded-full border border-slate-700 bg-[#0f121d] px-3 text-sm font-semibold text-slate-300 transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-9 sm:text-xs">
                {t('Cerrar')}
              </button>
              <Onboarding
                onLogin={handleLoginSuccess}
                onGoHome={() => {
                  setAuthModalOpen(false);
                  setAuthNotice('');
                  handleGoHome();
                }}
                initialMode={authInitialMode}
                preseededUsers={allUsers}
                notice={authNotice}
              />
            </div>
          </Dialog>
        )}
      </div>
      </Suspense>
    );
  }

  const renderActiveView = () => {
    if (selectedGameId !== null) {
      return (
        <GameDetails
          gameId={selectedGameId}
          onMetadataChange={setGameMetadata}
          currentUser={currentUser}
          token={token}
          onBack={handleBackFromGame}
          onSelectUser={handleSelectUser}
          onGoHome={handleGoHome}
          breadcrumbParentLabel={getGameParentLabel(gameReturnPath)}
          onGoBackToParent={handleBackFromGame}
        />
      );
    }

    if (isKnownGamePath) {
      return (
        <GameDetails
          gameId={gamePathId}
          onMetadataChange={setGameMetadata}
          currentUser={currentUser}
          token={token}
          onBack={handleBackFromGame}
          onSelectUser={handleSelectUser}
          onGoHome={handleGoHome}
          breadcrumbParentLabel={getGameParentLabel(gameReturnPath)}
          onGoBackToParent={handleBackFromGame}        
        />
      );
    }

    if (selectedUserId !== null) {
      return (
        <UserProfile
          userId={selectedUserId}
          currentUser={currentUser}
          onUpdateCurrentUser={setCurrentUser}
          onAccountDeleted={clearLocalSession}
          token={token}
          onSelectGame={handleSelectGame}
          onSelectUser={handleSelectUser}
        />
      );
    }

    switch (routeTab || activeTab) {
      case 'feed':
        return (
          <HomeFeed
            currentUser={currentUser}
            onSelectGame={handleSelectGame}
            onSelectUser={handleSelectUser}
            users={allUsers}
            token={token}
            onDiscover={() => handleNavigation('discover')}
            onSearchGames={(query) => {
              setActiveTab('discover');
              setSelectedGameId(null);
              setSelectedUserId(null);
              navigateTo(`/discover?${new URLSearchParams({ q: query })}`);
            }}
          />
        );
      case 'discover':
        return <Discover onSelectGame={handleSelectGame} onSelectUser={handleSelectUser} token={token} userId={currentUser.id} />;
      case 'library':
        return <Library userId={currentUser.id} onSelectGame={handleSelectGame} token={token} />;
      case 'lists':
        return (
          <CustomLists
            currentUser={currentUser}
            onSelectGame={handleSelectGame}
            onSelectUser={handleSelectUser}
            token={token}
          />
        );
      case 'stats':
        return <StatsDashboard userId={currentUser.id} token={token} onSelectGame={handleSelectGame}/>;
      case 'profile':
        return (
          <UserProfile
            userId={currentUser.id}
            currentUser={currentUser}
            onUpdateCurrentUser={setCurrentUser}
            onAccountDeleted={clearLocalSession}
            token={token}
            onSelectGame={handleSelectGame}
            onSelectUser={handleSelectUser}
          />
        );
      case 'roadmap':
        return <Roadmap currentUser={currentUser} token={token} onRequireAuth={() => handleOpenAuth('login')} />;
      default:
        return null;
    }
  };

  const navItems = [
    { id: 'feed', label: t('Inicio'), icon: Compass },
    { id: 'discover', label: t('Descubrir'), icon: Search },
    { id: 'library', label: t('Biblioteca'), icon: LibIcon },
    { id: 'lists', label: t('Listas'), icon: List },
    { id: 'stats', label: t('Estadísticas'), mobileLabel: t('Estad.'), icon: BarChart2 },
    { id: 'profile', label: t('Mi Perfil'), mobileLabel: t('Perfil'), icon: UserIcon },
    { id: 'roadmap', label: t('Roadmap'), mobileLabel: t('Roadmap'), icon: Map },
  ] as const;

  const isNavItemActive = (id: MainTab) =>
    (routeTab || activeTab) === id && selectedGameId === null && selectedUserId === null;

  // El carrusel solo aparece en el inicio (feed), no en fichas de juego ni perfiles ajenos.
  const showHero = (routeTab || activeTab) === 'feed' && selectedGameId === null && selectedUserId === null && !isKnownGamePath;

  return (
    <div className="min-h-screen text-slate-200 flex flex-col font-sans">

      {pushPromptOpen && currentUser && Capacitor.isNativePlatform() && (
        <Dialog label={t('Notificaciones push')} onClose={() => {}}>
          <section aria-labelledby="push-first-run-title" className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#10141d] p-6 shadow-2xl shadow-black/40 sm:p-7">
            <div className="mb-5 grid size-11 place-items-center rounded-xl border border-accent/25 bg-accent/10 text-accent">
              <Bell aria-hidden="true" className="size-5" />
            </div>
            <h2 id="push-first-run-title" className="text-xl font-bold text-white">{t('¿Quieres recibir notificaciones?')}</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">{t('Te avisaremos cuando alguien empiece a seguirte. Puedes activar las notificaciones más adelante desde tu perfil.')}</p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={pushPromptBusy}
                onClick={() => void handlePushPromptChoice('denied')}
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-700 px-4 text-sm font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
              >
                {t('Denegar')}
              </button>
              <button
                type="button"
                disabled={pushPromptBusy}
                onClick={() => void handlePushPromptChoice('allowed')}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-bold text-on-accent transition hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
              >
                <Bell aria-hidden="true" className="size-4" />
                {t(pushPromptBusy ? 'Activando...' : 'Permitir')}
              </button>
            </div>
          </section>
        </Dialog>
      )}
      
      {/* 1. TOP HEADER (mismo formato que la landing) */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0b0d12]/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto grid min-h-16 w-full max-w-[86rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 sm:gap-4 sm:px-6 md:grid-cols-[minmax(0,1fr)_auto] md:px-0 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:px-0">
          <a
            href="/"
            onClick={(event) => {
              event.preventDefault();
              handleGoHome();
            }}
            aria-label={t('Volver al inicio')}
            className="flex shrink-0 items-center gap-2.5 rounded-lg text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
          >
            <img src="/logo/emerald/new_logo_emerald-256.png" alt="" aria-hidden="true" className="size-9 object-contain sm:size-10" />
          </a>

          <nav aria-label={t('Navegación principal')} className="hidden items-center justify-center gap-4 whitespace-nowrap md:col-span-2 md:col-start-1 md:row-start-2 md:flex md:py-0 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:justify-self-start lg:py-0 xl:gap-7">
            {navItems.filter(item => item.id !== 'profile').map(item => {
              const active = isNavItemActive(item.id);

              return (
                <a
                  key={item.id}
                  href={SECTION_PATHS[item.id]}
                  aria-current={active ? 'page' : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    handleNavigation(item.id);
                  }}
                  className={item.id === 'roadmap'
                    ? `inline-flex items-center gap-1.5 rounded-full border border-indigo-300/20 px-3 py-1 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-300 ${active ? 'bg-indigo-400/[0.16] text-indigo-100' : 'bg-indigo-400/[0.06] text-indigo-200 hover:bg-indigo-400/[0.14] hover:text-white'}`
                    : `border-b-2 py-1 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent ${active ? 'border-accent text-white' : 'border-transparent text-slate-300 hover:text-white'}`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center justify-self-end gap-1 sm:gap-2 lg:col-start-3 lg:row-start-1 lg:gap-3">
            <LanguageSelector compact />
            <button
              type="button"
              onClick={() => handleNavigation('profile')}
              aria-current={isNavItemActive('profile') ? 'page' : undefined}
              aria-label={t('Mi perfil')}
              className={`flex min-h-10 items-center gap-2 rounded-xl px-1.5 text-sm font-semibold transition hover:bg-white/[0.06] hover:text-white sm:px-3 ${
                isNavItemActive('profile') ? 'bg-white/[0.06] text-white' : 'text-slate-200'
              }`}
            >
              <img
                src={currentUser.avatar}
                alt=""
                referrerPolicy="no-referrer"
                className="size-7 rounded-full border border-slate-800"
              />
              <span className="hidden max-w-[10rem] truncate xl:inline">@{currentUser.username}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              aria-label={t('Cerrar sesión')}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl px-2.5 text-xs font-bold text-slate-200 transition hover:bg-white/[0.06] hover:text-white sm:px-4 sm:text-sm"
            >
              <LogOut className="size-4" aria-hidden="true" />
              <span className="hidden 2xl:inline">{t('Cerrar Sesión')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* 2. HERO CAROUSEL (solo en inicio, encima del mensaje de bienvenida) */}
      {showHero && <HeroCarousel onSelectGame={handleSelectGame} />}

      {/* 3. CORE VIEWPORT */}
      <main className="flex-1 min-w-0">
        <div className={`w-full mx-auto ${selectedGameId !== null || isKnownGamePath ? 'pt-0 pb-4 md:py-6' : 'py-4 md:py-6'} ${selectedGameId !== null || isKnownGamePath ? '' : (routeTab || activeTab) === 'discover' ? 'max-w-[96rem] px-3 md:px-6' : 'max-w-6xl px-3 md:px-5'}`}>
          <AnimatePresence mode="wait">
            <motion.div
              key={
                (routeTab || activeTab) +
                (selectedGameId || '') +
                (selectedUserId || '')
              }
              initial={{ opacity: 0, y: reducedMotion ? 0 : 3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reducedMotion ? 0 : -3 }}
              transition={{ duration: reducedMotion ? 0 : 0.18 }}
            >
              <Suspense fallback={null}>{renderActiveView()}</Suspense>
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* 4. FOOTER */}
      {renderFooter(true)}

      {/* 5. MOBILE BOTTOM NAV */}
      <nav aria-label={t('Navegación principal')} className="fixed inset-x-0 bottom-0 z-20 grid min-h-16 grid-cols-7 items-center border-t border-slate-850 bg-[#0f121d] px-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1 md:hidden" style={{ paddingLeft: 'max(0.25rem, env(safe-area-inset-left))', paddingRight: 'max(0.25rem, env(safe-area-inset-right))' }}>
        {navItems.map(item => {
          const active =
            (routeTab || activeTab) === item.id &&
            selectedGameId === null &&
            selectedUserId === null;

          const Icon = item.icon;

          return (
            <a
              key={item.id}
              href={SECTION_PATHS[item.id]}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
              onClick={(event) => {
                event.preventDefault();
                window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
                handleNavigation(item.id);
              }}
              className={`relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-0 transition text-center ${item.id === 'roadmap' ? 'rounded-lg bg-indigo-400/[0.07]' : ''} ${
                active
                  ? 'text-accent'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="size-[18px] shrink-0" />

              <span className="max-w-full whitespace-nowrap text-[10px] leading-3 font-semibold tracking-tight sm:text-[11px]">
                {'mobileLabel' in item ? item.mobileLabel : item.label}
              </span>

              {active && (
                <span className="absolute bottom-[-4px] w-4 h-0.5 bg-accent rounded-full" />
              )}
            </a>
          );
        })}
      </nav>
    </div>
  );

}
