/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // 补几个默认色阶里没有、但界面用到的透明度（8/12/88 等）
      opacity: {
        8: '0.08',
        12: '0.12',
        88: '0.88',
      },
      colors: {
        // 牌桌配色：深绿毛毡 + 暖金点缀
        felt: {
          900: '#07211b',
          800: '#0b2b23',
          700: '#0f3a2e',
          600: '#155040',
          500: '#1c6a53',
          400: '#2b8a6b',
        },
        gold: {
          400: '#e8c67a',
          500: '#d9ad53',
          600: '#b98d34',
        },
        ink: {
          900: '#0a1512',
          800: '#132420',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'system-ui',
          'sans-serif',
        ],
        card: ['"Georgia"', '"Songti SC"', '"SimSun"', 'serif'],
      },
      boxShadow: {
        card: '0 2px 6px rgba(0,0,0,.35), 0 8px 20px rgba(0,0,0,.25)',
        table: 'inset 0 0 120px rgba(0,0,0,.55), inset 0 0 24px rgba(0,0,0,.35)',
        glow: '0 0 0 3px rgba(232,198,122,.55), 0 0 22px rgba(232,198,122,.35)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'pop-in': {
          '0%': { opacity: '0', transform: 'scale(.85) translateY(8px)' },
          '100%': { opacity: '1', transform: 'scale(1) translateY(0)' },
        },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(16px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'card-fly': {
          '0%': { opacity: '0', transform: 'translateY(46px) scale(.9) rotate(-8deg)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1) rotate(0)' },
        },
        'flip-in': {
          '0%': { transform: 'rotateY(90deg) scale(.9)' },
          '100%': { transform: 'rotateY(0) scale(1)' },
        },
        'pulse-ring': {
          '0%': { boxShadow: '0 0 0 0 rgba(232,198,122,.5)' },
          '70%': { boxShadow: '0 0 0 12px rgba(232,198,122,0)' },
          '100%': { boxShadow: '0 0 0 0 rgba(232,198,122,0)' },
        },
        confetti: {
          '0%': { transform: 'translateY(-10vh) rotate(0deg)', opacity: '1' },
          '100%': { transform: 'translateY(110vh) rotate(720deg)', opacity: '0.9' },
        },
        'bounce-soft': {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-6px)' },
        },
      },
      animation: {
        'fade-in': 'fade-in .22s ease-out both',
        'pop-in': 'pop-in .24s cubic-bezier(.2,.9,.3,1.2) both',
        'slide-up': 'slide-up .26s ease-out both',
        'card-fly': 'card-fly .3s cubic-bezier(.2,.9,.3,1.1) both',
        'flip-in': 'flip-in .38s ease-out both',
        'pulse-ring': 'pulse-ring 1.6s ease-out infinite',
        confetti: 'confetti 2.6s linear forwards',
        'bounce-soft': 'bounce-soft 1.8s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
