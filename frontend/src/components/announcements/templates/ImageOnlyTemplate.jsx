import React from 'react';
import { getImages } from './SharedTemplates.jsx';
import ImageSlideshow from './ImageSlideshow.jsx';

/**
 * Full-bleed poster / image-only template (FIX 5.3).
 * Renders posters edge-to-edge, one at a time; the only overlay is the slide indicator.
 */
export default function ImageOnlyTemplate({
  announcement = {},
  orientation = 'landscape',
  slideDurationSeconds,
  imageIndex,
}) {
  const images = getImages(announcement);
  const theme = announcement?.template_data?.theme;
  const bg = theme?.bg_color || 'var(--ink)';
  const accent = theme?.accent_color || 'var(--lime)';

  return (
    <div
      className={`tpl tpl-image-only tpl-${orientation}`}
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        overflow: 'hidden',
        background: bg,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {images.length === 0 ? (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 18,
            background: bg,
            color: theme?.text_color || 'var(--white)',
            padding: 80,
            textAlign: 'center',
          }}
        >
          <div
            style={{
              padding: '8px 20px',
              borderRadius: 999,
              background: accent,
              color: 'var(--ink)',
              fontSize: 20,
              fontWeight: 800,
              letterSpacing: '0.1em',
            }}
          >
            POSTER / IMAGE ONLY
          </div>
          <div style={{ fontSize: 56, fontWeight: 700, fontFamily: '"Space Grotesk", sans-serif' }}>
            {announcement.title || 'Upload a graphic poster'}
          </div>
          <div style={{ fontSize: 28, opacity: 0.72 }}>
            Your uploaded image fills the display screen cleanly edge-to-edge.
          </div>
        </div>
      ) : (
        <ImageSlideshow
          images={images}
          alt={announcement.title || 'Graphic poster'}
          slideSeconds={slideDurationSeconds ?? announcement.playback_duration}
          imageIndex={imageIndex}
        />
      )}
    </div>
  );
}
