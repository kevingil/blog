import type { ReactNode } from 'react';
import type { OauthClientId } from '@/lib/oauth-clients';

function Mark({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
      {children}
    </svg>
  );
}

function AnthropicMark() {
  return (
    <Mark>
      {Array.from({ length: 8 }, (_, index) => (
        <rect
          key={index}
          x="14.4"
          y="3.2"
          width="3.2"
          height="9.2"
          rx="1.6"
          fill="currentColor"
          transform={`rotate(${index * 45} 16 16)`}
        />
      ))}
    </Mark>
  );
}

function OpenAIMark() {
  const petals: Array<[number, number]> = [
    [16, 6.2],
    [24.2, 10.8],
    [24.2, 21.2],
    [16, 25.8],
    [7.8, 21.2],
    [7.8, 10.8],
  ];
  return (
    <Mark>
      <circle cx="16" cy="16" r="2.7" fill="currentColor" />
      {petals.map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="3.15" fill="none" stroke="currentColor" strokeWidth="1.6" />
      ))}
    </Mark>
  );
}

function GrokMark() {
  return (
    <Mark>
      <path
        fill="currentColor"
        d="M7.2 6.2h5.1l3.7 5.4 3.7-5.4h5.1l-6.3 8.7 6.6 9.1h-5.2l-3.9-5.8-3.9 5.8H6.8l6.5-9.2-6.1-8.6z"
      />
    </Mark>
  );
}

function CopilotMark() {
  return (
    <Mark>
      <circle cx="12" cy="16" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="20" cy="16" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </Mark>
  );
}

function VSCodeMark() {
  return (
    <Mark>
      <path
        fill="currentColor"
        d="M21.8 5.2 17.2 8.4 9.4 4.2 6.6 5.6v20.8l2.8 1.4 7.8-4.2 4.6 3.2 2.6-1.3V6.5l-2.6-1.3zm-1.4 16.2-6.2-3.4V14l6.2-3.4v10.8zM9.8 16l4.2 2.2V13.8L9.8 16z"
      />
    </Mark>
  );
}

function WindsurfMark() {
  return (
    <Mark>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        d="M5 20c3-6 5-6 7.5-2.5S17 22 21 14c1.6-3.2 3-4.2 6-4.2"
      />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        d="M5 13c3-5 5.2-5 7.6-2"
      />
    </Mark>
  );
}

function LetterMark({ letter }: { letter: string }) {
  return (
    <Mark>
      <text
        x="16"
        y="22"
        textAnchor="middle"
        fill="currentColor"
        fontFamily="Newsreader, Georgia, serif"
        fontSize="18"
      >
        {letter}
      </text>
    </Mark>
  );
}

function GeminiMark() {
  return (
    <Mark>
      <path
        fill="currentColor"
        d="M16 4.5 18.2 13 27 16l-8.8 3L16 27.5 13.8 19 5 16l8.8-3L16 4.5z"
      />
    </Mark>
  );
}

function GenericMark() {
  return (
    <Mark>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M13 12.5V8.2M19 12.5V8.2M11 12.5h10v7.2a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2v-7.2zM16 21.7V25"
      />
    </Mark>
  );
}

function ContinueMark() {
  return (
    <Mark>
      <path
        fill="currentColor"
        d="M8 7.5v17l14-8.5L8 7.5zm2.2 4.1 8.2 4.4-8.2 4.4v-8.8z"
      />
    </Mark>
  );
}

function OpenCodeMark() {
  return (
    <Mark>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M7 11 12 16 7 21M14.5 21H25"
      />
    </Mark>
  );
}

function RaycastMark() {
  return (
    <Mark>
      <path
        fill="currentColor"
        d="M16 5.2 18.4 13H26l-6.2 4.6 2.3 7.6L16 20.8 9.9 25.2l2.3-7.6L6 13h7.6L16 5.2z"
      />
    </Mark>
  );
}

const MARKS: Record<OauthClientId, () => ReactNode> = {
  anthropic: AnthropicMark,
  openai: OpenAIMark,
  grok: GrokMark,
  copilot: CopilotMark,
  vscode: VSCodeMark,
  windsurf: WindsurfMark,
  zed: () => <LetterMark letter="Z" />,
  continue: ContinueMark,
  opencode: OpenCodeMark,
  goose: () => <LetterMark letter="G" />,
  cline: () => <LetterMark letter="/" />,
  raycast: RaycastMark,
  gemini: GeminiMark,
  unknown: GenericMark,
};

export function ClientMark({ id }: { id: OauthClientId }) {
  const Icon = MARKS[id];
  return (
    <div className="mx-auto grid size-[4.5rem] place-items-center rounded-2xl border border-border/70 bg-background/45 text-foreground shadow-sm">
      <Icon />
    </div>
  );
}
