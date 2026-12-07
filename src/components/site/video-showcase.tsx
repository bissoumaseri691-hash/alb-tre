"use client";

/**
 * Section « En vidéo » de l'accueil : clips verticaux, sans son, lus en boucle.
 *
 * - Chargement paresseux : `preload="none"`, la vidéo ne se télécharge qu'à l'écran.
 * - Lecture automatique quand la carte est visible aux deux tiers, pause dès qu'elle sort.
 * - « Réduire les animations » demandé par le système : aucune lecture automatique, bouton Lire.
 * - Un clic met en pause ou relance ; une vidéo mise en pause à la main ne repart pas seule.
 * Mobile : défilement horizontal aimanté ; ordinateur : une grille.
 */
import { useEffect, useRef, useState } from "react";
import type { SiteVideo } from "@/content/videos";

const GRID_COLUMNS: Record<number, string> = {
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-4",
};

export function VideoShowcase({ videos, credit }: { videos: readonly SiteVideo[]; credit: string }) {
  if (videos.length === 0) return null;
  return (
    <section id="videos" className="site-dark site-section scroll-mt-20" aria-labelledby="titre-videos">
      <div className="site-container">
        <div className="max-w-2xl space-y-4">
          <p className="site-eyebrow text-[#C9A46B]">En vidéo</p>
          <h2 id="titre-videos" className="site-h2 text-[#F3EFE7]">
            Le lavage de vitres, geste par geste
          </h2>
          <p className="text-lg text-[#D5CDBE]">Mouiller, racler, finir au détail : voici la méthode, sans trace.</p>
        </div>
        <ul
          className={`site-video-row mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-4 lg:mx-0 lg:grid lg:overflow-visible lg:px-0 lg:pb-0 ${GRID_COLUMNS[Math.min(videos.length, 4)]}`}
          aria-label="Vidéos du lavage de vitres"
        >
          {videos.map((video, i) => (
            <li key={video.src} className="w-[68vw] max-w-[17.5rem] shrink-0 snap-start lg:w-auto lg:max-w-none">
              <VideoCard video={video} index={i} />
            </li>
          ))}
        </ul>
        {videos.length > 1 ? (
          <p className="mt-2 text-sm text-[#D5CDBE] lg:hidden" aria-hidden="true">
            Faites défiler pour voir les {videos.length} gestes →
          </p>
        ) : null}
        <div className="mt-10 flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-xl text-xs text-[#AEB7C0]">{credit}</p>
          <a href="#devis" className="site-btn site-btn-light">
            Demander mon devis
          </a>
        </div>
      </div>
    </section>
  );
}

function VideoCard({ video, index }: { video: SiteVideo; index: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  // Mise en pause à la main : la vidéo ne repart plus d'elle-même en revenant à l'écran.
  const pausedByUser = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !pausedByUser.current) {
          el.play().catch(() => undefined);
        } else if (!entry.isIntersecting) {
          el.pause();
        }
      },
      { threshold: 0.66 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function toggle() {
    const el = ref.current;
    if (!el) return;
    if (el.paused) {
      pausedByUser.current = false;
      el.play().catch(() => undefined);
    } else {
      pausedByUser.current = true;
      el.pause();
    }
  }

  return (
    <figure className="space-y-4">
      <div className="site-video-frame">
        <video
          ref={ref}
          src={video.src}
          poster={video.poster}
          muted
          loop
          playsInline
          preload="none"
          aria-label={video.alt}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          className="absolute inset-0 h-full w-full object-cover"
        />
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? `Mettre en pause : ${video.title}` : `Lire : ${video.title}`}
          className="site-video-toggle"
          data-playing={playing ? "true" : "false"}
        >
          <span aria-hidden="true" className="site-video-icon">
            {playing ? (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
              </svg>
            )}
          </span>
        </button>
      </div>
      <figcaption className="space-y-1.5">
        <span className="font-display text-sm font-semibold tracking-[0.08em] text-[#C9A46B]">
          {String(index + 1).padStart(2, "0")}
        </span>
        <p className="font-display text-lg font-semibold text-[#F3EFE7]">{video.title}</p>
        <p className="text-sm leading-relaxed text-[#D5CDBE]">{video.caption}</p>
      </figcaption>
    </figure>
  );
}
