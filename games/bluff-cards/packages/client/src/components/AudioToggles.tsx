import React, { useEffect, useState } from 'react';
import { audio, type AudioSettings } from '../lib/audio';

export function useAudioSettings(): AudioSettings {
  const [settings, setSettings] = useState<AudioSettings>(audio.current);
  useEffect(() => audio.subscribe(setSettings), []);
  return settings;
}

/** 音效 / 配乐开关（两个小圆钮） */
export function AudioToggles({ className = '' }: { className?: string }): React.ReactElement {
  const settings = useAudioSettings();
  return (
    <div className={`flex items-center gap-1 ${className}`}>
      <button
        type="button"
        data-testid="toggle-sfx"
        className={`audio-toggle ${settings.sfx ? 'is-on' : ''}`}
        aria-pressed={settings.sfx}
        aria-label={settings.sfx ? '关闭音效' : '开启音效'}
        title={settings.sfx ? '音效：开' : '音效：关'}
        onClick={() => {
          audio.setSfx(!settings.sfx);
          if (!settings.sfx) window.setTimeout(() => audio.play('pop'), 30);
        }}
      >
        {settings.sfx ? '🔊' : '🔇'}
      </button>
      <button
        type="button"
        data-testid="toggle-music"
        className={`audio-toggle ${settings.music ? 'is-on' : ''}`}
        aria-pressed={settings.music}
        aria-label={settings.music ? '关闭配乐' : '开启配乐'}
        title={settings.music ? '配乐：开' : '配乐：关'}
        onClick={() => audio.setMusic(!settings.music)}
      >
        <span className={settings.music ? '' : 'opacity-40 line-through decoration-2'}>🎵</span>
      </button>
    </div>
  );
}
