import type { FC, MouseEvent } from 'react';
import {
  ArrowRight,
  BarChart3,
  Gamepad2,
  LibraryBig,
  ListChecks,
  Menu,
  Search,
  X,
  UsersRound
} from 'lucide-react';
import { useState } from 'react';
import { LanguageSelector } from './LanguageSelector.tsx';
import { useLanguage } from '../i18n.tsx';

interface LandingPageProps {
  onDiscover: () => void;
  onGoRoadmap: () => void;
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onGoHome: () => void;
}

const phoneScreens = [
  {
    src: '/screens/mobile-feed.webp',
    alt: 'Pantalla de inicio de GameTracker con la actividad reciente de la comunidad.',
    caption: 'Actividad de la comunidad',
    offset: 'sm:mt-10'
  },
  {
    src: '/screens/mobile-game-detail.webp',
    alt: 'Detalle de un juego en GameTracker con descripción, géneros, tiempo de juego y plataformas.',
    caption: 'Cada juego, al detalle',
    offset: ''
  },
  {
    src: '/screens/mobile-stats.webp',
    alt: 'Estadísticas de GameTracker con los juegos más jugados y el resumen de la biblioteca.',
    caption: 'Tus estadísticas',
    offset: 'sm:mt-10'
  }
] as const;

const features = [
  {
    icon: LibraryBig,
    title: 'Tu biblioteca, siempre clara',
    description: 'Marca cada juego como pendiente, jugando, completado o abandonado y conserva tus valoraciones.'
  },
  {
    icon: Search,
    title: 'Encuentra tu próxima partida',
    description: 'Explora el catálogo y filtra por género, plataforma, fecha, popularidad o valoración.'
  },
  {
    icon: ListChecks,
    title: 'Listas para cada aventura',
    description: 'Crea colecciones temáticas para ordenar tus juegos como más sentido tenga para ti.'
  },
  {
    icon: UsersRound,
    title: 'Una comunidad de jugadores',
    description: 'Sigue a otros perfiles y descubre su actividad, sus juegos y lo que les gusta.'
  },
  {
    icon: BarChart3,
    title: 'Tu recorrido, en perspectiva',
    description: 'Consulta estadísticas de tu biblioteca, tus géneros favoritos y las horas jugadas.'
  }
];

export const LandingPage: FC<LandingPageProps> = ({ onDiscover, onGoRoadmap, onOpenAuth, onGoHome }) => {
  const { t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleDiscover = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onDiscover();
  };

  return (
    <div className="min-h-screen overflow-x-clip text-slate-200">
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0b0d12]/95 backdrop-blur-md">
        <div className="relative mx-auto grid min-h-16 w-full max-w-[86rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 sm:gap-4 sm:px-6 md:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:px-12">
          <a
            href="/"
            onClick={(event) => {
              event.preventDefault();
              onGoHome();
            }}
            aria-label={t('Volver al inicio')}
            className="flex shrink-0 items-center gap-2.5 rounded-lg text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
          >
            <img src="/logo/emerald/new_logo_emerald-256.png" alt="" aria-hidden="true" className="size-9 object-contain sm:size-10" />
          </a>

          <nav aria-label={t('Navegación principal')} className="hidden items-center justify-center gap-4 whitespace-nowrap md:col-span-2 md:col-start-1 md:row-start-2 md:flex md:py-2 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:py-0 xl:gap-7">
            <a href="#funciones" className="text-sm font-semibold text-slate-300 transition hover:text-white">
              {t('Funciones')}
            </a>
            <a href="#como-funciona" className="text-sm font-semibold text-slate-300 transition hover:text-white">
              {t('Cómo funciona')}
            </a>
            <a href="/discover" onClick={handleDiscover} className="text-sm font-semibold text-slate-300 transition hover:text-white">
              {t('Descubrir juegos')}
            </a>
            <a href="/roadmap" onClick={event => { event.preventDefault(); onGoRoadmap(); }} className="rounded-full border border-indigo-300/20 bg-indigo-400/[0.08] px-3 py-1.5 text-xs font-bold text-indigo-200 transition hover:border-indigo-300/40 hover:bg-indigo-400/[0.14] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300">
              {t('Roadmap')}
            </a>
          </nav>

          <div className="flex shrink-0 items-center justify-self-end gap-1.5 sm:gap-2 lg:col-start-3 lg:row-start-1">
            <div className="hidden md:block"><LanguageSelector compact /></div>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="min-h-10 whitespace-nowrap rounded-xl px-2 text-xs font-bold text-slate-200 transition hover:bg-white/[0.06] hover:text-white sm:px-4 sm:text-sm"
            >
              {t('Iniciar sesión')}
            </button>
            <button
              type="button"
              aria-label={mobileMenuOpen ? t('Cerrar menú') : t('Abrir menú')}
              aria-expanded={mobileMenuOpen}
              aria-controls="landing-mobile-menu"
              onClick={() => setMobileMenuOpen(open => !open)}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-slate-200 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:hidden"
            >
              {mobileMenuOpen ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
            </button>
          </div>

          {mobileMenuOpen && (
            <div id="landing-mobile-menu" className="absolute inset-x-3 top-full z-40 mt-2 rounded-2xl border border-white/10 bg-[#11151d] p-2 shadow-xl shadow-black/30 sm:inset-x-6 md:hidden">
              <nav aria-label={t('Navegación principal móvil')} className="grid gap-1">
                <a href="#funciones" onClick={() => setMobileMenuOpen(false)} className="flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-accent">
                  {t('Funciones')}
                </a>
                <a href="#como-funciona" onClick={() => setMobileMenuOpen(false)} className="flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-accent">
                  {t('Cómo funciona')}
                </a>
                <a href="/discover" onClick={event => { setMobileMenuOpen(false); handleDiscover(event); }} className="flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-accent">
                  {t('Descubrir juegos')}
                </a>
                <a href="/roadmap" onClick={event => { event.preventDefault(); setMobileMenuOpen(false); onGoRoadmap(); }} className="flex min-h-11 items-center rounded-xl px-3 text-sm font-bold text-indigo-200 transition hover:bg-indigo-400/10 focus-visible:outline-2 focus-visible:outline-indigo-300">
                  {t('Roadmap')}
                </a>
              </nav>
              <div className="mt-2 border-t border-white/[0.07] px-2 pt-3">
                <LanguageSelector compact />
              </div>
            </div>
          )}
        </div>
      </header>

      <main>
        <section className="relative border-b border-white/[0.06]">
          <div aria-hidden="true" className="landing-hero-grid pointer-events-none absolute inset-0" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-36 top-8 size-[28rem] rounded-full bg-accent/10 blur-3xl" />
          <div className="relative mx-auto grid w-full max-w-[86rem] items-center gap-14 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[minmax(0,9fr)_minmax(0,11fr)] lg:gap-16 lg:px-12 lg:py-28">
            <div className="max-w-2xl">
              <h1 className="landing-heading text-balance text-white">
                {t('Organiza tu colección de videojuegos.')}{' '}
                <span className="font-accent-serif">{t('Descubre qué jugar después.')}</span>
              </h1>
              <p className="mt-7 max-w-[56ch] text-pretty text-base leading-[1.65] text-slate-300 sm:text-lg">
                {t('Organiza tu colección de videojuegos, registra tu progreso y descubre tu próximo juego junto a otros jugadores.')}
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-6 text-sm font-semibold text-on-accent transition hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  {t('Crear mi cuenta')}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
                <a
                  href="/discover"
                  onClick={handleDiscover}
                  className="inline-flex min-h-12 items-center justify-center gap-2 px-2 text-sm font-semibold text-white underline decoration-1 underline-offset-4 transition hover:text-accent-hover hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  {t('Explorar juegos')}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </a>
              </div>
              <p className="mt-5 text-sm text-slate-400">{t('Tu colección, tu ritmo, tus próximas aventuras.')}</p>
            </div>

            <div className="relative isolate mx-auto w-full max-w-[38rem] lg:mx-0 lg:max-w-none">
              <img
                src="/mascot/game-tracker-greeting.png"
                alt=""
                aria-hidden="true"
                width="900"
                height="900"
                className="pointer-events-none absolute -right-3 -top-12 z-0 w-36 rotate-[10deg] object-contain drop-shadow-[0_18px_22px_rgba(0,0,0,0.42)] sm:-right-4 sm:-top-16 sm:w-44 lg:-right-6 lg:-top-24 lg:w-56 lg:rotate-[12deg]"
              />
              <div className="relative z-10">
                <div className="relative z-10 flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="grid size-11 place-items-center rounded-xl bg-accent/10 text-accent">
                      <LibraryBig className="size-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-base font-bold text-white sm:text-lg">{t('Tu biblioteca')}</h2>
                      <p className="mt-1 text-xs text-slate-400">{t('Todo lo que juegas, en orden.')}</p>
                    </div>
                  </div>
                </div>

                <img
                  src="/library-preview.webp"
                  alt={t('Vista previa de la biblioteca de GameTracker con filtros y una colección de videojuegos.')}
                  width="1038"
                  height="828"
                  fetchPriority="high"
                  className="relative z-10 mt-6 block h-auto w-full rounded-xl border border-white/[0.08]"
                />
              </div>
              <div className="relative mt-4 flex items-center justify-end gap-4 px-1 text-xs text-slate-400">
                <span className="flex items-center gap-1.5 text-accent">
                  <span className="size-1.5 rounded-full bg-accent" aria-hidden="true"/>
                  {t('Hecha para jugar a tu manera')}
                </span>
              </div>
            </div>
          </div>
        </section>

        <section id="funciones" className="scroll-mt-24">
          <div className="mx-auto w-full max-w-[86rem] px-5 py-16 sm:px-8 sm:py-20 lg:px-12 lg:py-24">
            <div className="max-w-3xl">
              <h2 className="landing-section-heading text-balance text-white">
                {t('Tu colección merece algo más que una')}{' '}<span className="font-accent-serif">{t('lista.')}</span>
              </h2>
              <p className="mt-5 max-w-[64ch] text-base leading-7 text-slate-300">
                {t('Guarda el hilo de cada partida: desde ese juego que tienes pendiente hasta todo lo que ya has terminado.')}
              </p>
            </div>

            <figure className="mt-10 overflow-hidden rounded-2xl border border-white/10 bg-[#080a0f] shadow-accent-soft sm:mt-14">
              <div aria-hidden="true" className="flex h-11 items-center gap-2 border-b border-white/[0.08] bg-[#111317] px-4">
                <span className="size-2.5 rounded-full bg-slate-600" />
                <span className="size-2.5 rounded-full bg-slate-600" />
                <span className="size-2.5 rounded-full bg-accent/80" />
                <span className="ml-3 h-6 min-w-0 flex-1 truncate rounded-md border border-white/[0.06] bg-[#0b0d12] px-3 text-left text-[0.6875rem] leading-6 text-slate-500">
                  {t('GameTracker · Vista previa del detalle')}
                </span>
              </div>
              <img
                src="/game-detail-preview.webp"
                alt={t('Vista previa del detalle de Cyberpunk 2077: portada, descripción, valoración, tiempo de juego, plataformas, diario y galería de imágenes.')}
                width="1434"
                height="768"
                className="block h-auto w-full"
                loading="lazy"
                decoding="async"
              />
              <figcaption className="border-t border-white/[0.08] px-4 py-3 text-center text-xs text-slate-400 sm:py-4">
                {t('Cada juego reúne tu progreso, tus valoraciones y sus imágenes en un solo lugar.')}
              </figcaption>
            </figure>

            <div className="mt-12 grid border-t border-white/[0.09] sm:grid-cols-2 xl:grid-cols-5">
              {features.map(({ icon: Icon, title, description }) => (
                <article key={title} className="border-b border-white/[0.09] py-7 sm:px-5 sm:first:pl-0 xl:px-6 xl:first:pl-0">
                  <Icon className="size-5 text-accent" aria-hidden="true" />
                  <h3 className="mt-5 text-base font-bold text-white">{t(title)}</h3>
                  <p className="mt-3 text-sm leading-6 text-slate-400">{t(description)}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="movil-titulo" className="relative overflow-hidden border-t border-white/[0.07]">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 accent-ambient" />
          <div className="relative mx-auto w-full max-w-[86rem] px-5 py-16 sm:px-8 sm:py-20 lg:px-12 lg:py-24">
            <div className="max-w-3xl">
              <h2 id="movil-titulo" className="landing-section-heading text-balance text-white">
                {t('Tu biblioteca, siempre en el')}{' '}<span className="font-accent-serif">{t('bolsillo.')}</span>
              </h2>
              <p className="mt-5 max-w-[64ch] text-base leading-7 text-slate-300">
                {t('Consulta la actividad de la comunidad, repasa cada juego y revisa tus estadísticas desde cualquier pantalla.')}
              </p>
            </div>

            <div className="group/phones -mx-5 mt-12 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-6 pt-4 sm:mx-auto sm:mt-16 sm:grid sm:max-w-5xl sm:grid-cols-3 sm:items-start sm:gap-8 sm:overflow-visible sm:px-0 lg:gap-12">
              {phoneScreens.map(({ src, alt, caption, offset }) => (
                <figure
                  key={src}
                  className={`w-[68%] shrink-0 snap-center transition-[translate,opacity] duration-300 ease-out motion-reduce:transition-none sm:w-auto sm:hover:-translate-y-3 sm:group-hover/phones:not-hover:opacity-50 ${offset}`}
                >
                  <div className="overflow-hidden rounded-[2rem] border-[6px] border-[#22262e] bg-[#0b0d12] shadow-[0_30px_70px_-30px_rgba(0,0,0,0.9)] ring-1 ring-white/10 sm:rounded-[2.25rem]">
                    <img src={src} alt={t(alt)} width="478" height="912" loading="lazy" decoding="async" className="block h-auto w-full" />
                  </div>
                  <figcaption className="mt-4 text-center text-sm font-semibold text-slate-300">{t(caption)}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="listas-titulo" className="border-t border-white/[0.07]">
          <div className="mx-auto grid w-full max-w-[86rem] items-center gap-10 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16 lg:px-12 lg:py-24">
            <div>
              <h2 id="listas-titulo" className="landing-section-heading text-balance text-white">
                {t('Tus juegos, tus')}{' '}<span className="font-accent-serif">{t('listas.')}</span>
              </h2>
              <p className="mt-5 max-w-[52ch] text-base leading-7 text-slate-300">
                {t('Crea colecciones temáticas para ordenar tus juegos como más sentido tenga para ti.')}
              </p>
              <p className="mt-4 max-w-[52ch] text-base leading-7 text-slate-400">
                {t('Reúne tus próximos juegos, tus favoritos o los títulos que quieras recordar en una lista propia.')}
              </p>
            </div>
            <figure className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#080a0f] shadow-accent-soft">
              <div aria-hidden="true" className="flex h-11 items-center gap-2 border-b border-white/[0.08] bg-[#111317] px-4">
                <span className="size-2.5 rounded-full bg-slate-600" />
                <span className="size-2.5 rounded-full bg-slate-600" />
                <span className="size-2.5 rounded-full bg-accent/80" />
                <span className="ml-3 h-6 min-w-0 flex-1 truncate rounded-md border border-white/[0.06] bg-[#0b0d12] px-3 text-left text-[0.6875rem] leading-6 text-slate-500">
                  {t('GameTracker · Vista previa de listas')}
                </span>
              </div>
              <img
                src="/custom-list-preview.webp"
                alt={t('Ejemplo de una lista personalizada con cinco videojuegos.')}
                width="1123"
                height="598"
                className="block h-auto w-full"
                loading="lazy"
                decoding="async"
              />
            </figure>
          </div>
        </section>

        <section id="como-funciona" className="scroll-mt-24 border-y border-white/[0.07] bg-[#0f1218]">
          <div className="mx-auto grid w-full max-w-[86rem] gap-10 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16 lg:px-12 lg:py-24">
            <div>
              <h2 className="landing-section-heading text-balance text-white">
                {t('Menos pestañas abiertas.')}{' '}<span className="font-accent-serif">{t('Más tiempo para jugar.')}</span>
              </h2>
              <p className="mt-5 max-w-[52ch] text-base leading-7 text-slate-300">
                {t('GameTracker reúne tu biblioteca, tus descubrimientos y tus estadísticas en un mismo espacio.')}
              </p>
            </div>
            <div className="grid gap-8 sm:grid-cols-3">
              {[
                ['1', 'Encuentra', 'Busca juegos y explora el catálogo con filtros que te ayudan a elegir.'],
                ['2', 'Organiza', 'Añade cada juego a tu biblioteca y actualiza su estado a tu ritmo.'],
                ['3', 'Comparte', 'Sigue a otros jugadores y descubre nuevas aventuras en comunidad.']
              ].map(([step, title, description]) => (
                <div key={step} className="border-t border-accent/30 pt-5">
                  <span className="font-mono text-xs font-semibold tracking-widest text-accent">{step.padStart(2, '0')}</span>
                  <h3 className="mt-4 text-lg font-bold text-white">{t(title)}</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-400">{t(description)}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto w-full max-w-[86rem] px-5 py-16 sm:px-8 sm:py-20 lg:px-12 lg:py-24">
          <div className="flex flex-col items-start justify-between gap-8 rounded-3xl border border-accent/20 bg-[#111317] p-6 sm:p-10 lg:flex-row lg:items-center lg:p-12">
            <div className="max-w-2xl">
              <h2 className="landing-section-heading text-balance text-white">
                {t('Tu próxima partida merece un buen')}{' '}<span className="font-accent-serif">{t('comienzo.')}</span>
              </h2>
              <p className="mt-4 max-w-[60ch] text-base leading-7 text-slate-300">
                {t('Empieza tu biblioteca hoy y vuelve cuando quieras para seguir justo donde lo dejaste.')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-6 text-sm font-bold text-on-accent transition hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {t('Crear mi cuenta')}
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.07]">
        <div className="mx-auto w-full max-w-[86rem] px-5 py-8 sm:px-8 lg:px-12">
          <div className="flex flex-col gap-7 border-b border-white/[0.07] pb-7 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-sm">
              <a
                href="/"
                onClick={(event) => {
                  event.preventDefault();
                  onGoHome();
                }}
                aria-label={t('Volver al inicio')}
                className="flex shrink-0 items-center gap-2.5 rounded-lg text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
              >
                <img src="/logo/emerald/new_logo_emerald-256.png" alt="" aria-hidden="true" className="size-9 object-contain sm:size-10" />
              </a>
              <p className="mt-3 text-sm leading-6 text-slate-400">{t('Tu biblioteca gamer, a tu manera.')}</p>
            </div>

            <nav aria-label={t('Enlaces del pie de página')} className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-slate-400">
              <a href="/discover" onClick={handleDiscover} className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
                {t('Descubrir juegos')}
              </a>
              <a href="/roadmap" onClick={event => { event.preventDefault(); onGoRoadmap(); }} className="text-indigo-300 transition hover:text-indigo-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-300">
                {t('Roadmap')}
              </a>
              <a href="#funciones" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
                {t('Funciones')}
              </a>
              <a href="#como-funciona" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
                {t('Cómo funciona')}
              </a>
              <a href="/privacy" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{t('Privacidad')}</a>
              <a href="/terms" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{t('Condiciones de uso')}</a>
              <a href="/cookies" className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">{t('Cookies')}</a>
              <a href="#" onClick={event => { event.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
                {t('Volver arriba')}
              </a>
            </nav>
          </div>

          <div className="flex flex-col gap-2 pt-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
            <p>© 2026 GameTracker. {t('Todos los derechos reservados.')}</p>
            <p>{t('Hecho para quienes siempre tienen una partida pendiente.')}</p>
          </div>
        </div>
      </footer>
    </div>
  );
};
