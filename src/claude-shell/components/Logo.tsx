import React from 'react';

interface LogoProps {
  className?: string;
  size?: number;
  showText?: boolean;
  animate?: boolean;
}

export const FramoraLogo: React.FC<LogoProps> = ({
  className = '',
  size = 24,
  showText = true,
  animate = true,
}) => {
  return (
    <div
      className={`inline-flex items-center gap-2 select-none logo-wrapper ${
        animate ? 'animate-logo-entrance' : ''
      } ${className}`}
    >
      {showText ? (
        <div className="flex items-center hover:scale-[1.02] transition-transform duration-200 cursor-pointer">
          {/* Logo for dark theme (white text) */}
          <img
            src="/framora-logo-light.svg"
            alt="FRAMORA"
            style={{ height: `${size}px`, width: 'auto' }}
            className="framora-logo-light drop-shadow-xs"
          />
          {/* Logo for light theme (dark text) */}
          <img
            src="/framora-logo-dark.svg"
            alt="FRAMORA"
            style={{ height: `${size}px`, width: 'auto' }}
            className="framora-logo-dark drop-shadow-xs"
          />
        </div>
      ) : (
        <div className="relative group cursor-pointer">
          <img
            src="/framora-icon.svg"
            alt="FRAMORA"
            style={{ width: `${size}px`, height: `${size}px` }}
            className="block object-contain transition-opacity duration-150 group-hover:opacity-90"
          />
        </div>
      )}
    </div>
  );
};
