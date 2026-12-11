import React, { useState } from 'react';
import TemplateRenderer, { ScaledStage } from './templates/TemplateRenderer.jsx';
import { SlideControls, getSlideDwellSeconds, usePreviewSlides } from './templates/ImageSlideshow.jsx';
import { getTemplate, countWords } from './templates/templateRegistry.js';

const ORIENTATIONS = [
  { id: 'landscape', label: 'Landscape 16:9' },
  { id: 'portrait', label: 'Portrait 9:16' },
];

export default function LivePreviewPane({ announcement }) {
  const [orientation, setOrientation] = useState('landscape');
  const { imageIndex, controls } = usePreviewSlides(announcement);
  const template = getTemplate(announcement?.template_id);
  const words = countWords(announcement?.body);
  const overLimit = template.wordLimit > 0 && words > template.wordLimit;

  const scopeLabel = !announcement?.target_college || announcement.target_college === 'ALL'
    ? 'Campus-Wide'
    : announcement.target_college;
  const duration = Number(announcement?.playback_duration) || 0;
  const dwell = duration ? getSlideDwellSeconds(announcement, duration) : 0;

  return (
    <div className="live-preview-pane">
      <div className="preview-toolbar">
        <div>
          <div className="preview-title">Display preview</div>
          <div className="preview-meta">
            {scopeLabel}
            {dwell ? ` · ${dwell}s on screen` : ''}
          </div>
        </div>

        <div className="preview-orientation" role="group" aria-label="Preview orientation">
          {ORIENTATIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={orientation === option.id}
              onClick={() => setOrientation(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className={`preview-canvas is-${orientation}`}>
        <div className="preview-frame">
          <ScaledStage orientation={orientation} fit="width">
            <TemplateRenderer
              announcement={announcement}
              orientation={orientation}
              displayName="PREVIEW"
              itemLabel="01 / 01"
              imageIndex={imageIndex}
            />
          </ScaledStage>
        </div>
      </div>

      <SlideControls {...controls} />

      {dwell > duration && (
        <div className="preview-meta">
          {announcement?.template_id === 'video'
            ? `Extended from ${duration}s to ${dwell}s so the whole video plays.`
            : `Extended from ${duration}s so each of the ${controls.count} photos shows long enough to read.`}
        </div>
      )}

      {template.wordLimit > 0 && (
        <div className={`word-count${overLimit ? ' over' : ''}`} role={overLimit ? 'alert' : 'status'}>
          {words} / ~{template.wordLimit} words
          {overLimit && ' — long text may be too small to read from a distance. Consider shortening.'}
        </div>
      )}
    </div>
  );
}
