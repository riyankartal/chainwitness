/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Geist', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'Menlo', 'monospace'],
      },
      colors: {
        canvas: '#0a0f1c',
        panel: '#0e1526',
        raised: '#131d33',
        line: '#1c2942',
        'line-strong': '#2a3a5c',
        ink: '#e6edf8',
        mute: '#8b9bb7',
        faint: '#5d6e8c',
        accent: '#3b82f6',
        cyan: '#22d3ee',
        ok: '#34d399',
        warn: '#fbbf24',
        bad: '#f87171',
      },
      fontSize: { '2xs': ['11px', '14px'] },
    },
  },
  plugins: [],
}
