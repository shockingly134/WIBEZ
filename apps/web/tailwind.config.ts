import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: "#FF4D6D",
          "primary-dark": "#C9184A",
          secondary: "#FFB703",
        },
        wz: {
          ink: "#0D0A14",
          surface: "#181321",
          raised: "#251D32",
          border: "#3A2F4B",
          text: "#FCF8FF",
          muted: "#BBB0C8",
          violet: "#C2A2FF",
          "violet-deep": "#6730CA",
          coral: "#FF8AA0",
          "coral-deep": "#CE3453",
          cyan: "#11C8F0",
          blue: "#2476F5",
          sun: "#FFE28A",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        "wz-display": ["var(--font-display)", "system-ui", "sans-serif"],
        "wz-serif": ["var(--font-serif)", "Georgia", "serif"],
        "wz-mono": ["var(--font-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
