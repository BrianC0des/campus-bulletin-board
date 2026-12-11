import React from 'react';
import { ArrowLeft, Monitor } from 'lucide-react';
import TemplateRenderer, { ScaledStage } from './templates/TemplateRenderer.jsx';
import { SlideControls, usePreviewSlides } from './templates/ImageSlideshow.jsx';

export default function AnnouncementPreview({
  announcement,
  title,
  body,
  imageUrl,
  images,
  onClose,
}) {
  // Back-compat: callers may still pass loose title/body/images props.
  const activeImages = images?.length ? images : imageUrl ? [imageUrl] : [];
  const resolved = announcement || {
    title: title || 'CAMPUS ANNOUNCEMENT',
    body: body || '',
    image_urls: activeImages,
  };
  const { imageIndex, controls } = usePreviewSlides(resolved);

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CONTROL ROOM / CONTENT</div>
          <h2>Content Preview</h2>
        </div>
        <button type="button" className="wire-button" onClick={onClose}>
          <ArrowLeft size={15} /> Back to content
        </button>
      </div>

      <div
        className="screen-frame screen-frame-large preview-screen"
        style={{
          width: 'min(100%, calc((100vh - 220px) * 16 / 9))',
          minWidth: 320,
          margin: '0 auto',
          overflow: 'hidden',
        }}
      >
        <ScaledStage orientation="landscape" fit="contain">
          <TemplateRenderer
            announcement={resolved}
            orientation="landscape"
            displayName="PREVIEW"
            itemLabel="01 / 01"
            imageIndex={imageIndex}
            videoControls
          />
        </ScaledStage>
      </div>

      <SlideControls {...controls} />

      {/* One exit (the header button); the old bottom bar repeated it as Back + Done */}
      <p className="preview-caption">
        <Monitor size={14} /> This is how it will look on a 16:9 campus display.
      </p>
    </div>
  );
}
