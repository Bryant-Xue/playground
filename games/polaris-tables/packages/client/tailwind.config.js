/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // 补几个默认色阶里没有、但界面用到的透明度（8/12/88 等）
      opacity: {
        15: '0.15',
        35: '0.35',
        45: '0.45',
        55: '0.55',
        65: '0.65',
        85: '0.85',
        8: '0.08',
        12: '0.12',
        88: '0.88',
      },
      colors: {
        // 兼容旧类名：统一映射到吹牛扑克的配色（绒布绿 + 暖金）
        bg: { 900: '#061a15', 800: '#0b2b23', 700: '#0f3a2e', 600: '#155040' },
        accent: { DEFAULT: '#e8c67a', soft: '#f3dca4', ink: '#0a1512' },
        warm: '#f0a24a',
        danger: '#ef5350',
        ok: '#5fd39a',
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
        float: '0 12px 40px -8px rgba(0,0,0,.55)',
        card: '0 2px 6px rgba(0,0,0,.35), 0 8px 20px rgba(0,0,0,.25)',
        table: 'inset 0 0 120px rgba(0,0,0,.55), inset 0 0 24px rgba(0,0,0,.35)',
        glow: '0 0 0 3px rgba(232,198,122,.55), 0 0 22px rgba(232,198,122,.35)',
      },
      keyframes: {
        shake: { '0%,100%': { transform: 'translateX(0)' }, '20%,60%': { transform: 'translateX(-7px) rotate(-2deg)' }, '40%,80%': { transform: 'translateX(7px) rotate(2deg)' } },
        knock: { '0%,100%': { transform: 'scale(1)' }, '25%,75%': { transform: 'scale(1.18) rotate(-6deg)' }, '50%': { transform: 'scale(.94)' } },
        bob: { '0%,100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-4px)' } },
        'deal-in': { '0%': { opacity: '0', transform: 'translateY(-40px) rotateY(90deg) scale(.8)' }, '60%': { opacity: '1' }, '100%': { opacity: '1', transform: 'none' } },
        'slide-down': { from: { opacity: '0', transform: 'translateY(-12px)' }, to: { opacity: '1', transform: 'none' } },
        tumble: {
          '0%': { transform: 'translate(-30px,-60px) rotate(0) scale(.7)' },
          '45%': { transform: 'translate(10px,6px) rotate(380deg) scale(1.05)' },
          '70%': { transform: 'translate(-4px,-10px) rotate(520deg) scale(1)' },
          '100%': { transform: 'translate(0,0) rotate(720deg) scale(1)' },
        },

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
        shake: 'shake .5s ease-in-out both',
        knock: 'knock .5s ease-in-out 2',
        bob: 'bob 2.4s ease-in-out infinite',
        'deal-in': 'deal-in .45s cubic-bezier(.2,.8,.3,1) both',
        'slide-down': 'slide-down .25s ease-out both',
        tumble: 'tumble .8s cubic-bezier(.3,.7,.4,1) both',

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
