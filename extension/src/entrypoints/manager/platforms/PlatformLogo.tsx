// The mark on a platform's button. Thread rows and tabs keep the neutral two-letter tile
// (ProviderMark): the page they sit beside carries the brand. The switcher shows no page, so the
// brand's own mark is what tells one button from the next. A platform without a mark here, and
// every site the person added, gets the tile.
import React from 'react';
import type { ProviderId } from '../../../core/providers.js';
import { ProviderMark } from '../shell/primitives.js';
import type { Platform } from './catalog.js';
import { LOGO_SHAPES, type LogoShapeName } from './logo-shapes.js';

const SHAPE_OF: Partial<Record<ProviderId, LogoShapeName>> = {
  chatgpt: 'openai',
  chatgpt_dots: 'openai',
  codex: 'codex',
  claude: 'claude',
  claude_duet: 'claude',
  claude_code: 'claudecode',
  grok: 'grok',
  grok_x: 'grok',
  grok_bot: 'grokbot',
  gemini: 'gemini',
  perplexity: 'perplexity',
  deepseek: 'deepseek',
  mistral: 'mistral',
  copilot: 'copilot',
  github_copilot: 'githubcopilot',
  cursor_agents: 'cursor',
  muse: 'muse',
  meta_ai: 'metaai',
  devin: 'devin',
};

/**
 * Products that share a mark with the one they live in. They carry a dot so "ChatGPT dots" is not
 * mistaken for "ChatGPT" at a glance; the button's name says which is which.
 */
const SHARES_MARK: ReadonlySet<ProviderId> = new Set(['chatgpt_dots', 'claude_duet', 'grok_x']);

export function PlatformLogo({ platform, size = 20 }: { platform: Platform; size?: 16 | 20 }) {
  const name = platform.provider ? SHAPE_OF[platform.provider] : undefined;
  if (!name) return <ProviderMark provider={platform.provider ?? platform.label} size={size === 16 ? 'sm' : 'md'} />;
  const shape = LOGO_SHAPES[name];
  return (
    <span className="tk-platlogo" data-variant={platform.provider && SHARES_MARK.has(platform.provider) ? 'true' : undefined} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" fillRule={shape.evenodd ? 'evenodd' : undefined} focusable="false">
        {shape.paths.map((d, index) => (
          <path key={index} d={d} />
        ))}
      </svg>
    </span>
  );
}
