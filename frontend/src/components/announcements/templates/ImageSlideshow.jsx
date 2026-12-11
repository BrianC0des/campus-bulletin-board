import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { getImages, resolveSrc } from './SharedTemplates.jsx';

/** Shortest time one photo stays on screen, so it can be read from a distance. */
export const MIN_IMAGE_SECONDS = 3;
const DEFAULT_SLIDE_SECONDS = 15;
const TEMPLATES_WITHOUT_SLIDESHOW = new Set([
  'emergency_banner',
  'deadline_callout',
  'achievement_spotlight',
  'weekly_digest',
  'video',
]);

function getImageSeconds(slideSeconds, count) {
  const total = Number(slideSeconds) > 0 ? Number(slideSeconds) : DEFAULT_SLIDE_SECONDS;
  return Math.max(MIN_IMAGE_SECONDS, total / Math.max(1, count));
}

function getSlideshowCount(announcement) {
  return TEMPLATES_WITHOUT_SLIDESHOW.has(announcement?.template_id) ? 0 : getImages(announcement).length;
}

/** How long a slide must stay up so every one of its photos gets a turn. */
export function getSlideDwellSeconds(announcement, baseSeconds) {
  // A video slide stays up until the video has played through at least once
  if (announcement?.template_id === 'video') {
    const videoSeconds = Number(announcement?.video_duration) || 0;
    return Math.max(baseSeconds, Math.ceil(videoSeconds));
  }
  const count = getSlideshowCount(announcement);
  return count > 1 ? Math.max(baseSeconds, count * MIN_IMAGE_SECONDS) : baseSeconds;
}

function useImageCycle(count, seconds, paused) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (paused || count <= 1) return undefined;
    const timer = setTimeout(() => setIndex((prev) => (prev + 1) % count), seconds * 1000);
    return () => clearTimeout(timer);
  }, [index, count, seconds, paused]);

  return [count > 0 ? index % count : 0, setIndex];
}

/**
 * Shows announcement photos one at a time with a "1 of 3" indicator.
 * Pass `imageIndex` to control the visible photo; omit it to auto-advance.
 */
export default function ImageSlideshow({
  images = [],
  alt = 'Announcement',
  slideSeconds,
  imageIndex,
  fit = 'contain',
  framed = false,
}) {
  const [failed, setFailed] = useState(() => new Set());
  const controlled = Number.isInteger(imageIndex);
  const loadable = images.filter((src) => !failed.has(src));
  // Controlled callers index into the original list, so only auto mode skips broken photos.
  const list = !controlled && loadable.length ? loadable : images;
  const [autoIndex] = useImageCycle(list.length, getImageSeconds(slideSeconds, list.length), controlled);

  if (list.length === 0) return null;
  const active = controlled ? imageIndex % list.length : autoIndex;
  const markFailed = (src) => setFailed((prev) => (prev.has(src) ? prev : new Set(prev).add(src)));

  return (
    <div className={`tpl-slideshow${framed ? ' is-framed' : ''}`}>
      {list.map((src, i) => (
        <div
          className={`tpl-slide${i === active ? ' is-active' : ''}`}
          key={`${src}-${i}`}
          aria-hidden={i !== active}
        >
          {fit === 'contain' && (
            <img className="tpl-slide-backdrop" src={resolveSrc(src)} alt="" aria-hidden="true" />
          )}
          <img
            className={`tpl-slide-image fit-${fit}`}
            src={resolveSrc(src)}
            alt={list.length > 1 ? `${alt} photo ${i + 1} of ${list.length}` : alt}
            onError={() => markFailed(src)}
          />
        </div>
      ))}
      {list.length > 1 && (
        <div className="tpl-slide-indicator" aria-hidden="true">
          <span>
            {active + 1} of {list.length}
          </span>
          <span className="tpl-slide-dots">
            {list.map((src, i) => (
              <span className={`tpl-slide-dot${i === active ? ' is-active' : ''}`} key={`${src}-${i}`} />
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

/** Photo position for on-screen previews: auto-advances until the user steps or pauses. */
export function usePreviewSlides(announcement) {
  const count = getSlideshowCount(announcement);
  const [paused, setPaused] = useState(
    () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
  const [index, setIndex] = useImageCycle(
    count,
    getImageSeconds(announcement?.playback_duration, count),
    paused
  );

  return {
    imageIndex: index,
    controls: {
      count,
      index,
      paused,
      onSelect: (next) => {
        setPaused(true);
        setIndex(next);
      },
      onTogglePause: () => setPaused((prev) => !prev),
    },
  };
}

export function SlideControls({ count, index, paused, onSelect, onTogglePause }) {
  if (count <= 1) return null;
  return (
    <div className="slide-controls" role="group" aria-label="Photo slides">
      <button
        type="button"
        className="slide-control"
        aria-label="Previous photo"
        onClick={() => onSelect((index - 1 + count) % count)}
      >
        <ChevronLeft size={16} aria-hidden="true" />
      </button>
      <span aria-live={paused ? 'polite' : 'off'}>
        Photo {index + 1} of {count}
      </span>
      <button
        type="button"
        className="slide-control"
        aria-label="Next photo"
        onClick={() => onSelect((index + 1) % count)}
      >
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="slide-control"
        aria-label={paused ? 'Play photo slides' : 'Pause photo slides'}
        onClick={onTogglePause}
      >
        {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
      </button>
    </div>
  );
}
