import React from 'react';
import wordmark from '../../assets/paskil-logo.png';

// Official PASKIL pixel wordmark (white + lime on transparent; every placement has a dark background).
export default function PaskilLogo({ tagline = true, className = '' }) {
  return (
    <div className={`paskil-logo ${className}`}>
      <img className="paskil-wordmark" src={wordmark} alt="PASKIL" draggable="false" />
      {tagline && <small>Campus bulletin network</small>}
    </div>
  );
}
