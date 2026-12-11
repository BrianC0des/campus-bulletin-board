import React, { useEffect, useRef } from 'react';
import { Film } from 'lucide-react';
import { resolveSrc } from './SharedTemplates.jsx';

/**
 * Full-bleed video slide. Plays muted (browsers only autoplay muted video, and campus
 * screens are silent) and restarts each time the slide comes up. The display keeps the
 * slide on screen for at least the video's length (see getSlideDwellSeconds).
 * `controls` shows the native player controls, used by the full preview page.
 */
export default function VideoTemplate({ announcement = {}, orientation = 'landscape', controls = false }) {
  const videoRef = useRef(null);
  const src = resolveSrc(announcement.video_url);
  const theme = announcement?.template_data?.theme;
  const bg = theme?.bg_color || '#000000';

  // Start from the beginning whenever the source changes (a new slide or a newly picked file)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !src) return;
    el.currentTime = 0;
    const playing = el.play();
    if (playing && typeof playing.catch === 'function') playing.catch(() => {});
  }, [src]);

  return (
    <div
      className={`tpl tpl-video tpl-${orientation}`}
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
      {src ? (
        <video
          ref={videoRef}
          key={src}
          src={src}
          autoPlay
          muted
          loop
          playsInline
          controls={controls}
          preload="auto"
          aria-label={announcement.title || 'Video announcement'}
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', background: bg }}
        />
      ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 22,
            color: '#eef0f4',
            textAlign: 'center',
            padding: 80,
          }}
        >
          <Film size={120} strokeWidth={1.4} color="#c9f23a" aria-hidden="true" />
          <div style={{ fontSize: 56, fontWeight: 700, fontFamily: '"Space Grotesk", sans-serif' }}>
            {announcement.title || 'Video announcement'}
          </div>
          <div style={{ fontSize: 28, color: '#9aa1ad' }}>Your video plays full-screen, muted, on campus displays.</div>
        </div>
      )}
    </div>
  );
}
