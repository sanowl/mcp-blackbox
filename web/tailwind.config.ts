import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: '#12151a',
        surface: '#1b1f27',
        'surface-hover': '#232833',
        border: '#2a303c',
        ok: '#3ecf8e',
        error: '#f0575a',
        pinned: '#f2b84b',
        stream: '#6aa8f5',
        muted: '#8b93a3',
        volume: '#5b6577',
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui'],
      },
    },
  },
  plugins: [],
};
export default config;
