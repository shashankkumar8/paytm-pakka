/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        pakka: {
          canvas: "#F5F7FA",
          surface: "#FFFFFF",
          navy: "#002970",
          navyDark: "#001C4D",
          cyan: "#00BAF2",
          calmBlue: "#0284C7",
          red: "#D92D20",
          ink: "#102A43",
          muted: "#486581",
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
    },
  },
  plugins: [],
};
